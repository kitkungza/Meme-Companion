(function (root, factory) {
  if (typeof module === 'object' && module.exports) {
    module.exports = factory();
  } else {
    root.MemeRigs = factory();
  }
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  'use strict';

  const SVG_NS = 'http://www.w3.org/2000/svg';

  const AEMEATH_POSES = [
    { id: 'bell', label: 'Bell', caption: 'lalalalalalalalala' },
    { id: 'red-button', label: 'Red Button Slam', caption: '飞飞飞飞飞飞飞飞' },
    { id: 'lightsticks', label: 'Dual Lightsticks', caption: '啦啦啦啦啦啦啦啦啦' },
    { id: 'megaphone', label: 'Megaphone', caption: '啦啦啦啦啦啦啦啦啦' },
    { id: 'headpat', label: 'Headpat', caption: 'lalalalalalalalala' },
    { id: 'cat-glasses', label: 'Cat-Ears & Glasses', caption: '啦啦啦啦~' },
  ];

  const EXTRA_RIG_META = {
    'bongo-cat': { caption: 'BONGO BONGO!' },
    'oiia-cat': { caption: 'O-I-I-A-I' },
    'doro-chibi': { caption: 'DORO DORO~' },
  };

  function resolvePoseIndex(poseIdOrIndex) {
    if (typeof poseIdOrIndex === 'string') {
      const idx = AEMEATH_POSES.findIndex((p) => p.id === poseIdOrIndex);
      return idx >= 0 ? idx : 0;
    }
    if (typeof poseIdOrIndex === 'number' && Number.isFinite(poseIdOrIndex)) {
      const len = AEMEATH_POSES.length;
      return ((Math.floor(poseIdOrIndex) % len) + len) % len;
    }
    return 0;
  }

  function createSynthController() {
    let audioCtx = null;
    let masterGain = null;
    let timerId = null;
    let stepIndex = 0;
    let activeKey = 'bell';
    let enabled = false;

    const MOTIFS = {
      bell: { wave: 'triangle', stepMs: 220, notes: [1046.5, 1318.5, 1568.0, 1318.5, 1174.7, 1568.0] },
      'red-button': { wave: 'square', stepMs: 180, notes: [392.0, 523.25, 392.0, 659.25] },
      lightsticks: { wave: 'triangle', stepMs: 200, notes: [659.25, 783.99, 880.0, 1046.5, 880.0, 783.99] },
      megaphone: { wave: 'sawtooth', stepMs: 210, notes: [523.25, 659.25, 783.99, 1046.5] },
      headpat: { wave: 'sine', stepMs: 300, notes: [880.0, 783.99, 659.25, 783.99] },
      'cat-glasses': { wave: 'triangle', stepMs: 240, notes: [659.25, 987.77, 880.0, 1174.7] },
      'bongo-cat': { wave: 'sine', stepMs: 150, notes: [261.63, 392.0, 329.63, 392.0] },
      'oiia-cat': { wave: 'square', stepMs: 115, notes: [440.0, 554.37, 659.25, 587.33, 493.88, 659.25] },
      'doro-chibi': { wave: 'triangle', stepMs: 190, notes: [698.46, 880.0, 1046.5, 1174.66] },
    };

    function ensureContext() {
      const Ctx =
        typeof window !== 'undefined' ? window.AudioContext || window.webkitAudioContext : null;
      if (!Ctx) {
        return null;
      }
      if (!audioCtx) {
        audioCtx = new Ctx();
        masterGain = audioCtx.createGain();
        masterGain.gain.value = 0.055;
        masterGain.connect(audioCtx.destination);
      }
      if (audioCtx.state === 'suspended') {
        audioCtx.resume().catch(() => {});
      }
      return audioCtx;
    }

    function playNote(freq, wave, durationSec) {
      if (!enabled) {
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
        const now = ctx.currentTime;
        masterGain.gain.setValueAtTime(0.055, now);
        const osc = ctx.createOscillator();
        const env = ctx.createGain();

        osc.type = wave;
        osc.frequency.setValueAtTime(freq, now);
        if (activeKey === 'bongo-cat') {
          osc.frequency.exponentialRampToValueAtTime(Math.max(110, freq * 0.62), now + durationSec);
        } else if (activeKey === 'cat-glasses') {
          osc.frequency.exponentialRampToValueAtTime(freq * 1.15, now + durationSec);
        }

        const peak = wave === 'sawtooth' || wave === 'square' ? 0.35 : 0.7;
        env.gain.setValueAtTime(0.001, now);
        env.gain.exponentialRampToValueAtTime(peak, now + 0.015);
        env.gain.exponentialRampToValueAtTime(0.001, now + durationSec);

        osc.connect(env);
        env.connect(masterGain);
        osc.start(now);
        osc.stop(now + durationSec + 0.02);
      } catch {
        // Ignore browser autoplay restrictions when unhovered or before gesture.
      }
    }

    function tick() {
      if (!enabled) {
        return;
      }
      const motif = MOTIFS[activeKey] || MOTIFS.bell;
      const freq = motif.notes[stepIndex % motif.notes.length];
      stepIndex += 1;
      playNote(freq, motif.wave, Math.min(0.18, (motif.stepMs / 1000) * 0.85));
    }

    function stopLoop() {
      if (timerId !== null) {
        clearInterval(timerId);
        timerId = null;
      }
    }

    function startLoop() {
      stopLoop();
      if (!enabled) {
        return;
      }
      if (masterGain && audioCtx && audioCtx.state === 'running') {
        masterGain.gain.setValueAtTime(0.055, audioCtx.currentTime);
      }
      const motif = MOTIFS[activeKey] || MOTIFS.bell;
      tick();
      timerId = setInterval(tick, motif.stepMs);
    }

    function setState(nextEnabled, key) {
      const keyChanged = key && key !== activeKey;
      if (key) {
        activeKey = key;
      }
      if (!nextEnabled) {
        enabled = false;
        stopLoop();
        if (masterGain && audioCtx) {
          try {
            masterGain.gain.setValueAtTime(0, audioCtx.currentTime);
          } catch {
            // Ignore closed context.
          }
        }
        return;
      }

      const wasEnabled = enabled;
      enabled = true;
      if (!wasEnabled || keyChanged) {
        stepIndex = 0;
        startLoop();
      }
    }

    function destroy() {
      enabled = false;
      stopLoop();
      if (audioCtx) {
        try {
          audioCtx.close().catch(() => {});
        } catch {
          // Ignore close error.
        }
        audioCtx = null;
        masterGain = null;
      }
    }

    return {
      setState,
      destroy,
    };
  }

  function createSvgRoot() {
    const svg = document.createElementNS(SVG_NS, 'svg');
    svg.setAttribute('viewBox', '0 0 200 200');
    svg.setAttribute('class', 'meme-rig-svg');
    svg.setAttribute('aria-hidden', 'true');
    return svg;
  }

  function setTransform(el, tx, ty, rotDeg, sx, sy, cx, cy) {
    if (!el) {
      return;
    }
    const parts = [];
    if (tx || ty) {
      parts.push(`translate(${tx.toFixed(2)} ${ty.toFixed(2)})`);
    }
    if (rotDeg) {
      if (cx !== undefined && cy !== undefined) {
        parts.push(`rotate(${rotDeg.toFixed(2)} ${cx} ${cy})`);
      } else {
        parts.push(`rotate(${rotDeg.toFixed(2)})`);
      }
    }
    if ((sx !== undefined && sx !== 1) || (sy !== undefined && sy !== 1)) {
      const safeSx = sx === undefined ? 1 : sx;
      const safeSy = sy === undefined ? 1 : sy;
      if (cx !== undefined && cy !== undefined) {
        parts.push(`translate(${cx} ${cy}) scale(${safeSx.toFixed(3)} ${safeSy.toFixed(3)}) translate(${-cx} ${-cy})`);
      } else {
        parts.push(`scale(${safeSx.toFixed(3)} ${safeSy.toFixed(3)})`);
      }
    }
    if (parts.length > 0) {
      el.setAttribute('transform', parts.join(' '));
    } else {
      el.removeAttribute('transform');
    }
  }

  function buildAemeathSvg(svg) {
    svg.innerHTML = `
      <defs>
        <linearGradient id="ae-hair-grad" x1="0" y1="0" x2="0" y2="1">
          <stop offset="0%" stop-color="#ffe6ef"/>
          <stop offset="55%" stop-color="#fac8da"/>
          <stop offset="100%" stop-color="#eda4be"/>
        </linearGradient>
        <linearGradient id="ae-halo-grad" x1="0" y1="0" x2="1" y2="1">
          <stop offset="0%" stop-color="#e3f9ff"/>
          <stop offset="100%" stop-color="#87dcff"/>
        </linearGradient>
        <linearGradient id="ae-stick-purple" x1="0" y1="0" x2="0" y2="1">
          <stop offset="0%" stop-color="#f2b8ff"/>
          <stop offset="50%" stop-color="#ca4dff"/>
          <stop offset="100%" stop-color="#8a1ed6"/>
        </linearGradient>
        <linearGradient id="ae-stick-pink" x1="0" y1="0" x2="0" y2="1">
          <stop offset="0%" stop-color="#ffb8cc"/>
          <stop offset="50%" stop-color="#ff4575"/>
          <stop offset="100%" stop-color="#d81b4c"/>
        </linearGradient>
        <linearGradient id="ae-bell-grad" x1="0" y1="0" x2="1" y2="1">
          <stop offset="0%" stop-color="#fff4a8"/>
          <stop offset="55%" stop-color="#ffd046"/>
          <stop offset="100%" stop-color="#df9516"/>
        </linearGradient>
        <radialGradient id="ae-btn-grad" cx="38%" cy="32%" r="65%">
          <stop offset="0%" stop-color="#ff8c9e"/>
          <stop offset="45%" stop-color="#f72542"/>
          <stop offset="100%" stop-color="#9e0b22"/>
        </radialGradient>
        <filter id="ae-cyan-glow" x="-30%" y="-30%" width="160%" height="160%">
          <feGaussianBlur stdDeviation="3" result="blur"/>
          <feMerge>
            <feMergeNode in="blur"/>
            <feMergeNode in="SourceGraphic"/>
          </feMerge>
        </filter>
        <filter id="ae-stick-glow" x="-40%" y="-40%" width="180%" height="180%">
          <feGaussianBlur stdDeviation="3.6" result="blur"/>
          <feMerge>
            <feMergeNode in="blur"/>
            <feMergeNode in="SourceGraphic"/>
          </feMerge>
        </filter>
      </defs>

      <g class="ae-halo" filter="url(#ae-cyan-glow)">
        <!-- Left holographic broken halo with sharp cyber notch -->
        <path d="M 42 94 C 31 74, 34 45, 51 30 L 45 19 L 61 29 C 68 20, 79 14, 91 12 L 89 19 C 76 22, 65 30, 56 42 L 60 36 L 49 38 C 41 53, 41 74, 48 91 Z"
          fill="url(#ae-halo-grad)" stroke="#55b5ea" stroke-width="2.2" stroke-linejoin="round"/>
        <!-- Top tiny floating diamond shard -->
        <polygon points="100,9 105,15 100,20 95,15" fill="#d9f7ff" stroke="#55b5ea" stroke-width="1.6"/>
        <!-- Right holographic wing-arc halo -->
        <path d="M 114 12 C 143 16, 169 44, 166 80 C 165 89, 162 96, 158 100 L 151 94 C 155 83, 155 62, 145 45 C 136 30, 123 22, 111 19 Z"
          fill="url(#ae-halo-grad)" stroke="#55b5ea" stroke-width="2.2" stroke-linejoin="round"/>
      </g>

      <g class="ae-character">
        <!-- Back hair flowing behind shoulders -->
        <path d="M 46 88 C 36 125, 42 156, 56 172 L 144 172 C 158 156, 164 125, 154 88 Z"
          fill="#efa9c2" stroke="#d56d8e" stroke-width="2.6" stroke-linejoin="round"/>

        <!-- Cute shoulders & white/gold/black collar -->
        <g class="ae-torso">
          <path d="M 62 174 C 63 154, 76 146, 100 146 C 124 146, 137 154, 138 174 Z"
            fill="#ffffff" stroke="#8f7eb5" stroke-width="2.4" stroke-linejoin="round"/>
          <!-- Shoulder puff frills -->
          <path d="M 55 170 C 56 158, 65 153, 73 158 C 70 165, 67 171, 66 176 Z"
            fill="#f7f4ff" stroke="#8f7eb5" stroke-width="2"/>
          <path d="M 145 170 C 144 158, 135 153, 127 158 C 130 165, 133 171, 134 176 Z"
            fill="#f7f4ff" stroke="#8f7eb5" stroke-width="2"/>
          <!-- Dark inner collar V -->
          <polygon points="84,146 116,146 100,165" fill="#2b2135" stroke="#2b2135" stroke-width="1"/>
          <!-- White & gold collar flaps -->
          <path d="M 79 147 L 95 162 L 82 167 L 72 153 Z" fill="#ffffff" stroke="#e9ba4a" stroke-width="2.2" stroke-linejoin="round"/>
          <path d="M 121 147 L 105 162 L 118 167 L 128 153 Z" fill="#ffffff" stroke="#e9ba4a" stroke-width="2.2" stroke-linejoin="round"/>
          <!-- Light-blue chest gem -->
          <polygon points="100,157 106,164 100,173 94,164" fill="#82e7ff" stroke="#4598cc" stroke-width="1.8" stroke-linejoin="round"/>
          <circle cx="99" cy="162" r="1.4" fill="#ffffff"/>
        </g>

        <!-- Head group (squishes during headpat & bounces during cheers!) -->
        <g class="ae-head">
          <!-- Cat ears (cat-glasses pose) -->
          <g class="ae-cat-ears" style="display:none;">
            <path d="M 50 64 L 44 26 L 76 47 Z" fill="#fbc9da" stroke="#d56d8e" stroke-width="2.6" stroke-linejoin="round"/>
            <path d="M 53 58 L 50 36 L 69 48 Z" fill="#f38cab"/>
            <path d="M 150 64 L 156 26 L 124 47 Z" fill="#fbc9da" stroke="#d56d8e" stroke-width="2.6" stroke-linejoin="round"/>
            <path d="M 147 58 L 150 36 L 131 48 Z" fill="#f38cab"/>
          </g>

          <!-- Face base -->
          <path d="M 55 88 C 53 125, 70 150, 100 150 C 130 150, 147 125, 145 88 C 143 57, 125 44, 100 44 C 75 44, 57 57, 55 88 Z"
            fill="#fff3f2" stroke="#e67391" stroke-width="2.6"/>

          <!-- Rosy cheek blushes -->
          <ellipse class="ae-blush-l" cx="68" cy="119" rx="9" ry="4.8" fill="#ffa8bf" opacity="0.65"/>
          <ellipse class="ae-blush-r" cx="132" cy="119" rx="9" ry="4.8" fill="#ffa8bf" opacity="0.65"/>

          <!-- Eyes Variant 1: Starry anime eyes -->
          <g class="ae-eyes-starry">
            <g class="ae-eye-l">
              <ellipse cx="78" cy="107" rx="9.5" ry="12" fill="#8b463d"/>
              <path d="M 69 109 A 9 9 0 0 0 87 109 A 9 6 0 0 1 69 109 Z" fill="#f2bc50"/>
              <ellipse cx="78" cy="106" rx="5.2" ry="6.2" fill="#431c1e"/>
              <path d="M 67 102 Q 78 91 89 102" fill="none" stroke="#471d22" stroke-width="3.6" stroke-linecap="round"/>
              <circle cx="74" cy="101" r="3.4" fill="#ffffff"/>
              <circle cx="82" cy="112" r="1.9" fill="#ffffff"/>
              <polygon points="78,108 79.4,111 82.4,111.5 79.4,112 78,115 76.6,112 73.6,111.5 76.6,111" fill="#fff294"/>
            </g>
            <g class="ae-eye-r">
              <ellipse cx="122" cy="107" rx="9.5" ry="12" fill="#8b463d"/>
              <path d="M 113 109 A 9 9 0 0 0 131 109 A 9 6 0 0 1 113 109 Z" fill="#f2bc50"/>
              <ellipse cx="122" cy="106" rx="5.2" ry="6.2" fill="#431c1e"/>
              <path d="M 111 102 Q 122 91 133 102" fill="none" stroke="#471d22" stroke-width="3.6" stroke-linecap="round"/>
              <circle cx="118" cy="101" r="3.4" fill="#ffffff"/>
              <circle cx="126" cy="112" r="1.9" fill="#ffffff"/>
              <polygon points="122,108 123.4,111 126.4,111.5 123.4,112 122,115 120.6,112 117.6,111.5 120.6,111" fill="#fff294"/>
            </g>
          </g>

          <!-- Eyes Variant 2: Happy > < chevron eyes (lightsticks) -->
          <g class="ae-eyes-chevron" style="display:none;">
            <path d="M 64 96 L 86 108 L 64 120" fill="none" stroke="#4d2126" stroke-width="6.4" stroke-linecap="round" stroke-linejoin="round"/>
            <path d="M 136 96 L 114 108 L 136 120" fill="none" stroke="#4d2126" stroke-width="6.4" stroke-linecap="round" stroke-linejoin="round"/>
          </g>

          <!-- Eyes Variant 3: Blissful closed eyes (headpat & calm blink) -->
          <g class="ae-eyes-closed" style="display:none;">
            <path d="M 67 110 Q 78 99 89 110" fill="none" stroke="#5b2830" stroke-width="3.8" stroke-linecap="round"/>
            <path d="M 111 110 Q 122 99 133 110" fill="none" stroke="#5b2830" stroke-width="3.8" stroke-linecap="round"/>
          </g>

          <!-- Mouth variants -->
          <path class="ae-mouth-idle" d="M 95 127 Q 100 132 105 127" fill="none" stroke="#d9647f" stroke-width="2.4" stroke-linecap="round"/>
          <g class="ae-mouth-open" style="display:none;">
            <path d="M 91 124 Q 100 123 109 124 Q 109 139 100 139 Q 91 139 91 124 Z" fill="#f1788e"/>
            <path d="M 95 134 Q 100 130 105 134 Q 103 138 100 138 Q 97 138 95 134 Z" fill="#ffb1c2"/>
          </g>
          <path class="ae-mouth-cozy" d="M 91 127 Q 95.5 133 100 127 Q 104.5 133 109 127" fill="none" stroke="#d15f7c" stroke-width="2.4" stroke-linecap="round" style="display:none;"/>

          <!-- Red-framed glasses (cat-glasses pose) -->
          <g class="ae-glasses" style="display:none;">
            <ellipse cx="77" cy="108" rx="16.5" ry="12.5" fill="rgba(220,248,255,0.22)" stroke="#e52d43" stroke-width="3.4"/>
            <ellipse cx="123" cy="108" rx="16.5" ry="12.5" fill="rgba(220,248,255,0.22)" stroke="#e52d43" stroke-width="3.4"/>
            <path d="M 93.5 107 Q 100 104 106.5 107" fill="none" stroke="#e52d43" stroke-width="3.2" stroke-linecap="round"/>
            <line x1="56" y1="104" x2="61" y2="106" stroke="#e52d43" stroke-width="3" stroke-linecap="round"/>
            <line x1="144" y1="104" x2="139" y2="106" stroke="#e52d43" stroke-width="3" stroke-linecap="round"/>
            <line x1="68" y1="102" x2="74" y2="112" stroke="#ffffff" stroke-width="2" stroke-linecap="round" opacity="0.75"/>
            <line x1="114" y1="102" x2="120" y2="112" stroke="#ffffff" stroke-width="2" stroke-linecap="round" opacity="0.75"/>
          </g>

          <!-- Front hair crown, parted bangs & side locks -->
          <g class="ae-hair-front">
            <!-- Outer crown + cheek-hugging side locks -->
            <path d="M 48 134 C 37 104, 42 58, 65 41 C 74 34, 88 33, 98 40 C 106 32, 123 32, 134 40 C 158 56, 162 104, 152 134 C 148 122, 146 106, 143 92 C 139 74, 129 63, 120 60 C 117 71, 113 85, 108 93 C 107 79, 104 68, 100 61 C 95 72, 91 86, 86 96 C 83 83, 81 71, 79 62 C 74 75, 69 89, 64 96 C 62 84, 60 75, 59 69 C 54 88, 53 114, 48 134 Z"
              fill="url(#ae-hair-grad)" stroke="#d56d8e" stroke-width="2.6" stroke-linejoin="round"/>
            <!-- Parted brow shading -->
            <path d="M 74 52 Q 87 43 98 51 Q 87 56 74 52 Z" fill="#df93ad" opacity="0.75"/>
            <path d="M 126 52 Q 113 43 102 51 Q 113 56 126 52 Z" fill="#df93ad" opacity="0.75"/>
            <!-- Soft white hair shine highlights -->
            <ellipse cx="69" cy="65" rx="7" ry="4" transform="rotate(-22 69 65)" fill="#ffffff" opacity="0.82"/>
            <ellipse cx="131" cy="66" rx="7" ry="4" transform="rotate(20 131 66)" fill="#ffffff" opacity="0.82"/>
            <path d="M 77 77 Q 84 72 90 78" fill="none" stroke="#ffffff" stroke-width="2.4" stroke-linecap="round" opacity="0.8"/>

            <!-- Curved ahoge -->
            <path d="M 97 40 C 80 18, 108 10, 117 24 C 107 19, 97 25, 102 41 Z"
              fill="#fcd0df" stroke="#d56d8e" stroke-width="2.4" stroke-linejoin="round"/>
          </g>

          <!-- White wing/ribbon hairclip with yellow 4-point star on viewer's right -->
          <g class="ae-hairclip">
            <path d="M 143 85 L 136 99 L 144 97 L 149 87 Z" fill="#b495fa" stroke="#7d6ab3" stroke-width="1.6" stroke-linejoin="round"/>
            <path d="M 134 83 C 142 75, 155 72, 165 68 C 161 78, 157 86, 146 90 C 140 91, 134 88, 134 83 Z"
              fill="#ffffff" stroke="#8071b0" stroke-width="2" stroke-linejoin="round"/>
            <polygon points="150,73 152,78 157,80 152,82 150,87 148,82 143,80 148,78"
              fill="#ffe14d" stroke="#d99a00" stroke-width="1.2" stroke-linejoin="round"/>
          </g>
        </g>

        <!-- Pose 0: Handbell -->
        <g class="ae-prop-bell" style="display:none;">
          <g class="ae-bell-arm">
            <!-- Bell handle + gold bell -->
            <rect x="134" y="138" width="7" height="17" rx="3.5" fill="#7d4a35" stroke="#4f2b1e" stroke-width="1.8"/>
            <path d="M 126 138 C 126 121, 149 121, 149 138 L 154 143 L 121 143 Z"
              fill="url(#ae-bell-grad)" stroke="#b3710e" stroke-width="2" stroke-linejoin="round"/>
            <circle cx="137.5" cy="144.5" r="3" fill="#b3710e"/>
            <!-- Cute paw gripping handle -->
            <circle cx="137" cy="153" r="10.5" fill="#fff5f6" stroke="#ea708d" stroke-width="2.4"/>
          </g>
          <g class="ae-bell-notes">
            <path d="M 115 118 Q 112 126 115 134" fill="none" stroke="#ffd84d" stroke-width="2.4" stroke-linecap="round"/>
            <path d="M 160 116 Q 164 125 160 134" fill="none" stroke="#ffd84d" stroke-width="2.4" stroke-linecap="round"/>
            <text x="155" y="108" font-size="16" font-weight="bold" fill="#ff75a0">♪</text>
            <text x="26" y="122" font-size="15" font-weight="bold" fill="#63d2ff">♫</text>
          </g>
        </g>

        <!-- Pose 1: Red Button Slam -->
        <g class="ae-prop-button" style="display:none;">
          <!-- Silver base & red dome -->
          <rect x="76" y="166" width="54" height="14" rx="5" fill="#5b6478" stroke="#313746" stroke-width="2.2"/>
          <g class="ae-red-dome">
            <path d="M 83 166 C 83 145, 123 145, 123 166 Z" fill="url(#ae-btn-grad)" stroke="#8c0b1e" stroke-width="2.2"/>
            <ellipse cx="96" cy="155" rx="6" ry="3" transform="rotate(-20 96 155)" fill="#ffffff" opacity="0.65"/>
          </g>
          <!-- Slamming paw -->
          <g class="ae-slam-paw">
            <circle cx="104" cy="136" r="13" fill="#fff5f6" stroke="#ea708d" stroke-width="2.5"/>
            <line x1="99" y1="133" x2="99" y2="140" stroke="#ea708d" stroke-width="2" stroke-linecap="round"/>
            <line x1="104" y1="132" x2="104" y2="140" stroke="#ea708d" stroke-width="2" stroke-linecap="round"/>
            <line x1="109" y1="133" x2="109" y2="140" stroke="#ea708d" stroke-width="2" stroke-linecap="round"/>
          </g>
          <!-- Impact burst -->
          <g class="ae-impact-burst">
            <polygon points="68,154 74,158 66,162 75,164 71,170 79,165" fill="#ffe14a" stroke="#ff6b4a" stroke-width="1.3"/>
            <polygon points="138,153 131,158 140,162 130,165 136,170 126,165" fill="#ffe14a" stroke="#ff6b4a" stroke-width="1.3"/>
          </g>
        </g>

        <!-- Pose 2: Dual Lightsticks (Purple Left + Pink-Red Right) -->
        <g class="ae-prop-lightsticks" style="display:none;">
          <g class="ae-stick-l" filter="url(#ae-stick-glow)">
            <g transform="rotate(-14 54 154)">
              <rect x="44" y="102" width="14" height="44" rx="7" fill="url(#ae-stick-purple)" stroke="#5c148f" stroke-width="2"/>
              <rect x="48" y="107" width="4" height="33" rx="2" fill="#f7d6ff" opacity="0.75"/>
              <rect x="43" y="143" width="16" height="6" rx="3" fill="#322d3a"/>
              <rect x="46" y="149" width="10" height="17" rx="4" fill="#231f29"/>
            </g>
            <circle cx="57" cy="158" r="11.5" fill="#fff5f6" stroke="#ea708d" stroke-width="2.6"/>
            <line x1="59" y1="154" x2="64" y2="154" stroke="#ea708d" stroke-width="2" stroke-linecap="round"/>
            <line x1="59" y1="159" x2="64" y2="159" stroke="#ea708d" stroke-width="2" stroke-linecap="round"/>
          </g>
          <g class="ae-stick-r" filter="url(#ae-stick-glow)">
            <g transform="rotate(14 146 154)">
              <rect x="142" y="102" width="14" height="44" rx="7" fill="url(#ae-stick-pink)" stroke="#9e1439" stroke-width="2"/>
              <rect x="146" y="107" width="4" height="33" rx="2" fill="#ffd6e1" opacity="0.75"/>
              <rect x="141" y="143" width="16" height="6" rx="3" fill="#322d3a"/>
              <rect x="144" y="149" width="10" height="17" rx="4" fill="#231f29"/>
            </g>
            <circle cx="143" cy="158" r="11.5" fill="#fff5f6" stroke="#ea708d" stroke-width="2.6"/>
            <line x1="136" y1="154" x2="141" y2="154" stroke="#ea708d" stroke-width="2" stroke-linecap="round"/>
            <line x1="136" y1="159" x2="141" y2="159" stroke="#ea708d" stroke-width="2" stroke-linecap="round"/>
          </g>
        </g>

        <!-- Pose 3: Megaphone -->
        <g class="ae-prop-megaphone" style="display:none;">
          <g class="ae-megaphone-body">
            <!-- Handle -->
            <rect x="122" y="146" width="8" height="18" rx="3" transform="rotate(-12 126 154)" fill="#3b4252" stroke="#222630" stroke-width="1.8"/>
            <!-- Megaphone cone -->
            <polygon points="111,134 154,119 154,155 111,144" fill="#e6ecf2" stroke="#5c667a" stroke-width="2.2" stroke-linejoin="round"/>
            <rect x="107" y="133" width="8" height="12" rx="3" fill="#e63946" stroke="#8f1822" stroke-width="1.8"/>
            <ellipse cx="154" cy="137" rx="5" ry="18" fill="#ff5a67" stroke="#b31b27" stroke-width="2.2"/>
            <ellipse cx="154" cy="137" rx="2.5" ry="11" fill="#82101a"/>
            <!-- Cute paw holding megaphone -->
            <circle cx="122" cy="156" r="10.5" fill="#fff5f6" stroke="#ea708d" stroke-width="2.4"/>
          </g>
          <g class="ae-sound-waves">
            <path d="M 164 126 Q 172 137 164 148" fill="none" stroke="#ff5e8e" stroke-width="3" stroke-linecap="round"/>
            <path d="M 173 118 Q 185 137 173 156" fill="none" stroke="#63d2ff" stroke-width="3" stroke-linecap="round"/>
            <path d="M 182 110 Q 197 137 182 164" fill="none" stroke="#ffe14a" stroke-width="2.6" stroke-linecap="round"/>
          </g>
        </g>

        <!-- Pose 4: Headpat hand & hearts -->
        <g class="ae-prop-headpat" style="display:none;">
          <g class="ae-pat-hand">
            <path d="M 76 28 C 76 16, 86 12, 92 18 C 96 10, 107 11, 109 19 C 114 13, 123 16, 122 26 C 127 25, 131 32, 125 38 C 118 44, 83 45, 76 38 C 71 34, 72 28, 76 28 Z"
              fill="#ffffff" stroke="#7f719c" stroke-width="2.4" stroke-linejoin="round"/>
          </g>
          <g class="ae-hearts">
            <path class="ae-heart-1" d="M 42 74 C 42 68, 50 68, 50 74 C 50 68, 58 68, 58 74 C 58 82, 50 87, 50 87 C 50 87, 42 82, 42 74 Z" fill="#ff4d6d"/>
            <path class="ae-heart-2" d="M 146 66 C 146 61, 152 61, 152 66 C 152 61, 158 61, 158 66 C 158 72, 152 76, 152 76 C 152 76, 146 72, 146 66 Z" fill="#ff708d"/>
            <path class="ae-heart-3" d="M 55 46 C 55 42, 60 42, 60 46 C 60 42, 65 42, 65 46 C 65 51, 60 54, 60 54 C 60 54, 55 51, 55 46 Z" fill="#ff3b60"/>
          </g>
        </g>

        <!-- Pose 5: Cat-Ears & Glasses waving yellow paw -->
        <g class="ae-prop-catpaw" style="display:none;">
          <g class="ae-yellow-paw">
            <path d="M 134 166 C 128 150, 134 132, 146 130 C 158 128, 168 140, 162 158 C 159 166, 142 172, 134 166 Z"
              fill="#ffda47" stroke="#d48c11" stroke-width="2.4" stroke-linejoin="round"/>
            <circle cx="141" cy="139" r="3" fill="#ff94ae"/>
            <circle cx="148" cy="136" r="3" fill="#ff94ae"/>
            <circle cx="155" cy="139" r="3" fill="#ff94ae"/>
            <ellipse cx="148" cy="150" rx="6.5" ry="5" fill="#ff94ae"/>
          </g>
          <g class="ae-cat-sparkles">
            <polygon points="35,70 37,76 43,78 37,80 35,86 33,80 27,78 33,76" fill="#ffe14a"/>
            <polygon points="168,112 170,117 175,119 170,121 168,126 166,121 161,119 166,117" fill="#63d2ff"/>
          </g>
        </g>
      </g>
    `;

    return {
      halo: svg.querySelector('.ae-halo'),
      character: svg.querySelector('.ae-character'),
      head: svg.querySelector('.ae-head'),
      catEars: svg.querySelector('.ae-cat-ears'),
      glasses: svg.querySelector('.ae-glasses'),
      eyesStarry: svg.querySelector('.ae-eyes-starry'),
      eyesChevron: svg.querySelector('.ae-eyes-chevron'),
      eyesClosed: svg.querySelector('.ae-eyes-closed'),
      mouthIdle: svg.querySelector('.ae-mouth-idle'),
      mouthOpen: svg.querySelector('.ae-mouth-open'),
      mouthCozy: svg.querySelector('.ae-mouth-cozy'),
      propBell: svg.querySelector('.ae-prop-bell'),
      bellArm: svg.querySelector('.ae-bell-arm'),
      bellNotes: svg.querySelector('.ae-bell-notes'),
      propButton: svg.querySelector('.ae-prop-button'),
      redDome: svg.querySelector('.ae-red-dome'),
      slamPaw: svg.querySelector('.ae-slam-paw'),
      impactBurst: svg.querySelector('.ae-impact-burst'),
      propLightsticks: svg.querySelector('.ae-prop-lightsticks'),
      stickL: svg.querySelector('.ae-stick-l'),
      stickR: svg.querySelector('.ae-stick-r'),
      propMegaphone: svg.querySelector('.ae-prop-megaphone'),
      megaphoneBody: svg.querySelector('.ae-megaphone-body'),
      soundWaves: svg.querySelector('.ae-sound-waves'),
      propHeadpat: svg.querySelector('.ae-prop-headpat'),
      patHand: svg.querySelector('.ae-pat-hand'),
      hearts: svg.querySelector('.ae-hearts'),
      heart1: svg.querySelector('.ae-heart-1'),
      heart2: svg.querySelector('.ae-heart-2'),
      heart3: svg.querySelector('.ae-heart-3'),
      propCatpaw: svg.querySelector('.ae-prop-catpaw'),
      yellowPaw: svg.querySelector('.ae-yellow-paw'),
      catSparkles: svg.querySelector('.ae-cat-sparkles'),
    };
  }

  function createAemeathRig(containerEl, options) {
    const svg = createSvgRoot();
    containerEl.innerHTML = '';
    containerEl.appendChild(svg);
    const els = buildAemeathSvg(svg);
    const synth = createSynthController();

    const lockedPoseId =
      typeof options.lockedPoseId === 'string' &&
      AEMEATH_POSES.some((p) => p.id === options.lockedPoseId)
        ? options.lockedPoseId
        : null;

    let poseIndex = lockedPoseId
      ? resolvePoseIndex(lockedPoseId)
      : resolvePoseIndex(options.poseIndex);
    let playing = false;
    let muted = typeof options.muted === 'boolean' ? options.muted : true;
    function normalizeCycleMs(value) {
      return typeof value === 'number' && Number.isFinite(value) && value >= 400
        ? Math.min(30000, Math.round(value))
        : 2500;
    }
    let cycleMs = normalizeCycleMs(options.cycleMs);
    const customCaption =
      typeof options.caption === 'string' && options.caption.trim().length > 0
        ? options.caption.trim()
        : null;
    const onPoseChange = typeof options.onPoseChange === 'function' ? options.onPoseChange : null;

    let rafId = null;
    let startTime = 0;
    let cycleTimerId = null;

    function getCurrentPose() {
      return AEMEATH_POSES[poseIndex] || AEMEATH_POSES[0];
    }

    function applyPoseVisibility() {
      const poseId = getCurrentPose().id;

      els.catEars.style.display = poseId === 'cat-glasses' ? '' : 'none';
      els.glasses.style.display = poseId === 'cat-glasses' ? '' : 'none';

      els.propBell.style.display = poseId === 'bell' ? '' : 'none';
      els.propButton.style.display = poseId === 'red-button' ? '' : 'none';
      els.propLightsticks.style.display = poseId === 'lightsticks' ? '' : 'none';
      els.propMegaphone.style.display = poseId === 'megaphone' ? '' : 'none';
      els.propHeadpat.style.display = poseId === 'headpat' ? '' : 'none';
      els.propCatpaw.style.display = poseId === 'cat-glasses' ? '' : 'none';

      // Expression styling
      const showChevron = playing && poseId === 'lightsticks';
      const showClosed = poseId === 'headpat';
      els.eyesChevron.style.display = showChevron ? '' : 'none';
      els.eyesClosed.style.display = showClosed ? '' : 'none';
      els.eyesStarry.style.display = !showChevron && !showClosed ? '' : 'none';

      els.mouthIdle.style.display = !playing ? '' : 'none';
      els.mouthCozy.style.display = playing && poseId === 'headpat' ? '' : 'none';
      els.mouthOpen.style.display = playing && poseId !== 'headpat' ? '' : 'none';

      // Calm idle hides distracting animated bursts/waves/hearts/hand
      els.bellNotes.style.display = playing && poseId === 'bell' ? '' : 'none';
      els.impactBurst.style.display = playing && poseId === 'red-button' ? '' : 'none';
      els.soundWaves.style.display = playing && poseId === 'megaphone' ? '' : 'none';
      els.patHand.style.display = playing && poseId === 'headpat' ? '' : 'none';
      els.hearts.style.display = playing && poseId === 'headpat' ? '' : 'none';
      els.catSparkles.style.display = playing && poseId === 'cat-glasses' ? '' : 'none';
    }

    function resetIdleTransforms() {
      setTransform(els.halo, 0, 0, 0, 1, 1);
      setTransform(els.character, 0, 0, 0, 1, 1);
      setTransform(els.head, 0, 0, 0, 1, 1);
      setTransform(els.bellArm, 0, 4, 0, 1, 1);
      setTransform(els.redDome, 0, 0, 0, 1, 1);
      setTransform(els.slamPaw, 0, -4, 0, 1, 1);
      setTransform(els.stickL, 0, 6, -6, 1, 1, 57, 158);
      setTransform(els.stickR, 0, 6, 6, 1, 1, 143, 158);
      setTransform(els.megaphoneBody, 0, 5, 0, 1, 1);
      setTransform(els.yellowPaw, 0, 4, 0, 1, 1, 148, 156);
    }

    function renderFrame(ts) {
      if (!playing) {
        rafId = null;
        return;
      }
      if (!startTime) {
        startTime = ts;
      }
      const t = (ts - startTime) / 1000;
      const poseId = getCurrentPose().id;

      // Holographic halo float
      setTransform(els.halo, 0, Math.sin(t * 3.2) * 2.5, Math.sin(t * 1.8) * 1.8, 1, 1, 100, 55);

      switch (poseId) {
        case 'bell': {
          const bob = Math.abs(Math.sin(t * 8.5)) * -4;
          const tilt = Math.sin(t * 4.2) * 3;
          setTransform(els.head, 0, bob, tilt, 1, 1, 100, 120);
          setTransform(els.character, 0, bob * 0.4, 0, 1, 1);
          setTransform(els.bellArm, 0, 0, Math.sin(t * 18) * 24, 1, 1, 137, 153);
          const noteBounce = Math.sin(t * 10) * 3;
          setTransform(els.bellNotes, 0, noteBounce, 0, 1, 1);
          break;
        }
        case 'red-button': {
          const cycle = (t * 4.6) % 1;
          const slam = cycle < 0.28 ? Math.sin((cycle / 0.28) * Math.PI) : 0;
          const impact = cycle > 0.08 && cycle < 0.34;
          setTransform(els.slamPaw, 0, -10 + slam * 26, slam * -6, 1, 1, 104, 136);
          setTransform(els.redDome, 0, slam * 5, 0, 1 + slam * 0.06, 1 - slam * 0.26, 103, 166);
          setTransform(
            els.head,
            impact ? Math.sin(t * 95) * 2 : 0,
            slam * 4 - 2,
            Math.sin(t * 12) * 2.5,
            1,
            1,
            100,
            120,
          );
          els.impactBurst.style.opacity = impact ? '1' : '0.15';
          setTransform(els.impactBurst, 0, 0, 0, impact ? 1.12 : 0.85, impact ? 1.12 : 0.85, 104, 160);
          break;
        }
        case 'lightsticks': {
          const bounce = Math.abs(Math.sin(t * 9.5)) * -5.5;
          const sway = Math.sin(t * 4.75) * 3.5;
          setTransform(els.head, 0, bounce, sway, 1, 1, 100, 120);
          setTransform(els.character, 0, bounce * 0.35, 0, 1, 1);
          const waveL = Math.sin(t * 12.5) * 26;
          const waveR = Math.sin(t * 12.5 + Math.PI) * 26;
          setTransform(els.stickL, 0, Math.sin(t * 12.5) * -5, waveL, 1, 1, 57, 158);
          setTransform(els.stickR, 0, Math.sin(t * 12.5 + Math.PI) * -5, waveR, 1, 1, 143, 158);
          break;
        }
        case 'megaphone': {
          const vibeX = Math.sin(t * 50) * 1.2;
          const vibeY = Math.cos(t * 44) * 1.4 - 2;
          setTransform(els.head, vibeX * 0.5, vibeY, -3 + Math.sin(t * 8) * 2, 1, 1, 100, 120);
          setTransform(els.megaphoneBody, vibeX, vibeY * 0.6, Math.sin(t * 14) * 3, 1, 1, 122, 156);
          const pulse = 0.92 + ((t * 2.8) % 1) * 0.24;
          els.soundWaves.style.opacity = (1 - ((t * 2.8) % 1) * 0.55).toFixed(2);
          setTransform(els.soundWaves, ((t * 2.8) % 1) * 6, 0, 0, pulse, pulse, 160, 137);
          break;
        }
        case 'headpat': {
          const pat = (Math.sin(t * 6.5 - Math.PI / 2) + 1) * 0.5;
          setTransform(els.patHand, Math.sin(t * 3.25) * 3, pat * 16 - 4, Math.sin(t * 6.5) * 4, 1, 1, 100, 28);
          setTransform(els.head, 0, pat * 5, 0, 1 + pat * 0.06, 1 - pat * 0.08, 100, 146);
          setTransform(els.halo, 0, pat * 4, 0, 1, 1, 100, 55);
          const h1 = (t * 0.8) % 1;
          const h2 = (t * 0.8 + 0.45) % 1;
          const h3 = (t * 0.8 + 0.72) % 1;
          setTransform(els.heart1, Math.sin(t * 4) * 4, -h1 * 26, 0, 1, 1);
          setTransform(els.heart2, Math.cos(t * 3.8) * 4, -h2 * 26, 0, 1, 1);
          setTransform(els.heart3, Math.sin(t * 4.5) * 3, -h3 * 22, 0, 1, 1);
          els.heart1.style.opacity = (1 - h1).toFixed(2);
          els.heart2.style.opacity = (1 - h2).toFixed(2);
          els.heart3.style.opacity = (1 - h3).toFixed(2);
          break;
        }
        case 'cat-glasses': {
          const hop = Math.abs(Math.sin(t * 7.5)) * -4.5;
          setTransform(els.head, 0, hop, Math.sin(t * 3.75) * 4, 1, 1, 100, 120);
          setTransform(els.yellowPaw, 0, 0, Math.sin(t * 14) * 24, 1, 1, 148, 162);
          const sp = 0.85 + Math.abs(Math.sin(t * 5)) * 0.3;
          setTransform(els.catSparkles, 0, Math.sin(t * 4) * 2, 0, sp, sp, 100, 100);
          break;
        }
      }

      rafId = requestAnimationFrame(renderFrame);
    }

    function stopCycling() {
      if (cycleTimerId !== null) {
        clearInterval(cycleTimerId);
        cycleTimerId = null;
      }
    }

    function startCycling() {
      stopCycling();
      if (!playing || lockedPoseId) {
        return;
      }
      cycleTimerId = setInterval(() => {
        nextPose();
      }, cycleMs);
    }

    function syncAudio() {
      synth.setState(playing && !muted, getCurrentPose().id);
    }

    function setPlaying(nextPlaying) {
      const boolPlaying = Boolean(nextPlaying);
      if (playing === boolPlaying) {
        return;
      }
      playing = boolPlaying;
      applyPoseVisibility();
      syncAudio();

      if (playing) {
        startTime = 0;
        if (rafId === null) {
          rafId = requestAnimationFrame(renderFrame);
        }
        startCycling();
      } else {
        if (rafId !== null) {
          cancelAnimationFrame(rafId);
          rafId = null;
        }
        stopCycling();
        resetIdleTransforms();
      }
    }

    function setPoseIndex(index) {
      if (lockedPoseId) {
        return;
      }
      const next = resolvePoseIndex(index);
      if (next === poseIndex) {
        return;
      }
      poseIndex = next;
      resetIdleTransforms();
      applyPoseVisibility();
      if (playing) {
        syncAudio();
      }
      if (onPoseChange) {
        onPoseChange(poseIndex, getCurrentPose());
      }
    }

    function setPose(poseId) {
      if (lockedPoseId) {
        return;
      }
      setPoseIndex(resolvePoseIndex(poseId));
    }

    function nextPose() {
      if (lockedPoseId) {
        return poseIndex;
      }
      const next = (poseIndex + 1) % AEMEATH_POSES.length;
      setPoseIndex(next);
      if (playing) {
        startCycling();
      }
      return next;
    }

    function setMuted(nextMuted) {
      muted = Boolean(nextMuted);
      syncAudio();
    }

    function setCycleMs(nextCycleMs) {
      const normalized = normalizeCycleMs(nextCycleMs);
      if (normalized === cycleMs) {
        return;
      }
      cycleMs = normalized;
      if (playing && !lockedPoseId) {
        startCycling();
      }
    }

    function getCaption() {
      return customCaption || getCurrentPose().caption;
    }

    function destroy() {
      playing = false;
      if (rafId !== null) {
        cancelAnimationFrame(rafId);
        rafId = null;
      }
      stopCycling();
      synth.destroy();
      containerEl.innerHTML = '';
    }

    applyPoseVisibility();
    resetIdleTransforms();

    return {
      setPlaying,
      setPoseIndex,
      setPose,
      nextPose,
      setMuted,
      setCycleMs,
      getCaption,
      getPoseIndex: () => poseIndex,
      destroy,
    };
  }

  function createBongoCatRig(containerEl, options) {
    const svg = createSvgRoot();
    svg.innerHTML = `
      <g class="bc-body">
        <!-- Ears -->
        <path d="M 55 82 L 46 42 L 82 62 Z" fill="#ffffff" stroke="#4a3b32" stroke-width="3" stroke-linejoin="round"/>
        <path d="M 58 75 L 53 50 L 76 64 Z" fill="#ffb8c9"/>
        <path d="M 145 82 L 154 42 L 118 62 Z" fill="#ffffff" stroke="#4a3b32" stroke-width="3" stroke-linejoin="round"/>
        <path d="M 142 75 L 147 50 L 124 64 Z" fill="#ffb8c9"/>
        <!-- Round head/body -->
        <path d="M 46 124 C 46 72, 70 54, 100 54 C 130 54, 154 72, 154 124 Z" fill="#ffffff" stroke="#4a3b32" stroke-width="3" stroke-linejoin="round"/>
        <!-- Face -->
        <circle cx="77" cy="95" r="5" fill="#3a2c25"/>
        <circle cx="75.5" cy="93.5" r="1.7" fill="#ffffff"/>
        <circle cx="123" cy="95" r="5" fill="#3a2c25"/>
        <circle cx="121.5" cy="93.5" r="1.7" fill="#ffffff"/>
        <ellipse cx="67" cy="105" rx="6.5" ry="3.5" fill="#ffb3c6" opacity="0.75"/>
        <ellipse cx="133" cy="105" rx="6.5" ry="3.5" fill="#ffb3c6" opacity="0.75"/>
        <path d="M 92 103 Q 96 108 100 103 Q 104 108 108 103" fill="none" stroke="#4a3b32" stroke-width="2.6" stroke-linecap="round"/>
        <path class="bc-mouth-happy" d="M 94 107 Q 100 118 106 107 Z" fill="#ff7d97" stroke="#4a3b32" stroke-width="1.8" style="display:none;"/>
      </g>
      <!-- Desk surface -->
      <polygon points="14,132 186,118 194,162 22,178" fill="#f7eedf" stroke="#4a3b32" stroke-width="3" stroke-linejoin="round"/>
      <!-- Bongo tap impact rings -->
      <ellipse class="bc-tap-l" cx="62" cy="144" rx="14" ry="5" fill="none" stroke="#ff7a9e" stroke-width="2.4" style="display:none;"/>
      <ellipse class="bc-tap-r" cx="138" cy="137" rx="14" ry="5" fill="none" stroke="#63c7ff" stroke-width="2.4" style="display:none;"/>
      <!-- Paws -->
      <g class="bc-paw-l">
        <ellipse cx="62" cy="133" rx="14" ry="11" fill="#ffffff" stroke="#4a3b32" stroke-width="2.8"/>
      </g>
      <g class="bc-paw-r">
        <ellipse cx="138" cy="126" rx="14" ry="11" fill="#ffffff" stroke="#4a3b32" stroke-width="2.8"/>
      </g>
    `;
    containerEl.innerHTML = '';
    containerEl.appendChild(svg);

    const body = svg.querySelector('.bc-body');
    const pawL = svg.querySelector('.bc-paw-l');
    const pawR = svg.querySelector('.bc-paw-r');
    const tapL = svg.querySelector('.bc-tap-l');
    const tapR = svg.querySelector('.bc-tap-r');
    const happyMouth = svg.querySelector('.bc-mouth-happy');
    const synth = createSynthController();

    const customCaption =
      typeof options.caption === 'string' && options.caption.trim().length > 0
        ? options.caption.trim()
        : EXTRA_RIG_META['bongo-cat'].caption;

    let playing = false;
    let muted = typeof options.muted === 'boolean' ? options.muted : true;
    let rafId = null;
    let startTime = 0;

    function resetIdle() {
      setTransform(body, 0, 0, 0, 1, 1);
      setTransform(pawL, 0, -4, 0, 1, 1);
      setTransform(pawR, 0, -4, 0, 1, 1);
      tapL.style.display = 'none';
      tapR.style.display = 'none';
      happyMouth.style.display = 'none';
    }

    function renderFrame(ts) {
      if (!playing) {
        rafId = null;
        return;
      }
      if (!startTime) {
        startTime = ts;
      }
      const t = (ts - startTime) / 1000;
      const beat = Math.sin(t * 21);
      const lDown = beat > 0;
      setTransform(pawL, 0, lDown ? 6 : -14, lDown ? -4 : 10, 1, 1, 62, 133);
      setTransform(pawR, 0, !lDown ? 6 : -14, !lDown ? 4 : -10, 1, 1, 138, 126);
      setTransform(body, 0, Math.abs(beat) * -3.5, beat * 2.5, 1, 1, 100, 110);
      tapL.style.display = lDown ? '' : 'none';
      tapR.style.display = !lDown ? '' : 'none';
      rafId = requestAnimationFrame(renderFrame);
    }

    function setPlaying(nextPlaying) {
      const boolPlaying = Boolean(nextPlaying);
      if (playing === boolPlaying) {
        return;
      }
      playing = boolPlaying;
      happyMouth.style.display = playing ? '' : 'none';
      synth.setState(playing && !muted, 'bongo-cat');
      if (playing) {
        startTime = 0;
        if (rafId === null) {
          rafId = requestAnimationFrame(renderFrame);
        }
      } else {
        if (rafId !== null) {
          cancelAnimationFrame(rafId);
          rafId = null;
        }
        resetIdle();
      }
    }

    function setMuted(nextMuted) {
      muted = Boolean(nextMuted);
      synth.setState(playing && !muted, 'bongo-cat');
    }

    resetIdle();

    return {
      setPlaying,
      setPoseIndex: () => {},
      setPose: () => {},
      nextPose: () => 0,
      setMuted,
      setCycleMs: () => {},
      getCaption: () => customCaption,
      destroy() {
        playing = false;
        if (rafId !== null) {
          cancelAnimationFrame(rafId);
          rafId = null;
        }
        synth.destroy();
        containerEl.innerHTML = '';
      },
    };
  }

  function createOiiaCatRig(containerEl, options) {
    const svg = createSvgRoot();
    svg.innerHTML = `
      <g class="oi-lines" style="display:none;">
        <ellipse cx="100" cy="112" rx="74" ry="48" fill="none" stroke="#63dcff" stroke-width="3" stroke-dasharray="18 14"/>
        <ellipse cx="100" cy="112" rx="60" ry="36" fill="none" stroke="#ff66b2" stroke-width="2.5" stroke-dasharray="14 16"/>
        <polygon points="28,54 31,61 38,63 31,65 28,72 25,65 18,63 25,61" fill="#ffe14d"/>
        <polygon points="170,56 173,62 179,64 173,66 170,72 167,66 161,64 167,62" fill="#63dcff"/>
      </g>
      <g class="oi-cat">
        <!-- Tail -->
        <path d="M 140 150 C 162 146, 168 122, 154 114" fill="none" stroke="#7d7b85" stroke-width="11" stroke-linecap="round"/>
        <path d="M 140 150 C 162 146, 168 122, 154 114" fill="none" stroke="#45424c" stroke-width="2.6" stroke-linecap="round"/>
        <!-- Body loaf -->
        <ellipse cx="100" cy="134" rx="44" ry="34" fill="#9a98a2" stroke="#45424c" stroke-width="2.8"/>
        <ellipse cx="100" cy="140" rx="24" ry="22" fill="#f3f1f5"/>
        <!-- Head -->
        <path d="M 60 88 L 54 50 L 82 67 Q 100 62 118 67 L 146 50 L 140 88 C 144 112, 126 126, 100 126 C 74 126, 56 112, 60 88 Z"
          fill="#a6a4ae" stroke="#45424c" stroke-width="2.8" stroke-linejoin="round"/>
        <!-- Front face features -->
        <g class="oi-face">
          <path d="M 74 114 C 74 98, 126 98, 126 114 C 122 124, 78 124, 74 114 Z" fill="#f5f3f7"/>
          <path d="M 94 69 L 94 79 M 100 67 L 100 81 M 106 69 L 106 79" stroke="#686570" stroke-width="2.5" stroke-linecap="round"/>
          <!-- Wide meme eyes -->
          <circle cx="82" cy="96" r="9" fill="#d9ee79" stroke="#45424c" stroke-width="2.2"/>
          <circle cx="82" cy="96" r="4.5" fill="#1e1b24"/>
          <circle cx="80" cy="93.5" r="2" fill="#ffffff"/>
          <circle cx="118" cy="96" r="9" fill="#d9ee79" stroke="#45424c" stroke-width="2.2"/>
          <circle cx="118" cy="96" r="4.5" fill="#1e1b24"/>
          <circle cx="116" cy="93.5" r="2" fill="#ffffff"/>
          <!-- Pink nose + oiia o-mouth -->
          <polygon points="96,105 104,105 100,110" fill="#ff8ea8"/>
          <ellipse cx="100" cy="116" rx="4.5" ry="5" fill="#e86e87" stroke="#45424c" stroke-width="1.6"/>
        </g>
        <!-- Paws -->
        <ellipse cx="79" cy="162" rx="9" ry="6" fill="#f5f3f7" stroke="#45424c" stroke-width="2.2"/>
        <ellipse cx="121" cy="162" rx="9" ry="6" fill="#f5f3f7" stroke="#45424c" stroke-width="2.2"/>
      </g>
    `;
    containerEl.innerHTML = '';
    containerEl.appendChild(svg);

    const cat = svg.querySelector('.oi-cat');
    const face = svg.querySelector('.oi-face');
    const lines = svg.querySelector('.oi-lines');
    const synth = createSynthController();

    const customCaption =
      typeof options.caption === 'string' && options.caption.trim().length > 0
        ? options.caption.trim()
        : EXTRA_RIG_META['oiia-cat'].caption;

    let playing = false;
    let muted = typeof options.muted === 'boolean' ? options.muted : true;
    let rafId = null;
    let startTime = 0;

    function resetIdle() {
      setTransform(cat, 0, 0, 0, 1, 1);
      face.style.display = '';
      lines.style.display = 'none';
    }

    function renderFrame(ts) {
      if (!playing) {
        rafId = null;
        return;
      }
      if (!startTime) {
        startTime = ts;
      }
      const t = (ts - startTime) / 1000;
      const spin = Math.cos(t * 20);
      const scaleX = Math.abs(spin) < 0.14 ? (spin >= 0 ? 0.14 : -0.14) : spin;
      const bounce = -Math.abs(Math.sin(t * 14)) * 12;
      face.style.display = spin >= 0 ? '' : 'none';
      setTransform(cat, Math.sin(t * 10) * 5, bounce, Math.sin(t * 12) * 5, scaleX, 1, 100, 120);
      setTransform(lines, 0, bounce * 0.5, t * 220, 1, 1, 100, 112);
      rafId = requestAnimationFrame(renderFrame);
    }

    function setPlaying(nextPlaying) {
      const boolPlaying = Boolean(nextPlaying);
      if (playing === boolPlaying) {
        return;
      }
      playing = boolPlaying;
      lines.style.display = playing ? '' : 'none';
      synth.setState(playing && !muted, 'oiia-cat');
      if (playing) {
        startTime = 0;
        if (rafId === null) {
          rafId = requestAnimationFrame(renderFrame);
        }
      } else {
        if (rafId !== null) {
          cancelAnimationFrame(rafId);
          rafId = null;
        }
        resetIdle();
      }
    }

    function setMuted(nextMuted) {
      muted = Boolean(nextMuted);
      synth.setState(playing && !muted, 'oiia-cat');
    }

    resetIdle();

    return {
      setPlaying,
      setPoseIndex: () => {},
      setPose: () => {},
      nextPose: () => 0,
      setMuted,
      setCycleMs: () => {},
      getCaption: () => customCaption,
      destroy() {
        playing = false;
        if (rafId !== null) {
          cancelAnimationFrame(rafId);
          rafId = null;
        }
        synth.destroy();
        containerEl.innerHTML = '';
      },
    };
  }

  function createDoroChibiRig(containerEl, options) {
    const svg = createSvgRoot();
    svg.innerHTML = `
      <g class="dr-sparkles" style="display:none;">
        <polygon points="32,68 35,75 42,77 35,79 32,86 29,79 22,77 29,75" fill="#ffe14a"/>
        <polygon points="168,66 171,73 178,75 171,77 168,84 165,77 158,75 165,73" fill="#ff7ab8"/>
        <circle cx="100" cy="24" r="4" fill="#7ce5ff"/>
      </g>
      <g class="dr-body">
        <!-- Twin gremlin hair drills -->
        <path d="M 52 96 C 28 112, 24 148, 42 162 C 52 152, 54 134, 58 114 Z" fill="#f79dc2" stroke="#b84c7d" stroke-width="2.6" stroke-linejoin="round"/>
        <path d="M 148 96 C 172 112, 176 148, 158 162 C 148 152, 146 134, 142 114 Z" fill="#f79dc2" stroke="#b84c7d" stroke-width="2.6" stroke-linejoin="round"/>
        <!-- Mini chibi outfit -->
        <path d="M 70 170 C 70 144, 80 138, 100 138 C 120 138, 130 144, 130 170 Z" fill="#ffffff" stroke="#7c689c" stroke-width="2.5"/>
        <polygon points="88,144 100,152 88,159" fill="#ff75a8"/>
        <polygon points="112,144 100,152 112,159" fill="#ff75a8"/>
        <circle cx="100" cy="152" r="4" fill="#ffe14d"/>
        <!-- Stubby wiggling arms -->
        <ellipse class="dr-arm-l" cx="62" cy="150" rx="10" ry="7" transform="rotate(-25 62 150)" fill="#fff2f2" stroke="#d5688c" stroke-width="2.3"/>
        <ellipse class="dr-arm-r" cx="138" cy="150" rx="10" ry="7" transform="rotate(25 138 150)" fill="#fff2f2" stroke="#d5688c" stroke-width="2.3"/>
        <!-- Big round gremlin head -->
        <path d="M 54 88 C 52 124, 70 144, 100 144 C 130 144, 148 124, 146 88 C 144 54, 125 40, 100 40 C 75 40, 56 54, 54 88 Z"
          fill="#fff2f2" stroke="#d5688c" stroke-width="2.6"/>
        <!-- Smug gremlin eyes -->
        <ellipse cx="79" cy="100" rx="8.5" ry="9" fill="#5e9eff" stroke="#36243b" stroke-width="2.2"/>
        <circle cx="79" cy="101" r="4" fill="#2b1936"/>
        <circle cx="76" cy="97" r="2.6" fill="#ffffff"/>
        <line x1="68" y1="92" x2="90" y2="95" stroke="#36243b" stroke-width="3.2" stroke-linecap="round"/>

        <ellipse cx="121" cy="100" rx="8.5" ry="9" fill="#5e9eff" stroke="#36243b" stroke-width="2.2"/>
        <circle cx="121" cy="101" r="4" fill="#2b1936"/>
        <circle cx="118" cy="97" r="2.6" fill="#ffffff"/>
        <line x1="132" y1="92" x2="110" y2="95" stroke="#36243b" stroke-width="3.2" stroke-linecap="round"/>

        <ellipse cx="67" cy="113" rx="7.5" ry="4" fill="#ff9eb8" opacity="0.65"/>
        <ellipse cx="133" cy="113" rx="7.5" ry="4" fill="#ff9eb8" opacity="0.65"/>
        <!-- Gremlin :3 grin -->
        <path d="M 90 120 Q 95 126 100 120 Q 105 126 110 120" fill="none" stroke="#c84c72" stroke-width="2.5" stroke-linecap="round"/>
        <path class="dr-mouth-play" d="M 93 122 Q 100 134 107 122 Z" fill="#ff7397" style="display:none;"/>
        <!-- Pink hair bangs + ribbon -->
        <path d="M 52 94 C 48 54, 72 34, 100 34 C 128 34, 152 54, 148 94 C 140 76, 131 66, 123 64 L 116 88 L 106 62 L 99 88 L 90 62 L 81 86 L 73 64 C 65 68, 57 79, 52 94 Z"
          fill="#ffaccf" stroke="#b84c7d" stroke-width="2.6" stroke-linejoin="round"/>
        <ellipse cx="77" cy="56" rx="10" ry="4" transform="rotate(-15 77 56)" fill="#ffffff" opacity="0.72"/>
        <ellipse cx="123" cy="56" rx="10" ry="4" transform="rotate(15 123 56)" fill="#ffffff" opacity="0.72"/>
      </g>
    `;
    containerEl.innerHTML = '';
    containerEl.appendChild(svg);

    const body = svg.querySelector('.dr-body');
    const armL = svg.querySelector('.dr-arm-l');
    const armR = svg.querySelector('.dr-arm-r');
    const sparkles = svg.querySelector('.dr-sparkles');
    const mouthPlay = svg.querySelector('.dr-mouth-play');
    const synth = createSynthController();

    const customCaption =
      typeof options.caption === 'string' && options.caption.trim().length > 0
        ? options.caption.trim()
        : EXTRA_RIG_META['doro-chibi'].caption;

    let playing = false;
    let muted = typeof options.muted === 'boolean' ? options.muted : true;
    let rafId = null;
    let startTime = 0;

    function resetIdle() {
      setTransform(body, 0, 0, 0, 1, 1);
      setTransform(armL, 0, 0, -25, 1, 1, 62, 150);
      setTransform(armR, 0, 0, 25, 1, 1, 138, 150);
      sparkles.style.display = 'none';
      mouthPlay.style.display = 'none';
    }

    function renderFrame(ts) {
      if (!playing) {
        rafId = null;
        return;
      }
      if (!startTime) {
        startTime = ts;
      }
      const t = (ts - startTime) / 1000;
      const bounce = Math.abs(Math.sin(t * 9.5));
      const sy = 0.92 + bounce * 0.14;
      const sx = 1.07 - bounce * 0.1;
      setTransform(body, Math.sin(t * 4.75) * 3, -bounce * 14, Math.sin(t * 4.75) * 5, sx, sy, 100, 170);
      setTransform(armL, 0, -4, Math.sin(t * 18) * 28, 1, 1, 68, 150);
      setTransform(armR, 0, -4, Math.sin(t * 18 + Math.PI) * 28, 1, 1, 132, 150);
      setTransform(sparkles, 0, Math.sin(t * 6) * 4, 0, 1, 1);
      rafId = requestAnimationFrame(renderFrame);
    }

    function setPlaying(nextPlaying) {
      const boolPlaying = Boolean(nextPlaying);
      if (playing === boolPlaying) {
        return;
      }
      playing = boolPlaying;
      sparkles.style.display = playing ? '' : 'none';
      mouthPlay.style.display = playing ? '' : 'none';
      synth.setState(playing && !muted, 'doro-chibi');
      if (playing) {
        startTime = 0;
        if (rafId === null) {
          rafId = requestAnimationFrame(renderFrame);
        }
      } else {
        if (rafId !== null) {
          cancelAnimationFrame(rafId);
          rafId = null;
        }
        resetIdle();
      }
    }

    function setMuted(nextMuted) {
      muted = Boolean(nextMuted);
      synth.setState(playing && !muted, 'doro-chibi');
    }

    resetIdle();

    return {
      setPlaying,
      setPoseIndex: () => {},
      setPose: () => {},
      nextPose: () => 0,
      setMuted,
      setCycleMs: () => {},
      getCaption: () => customCaption,
      destroy() {
        playing = false;
        if (rafId !== null) {
          cancelAnimationFrame(rafId);
          rafId = null;
        }
        synth.destroy();
        containerEl.innerHTML = '';
      },
    };
  }

  function createMemeRig(containerEl, rigId, options) {
    const opts = options && typeof options === 'object' ? options : {};
    switch (rigId) {
      case 'bongo-cat':
        return createBongoCatRig(containerEl, opts);
      case 'oiia-cat':
        return createOiiaCatRig(containerEl, opts);
      case 'doro-chibi':
        return createDoroChibiRig(containerEl, opts);
      case 'aemeath-lalala':
      default:
        return createAemeathRig(containerEl, opts);
    }
  }

  return {
    AEMEATH_POSES,
    EXTRA_RIG_META,
    createMemeRig,
  };
});
