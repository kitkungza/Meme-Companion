'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');

const { createInteractionController } = require('../renderer/interactionState');
const { AEMEATH_POSES, EXTRA_RIG_META, createMemeRig } = require('../renderer/memeRigs');
const { createSoundEngine, VALID_PRESETS } = require('../renderer/soundEngine');

test('hover mode starts paused, plays on pointer enter, and pauses on pointer leave', () => {
  const ctrl = createInteractionController({ playMode: 'hover' });

  assert.equal(ctrl.isPlaying(), false);
  assert.equal(ctrl.isHovered(), false);
  assert.equal(ctrl.isDragging(), false);

  assert.deepEqual(ctrl.onPointerEnter(), { playing: true });
  assert.equal(ctrl.isHovered(), true);
  assert.equal(ctrl.isPlaying(), true);

  assert.deepEqual(ctrl.onPointerLeave(), { playing: false });
  assert.equal(ctrl.isHovered(), false);
  assert.equal(ctrl.isPlaying(), false);
});

test('always mode stays playing regardless of hover state and responds to setPlayMode', () => {
  const ctrl = createInteractionController({ playMode: 'always' });

  assert.equal(ctrl.isPlaying(), true);
  assert.equal(ctrl.isHovered(), false);

  assert.deepEqual(ctrl.onPointerEnter(), { playing: true });
  assert.deepEqual(ctrl.onPointerLeave(), { playing: true });
  assert.equal(ctrl.isPlaying(), true);

  // Switching to hover while unhovered pauses playback immediately
  assert.deepEqual(ctrl.setPlayMode('hover'), { playing: false });
  assert.equal(ctrl.isPlaying(), false);

  // Switching back to always resumes playback
  assert.deepEqual(ctrl.setPlayMode('always'), { playing: true });
  assert.equal(ctrl.isPlaying(), true);

  // Switching to hover while hovered stays playing until pointer leaves
  ctrl.onPointerEnter();
  assert.deepEqual(ctrl.setPlayMode('hover'), { playing: true });
  assert.deepEqual(ctrl.onPointerLeave(), { playing: false });
});

test('pointer displacement <= 4px triggers click rather than drag', () => {
  const ctrl = createInteractionController({ playMode: 'hover', dragThresholdPx: 4 });
  ctrl.onPointerEnter();

  ctrl.onPointerDown(100, 200);
  assert.equal(ctrl.isDragging(), false);

  // Exact boundary: hypot(4, 0) === 4 (not > 4)
  assert.deepEqual(ctrl.onPointerMove(104, 200), { dragging: false, dx: 4, dy: 0 });
  assert.equal(ctrl.isDragging(), false);

  // Diagonal within threshold: hypot(2, 3) ≈ 3.61 <= 4
  assert.deepEqual(ctrl.onPointerMove(102, 203), { dragging: false, dx: 2, dy: 3 });
  assert.equal(ctrl.isDragging(), false);

  assert.deepEqual(ctrl.onPointerUp(), {
    clicked: true,
    dragged: false,
    playing: true,
  });
  assert.equal(ctrl.isDragging(), false);
});

test('pointer displacement > 4px enters drag and mid-drag pointerleave does not pause until pointerup', () => {
  const ctrl = createInteractionController({ playMode: 'hover', dragThresholdPx: 4 });
  ctrl.onPointerEnter();

  ctrl.onPointerDown(100, 100);
  // Diagonal crossing threshold: hypot(3, 3) ≈ 4.24 > 4
  assert.deepEqual(ctrl.onPointerMove(103, 103), { dragging: true, dx: 3, dy: 3 });
  assert.equal(ctrl.isDragging(), true);

  // Moving back near origin mid-drag keeps dragging latched
  assert.deepEqual(ctrl.onPointerMove(100, 100), { dragging: true, dx: 0, dy: 0 });
  assert.equal(ctrl.isDragging(), true);

  // Fast cursor exit mid-drag must NOT stop dragging or pause playback
  assert.deepEqual(ctrl.onPointerLeave(), { playing: true });
  assert.equal(ctrl.isDragging(), true);
  assert.equal(ctrl.isPlaying(), true);
  assert.equal(ctrl.isHovered(), false);

  // Releasing after cursor already exited ends drag and pauses in hover mode
  assert.deepEqual(ctrl.onPointerUp(), {
    clicked: false,
    dragged: true,
    playing: false,
  });
  assert.equal(ctrl.isDragging(), false);
  assert.equal(ctrl.isPlaying(), false);
});

