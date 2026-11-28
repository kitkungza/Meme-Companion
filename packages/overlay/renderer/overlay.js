(function () {
  'use strict';

  const MIN_SIZE_PX = 100;
  const MAX_SIZE_PX = 280;
  const WHEEL_STEP_PX = 16;

  const api = window.companionApi;
  const InteractionState = window.InteractionState;
  const MemeRigs = window.MemeRigs;
  const MemeSoundEngine = window.MemeSoundEngine;

  const stageEl = document.getElementById('stage');
  const frameEl = document.getElementById('character-frame');
  const assetHostEl = document.getElementById('asset-host');
  const captionEl = document.getElementById('caption-pill');

  if (!api || !InteractionState || !MemeRigs || !stageEl || !frameEl || !assetHostEl || !captionEl) {
    return;
  }

  const controller = InteractionState.createInteractionController({
    playMode: 'hover',
    dragThresholdPx: 4,
  });

  const soundEngine = MemeSoundEngine
    ? MemeSoundEngine.createSoundEngine({
        fetchAudioDataUrl: api.fetchImageDataUrl,
        preset: 'lalala',
        muted: false,
      })
    : null;

  let currentCompanion = null;
  let currentAssetKey = null;
  let activePlayer = null;
  let lastInteractive = false;
  let currentPoseCycleMs = 2500;
  let clickBurstTimer = null;
  let clickBurstActive = false;

  let activePointerId = null;
  let startWinX = 0;
  let startWinY = 0;
  let startPointerScreenX = 0;
  let startPointerScreenY = 0;
  let dragRafId = null;
  let pendingDragPos = null;
  let wheelSyncTimer = null;

  function positiveInt(value) {
    if (typeof value === 'number' && Number.isFinite(value)) {
      const floored = Math.floor(value);
      return floored >= 1 ? floored : null;
    }
    return null;
  }

  function inferSpritesheetGrid(width, height, petJson) {
    if (petJson && typeof petJson === 'object') {
      const frameWidth = positiveInt(petJson.frameWidth ?? petJson.frame_width);
      const frameHeight = positiveInt(petJson.frameHeight ?? petJson.frame_height);

      if (frameWidth !== null && frameHeight !== null) {
        const explicitCols = positiveInt(petJson.cols ?? petJson.columns);
        const explicitRows = positiveInt(petJson.rows);
        const cols =
          explicitCols ??
          (Number.isFinite(width) && width >= frameWidth ? Math.floor(width / frameWidth) : 1);
        const rows =
          explicitRows ??
          (Number.isFinite(height) && height >= frameHeight ? Math.floor(height / frameHeight) : 1);
        const frameCount =
          positiveInt(petJson.frameCount ?? petJson.frame_count ?? petJson.frames) ?? cols * rows;
        const fps = positiveInt(petJson.fps ?? petJson.frameRate ?? petJson.frame_rate) ?? 8;

        return {
          frameWidth,
          frameHeight,
          cols: Math.max(1, cols),
          rows: Math.max(1, rows),
          frameCount: Math.max(1, frameCount),
          fps: Math.max(1, Math.min(30, fps)),
        };
      }
    }

    const safeWidth = Number.isFinite(width) ? Math.floor(width) : 0;
    const safeHeight = Number.isFinite(height) ? Math.floor(height) : 0;

    if (safeWidth > safeHeight && safeHeight > 0 && safeWidth % safeHeight === 0) {
      const cols = safeWidth / safeHeight;
      return {
        frameWidth: safeHeight,
        frameHeight: safeHeight,
        cols,
        rows: 1,
        frameCount: cols,
        fps: 8,
      };
    }

    if (safeWidth === safeHeight && safeWidth >= 256 && safeWidth % 4 === 0) {
      const frameSize = safeWidth / 4;
      return {
        frameWidth: frameSize,
        frameHeight: frameSize,
        cols: 4,
        rows: 4,
        frameCount: 16,
        fps: 8,
      };
    }

    return {
      frameWidth: Math.max(1, safeWidth),
      frameHeight: Math.max(1, safeHeight),
      cols: 1,
      rows: 1,
      frameCount: 1,
      fps: 8,
    };
  }

  function setWindowInteractive(interactive) {
    const next = Boolean(interactive);
    if (next === lastInteractive) {
      return;
    }
    lastInteractive = next;
    api.setInteractive(next);
  }

  function updateCaption(text) {
    const clean = typeof text === 'string' ? text.trim() : '';
    captionEl.textContent = clean;
    if (clean.length > 0) {
      captionEl.classList.add('has-caption');
    } else {
      captionEl.classList.remove('has-caption');
    }
  }

  function applySizeCss(sizePx) {
    const clamped = Math.max(MIN_SIZE_PX, Math.min(MAX_SIZE_PX, Math.round(sizePx)));
    stageEl.style.setProperty('--companion-size', `${clamped}px`);
  }

  function getDefaultRigSoundPreset(asset) {
    if (!asset || asset.type !== 'builtin-rig') {
      return 'lalala';
    }
    if (asset.rigId === 'bongo-cat') {
      return 'bongo';
    }
    if (asset.rigId === 'oiia-cat') {
      return 'oiia';
    }
    if (asset.rigId === 'doro-chibi') {
      return 'boing';
    }
    return 'lalala';
  }

  function resolveEffectiveAudioPath(companion) {
    if (!companion) {
      return '';
    }
    if (typeof companion.audioPath === 'string' && companion.audioPath.trim()) {
      return companion.audioPath.trim();
    }
    if (companion.asset && typeof companion.asset.audioPath === 'string' && companion.asset.audioPath.trim()) {
      return companion.asset.audioPath.trim();
    }
    return '';
  }

  function isRigUsingOwnSynth(companion) {
    if (!companion || !companion.asset || companion.asset.type !== 'builtin-rig') {
      return false;
    }
    if (resolveEffectiveAudioPath(companion)) {
      return false;
    }
    const preset = companion.soundPreset;
    if (!preset) {
      return true;
    }
    return preset === getDefaultRigSoundPreset(companion.asset);
  }

  function syncSoundEngine(companion, playing) {
    if (!soundEngine || !companion) {
      return;
    }
    const audioPath = resolveEffectiveAudioPath(companion);
    const rigOwnsSynth = isRigUsingOwnSynth(companion);
    const preset = companion.soundPreset || (audioPath ? 'custom' : getDefaultRigSoundPreset(companion.asset));
    soundEngine.setPreset(preset);
    soundEngine.setCustomAudioPath(audioPath);
    soundEngine.setMuted(Boolean(companion.muted));
    soundEngine.setSuppressed(rigOwnsSynth);
    soundEngine.setPlaying(Boolean(playing));
    if (activePlayer && typeof activePlayer.setMuted === 'function') {
      activePlayer.setMuted(rigOwnsSynth ? Boolean(companion.muted) : true);
    }
  }

  function syncPlayingState(playing) {
    const boolPlaying = Boolean(playing) || clickBurstActive;
    stageEl.classList.toggle('is-playing', boolPlaying);
    if (activePlayer && typeof activePlayer.setPlaying === 'function') {
      activePlayer.setPlaying(boolPlaying);
    }
    if (activePlayer && typeof activePlayer.getCaption === 'function') {
      updateCaption(activePlayer.getCaption());
    }
    if (currentCompanion) {
      syncSoundEngine(currentCompanion, boolPlaying);
    }
  }

  function triggerClickBurst() {
    clickBurstActive = true;
    if (clickBurstTimer !== null) {
      clearTimeout(clickBurstTimer);
    }
    if (soundEngine && currentCompanion) {
      syncSoundEngine(currentCompanion, true);
      soundEngine.playClickBurst();
    }
    syncPlayingState(true);
    clickBurstTimer = setTimeout(() => {
      clickBurstTimer = null;
      clickBurstActive = false;
      syncPlayingState(controller.isPlaying());
    }, 1400);
  }

  function triggerClickPop() {
    frameEl.classList.remove('is-popping');
    void frameEl.offsetWidth;
    frameEl.classList.add('is-popping');
  }

  function isPointInsideHitRegion(clientX, clientY) {
    if (!currentCompanion || !Number.isFinite(clientX) || !Number.isFinite(clientY)) {
      return false;
    }

    const rect = frameEl.getBoundingClientRect();
    if (rect.width > 0 && rect.height > 0) {
      const cx = rect.left + rect.width / 2;
      const cy = rect.top + rect.height / 2;
      const rx = rect.width * 0.45;
      const ry = rect.height * 0.46;
      const norm = ((clientX - cx) / rx) ** 2 + ((clientY - cy) / ry) ** 2;
      if (norm <= 1.08) {
        return true;
      }
    }

    if (stageEl.classList.contains('is-playing') && captionEl.classList.contains('has-caption')) {
      const capRect = captionEl.getBoundingClientRect();
      if (
        capRect.width > 0 &&
        capRect.height > 0 &&
        clientX >= capRect.left &&
        clientX <= capRect.right &&
        clientY >= capRect.top &&
        clientY <= capRect.bottom
      ) {
        return true;
      }
    }

    return false;
  }

  function renderFallbackBadge(message) {
    const badge = document.createElement('div');
    badge.className = 'fallback-badge';

    const icon = document.createElement('div');
    icon.className = 'fallback-badge-icon';
    icon.textContent = '(x_x)';

    const label = document.createElement('div');
    label.textContent = message || 'Media unavailable';

    badge.appendChild(icon);
    badge.appendChild(label);
    assetHostEl.innerHTML = '';
    assetHostEl.appendChild(badge);
  }

  function createAnimatedImagePlayer(asset, companion) {
    const container = document.createElement('div');
    container.className = 'media-container';

    const freezeCanvas = document.createElement('canvas');
    freezeCanvas.className = 'media-canvas';

    const liveImg = document.createElement('img');
    liveImg.className = 'media-live';
    liveImg.alt = companion.name || 'Meme Companion';
    liveImg.draggable = false;
    liveImg.style.display = 'none';

    container.appendChild(freezeCanvas);
    container.appendChild(liveImg);
    assetHostEl.innerHTML = '';
    assetHostEl.appendChild(container);

    let destroyed = false;
    let playing = false;
    let cachedDataUrl = null;
    let frameReady = false;

    function applyPlayVisual() {
      if (destroyed) {
        return;
      }
      if (playing && cachedDataUrl) {
        if (liveImg.getAttribute('src') !== cachedDataUrl) {
          liveImg.onload = () => {
            if (!destroyed && playing) {
              liveImg.style.display = 'block';
              freezeCanvas.style.display = 'none';
            }
          };
          liveImg.src = cachedDataUrl;
        }
        if (liveImg.complete) {
          liveImg.style.display = 'block';
          freezeCanvas.style.display = 'none';
        }
      } else {
        if (frameReady) {
          freezeCanvas.style.display = 'block';
        }
        liveImg.style.display = 'none';
        liveImg.removeAttribute('src');
      }
    }

    api
      .fetchImageDataUrl(asset.imageUrl)
      .then((res) => {
        if (destroyed) {
          return;
        }
        if (!res || !res.ok || !res.dataUrl) {
          renderFallbackBadge((res && res.error) || 'Image unavailable');
          return;
        }

        const probe = new Image();
        probe.onload = () => {
          if (destroyed) {
            return;
          }
          const w = Math.max(1, probe.naturalWidth || 180);
          const h = Math.max(1, probe.naturalHeight || 180);
          freezeCanvas.width = w;
          freezeCanvas.height = h;
          if (w <= 64 && h <= 64) {
            freezeCanvas.classList.add('is-pixel-art');
            liveImg.classList.add('is-pixel-art');
          }
          const ctx = freezeCanvas.getContext('2d');
          if (ctx) {
            ctx.clearRect(0, 0, w, h);
            ctx.drawImage(probe, 0, 0, w, h);
          }
          cachedDataUrl = res.dataUrl;
          frameReady = true;
          applyPlayVisual();
        };
        probe.onerror = () => {
          if (!destroyed) {
            renderFallbackBadge('Failed to decode image');
          }
        };
        probe.src = res.dataUrl;
      })
      .catch(() => {
        if (!destroyed) {
          renderFallbackBadge('Image load error');
        }
      });

    return {
      setPlaying(nextPlaying) {
        playing = Boolean(nextPlaying);
        applyPlayVisual();
      },
      setMuted() {},
      setPoseIndex() {},
      nextPose() {
        return 0;
      },
      getCaption() {
        return typeof asset.caption === 'string' ? asset.caption : '';
      },
      destroy() {
        destroyed = true;
        liveImg.onload = null;
        liveImg.removeAttribute('src');
        assetHostEl.innerHTML = '';
      },
    };
  }

  function createCodexSpritesheetPlayer(asset, companion) {
    const container = document.createElement('div');
    container.className = 'media-container';

    const canvas = document.createElement('canvas');
    canvas.className = 'media-canvas';
    container.appendChild(canvas);
    assetHostEl.innerHTML = '';
    assetHostEl.appendChild(container);

    let destroyed = false;
    let playing = false;
    let sheetImg = null;
    let grid = null;
    let rafId = null;
    let frameIndex = 0;
    let lastFrameAt = 0;

    function drawFrame(index) {
      if (destroyed || !sheetImg || !grid) {
        return;
      }
      const ctx = canvas.getContext('2d');
      if (!ctx) {
        return;
      }
      const safeIndex = ((index % grid.frameCount) + grid.frameCount) % grid.frameCount;
      const col = safeIndex % grid.cols;
      const row = Math.floor(safeIndex / grid.cols);
      const sx = col * grid.frameWidth;
      const sy = row * grid.frameHeight;

      ctx.clearRect(0, 0, canvas.width, canvas.height);
      ctx.drawImage(
        sheetImg,
        sx,
        sy,
        grid.frameWidth,
        grid.frameHeight,
        0,
        0,
        canvas.width,
        canvas.height,
      );
    }

    function stopLoop() {
      if (rafId !== null) {
        cancelAnimationFrame(rafId);
        rafId = null;
      }
    }

    function stepLoop(ts) {
      if (destroyed || !playing || !grid) {
        rafId = null;
        return;
      }
      const intervalMs = 1000 / grid.fps;
      if (!lastFrameAt) {
        lastFrameAt = ts;
      }
      if (ts - lastFrameAt >= intervalMs) {
        const steps = Math.max(1, Math.floor((ts - lastFrameAt) / intervalMs));
        lastFrameAt += steps * intervalMs;
        frameIndex = (frameIndex + steps) % grid.frameCount;
        drawFrame(frameIndex);
      }
      rafId = requestAnimationFrame(stepLoop);
    }

    function syncLoop() {
      if (!sheetImg || !grid) {
        return;
      }
      if (playing && grid.frameCount > 1) {
        if (rafId === null) {
          lastFrameAt = 0;
          rafId = requestAnimationFrame(stepLoop);
        }
      } else {
        stopLoop();
        frameIndex = 0;
        drawFrame(0);
      }
    }

    const imagePromise = api.fetchImageDataUrl(asset.spritesheetUrl);
    const jsonPromise =
      typeof asset.petJsonUrl === 'string' && asset.petJsonUrl.trim().length > 0 && api.fetchJson
        ? api.fetchJson(asset.petJsonUrl).catch(() => null)
        : Promise.resolve(null);

    Promise.all([imagePromise, jsonPromise])
      .then(([imageRes, jsonRes]) => {
        if (destroyed) {
          return;
        }
        if (!imageRes || !imageRes.ok || !imageRes.dataUrl) {
          renderFallbackBadge((imageRes && imageRes.error) || 'Spritesheet unavailable');
          return;
        }

        const img = new Image();
        img.onload = () => {
          if (destroyed) {
            return;
          }
          const petJson = jsonRes && jsonRes.ok ? jsonRes.data : undefined;
          const inferred = inferSpritesheetGrid(img.naturalWidth, img.naturalHeight, petJson);
          inferred.frameCount = Math.max(
            1,
            Math.min(inferred.cols * inferred.rows, inferred.frameCount),
          );

          sheetImg = img;
          grid = inferred;
          canvas.width = inferred.frameWidth;
          canvas.height = inferred.frameHeight;
          if (inferred.frameWidth <= 96 && inferred.frameHeight <= 96) {
            canvas.classList.add('is-pixel-art');
          }
          drawFrame(0);
          syncLoop();
        };
        img.onerror = () => {
          if (!destroyed) {
            renderFallbackBadge('Invalid spritesheet image');
          }
        };
        img.src = imageRes.dataUrl;
      })
      .catch(() => {
        if (!destroyed) {
          renderFallbackBadge('Spritesheet load error');
        }
      });

    return {
      setPlaying(nextPlaying) {
        playing = Boolean(nextPlaying);
        syncLoop();
      },
      setMuted() {},
      setPoseIndex() {},
      nextPose() {
        return 0;
      },
      getCaption() {
        return typeof asset.caption === 'string' ? asset.caption : companion.name || '';
      },
      destroy() {
        destroyed = true;
        stopLoop();
        sheetImg = null;
        assetHostEl.innerHTML = '';
      },
    };
  }

  function createPlayerForCompanion(companion) {
    const asset = companion.asset || {};
    if (asset.type === 'animated-image') {
      return createAnimatedImagePlayer(asset, companion);
    }
    if (asset.type === 'codex-spritesheet') {
      return createCodexSpritesheetPlayer(asset, companion);
    }
    return MemeRigs.createMemeRig(assetHostEl, asset.rigId || 'aemeath-lalala', {
      lockedPoseId: asset.lockedPoseId,
      poseIndex: companion.poseIndex,
      muted: isRigUsingOwnSynth(companion) ? companion.muted : true,
      cycleMs: currentPoseCycleMs,
      caption: asset.caption,
      onPoseChange: (_idx, pose) => {
        if (pose && !asset.caption) {
          updateCaption(pose.caption);
        }
      },
    });
  }

  function getAssetKey(asset) {
    if (!asset || typeof asset !== 'object') {
      return 'none';
    }
    switch (asset.type) {
      case 'animated-image':
        return `img:${asset.imageUrl || ''}:${asset.caption || ''}`;
      case 'codex-spritesheet':
        return `sheet:${asset.slug || ''}:${asset.spritesheetUrl || ''}:${asset.petJsonUrl || ''}:${asset.caption || ''}`;
      case 'builtin-rig':
      default:
        return `rig:${asset.rigId || 'aemeath-lalala'}:${asset.lockedPoseId || ''}:${asset.caption || ''}`;
    }
  }

  function applyCompanionState(companion) {
    if (!companion || typeof companion !== 'object') {
      return;
    }

    if (typeof companion.poseCycleMs === 'number' && Number.isFinite(companion.poseCycleMs)) {
      currentPoseCycleMs = companion.poseCycleMs;
    }

    const prevCompanion = currentCompanion;
    currentCompanion = companion;

    applySizeCss(companion.size || 180);

    const nextAssetKey = getAssetKey(companion.asset);
    if (nextAssetKey !== currentAssetKey) {
      if (activePlayer && typeof activePlayer.destroy === 'function') {
        activePlayer.destroy();
      }
      currentAssetKey = nextAssetKey;
      activePlayer = createPlayerForCompanion(companion);
    } else if (activePlayer) {
      if (
        prevCompanion &&
        prevCompanion.poseIndex !== companion.poseIndex &&
        typeof activePlayer.setPoseIndex === 'function'
      ) {
        activePlayer.setPoseIndex(companion.poseIndex);
      }
      if (
        prevCompanion &&
        prevCompanion.muted !== companion.muted &&
        typeof activePlayer.setMuted === 'function'
      ) {
        activePlayer.setMuted(Boolean(companion.muted));
      }
      if (typeof activePlayer.setCycleMs === 'function') {
        activePlayer.setCycleMs(currentPoseCycleMs);
      }
    }

    const playRes = controller.setPlayMode(companion.playMode === 'always' ? 'always' : 'hover');
    syncPlayingState(playRes.playing);

    if (
      prevCompanion &&
      soundEngine &&
      !companion.muted &&
      (prevCompanion.soundPreset !== companion.soundPreset ||
        prevCompanion.audioPath !== companion.audioPath)
    ) {
      soundEngine.playClickBurst();
    }
  }

  function handleHoverMove(e) {
    if (!currentCompanion || activePointerId !== null || controller.isDragging()) {
      return;
    }
    const inside = isPointInsideHitRegion(e.clientX, e.clientY);
    setWindowInteractive(inside);

    if (inside && !controller.isHovered()) {
      const res = controller.onPointerEnter();
      syncPlayingState(res.playing);
    } else if (!inside && controller.isHovered()) {
      const res = controller.onPointerLeave();
      syncPlayingState(res.playing);
    }
  }

  window.addEventListener('mousemove', handleHoverMove);

  document.addEventListener('mouseleave', () => {
    if (activePointerId !== null || controller.isDragging()) {
      return;
    }
    const res = controller.onPointerLeave();
    syncPlayingState(res.playing);
    setWindowInteractive(false);
  });

  stageEl.addEventListener('pointerdown', (e) => {
    if (!currentCompanion || e.button !== 0) {
      return;
    }
    if (!isPointInsideHitRegion(e.clientX, e.clientY)) {
      return;
    }

    setWindowInteractive(true);
    if (!controller.isHovered()) {
      const enterRes = controller.onPointerEnter();
      syncPlayingState(enterRes.playing);
    }

    activePointerId = e.pointerId;
    startWinX = Number.isFinite(window.screenX) ? window.screenX : currentCompanion.x;
    startWinY = Number.isFinite(window.screenY) ? window.screenY : currentCompanion.y;
    startPointerScreenX = Number.isFinite(e.screenX) ? e.screenX : 0;
    startPointerScreenY = Number.isFinite(e.screenY) ? e.screenY : 0;
    pendingDragPos = null;

    controller.onPointerDown(startPointerScreenX, startPointerScreenY);
    try {
      stageEl.setPointerCapture(e.pointerId);
    } catch {
      // Ignore synthetic events without active pointer capture.
    }
  });

  window.addEventListener('pointermove', (e) => {
    if (activePointerId === null || (e.pointerId !== undefined && e.pointerId !== activePointerId)) {
      return;
    }
    const curScreenX = Number.isFinite(e.screenX) ? e.screenX : startPointerScreenX;
    const curScreenY = Number.isFinite(e.screenY) ? e.screenY : startPointerScreenY;
    const moveRes = controller.onPointerMove(curScreenX, curScreenY);

    if (moveRes.dragging) {
      stageEl.classList.add('is-dragging');
      syncPlayingState(controller.isPlaying());
      pendingDragPos = {
        x: Math.round(startWinX + moveRes.dx),
        y: Math.round(startWinY + moveRes.dy),
      };
      if (dragRafId === null) {
        dragRafId = requestAnimationFrame(() => {
          dragRafId = null;
          if (pendingDragPos && controller.isDragging()) {
            api.setPosition(pendingDragPos.x, pendingDragPos.y);
          }
        });
      }
    }
  });

  function finishPointerInteraction(e, cancelled) {
    if (activePointerId === null || (e.pointerId !== undefined && e.pointerId !== activePointerId)) {
      return;
    }

    if (dragRafId !== null) {
      cancelAnimationFrame(dragRafId);
      dragRafId = null;
    }

    const pointerId = activePointerId;
    activePointerId = null;
    stageEl.classList.remove('is-dragging');

    try {
      if (stageEl.hasPointerCapture && stageEl.hasPointerCapture(pointerId)) {
        stageEl.releasePointerCapture(pointerId);
      }
    } catch {
      // Ignore release failure.
    }

    if (cancelled) {
      pendingDragPos = null;
      controller.onPointerCancel();
      if (Number.isFinite(e.clientX) && Number.isFinite(e.clientY)) {
        const stillInside = isPointInsideHitRegion(e.clientX, e.clientY);
        if (stillInside && !controller.isHovered()) {
          controller.onPointerEnter();
        } else if (!stillInside && controller.isHovered()) {
          controller.onPointerLeave();
        }
        setWindowInteractive(stillInside);
      } else {
        if (controller.isHovered()) {
          controller.onPointerLeave();
        }
        setWindowInteractive(false);
      }
      syncPlayingState(controller.isPlaying());
      return;
    }

    const upRes = controller.onPointerUp();
    if (upRes.dragged) {
      const endScreenX = Number.isFinite(e.screenX) ? e.screenX : startPointerScreenX;
      const endScreenY = Number.isFinite(e.screenY) ? e.screenY : startPointerScreenY;
      const finalX = Math.round(startWinX + (endScreenX - startPointerScreenX));
      const finalY = Math.round(startWinY + (endScreenY - startPointerScreenY));
      pendingDragPos = null;
      if (currentCompanion) {
        currentCompanion.x = finalX;
        currentCompanion.y = finalY;
      }
      api.reportMoved(finalX, finalY);
    } else if (upRes.clicked) {
      triggerClickPop();
      triggerClickBurst();
      if (
        currentCompanion &&
        currentCompanion.asset &&
        currentCompanion.asset.type === 'builtin-rig' &&
        currentCompanion.asset.rigId === 'aemeath-lalala' &&
        !currentCompanion.asset.lockedPoseId &&
        activePlayer &&
        typeof activePlayer.nextPose === 'function'
      ) {
        const nextPoseIndex = activePlayer.nextPose();
        currentCompanion.poseIndex = nextPoseIndex;
        updateCaption(activePlayer.getCaption());
        api.reportUpdated({ poseIndex: nextPoseIndex });
      }
    }

    if (Number.isFinite(e.clientX) && Number.isFinite(e.clientY)) {
      const stillInside = isPointInsideHitRegion(e.clientX, e.clientY);
      if (stillInside && !controller.isHovered()) {
        controller.onPointerEnter();
      } else if (!stillInside && controller.isHovered()) {
        controller.onPointerLeave();
      }
      setWindowInteractive(stillInside);
    } else {
      if (controller.isHovered()) {
        controller.onPointerLeave();
      }
      setWindowInteractive(false);
    }
    syncPlayingState(controller.isPlaying());
  }

  window.addEventListener('pointerup', (e) => finishPointerInteraction(e, false));
  window.addEventListener('pointercancel', (e) => finishPointerInteraction(e, true));

  window.addEventListener('contextmenu', (e) => {
    e.preventDefault();
    if (!currentCompanion) {
      return;
    }
    api.openContextMenu();
  });

  window.addEventListener(
    'wheel',
    (e) => {
      if (!currentCompanion) {
        return;
      }
      if (!Number.isFinite(e.deltaY) || e.deltaY === 0) {
        return;
      }
      if (!lastInteractive && !isPointInsideHitRegion(e.clientX, e.clientY)) {
        return;
      }
      e.preventDefault();

      const direction = e.deltaY < 0 ? 1 : -1;
      const curSize = Number.isFinite(currentCompanion.size) ? currentCompanion.size : 180;
      const nextSize = Math.max(
        MIN_SIZE_PX,
        Math.min(MAX_SIZE_PX, Math.round(curSize + direction * WHEEL_STEP_PX)),
      );
      if (nextSize === curSize) {
        return;
      }

      currentCompanion.size = nextSize;
      applySizeCss(nextSize);
      if (typeof api.setSize === 'function') {
        api.setSize(nextSize);
      }
      if (wheelSyncTimer !== null) {
        clearTimeout(wheelSyncTimer);
      }
      wheelSyncTimer = setTimeout(() => {
        wheelSyncTimer = null;
        if (currentCompanion) {
          api.reportUpdated({ size: currentCompanion.size });
        }
      }, 60);
    },
    { passive: false },
  );

  window.addEventListener('beforeunload', () => {
    if (dragRafId !== null) {
      cancelAnimationFrame(dragRafId);
      dragRafId = null;
    }
    if (wheelSyncTimer !== null) {
      clearTimeout(wheelSyncTimer);
      wheelSyncTimer = null;
    }
    if (clickBurstTimer !== null) {
      clearTimeout(clickBurstTimer);
      clickBurstTimer = null;
    }
    if (soundEngine && typeof soundEngine.destroy === 'function') {
      soundEngine.destroy();
    }
    if (activePlayer && typeof activePlayer.destroy === 'function') {
      activePlayer.destroy();
      activePlayer = null;
    }
  });

  api.onInit(applyCompanionState);
  api.onUpdate(applyCompanionState);
})();
