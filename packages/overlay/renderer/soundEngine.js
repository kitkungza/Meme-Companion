(function (root, factory) {
  if (typeof module === 'object' && module.exports) {
    module.exports = factory();
  } else {
    root.MemeSoundEngine = factory();
  }
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  'use strict';

  const VALID_PRESETS = new Set([
    'lalala',
    'pipipi',
    'honk',
    'boing',
    'bongo',
    'oiia',
    'sparkle',
    'custom',
  ]);

  const MASTER_GAIN = 0.22;

  const PRESET_PATTERNS = {
    lalala: {
      stepMs: 175,
      notes: [
        { freq: 659.25, wave: 'triangle', dur: 0.13, slide: 1.04 },
        { freq: 783.99, wave: 'triangle', dur: 0.13, slide: 1.03 },
        { freq: 880.0, wave: 'triangle', dur: 0.14, slide: 1.02 },
        { freq: 1046.5, wave: 'sine', dur: 0.16, slide: 1.05 },
        { freq: 880.0, wave: 'triangle', dur: 0.12 },
        { freq: 783.99, wave: 'triangle', dur: 0.12 },
        { freq: 1174.66, wave: 'sine', dur: 0.11, slide: 1.08 },
        { freq: 1318.51, wave: 'sine', dur: 0.15, slide: 1.06 },
      ],
    },
    pipipi: {
      stepMs: 130,
      notes: [
        { freq: 1174.66, wave: 'sine', dur: 0.08, slide: 1.24 },
        { freq: 1318.51, wave: 'sine', dur: 0.08, slide: 1.22 },
        { freq: 1567.98, wave: 'triangle', dur: 0.09, slide: 1.18 },
        { freq: 1046.5, wave: 'sine', dur: 0.08, slide: 1.26 },
        { freq: 1396.91, wave: 'triangle', dur: 0.09, slide: 1.2 },
        { freq: 1567.98, wave: 'sine', dur: 0.1, slide: 1.22 },
      ],
    },
    honk: {
      stepMs: 280,
      notes: [
        { freq: 440.0, wave: 'sawtooth', dur: 0.14, chord: 554.37, filterHz: 1450 },
        { freq: 440.0, wave: 'sawtooth', dur: 0.21, chord: 554.37, filterHz: 1550 },
        { freq: 0, wave: 'sine', dur: 0.08 },
        { freq: 493.88, wave: 'sawtooth', dur: 0.13, chord: 622.25, filterHz: 1500 },
        { freq: 440.0, wave: 'sawtooth', dur: 0.19, chord: 554.37, filterHz: 1450 },
        { freq: 0, wave: 'sine', dur: 0.08 },
      ],
    },
    boing: {
      stepMs: 230,
      notes: [
        { freq: 240.0, wave: 'sine', dur: 0.2, slide: 2.35 },
        { freq: 310.0, wave: 'triangle', dur: 0.18, slide: 1.95 },
        { freq: 270.0, wave: 'sine', dur: 0.2, slide: 2.2 },
        { freq: 360.0, wave: 'triangle', dur: 0.19, slide: 1.85 },
      ],
    },
    bongo: {
      stepMs: 145,
      notes: [
        { freq: 290.0, wave: 'sine', dur: 0.1, slide: 0.56 },
        { freq: 410.0, wave: 'sine', dur: 0.09, slide: 0.6 },
        { freq: 330.0, wave: 'sine', dur: 0.09, slide: 0.58 },
        { freq: 460.0, wave: 'sine', dur: 0.11, slide: 0.62 },
      ],
    },
    oiia: {
      stepMs: 108,
      notes: [
        { freq: 440.0, wave: 'square', dur: 0.085, filterHz: 1600 },
        { freq: 554.37, wave: 'square', dur: 0.085, filterHz: 1700 },
        { freq: 659.25, wave: 'square', dur: 0.085, filterHz: 1800 },
        { freq: 587.33, wave: 'square', dur: 0.085, filterHz: 1650 },
        { freq: 493.88, wave: 'square', dur: 0.085, filterHz: 1550 },
        { freq: 659.25, wave: 'square', dur: 0.095, filterHz: 1850 },
      ],
    },
    sparkle: {
      stepMs: 160,
      notes: [
        { freq: 1046.5, wave: 'triangle', dur: 0.15 },
        { freq: 1318.51, wave: 'triangle', dur: 0.15 },
        { freq: 1567.98, wave: 'sine', dur: 0.16 },
        { freq: 2093.0, wave: 'sine', dur: 0.18 },
        { freq: 1567.98, wave: 'triangle', dur: 0.14 },
        { freq: 1318.51, wave: 'triangle', dur: 0.14 },
      ],
    },
  };

  function normalizePreset(rawPreset) {
    if (typeof rawPreset === 'string' && VALID_PRESETS.has(rawPreset)) {
      return rawPreset;
    }
    return 'lalala';
  }

  function createSoundEngine(options) {
    const opts = options || {};
    const fetchAudioDataUrl = typeof opts.fetchAudioDataUrl === 'function' ? opts.fetchAudioDataUrl : null;

    let audioCtx = null;
    let masterGain = null;
    let timerId = null;
    let stepIndex = 0;
    let preset = normalizePreset(opts.preset);
    let muted = Boolean(opts.muted);
    let playing = false;
    let suppressed = false; // True when a built-in rig drives its own pose-synced synth.
    let customAudioPath = '';
    let customAudioEl = null;
    let audioLoadToken = 0;
    let destroyed = false;

    function ensureContext() {
      const Ctx =
        typeof window !== 'undefined' ? window.AudioContext || window.webkitAudioContext : null;
      if (!Ctx) {
        return null;
      }
      if (!audioCtx) {
        audioCtx = new Ctx();
        masterGain = audioCtx.createGain();
        masterGain.gain.value = MASTER_GAIN;
        masterGain.connect(audioCtx.destination);
      }
      if (audioCtx.state === 'suspended') {
        audioCtx.resume().catch(() => {});
      }
      return audioCtx;
    }

    function playSingleTone(spec, offsetSec) {
      if (!spec || !spec.freq || spec.freq <= 0) {
        return;
      }
      try {
        const ctx = ensureContext();
        if (!ctx || !masterGain) {
          return;
        }
        if (ctx.state === 'suspended') {
          ctx.resume().catch(() => {});
        }
        if (ctx.state !== 'running') {
          return;
        }
        const start = ctx.currentTime + (offsetSec || 0);
        const dur = spec.dur || 0.12;
        masterGain.gain.setValueAtTime(MASTER_GAIN, start);

        const destination = spec.filterHz ? ctx.createBiquadFilter() : masterGain;
        if (spec.filterHz && destination !== masterGain) {
          destination.type = 'lowpass';
          destination.frequency.setValueAtTime(spec.filterHz, start);
          destination.Q.setValueAtTime(1.6, start);
          destination.connect(masterGain);
        }

        const freqs = spec.chord ? [spec.freq, spec.chord] : [spec.freq];
        for (const f of freqs) {
          const osc = ctx.createOscillator();
          const env = ctx.createGain();
          osc.type = spec.wave || 'triangle';
          osc.frequency.setValueAtTime(f, start);
          if (spec.slide && spec.slide > 0) {
            osc.frequency.exponentialRampToValueAtTime(Math.max(80, f * spec.slide), start + dur);
          }

          const rawPeak =
            spec.wave === 'sawtooth' || spec.wave === 'square' ? 0.34 : 0.72;
          const peak = freqs.length > 1 ? rawPeak * 0.6 : rawPeak;
          env.gain.setValueAtTime(0.001, start);
          env.gain.exponentialRampToValueAtTime(peak, start + 0.012);
          env.gain.exponentialRampToValueAtTime(0.001, start + dur);

          osc.connect(env);
          env.connect(destination);
          osc.start(start);
          osc.stop(start + dur + 0.025);
        }
      } catch {
        // Ignore audio scheduling errors in restricted environments.
      }
    }

    function stopSynthLoop() {
      if (timerId !== null) {
        clearInterval(timerId);
        timerId = null;
      }
    }

    function stopCustomAudio() {
      if (!customAudioEl) {
        return;
      }
      try {
        customAudioEl.pause();
        customAudioEl.currentTime = 0;
      } catch {
        // Ignore media seek errors.
      }
    }

    function shouldUseCustomAudio() {
      return Boolean(customAudioEl && preset === 'custom');
    }

    function syncPlayback() {
      if (destroyed) {
        return;
      }
      const active = playing && !muted && !suppressed;
      if (!active) {
        stopSynthLoop();
        stopCustomAudio();
        if (masterGain && audioCtx && audioCtx.state === 'running') {
          try {
            masterGain.gain.setValueAtTime(0, audioCtx.currentTime);
          } catch {
            // Ignore audio gain ramp error.
          }
        }
        return;
      }

      if (shouldUseCustomAudio()) {
        stopSynthLoop();
        customAudioEl.play().catch(() => {});
        return;
      }

      stopCustomAudio();
      const pattern = PRESET_PATTERNS[preset] || PRESET_PATTERNS.lalala;
      if (timerId !== null) {
        return;
      }
      const tick = () => {
        if (destroyed || !playing || muted || suppressed || shouldUseCustomAudio()) {
          stopSynthLoop();
          return;
        }
        const curPattern = PRESET_PATTERNS[preset] || PRESET_PATTERNS.lalala;
        const note = curPattern.notes[stepIndex % curPattern.notes.length];
        stepIndex += 1;
        playSingleTone(note, 0);
      };
      tick();
      timerId = setInterval(tick, pattern.stepMs);
    }

    function loadCustomAudio(nextPath) {
      const normalized = typeof nextPath === 'string' ? nextPath.trim() : '';
      if (normalized === customAudioPath) {
        return;
      }
      customAudioPath = normalized;
      audioLoadToken += 1;
      const myToken = audioLoadToken;

      if (customAudioEl) {
        stopCustomAudio();
        customAudioEl.removeAttribute('src');
        if (typeof customAudioEl.load === 'function') {
          customAudioEl.load();
        }
        customAudioEl = null;
      }

      if (!normalized || !fetchAudioDataUrl) {
        syncPlayback();
        return;
      }

      fetchAudioDataUrl(normalized)
        .then((res) => {
          if (destroyed || myToken !== audioLoadToken || !res || !res.ok || !res.dataUrl) {
            return;
          }
          const el = new Audio(res.dataUrl);
          el.loop = true;
          el.volume = 0.65;
          customAudioEl = el;
          syncPlayback();
        })
        .catch(() => {
          // Keep synth fallback active if audio file cannot be loaded.
        });
    }

    function playClickBurst() {
      if (destroyed || muted) {
        return;
      }
      if (shouldUseCustomAudio()) {
        try {
          customAudioEl.currentTime = 0;
          customAudioEl.play().catch(() => {});
        } catch {
          // Ignore media error.
        }
        return;
      }

      const key = preset === 'custom' ? 'lalala' : preset;
      if (key === 'honk') {
        playSingleTone({ freq: 440, chord: 554.37, wave: 'sawtooth', dur: 0.12, filterHz: 1500 }, 0);
        playSingleTone({ freq: 440, chord: 554.37, wave: 'sawtooth', dur: 0.16, filterHz: 1550 }, 0.15);
        return;
      }
      if (key === 'boing') {
        playSingleTone({ freq: 220, wave: 'sine', dur: 0.22, slide: 2.6 }, 0);
        return;
      }
      if (key === 'bongo') {
        playSingleTone({ freq: 310, wave: 'sine', dur: 0.08, slide: 0.56 }, 0);
        playSingleTone({ freq: 450, wave: 'sine', dur: 0.09, slide: 0.6 }, 0.09);
        return;
      }
      if (key === 'pipipi') {
        playSingleTone({ freq: 1200, wave: 'sine', dur: 0.075, slide: 1.25 }, 0);
        playSingleTone({ freq: 1480, wave: 'sine', dur: 0.085, slide: 1.25 }, 0.09);
        return;
      }
      if (key === 'oiia') {
        playSingleTone({ freq: 493.88, wave: 'square', dur: 0.07, filterHz: 1700 }, 0);
        playSingleTone({ freq: 659.25, wave: 'square', dur: 0.08, filterHz: 1850 }, 0.08);
        playSingleTone({ freq: 880.0, wave: 'square', dur: 0.09, filterHz: 1900 }, 0.16);
        return;
      }
      if (key === 'sparkle') {
        playSingleTone({ freq: 1046.5, wave: 'triangle', dur: 0.1 }, 0);
        playSingleTone({ freq: 1318.51, wave: 'triangle', dur: 0.1 }, 0.07);
        playSingleTone({ freq: 1567.98, wave: 'sine', dur: 0.14 }, 0.14);
        return;
      }
      // Default cheerful 'lalala' click pop
      playSingleTone({ freq: 783.99, wave: 'triangle', dur: 0.09, slide: 1.06 }, 0);
      playSingleTone({ freq: 1046.5, wave: 'sine', dur: 0.11, slide: 1.08 }, 0.09);
      playSingleTone({ freq: 1318.51, wave: 'sine', dur: 0.14, slide: 1.06 }, 0.18);
    }

    return {
      setPlaying(nextPlaying) {
        const boolPlaying = Boolean(nextPlaying);
        if (playing === boolPlaying) {
          return;
        }
        playing = boolPlaying;
        syncPlayback();
      },
      setMuted(nextMuted) {
        const boolMuted = Boolean(nextMuted);
        if (muted === boolMuted) {
          return;
        }
        muted = boolMuted;
        syncPlayback();
      },
      setPreset(nextPreset) {
        const normalized = normalizePreset(nextPreset);
        if (normalized === preset) {
          return;
        }
        preset = normalized;
        stepIndex = 0;
        stopSynthLoop();
        syncPlayback();
      },
      setSuppressed(nextSuppressed) {
        const boolSup = Boolean(nextSuppressed);
        if (suppressed === boolSup) {
          return;
        }
        suppressed = boolSup;
        syncPlayback();
      },
      setCustomAudioPath(nextPath) {
        loadCustomAudio(nextPath);
      },
      playClickBurst,
      getPreset() {
        return preset;
      },
      destroy() {
        destroyed = true;
        stopSynthLoop();
        if (customAudioEl) {
          stopCustomAudio();
          customAudioEl.removeAttribute('src');
          customAudioEl = null;
        }
        if (audioCtx) {
          const ctxToClose = audioCtx;
          audioCtx = null;
          masterGain = null;
          ctxToClose.close().catch(() => {});
        }
      },
    };
  }

  return {
    VALID_PRESETS,
    PRESET_PATTERNS,
    normalizePreset,
    createSoundEngine,
  };
});