test('drag ending while still hovered keeps playing and negative offsets drag cleanly', () => {
  const ctrl = createInteractionController();
  ctrl.onPointerEnter();
  ctrl.onPointerDown(250, 300);

  assert.deepEqual(ctrl.onPointerMove(244, 300), { dragging: true, dx: -6, dy: 0 });
  assert.deepEqual(ctrl.onPointerUp(), {
    clicked: false,
    dragged: true,
    playing: true,
  });

  // Safe no-op moves/releases when pointer is not down
  assert.deepEqual(ctrl.onPointerMove(300, 300), { dragging: false, dx: 0, dy: 0 });
  assert.deepEqual(ctrl.onPointerUp(), {
    clicked: false,
    dragged: false,
    playing: true,
  });
});

test('switching from always to hover mid-drag keeps playing until pointerup when unhovered', () => {
  const ctrl = createInteractionController({ playMode: 'always' });
  ctrl.onPointerDown(50, 50);
  ctrl.onPointerMove(60, 50);

  assert.equal(ctrl.isDragging(), true);
  assert.deepEqual(ctrl.setPlayMode('hover'), { playing: true });
  assert.equal(ctrl.isPlaying(), true);

  assert.deepEqual(ctrl.onPointerUp(), {
    clicked: false,
    dragged: true,
    playing: false,
  });
});

test('memeRigs defines all 6 Aemeath poses and 3 extra offline rigs with exact captions', () => {
  assert.deepEqual(
    AEMEATH_POSES.map((p) => ({ id: p.id, caption: p.caption })),
    [
      { id: 'bell', caption: 'lalalalalalalalala' },
      { id: 'red-button', caption: '飞飞飞飞飞飞飞飞' },
      { id: 'lightsticks', caption: '啦啦啦啦啦啦啦啦啦' },
      { id: 'megaphone', caption: '啦啦啦啦啦啦啦啦啦' },
      { id: 'headpat', caption: 'lalalalalalalalala' },
      { id: 'cat-glasses', caption: '啦啦啦啦~' },
    ],
  );
  assert.equal(EXTRA_RIG_META['bongo-cat'].caption, 'BONGO BONGO!');
  assert.equal(EXTRA_RIG_META['oiia-cat'].caption, 'O-I-I-A-I');
  assert.equal(EXTRA_RIG_META['doro-chibi'].caption, 'DORO DORO~');
});

function createMockRigEnv(AudioContextCtor) {
  const prevDocument = globalThis.document;
  const prevWindow = globalThis.window;
  const prevRaf = globalThis.requestAnimationFrame;
  const prevCancelRaf = globalThis.cancelAnimationFrame;

  const elementsBySelector = new Map();
  let nextRafId = 1;
  const rafQueue = new Map();
  let rafRequests = 0;

  function makeElement() {
    const attrs = new Map();
    const el = {
      style: {},
      children: [],
      setAttribute(name, value) {
        attrs.set(name, String(value));
      },
      getAttribute(name) {
        return attrs.get(name) ?? null;
      },
      removeAttribute(name) {
        attrs.delete(name);
      },
      appendChild(child) {
        el.children.push(child);
        return child;
      },
      querySelector(selector) {
        if (!elementsBySelector.has(selector)) {
          elementsBySelector.set(selector, makeElement());
        }
        return elementsBySelector.get(selector);
      },
      set innerHTML(_val) {},
    };
    return el;
  }

  globalThis.document = {
    createElementNS(_ns, _tag) {
      return makeElement();
    },
  };
  globalThis.window = AudioContextCtor ? { AudioContext: AudioContextCtor } : {};
  globalThis.requestAnimationFrame = (cb) => {
    rafRequests += 1;
    const id = nextRafId++;
    rafQueue.set(id, cb);
    return id;
  };
  globalThis.cancelAnimationFrame = (id) => {
    rafQueue.delete(id);
  };

  return {
    container: makeElement(),
    getTransform(selector) {
      const el = elementsBySelector.get(selector);
      return el ? el.getAttribute('transform') : null;
    },
    getRafRequests() {
      return rafRequests;
    },
    stepRaf(timestamp) {
      const entries = Array.from(rafQueue.entries());
      rafQueue.clear();
      for (const [, cb] of entries) {
        cb(timestamp);
      }
    },
    restore() {
      globalThis.document = prevDocument;
      globalThis.window = prevWindow;
      globalThis.requestAnimationFrame = prevRaf;
      globalThis.cancelAnimationFrame = prevCancelRaf;
    },
  };
}

