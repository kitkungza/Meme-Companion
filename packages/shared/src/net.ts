import * as dns from 'node:dns';

let ipv4Configured = false;

/**
 * Configures Node's DNS resolver to prefer IPv4 addresses first.
 * Safe and idempotent across runtimes that may not expose `dns.setDefaultResultOrder`.
 */
export function ensureIpv4First(): void {
  if (ipv4Configured) {
    return;
  }
  try {
    if (typeof dns.setDefaultResultOrder === 'function') {
      dns.setDefaultResultOrder('ipv4first');
    }
  } catch {
    // Ignore in browser/sandboxed runtimes without Node DNS configuration.
  } finally {
    ipv4Configured = true;
  }
}

function combineSignals(
  timeoutSignal: AbortSignal,
  userSignal?: AbortSignal | null,
): AbortSignal {
  if (!userSignal) {
    return timeoutSignal;
  }
  const abortSignalWithAny = AbortSignal as typeof AbortSignal & {
    any?: (signals: AbortSignal[]) => AbortSignal;
  };
  if (typeof abortSignalWithAny.any === 'function') {
    return abortSignalWithAny.any([userSignal, timeoutSignal]);
  }
  const controller = new AbortController();
  const forwardAbort = (source: AbortSignal): void => {
    if (!controller.signal.aborted) {
      controller.abort(source.reason);
    }
  };
  if (userSignal.aborted) {
    forwardAbort(userSignal);
  } else if (timeoutSignal.aborted) {
    forwardAbort(timeoutSignal);
  } else {
    userSignal.addEventListener('abort', () => forwardAbort(userSignal), { once: true });
    timeoutSignal.addEventListener('abort', () => forwardAbort(timeoutSignal), { once: true });
  }
  return controller.signal;
}

/**
 * Executes `fetch` with IPv4-first DNS ordering and an explicit timeout.
 */
export async function fetchWithTimeout(
  url: string,
  init?: RequestInit,
  timeoutMs = 8000,
  fetchImpl: typeof fetch = fetch,
): Promise<Response> {
  ensureIpv4First();

  const effectiveTimeout = Number.isFinite(timeoutMs) && timeoutMs > 0 ? timeoutMs : 8000;
  const timeoutSignal = AbortSignal.timeout(effectiveTimeout);
  const signal = combineSignals(timeoutSignal, init?.signal);

  let onTimeoutAbort: (() => void) | undefined;
  const timeoutRace = new Promise<never>((_resolve, reject) => {
    if (timeoutSignal.aborted) {
      reject(new Error(`Request timed out after ${effectiveTimeout}ms: ${url}`));
      return;
    }
    onTimeoutAbort = () => {
      reject(new Error(`Request timed out after ${effectiveTimeout}ms: ${url}`));
    };
    timeoutSignal.addEventListener('abort', onTimeoutAbort, { once: true });
  });

  try {
    return await Promise.race([
      fetchImpl(url, { ...init, signal }),
      timeoutRace,
    ]);
  } catch (err) {
    if (timeoutSignal.aborted) {
      throw new Error(`Request timed out after ${effectiveTimeout}ms: ${url}`);
    }
    throw err;
  } finally {
    if (onTimeoutAbort) {
      timeoutSignal.removeEventListener('abort', onTimeoutAbort);
    }
  }
}

/**
 * Parses a URL string and returns it only if its protocol is `http:` or `https:`.
 */
export function parseHttpUrl(rawUrl: string): URL | null {
  try {
    const parsed = new URL(rawUrl.trim());
    if (parsed.protocol === 'http:' || parsed.protocol === 'https:') {
      return parsed;
    }
    return null;
  } catch {
    return null;
  }
}

/**
 * Reads an HTTP response as JSON, turning non-2xx responses and HTML error pages into clean Errors.
 */
export async function readJsonOrThrow<T>(response: Response, serviceName: string): Promise<T> {
  const bodyText = await response.text();
  if (!response.ok) {
    const snippet = bodyText.replace(/\s+/g, ' ').trim().slice(0, 120);
    const detail = snippet ? ` (${snippet})` : '';
    throw new Error(`${serviceName} request failed with HTTP ${response.status}${detail}`);
  }
  try {
    return JSON.parse(bodyText) as T;
  } catch {
    throw new Error(`${serviceName} returned a non-JSON response (expected JSON)`);
  }
}
