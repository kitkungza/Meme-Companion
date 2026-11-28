(function (root, factory) {
  if (typeof module === 'object' && module.exports) {
    module.exports = factory();
  } else {
    root.InteractionState = factory();
  }
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  'use strict';

  function normalizePlayMode(mode) {
    return mode === 'always' ? 'always' : 'hover';
  }

  /**
   * Pure interaction state machine coordinating hover-to-play, click-vs-drag threshold,
   * and mid-drag pointerleave resilience.
   */
  function createInteractionController(options) {
    const opts = options && typeof options === 'object' ? options : {};
    let playMode = normalizePlayMode(opts.playMode);
    const dragThresholdPx =
      typeof opts.dragThresholdPx === 'number' &&
      Number.isFinite(opts.dragThresholdPx) &&
      opts.dragThresholdPx >= 0
        ? opts.dragThresholdPx
        : 4;

    let hovered = false;
    let pointerDown = false;
    let dragging = false;
    let startX = 0;
    let startY = 0;

    function isPlaying() {
      return playMode === 'always' || hovered || dragging;
    }

    function onPointerEnter() {
      hovered = true;
      return { playing: isPlaying() };
    }

    function onPointerLeave() {
      hovered = false;
      return { playing: isPlaying() };
    }

    function onPointerDown(screenX, screenY) {
      pointerDown = true;
      dragging = false;
      startX = Number.isFinite(screenX) ? screenX : 0;
      startY = Number.isFinite(screenY) ? screenY : 0;
    }

    function onPointerMove(screenX, screenY) {
      if (!pointerDown) {
        return { dragging: false, dx: 0, dy: 0 };
      }
      const curX = Number.isFinite(screenX) ? screenX : startX;
      const curY = Number.isFinite(screenY) ? screenY : startY;
      const dx = curX - startX;
      const dy = curY - startY;

      if (!dragging && Math.hypot(dx, dy) > dragThresholdPx) {
        dragging = true;
      }

      return { dragging, dx, dy };
    }

    function onPointerUp() {
      if (!pointerDown) {
        return {
          clicked: false,
          dragged: false,
          playing: isPlaying(),
        };
      }
      const wasDragging = dragging;
      pointerDown = false;
      dragging = false;
      return {
        clicked: !wasDragging,
        dragged: wasDragging,
        playing: isPlaying(),
      };
    }

    function onPointerCancel() {
      pointerDown = false;
      dragging = false;
      return { playing: isPlaying() };
    }

    function setPlayMode(mode) {
      playMode = normalizePlayMode(mode);
      return { playing: isPlaying() };
    }

    return {
      onPointerEnter,
      onPointerLeave,
      onPointerDown,
      onPointerMove,
      onPointerUp,
      onPointerCancel,
      setPlayMode,
      isPlaying,
      isDragging: () => dragging,
      isHovered: () => hovered,
      getPlayMode: () => playMode,
    };
  }

  return {
    createInteractionController,
  };
});