test('extra meme rigs ignore repeated setPlaying(true) without resetting animation phase', () => {
  for (const [rigId, trackedSelector] of [
    ['bongo-cat', '.bc-body'],
    ['oiia-cat', '.oi-cat'],
    ['doro-chibi', '.dr-body'],
  ]) {
    const env = createMockRigEnv(null);
    try {
      const rig = createMemeRig(env.container, rigId, { muted: true });
      rig.setPlaying(true);
      assert.equal(env.getRafRequests(), 1);

      // Frame 1 sets startTime = 1000 (t = 0)
      env.stepRaf(1000);
      const t0Transform = env.getTransform(trackedSelector);

      // Frame 2 at ts = 1120 (t = 0.12s)
      env.stepRaf(1120);
      const t120Transform = env.getTransform(trackedSelector);
      assert.notEqual(t120Transform, t0Transform);

      // Repeated setPlaying(true) (as during pointermove drag) must be a no-op
      const requestsBeforeRepeat = env.getRafRequests();
      rig.setPlaying(true);
      rig.setPlaying(true);
      assert.equal(env.getRafRequests(), requestsBeforeRepeat);

      // Frame 3 at ts = 1220 must continue advancing at t = 0.22s rather than resetting to t = 0
      env.stepRaf(1220);
      const t220Transform = env.getTransform(trackedSelector);
      assert.notEqual(t220Transform, t0Transform);

      rig.destroy();
    } finally {
      env.restore();
    }
  }
});

test('synth controller skips scheduling oscillators while AudioContext is suspended and plays once running', async () => {
  const createdContexts = [];

  class MockAudioContext {
    constructor() {
      this.state = 'suspended';
      this.currentTime = 0;
      this.destination = {};
      this.resumeCalls = 0;
      this.startedTimes = [];
      this.closed = false;
      createdContexts.push(this);
    }
    resume() {
      this.resumeCalls += 1;
      return Promise.resolve();
    }
    close() {
      this.closed = true;
      this.state = 'closed';
      return Promise.resolve();
    }
    createGain() {
      return {
        gain: {
          value: 0,
          setValueAtTime() {},
          exponentialRampToValueAtTime() {},
        },
        connect() {},
      };
    }
    createOscillator() {
      const ctx = this;
      return {
        type: 'sine',
        frequency: {
          setValueAtTime() {},
          exponentialRampToValueAtTime() {},
        },
        connect() {},
        start(when) {
          ctx.startedTimes.push(when);
        },
        stop() {},
      };
    }
  }

  const env = createMockRigEnv(MockAudioContext);
  try {
    const rig = createMemeRig(env.container, 'bongo-cat', { muted: false });
    rig.setPlaying(true);

    assert.equal(createdContexts.length, 1);
    const ctx = createdContexts[0];
    assert.ok(ctx.resumeCalls >= 1);
    // Suspended context must NOT queue oscillators at t = 0
    assert.deepEqual(ctx.startedTimes, []);

    // Wait > 1 bongo interval while still suspended: still 0 queued oscillators
    await new Promise((r) => setTimeout(r, 190));
    assert.deepEqual(ctx.startedTimes, []);

    // Once user gesture resumes AudioContext, notes schedule cleanly at currentTime > 0
    ctx.state = 'running';
    ctx.currentTime = 2.5;
    await new Promise((r) => setTimeout(r, 190));
    assert.ok(ctx.startedTimes.length >= 1);
    assert.ok(ctx.startedTimes.every((t) => t === 2.5));

    rig.destroy();
    assert.equal(ctx.closed, true);
  } finally {
    env.restore();
  }
});

