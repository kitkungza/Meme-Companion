'use strict';

const crypto = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');

/**
 * Checks whether a process with the given PID is currently alive.
 */
function isPidAlive(pid) {
  if (!Number.isInteger(pid) || pid <= 0) {
    return false;
  }
  try {
    process.kill(pid, 0);
    return true;
  } catch (err) {
    return Boolean(err && err.code === 'EPERM');
  }
}

/**
 * Atomically writes a JSON value to disk using a temporary file and rename.
 */
function writeJsonAtomic(filePath, data) {
  const dir = path.dirname(filePath);
  fs.mkdirSync(dir, { recursive: true });
  const suffix = crypto.randomBytes(4).toString('hex');
  const tmpPath = `${filePath}.${process.pid}.${suffix}.tmp`;
  try {
    fs.writeFileSync(tmpPath, JSON.stringify(data, null, 2), 'utf8');
    fs.renameSync(tmpPath, filePath);
  } catch (err) {
    try {
      fs.unlinkSync(tmpPath);
    } catch {
      // Ignore cleanup error on failed atomic write.
    }
    throw err;
  }
}

function tryOpenLockFile(lockPath) {
  const fd = fs.openSync(lockPath, 'wx');
  try {
    fs.writeSync(fd, JSON.stringify({ pid: process.pid, createdAt: Date.now() }));
  } finally {
    fs.closeSync(fd);
  }

  let released = false;
  return {
    release() {
      if (released) {
        return;
      }
      released = true;
      try {
        fs.unlinkSync(lockPath);
      } catch (err) {
        if (!err || err.code !== 'ENOENT') {
          // Ignore non-fatal unlink error during shutdown.
        }
      }
    },
  };
}

function readLockPid(lockPath) {
  const raw = fs.readFileSync(lockPath, 'utf8');
  const parsed = JSON.parse(raw);
  if (
    parsed &&
    typeof parsed === 'object' &&
    !Array.isArray(parsed) &&
    Number.isInteger(parsed.pid) &&
    parsed.pid > 0
  ) {
    return parsed.pid;
  }
  return null;
}

/**
 * Acquires an exclusive startup lock file to serialize simultaneous overlay launches.
 * Recovers locks held by a dead PID immediately, or older than `staleMs`; returns `null` if actively held.
 */
function acquireStartupLock(lockPath, staleMs = 15000, pidChecker = isPidAlive) {
  fs.mkdirSync(path.dirname(lockPath), { recursive: true });

  try {
    return tryOpenLockFile(lockPath);
  } catch (err) {
    if (!err || err.code !== 'EEXIST') {
      throw err;
    }
  }

  let deadPid = false;
  try {
    const ownerPid = readLockPid(lockPath);
    if (ownerPid !== null && !pidChecker(ownerPid)) {
      deadPid = true;
    }
  } catch (err) {
    if (err && err.code === 'ENOENT') {
      try {
        return tryOpenLockFile(lockPath);
      } catch (retryErr) {
        if (retryErr && retryErr.code === 'EEXIST') {
          return null;
        }
        throw retryErr;
      }
    }
    // Non-JSON or partially written lock: fall back to mtimeMs staleness check.
  }

  if (!deadPid) {
    let stat;
    try {
      stat = fs.statSync(lockPath);
    } catch (err) {
      if (err && err.code === 'ENOENT') {
        try {
          return tryOpenLockFile(lockPath);
        } catch (retryErr) {
          if (retryErr && retryErr.code === 'EEXIST') {
            return null;
          }
          throw retryErr;
        }
      }
      return null;
    }

    const effectiveStaleMs = Number.isFinite(staleMs) && staleMs >= 0 ? staleMs : 15000;
    if (Date.now() - stat.mtimeMs <= effectiveStaleMs) {
      return null;
    }
  }

  try {
    fs.unlinkSync(lockPath);
  } catch (err) {
    if (!err || err.code !== 'ENOENT') {
      return null;
    }
  }

  try {
    return tryOpenLockFile(lockPath);
  } catch (err) {
    if (err && err.code === 'EEXIST') {
      return null;
    }
    throw err;
  }
}

/**
 * Atomically writes the singleton overlay session descriptor to disk.
 */
function writeSessionFile(sessionPath, info) {
  writeJsonAtomic(sessionPath, info);
}

function removeFileQuietly(filePath) {
  try {
    fs.unlinkSync(filePath);
  } catch {
    // Ignore already-deleted files.
  }
}

/**
 * Reads and validates a live overlay session file. Deletes stale or corrupt files.
 */
function readLiveSession(sessionPath, pidChecker = isPidAlive) {
  if (!sessionPath || !fs.existsSync(sessionPath)) {
    return null;
  }

  let parsed;
  try {
    parsed = JSON.parse(fs.readFileSync(sessionPath, 'utf8'));
  } catch {
    removeFileQuietly(sessionPath);
    return null;
  }

  const valid =
    parsed &&
    typeof parsed === 'object' &&
    !Array.isArray(parsed) &&
    Number.isInteger(parsed.port) &&
    parsed.port > 0 &&
    parsed.port <= 65535 &&
    typeof parsed.token === 'string' &&
    parsed.token.length > 0 &&
    Number.isInteger(parsed.pid) &&
    parsed.pid > 0;

  if (!valid || !pidChecker(parsed.pid)) {
    removeFileQuietly(sessionPath);
    return null;
  }

  return {
    port: parsed.port,
    token: parsed.token,
    pid: parsed.pid,
    startedAt: typeof parsed.startedAt === 'string' ? parsed.startedAt : '',
  };
}

/**
 * Tracks connected clients and schedules shutdown `delayMs` after the last client disconnects.
 */
function createIdleShutdownController(delayMs, onShutdown) {
  let clientCount = 0;
  let timer = null;
  const effectiveDelay = Number.isFinite(delayMs) && delayMs >= 0 ? delayMs : 5000;

  function cancel() {
    if (timer !== null) {
      clearTimeout(timer);
      timer = null;
    }
  }

  function onClientConnected() {
    clientCount += 1;
    cancel();
    return clientCount;
  }

  function onClientDisconnected() {
    clientCount = Math.max(0, clientCount - 1);
    if (clientCount === 0) {
      cancel();
      timer = setTimeout(() => {
        timer = null;
        if (clientCount === 0) {
          onShutdown();
        }
      }, effectiveDelay);
    }
    return clientCount;
  }

  function getClientCount() {
    return clientCount;
  }

  return {
    onClientConnected,
    onClientDisconnected,
    cancel,
    getClientCount,
  };
}

module.exports = {
  isPidAlive,
  writeJsonAtomic,
  acquireStartupLock,
  writeSessionFile,
  readLiveSession,
  createIdleShutdownController,
};
