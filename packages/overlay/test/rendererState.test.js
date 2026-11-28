'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');

const { createInteractionController } = require('../renderer/interactionState');
const { AEMEATH_POSES, EXTRA_RIG_META } = require('../renderer/memeRigs');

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