test('aemeath-lalala supports initial cycleMs and dynamic setCycleMs updates while playing', async () => {
  const env = createMockRigEnv(null);
  try {
    const poseChanges = [];
    const rig = createMemeRig(env.container, 'aemeath-lalala', {
      muted: true,
      cycleMs: 600,
      onPoseChange: (idx) => poseChanges.push(idx),
    });

    rig.setPlaying(true);
    assert.equal(rig.getPoseIndex(), 0);

    // Update cycle interval dynamically while playing to 400ms
    rig.setCycleMs(400);
    await new Promise((r) => setTimeout(r, 520));
    assert.ok(poseChanges.length >= 1, 'Expected pose to cycle at updated 400ms interval');
    assert.equal(rig.getPoseIndex(), 1);

    rig.destroy();
  } finally {
    env.restore();
  }
});

test('doro-chibi preserves resting rotate(+-25) arm tilt in resetIdle', () => {
  const env = createMockRigEnv(null);
  try {
    const rig = createMemeRig(env.container, 'doro-chibi', { muted: true });
    assert.match(env.getTransform('.dr-arm-l') || '', /rotate\(-25\.00 62 150\)/);
    assert.match(env.getTransform('.dr-arm-r') || '', /rotate\(25\.00 138 150\)/);

    rig.setPlaying(true);
    env.stepRaf(1000);
    rig.setPlaying(false);

    assert.match(env.getTransform('.dr-arm-l') || '', /rotate\(-25\.00 62 150\)/);
    assert.match(env.getTransform('.dr-arm-r') || '', /rotate\(25\.00 138 150\)/);
    rig.destroy();
  } finally {
    env.restore();
  }
});

test('MemeSoundEngine plays click burst and hover synth when unmuted, stays silent when muted', () => {
  assert.ok(VALID_PRESETS.has('lalala'));
  assert.ok(VALID_PRESETS.has('honk'));
  assert.ok(VALID_PRESETS.has('pipipi'));
  assert.ok(VALID_PRESETS.has('custom'));

  let startedOscs = 0;
  class MockAudioContext {
    constructor() {
      this.state = 'running';
      this.currentTime = 1.0;
      this.destination = {};
    }
    resume() {
      return Promise.resolve();
    }
    close() {
      return Promise.resolve();
    }
    createGain() {
      return {
        gain: { value: 0, setValueAtTime() {}, exponentialRampToValueAtTime() {} },
        connect() {},
      };
    }
    createBiquadFilter() {
      return {
        type: 'lowpass',
        frequency: { setValueAtTime() {} },
        Q: { setValueAtTime() {} },
        connect() {},
      };
    }
    createOscillator() {
      return {
        type: 'sine',
        frequency: { setValueAtTime() {}, exponentialRampToValueAtTime() {} },
        connect() {},
        start() {
          startedOscs += 1;
        },
        stop() {},
      };
    }
  }

  const prevWindow = global.window;
  global.window = { AudioContext: MockAudioContext };
  try {
    const engine = createSoundEngine({ preset: 'honk', muted: false });
    engine.playClickBurst();
    assert.ok(startedOscs >= 2, 'Expected honk click burst to schedule dual-tone oscillators');

    const beforeMuted = startedOscs;
    engine.setMuted(true);
    engine.playClickBurst();
    engine.setPlaying(true);
    assert.equal(startedOscs, beforeMuted, 'Muted engine must not schedule oscillators');

    engine.setMuted(false);
    assert.ok(startedOscs > beforeMuted, 'Unmuting while playing should start synth loop immediately');

    engine.setPreset('pipipi');
    assert.equal(engine.getPreset(), 'pipipi');
    engine.destroy();
  } finally {
    if (prevWindow === undefined) {
      delete global.window;
    } else {
      global.window = prevWindow;
    }
  }
});
