'use strict';

function extractDisplayRect(display) {
  const rect = display && (display.workArea || display.bounds || display);
  if (
    !rect ||
    !Number.isFinite(rect.x) ||
    !Number.isFinite(rect.y) ||
    !Number.isFinite(rect.width) ||
    !Number.isFinite(rect.height) ||
    rect.width <= 0 ||
    rect.height <= 0
  ) {
    return null;
  }
  return {
    x: rect.x,
    y: rect.y,
    width: rect.width,
    height: rect.height,
  };
}

function clampValue(value, min, max) {
  if (value < min) {
    return min;
  }
  if (value > max) {
    return max;
  }
  return value;
}

function getValidRangeForRect(rect, width, height, minVisible) {
  const effX = Math.min(minVisible, width, rect.width);
  const effY = Math.min(minVisible, height, rect.height);
  const minX = Math.ceil(rect.x + effX - width);
  const maxX = Math.max(minX, Math.floor(rect.x + rect.width - effX));
  const minY = Math.ceil(rect.y + effY - height);
  const maxY = Math.max(minY, Math.floor(rect.y + rect.height - effY));
  return { minX, maxX, minY, maxY };
}

/**
 * Clamps floating companion window coordinates so at least `minVisible` px remain
 * horizontally and vertically inside at least one connected display.
 */
function clampToDisplays(x, y, width, height, displays, minVisible = 48) {
  const rx = Number.isFinite(x) ? Math.round(x) : 0;
  const ry = Number.isFinite(y) ? Math.round(y) : 0;
  const w = Number.isFinite(width) && width > 0 ? Math.round(width) : 1;
  const h = Number.isFinite(height) && height > 0 ? Math.round(height) : 1;
  const visible = Number.isFinite(minVisible) && minVisible > 0 ? Math.round(minVisible) : 48;

  const rects = Array.isArray(displays)
    ? displays.map(extractDisplayRect).filter((rect) => rect !== null)
    : [];

  if (rects.length === 0) {
    return { x: rx, y: ry };
  }

  let bestX = rx;
  let bestY = ry;
  let bestDistSq = Number.POSITIVE_INFINITY;

  for (const rect of rects) {
    const range = getValidRangeForRect(rect, w, h, visible);
    if (rx >= range.minX && rx <= range.maxX && ry >= range.minY && ry <= range.maxY) {
      return { x: rx, y: ry };
    }

    const candidateX = clampValue(rx, range.minX, range.maxX);
    const candidateY = clampValue(ry, range.minY, range.maxY);
    const dx = rx - candidateX;
    const dy = ry - candidateY;
    const distSq = dx * dx + dy * dy;

    if (distSq < bestDistSq) {
      bestDistSq = distSq;
      bestX = candidateX;
      bestY = candidateY;
    }
  }

  return { x: bestX, y: bestY };
}

module.exports = {
  clampToDisplays,
};
