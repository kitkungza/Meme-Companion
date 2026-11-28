(function () {
  'use strict';

  const vscode = acquireVsCodeApi();

  const state = {
    activeTab: 'builtin',
    builtinCatalog: [],
    companions: [],
    savedCount: 0,
    customItems: [],
    overlayStatus: { state: 'disconnected' },
    presetTags: [],
    soundPresets: [
      { id: 'lalala', label: 'Lalala Meme ♪' },
      { id: 'pipipi', label: 'Pipipi / Fei-Fei ⚡' },
      { id: 'honk', label: 'Beep-Beep Honk 🚗' },
      { id: 'boing', label: 'Cartoon Boing 🎈' },
      { id: 'bongo', label: 'Bongo Tap 🥁' },
      { id: 'oiia', label: 'OIIA Spin 🌀' },
      { id: 'sparkle', label: 'Anime Sparkle ✨' },
      { id: 'custom', label: 'Custom Audio 🎵' },
    ],
    curatedSites: [],
    maxCompanions: 8,
    poseCycleMs: 2500,
    sevenTvLoaded: false,
    sevenTvQuery: 'aemeath',
    sevenTvItems: [],
    codexLoaded: false,
    codexLoading: false,
    codexSearchTimer: null,
    codexItems: [],
    codexTotalCount: 0,
    codexQuery: '',
    codexTag: '',
    pickedImagePath: '',
    pickedImagePreview: '',
    pickedAudioPath: '',
    previewTimer: null,
    previewPoseIdx: 0,
    previewItem: null,
  };

  const els = {
    statusPill: document.getElementById('status-pill'),
    btnRestoreOverlay: document.getElementById('btn-restore-overlay'),
    btnStopOverlay: document.getElementById('btn-stop-overlay'),
    toastBanner: document.getElementById('toast-banner'),
    missingBanner: document.getElementById('missing-runtime-banner'),
    missingReason: document.getElementById('missing-runtime-reason'),
    previewCard: document.getElementById('live-preview-box'),
    previewTitle: document.getElementById('preview-title'),
    previewStage: document.getElementById('preview-stage'),
    previewVisual: document.getElementById('preview-visual'),
    previewCaption: document.getElementById('preview-caption'),
    activeHeadingLabel: document.getElementById('active-heading-label'),
    activeCountBadge: document.getElementById('active-count-badge'),
    activeList: document.getElementById('active-list'),
    builtinGrid: document.getElementById('builtin-grid'),
    form7tv: document.getElementById('form-7tv'),
    input7tv: document.getElementById('input-7tv'),
    chips7tv: document.getElementById('chips-7tv'),
    status7tv: document.getElementById('status-7tv'),
    grid7tv: document.getElementById('grid-7tv'),
    inputCodex: document.getElementById('input-codex'),
    chipsCodex: document.getElementById('chips-codex'),
    statusCodex: document.getElementById('status-codex'),
    gridCodex: document.getElementById('grid-codex'),
    customUrlInput: document.getElementById('custom-url-input'),
    customUrlCaption: document.getElementById('custom-url-caption'),
    pickedImageLabel: document.getElementById('picked-image-label'),
    pickedAudioLabel: document.getElementById('picked-audio-label'),
    btnClearAudio: document.getElementById('btn-clear-audio'),
    customLocalName: document.getElementById('custom-local-name'),
    customLocalCaption: document.getElementById('custom-local-caption'),
    customCountBadge: document.getElementById('custom-count-badge'),
    customList: document.getElementById('custom-list'),
    curatedSitesList: document.getElementById('curated-sites-list'),
  };

  const AEMEATH_CAPTIONS = [
    'lalalalalalalalala',
    '飞飞飞飞飞飞飞飞',
    '啦啦啦啦啦啦啦啦啦',
    '啦啦啦啦啦啦啦啦啦',
    'lalalalalalalalala',
    '啦啦啦啦~',
  ];

  const SVG_NS = 'http://www.w3.org/2000/svg';

  function svgEl(tag, attrs, children) {
    const el = document.createElementNS(SVG_NS, tag);
    if (attrs) {
      for (const [k, v] of Object.entries(attrs)) {
        el.setAttribute(k, String(v));
      }
    }
    if (Array.isArray(children)) {
      for (const child of children) {
        if (child) {
          el.appendChild(child);
        }
      }
    }
    return el;
  }

  function buildBuiltinSvgBadge(asset) {
    const rigId = asset && asset.rigId ? asset.rigId : 'aemeath-lalala';
    const pose = asset && asset.lockedPoseId ? asset.lockedPoseId : 'pack';

    if (rigId === 'bongo-cat') {
      return svgEl('svg', { viewBox: '0 0 64 64', class: 'rig-svg' }, [
        svgEl('path', { d: 'M14 42 Q18 16 24 14 L29 22 Q32 21 35 22 L40 14 Q46 16 50 42 Z', fill: '#fff7fb', stroke: '#362b3a', 'stroke-width': '2.4' }),
        svgEl('circle', { cx: '26', cy: '31', r: '2.2', fill: '#362b3a' }),
        svgEl('circle', { cx: '38', cy: '31', r: '2.2', fill: '#362b3a' }),
        svgEl('ellipse', { cx: '22', cy: '47', rx: '9', ry: '5', fill: '#e08b4f', stroke: '#362b3a', 'stroke-width': '2' }),
        svgEl('ellipse', { cx: '42', cy: '47', rx: '9', ry: '5', fill: '#e08b4f', stroke: '#362b3a', 'stroke-width': '2' }),
        svgEl('path', { d: 'M18 40 L24 46 M46 40 L40 46', stroke: '#362b3a', 'stroke-width': '3', 'stroke-linecap': 'round' }),
      ]);
    }

    if (rigId === 'oiia-cat') {
      return svgEl('svg', { viewBox: '0 0 64 64', class: 'rig-svg rig-spin' }, [
        svgEl('circle', { cx: '32', cy: '34', r: '22', fill: 'none', stroke: '#8be9fd', 'stroke-width': '2', 'stroke-dasharray': '6 5' }),
        svgEl('path', { d: 'M18 39 L20 18 L27 25 Q32 23 37 25 L44 18 L46 39 Q32 49 18 39 Z', fill: '#b89f86', stroke: '#2c221d', 'stroke-width': '2.2' }),
        svgEl('circle', { cx: '27', cy: '32', r: '2.3', fill: '#1e1e1e' }),
        svgEl('circle', { cx: '37', cy: '32', r: '2.3', fill: '#1e1e1e' }),
        svgEl('ellipse', { cx: '32', cy: '37', rx: '3.2', ry: '2.2', fill: '#ff8da1' }),
      ]);
    }

    if (rigId === 'doro-chibi') {
      return svgEl('svg', { viewBox: '0 0 64 64', class: 'rig-svg' }, [
        svgEl('circle', { cx: '32', cy: '32', r: '18', fill: '#ffc0dd', stroke: '#3a2334', 'stroke-width': '2.2' }),
        svgEl('circle', { cx: '32', cy: '34', r: '13', fill: '#ffe8dc', stroke: '#3a2334', 'stroke-width': '2' }),
        svgEl('circle', { cx: '26', cy: '33', r: '2.2', fill: '#3a2334' }),
        svgEl('circle', { cx: '38', cy: '33', r: '2.2', fill: '#3a2334' }),
        svgEl('path', { d: 'M24 38 Q32 45 40 38', fill: 'none', stroke: '#d6336c', 'stroke-width': '2.4', 'stroke-linecap': 'round' }),
        svgEl('path', { d: 'M16 20 L24 14 L27 23 M48 20 L40 14 L37 23', fill: '#ffc0dd', stroke: '#3a2334', 'stroke-width': '2' }),
      ]);
    }

    // Aemeath base + pose-specific prop
    const propChildren = [];
    if (pose === 'bell' || pose === 'pack') {
      propChildren.push(
        svgEl('path', { d: 'M44 37 Q48 37 49 45 L41 45 Q42 37 44 37 Z', fill: '#ffd43b', stroke: '#4a3040', 'stroke-width': '1.6' }),
      );
    }
    if (pose === 'red-button') {
      propChildren.push(
        svgEl('rect', { x: '39', y: '44', width: '16', height: '8', rx: '3', fill: '#4a4e69' }),
        svgEl('ellipse', { cx: '47', cy: '44', rx: '6', ry: '3.2', fill: '#ff4d6d' }),
      );
    }
    if (pose === 'lightsticks') {
      propChildren.push(
        svgEl('line', { x1: '14', y1: '24', x2: '18', y2: '44', stroke: '#ff66c4', 'stroke-width': '4', 'stroke-linecap': 'round' }),
        svgEl('line', { x1: '50', y1: '24', x2: '46', y2: '44', stroke: '#b17dff', 'stroke-width': '4', 'stroke-linecap': 'round' }),
      );
    }
    if (pose === 'megaphone') {
      propChildren.push(
        svgEl('polygon', { points: '40,38 55,32 55,46 40,42', fill: '#ff8fa3', stroke: '#4a3040', 'stroke-width': '1.6' }),
      );
    }
    if (pose === 'headpat') {
      propChildren.push(
        svgEl('path', { d: 'M24 15 Q32 10 40 15 Q42 20 32 20 Q22 20 24 15 Z', fill: '#fff5f8', stroke: '#4a3040', 'stroke-width': '1.5' }),
        svgEl('path', { d: 'M48 22 C48 19 52 19 52 22 C52 19 56 19 56 22 C56 25 52 28 52 28 C52 28 48 25 48 22 Z', fill: '#ff5c8a' }),
      );
    }
    if (pose === 'cat-glasses') {
      propChildren.push(
        svgEl('rect', { x: '22', y: '30', width: '8', height: '6', rx: '1.5', fill: 'none', stroke: '#e63946', 'stroke-width': '1.8' }),
        svgEl('rect', { x: '34', y: '30', width: '8', height: '6', rx: '1.5', fill: 'none', stroke: '#e63946', 'stroke-width': '1.8' }),
        svgEl('line', { x1: '30', y1: '33', x2: '34', y2: '33', stroke: '#e63946', 'stroke-width': '1.6' }),
      );
    }

    const eyes =
      pose === 'lightsticks'
        ? [
            svgEl('path', { d: 'M24 31 L28 33 L24 35', fill: 'none', stroke: '#4a3040', 'stroke-width': '1.8', 'stroke-linecap': 'round' }),
            svgEl('path', { d: 'M40 31 L36 33 L40 35', fill: 'none', stroke: '#4a3040', 'stroke-width': '1.8', 'stroke-linecap': 'round' }),
          ]
        : pose === 'headpat'
          ? [
              svgEl('path', { d: 'M24 34 Q27 31 30 34', fill: 'none', stroke: '#4a3040', 'stroke-width': '1.8', 'stroke-linecap': 'round' }),
              svgEl('path', { d: 'M34 34 Q37 31 40 34', fill: 'none', stroke: '#4a3040', 'stroke-width': '1.8', 'stroke-linecap': 'round' }),
            ]
          : [
              svgEl('circle', { cx: '27', cy: '33', r: '2.1', fill: '#4a3040' }),
              svgEl('circle', { cx: '37', cy: '33', r: '2.1', fill: '#4a3040' }),
            ];

    return svgEl('svg', { viewBox: '0 0 64 64', class: 'rig-svg' }, [
      svgEl('path', { d: 'M14 22 A19 19 0 0 1 50 22', fill: 'none', stroke: '#72efdd', 'stroke-width': '2.4', 'stroke-dasharray': '10 4 8 4' }),
      svgEl('path', { d: 'M17 44 Q14 22 32 16 Q50 22 47 44 Z', fill: '#ff9ec7', stroke: '#4a3040', 'stroke-width': '2' }),
      svgEl('circle', { cx: '32', cy: '34', r: '12.5', fill: '#fff0e6', stroke: '#4a3040', 'stroke-width': '1.8' }),
      svgEl('path', { d: 'M20 30 Q26 22 32 27 Q38 22 44 30', fill: '#ff9ec7' }),
      svgEl('polygon', { points: '42,20 44,23 47,24 44,25 42,28 40,25 37,24 40,23', fill: '#ffd43b' }),
      ...eyes,
      svgEl('path', { d: 'M29 38 Q32 41 35 38', fill: 'none', stroke: '#d6336c', 'stroke-width': '1.8', 'stroke-linecap': 'round' }),
      svgEl('path', { d: 'M22 47 L42 47 L45 57 L19 57 Z', fill: '#ffffff', stroke: '#4a3040', 'stroke-width': '1.8' }),
      ...propChildren,
    ]);
  }

  function showToast(level, message) {
    if (!message) {
      els.toastBanner.classList.add('is-hidden');
      return;
    }
    els.toastBanner.textContent = message;
    els.toastBanner.classList.remove('is-hidden', 'is-error');
    if (level === 'error') {
      els.toastBanner.classList.add('is-error');
    }
    setTimeout(() => {
      if (els.toastBanner.textContent === message) {
        els.toastBanner.classList.add('is-hidden');
      }
    }, 5000);
  }

  function renderOverlayStatus() {
    const st = state.overlayStatus || { state: 'disconnected' };
    const pill = els.statusPill;
    pill.className = 'status-pill';

    if (st.state === 'connected') {
      pill.classList.add('status-connected');
      pill.textContent = 'Connected';
    } else if (st.state === 'connecting') {
      pill.classList.add('status-connecting');
      pill.textContent = 'Starting...';
    } else if (st.state === 'missing-runtime') {
      pill.classList.add('status-missing-runtime');
      pill.textContent = 'Setup Needed';
    } else if (st.state === 'error') {
      pill.classList.add('status-error');
      pill.textContent = 'Error';
    } else {
      pill.classList.add('status-disconnected');
      pill.textContent = 'Standby';
    }

    if (st.state === 'missing-runtime') {
      els.missingBanner.classList.remove('is-hidden');
      els.missingReason.textContent = st.message || 'Could not locate @meme-companion/overlay.';
    } else {
      els.missingBanner.classList.add('is-hidden');
    }

    const isLive = st.state === 'connected' || st.state === 'connecting';
    const hasStandby = (state.companions && state.companions.length > 0) || state.savedCount > 0;
    if (els.btnStopOverlay) {
      els.btnStopOverlay.classList.toggle('is-hidden', !isLive);
    }
    if (els.btnRestoreOverlay) {
      els.btnRestoreOverlay.classList.toggle(
        'is-hidden',
        isLive || st.state === 'missing-runtime' || !hasStandby,
      );
    }
  }

  function clearPreviewTimer() {
    if (state.previewTimer !== null) {
      clearInterval(state.previewTimer);
      state.previewTimer = null;
    }
  }

  function startPreviewCycleTimer() {
    clearPreviewTimer();
    const item = state.previewItem;
    if (
      !item ||
      !item.asset ||
      item.asset.type !== 'builtin-rig' ||
      item.asset.rigId !== 'aemeath-lalala' ||
      item.asset.lockedPoseId ||
      els.previewCard.classList.contains('is-hidden')
    ) {
      return;
    }
    state.previewTimer = setInterval(() => {
      state.previewPoseIdx = (state.previewPoseIdx + 1) % AEMEATH_CAPTIONS.length;
      els.previewCaption.textContent = AEMEATH_CAPTIONS[state.previewPoseIdx];
    }, state.poseCycleMs || 2500);
  }

  function openSidebarPreview(item) {
    clearPreviewTimer();
    state.previewItem = item;
    els.previewCard.classList.remove('is-hidden');
    els.previewTitle.textContent = `Preview: ${item.name}`;
    els.previewVisual.innerHTML = '';

    if (item.asset && item.asset.type === 'builtin-rig') {
      els.previewVisual.appendChild(buildBuiltinSvgBadge(item.asset));
      const isPack = item.asset.rigId === 'aemeath-lalala' && !item.asset.lockedPoseId;
      els.previewCaption.textContent =
        item.asset.caption || (isPack ? AEMEATH_CAPTIONS[0] : item.name);

      if (isPack) {
        state.previewPoseIdx = 0;
        startPreviewCycleTimer();
      }
      return;
    }

    const src =
      item.previewUrl ||
      (item.asset && (item.asset.imageUrl || item.asset.spritesheetUrl)) ||
      '';
    if (src) {
      const img = document.createElement('img');
      img.src = src;
      img.alt = item.name;
      if (item.category === 'codex-pet') {
        img.classList.add('is-spritesheet');
      }
      els.previewVisual.appendChild(img);
    }
    els.previewCaption.textContent =
      (item.asset && item.asset.caption) || item.name || 'Preview';
  }

  function renderActiveCompanions() {
    const list = state.companions || [];
    const st = state.overlayStatus || { state: 'disconnected' };
    const isConnected = st.state === 'connected';
    if (els.activeHeadingLabel) {
      els.activeHeadingLabel.textContent = isConnected
        ? 'Active on Screen'
        : list.length > 0
          ? 'Saved (Standby)'
          : 'Active on Screen';
    }
    els.activeCountBadge.textContent = `${list.length} / ${state.maxCompanions}`;
    els.activeList.innerHTML = '';

    if (list.length === 0) {
      const empty = document.createElement('div');
      empty.className = 'empty-note';
      empty.textContent =
        !isConnected && state.savedCount > 0
          ? `${state.savedCount} saved from previous session (auto-restore off). Summon below or click Restore.`
          : 'No floating companions yet — summon Aemeath or any meme below!';
      els.activeList.appendChild(empty);
      return;
    }

    for (const comp of list) {
      const card = document.createElement('div');
      card.className = 'active-chip';

      const top = document.createElement('div');
      top.className = 'active-chip-top';

      const nameEl = document.createElement('span');
      nameEl.className = 'active-chip-name';
      nameEl.textContent = comp.name;

      const metaEl = document.createElement('span');
      metaEl.className = 'active-chip-meta';
      metaEl.textContent = isConnected
        ? `${comp.size}px • ${comp.visible ? 'Visible' : 'Hidden'}`
        : `${comp.size}px • ${comp.visible ? 'Standby' : 'Standby (Hidden)'}`;

      top.appendChild(nameEl);
      top.appendChild(metaEl);

      const controls = document.createElement('div');
      controls.className = 'active-chip-controls';

      const modeBtn = document.createElement('button');
      modeBtn.type = 'button';
      modeBtn.className = `chip-ctrl-btn ${comp.playMode === 'always' ? 'is-on' : ''}`;
      modeBtn.textContent = comp.playMode === 'always' ? 'Always Play' : 'Hover Play';
      modeBtn.addEventListener('click', () => {
        vscode.postMessage({
          type: 'updateCompanion',
          id: comp.id,
          patch: { playMode: comp.playMode === 'always' ? 'hover' : 'always' },
        });
      });
      controls.appendChild(modeBtn);

      for (const preset of [
        { label: 'S', size: 120 },
        { label: 'M', size: 180 },
        { label: 'L', size: 240 },
      ]) {
        const sizeBtn = document.createElement('button');
        sizeBtn.type = 'button';
        sizeBtn.className = `chip-ctrl-btn ${Math.abs(comp.size - preset.size) <= 12 ? 'is-on' : ''}`;
        sizeBtn.textContent = preset.label;
        sizeBtn.title = `Resize to ${preset.size}px`;
        sizeBtn.addEventListener('click', () => {
          vscode.postMessage({
            type: 'updateCompanion',
            id: comp.id,
            patch: { size: preset.size },
          });
        });
        controls.appendChild(sizeBtn);
      }

      const muteBtn = document.createElement('button');
      muteBtn.type = 'button';
      muteBtn.className = `chip-ctrl-btn ${!comp.muted ? 'is-on' : ''}`;
      muteBtn.textContent = comp.muted ? 'Muted' : 'Sound ON';
      muteBtn.addEventListener('click', () => {
        vscode.postMessage({
          type: 'updateCompanion',
          id: comp.id,
          patch: { muted: !comp.muted },
        });
      });
      controls.appendChild(muteBtn);

      const hasCustomAudio = Boolean(
        (typeof comp.audioPath === 'string' && comp.audioPath.trim()) ||
          (comp.asset && typeof comp.asset.audioPath === 'string' && comp.asset.audioPath.trim()),
      );
      const soundSelect = document.createElement('select');
      soundSelect.className = 'chip-sound-select';
      soundSelect.title = 'Choose meme sound effect';
      const activePreset = comp.soundPreset || (hasCustomAudio ? 'custom' : 'lalala');
      for (const preset of state.soundPresets) {
        if (preset.id === 'custom' && !hasCustomAudio) {
          continue;
        }
        const opt = document.createElement('option');
        opt.value = preset.id;
        opt.textContent = preset.label;
        if (preset.id === activePreset) {
          opt.selected = true;
        }
        soundSelect.appendChild(opt);
      }
      soundSelect.addEventListener('change', () => {
        vscode.postMessage({
          type: 'updateCompanion',
          id: comp.id,
          patch: { soundPreset: soundSelect.value, muted: false },
        });
      });
      controls.appendChild(soundSelect);

      const audioBtn = document.createElement('button');
      audioBtn.type = 'button';
      audioBtn.className = `chip-ctrl-btn ${hasCustomAudio ? 'is-on' : ''}`;
      audioBtn.textContent = hasCustomAudio ? 'Change MP3' : '+ MP3';
      audioBtn.title = 'Attach a custom .mp3/.wav sound to this companion';
      audioBtn.addEventListener('click', () => {
        vscode.postMessage({ type: 'pickCompanionAudio', id: comp.id });
      });
      controls.appendChild(audioBtn);

      if (hasCustomAudio) {
        const clearAudioBtn = document.createElement('button');
        clearAudioBtn.type = 'button';
        clearAudioBtn.className = 'chip-ctrl-btn';
        clearAudioBtn.textContent = '× MP3';
        clearAudioBtn.title = 'Remove custom audio and use built-in meme sound';
        clearAudioBtn.addEventListener('click', () => {
          vscode.postMessage({
            type: 'updateCompanion',
            id: comp.id,
            patch: { audioPath: '' },
          });
        });
        controls.appendChild(clearAudioBtn);
      }

      if (
        comp.asset &&
        comp.asset.type === 'builtin-rig' &&
        comp.asset.rigId === 'aemeath-lalala' &&
        !comp.asset.lockedPoseId
      ) {
        const poseBtn = document.createElement('button');
        poseBtn.type = 'button';
        poseBtn.className = 'chip-ctrl-btn';
        poseBtn.textContent = 'Next Pose';
        poseBtn.addEventListener('click', () => {
          vscode.postMessage({ type: 'nextPose', id: comp.id });
        });
        controls.appendChild(poseBtn);
      }

      const visBtn = document.createElement('button');
      visBtn.type = 'button';
      visBtn.className = 'chip-ctrl-btn';
      visBtn.textContent = comp.visible ? 'Hide' : 'Show';
      visBtn.addEventListener('click', () => {
        vscode.postMessage({
          type: 'updateCompanion',
          id: comp.id,
          patch: { visible: !comp.visible },
        });
      });
      controls.appendChild(visBtn);

      const removeBtn = document.createElement('button');
      removeBtn.type = 'button';
      removeBtn.className = 'chip-ctrl-btn danger';
      removeBtn.textContent = 'Remove';
      removeBtn.addEventListener('click', () => {
        vscode.postMessage({ type: 'removeCompanion', id: comp.id });
      });
      controls.appendChild(removeBtn);

      card.appendChild(top);
      card.appendChild(controls);
      els.activeList.appendChild(card);
    }
  }

  function createCatalogCard(item, options) {
    const opts = options || {};
    const card = document.createElement('article');
    card.className = `meme-card ${opts.featured ? 'is-featured' : ''}`;

    const thumb = document.createElement('div');
    thumb.className = 'card-thumb';

    if (item.asset && item.asset.type === 'builtin-rig') {
      thumb.appendChild(buildBuiltinSvgBadge(item.asset));
    } else if (item.previewUrl) {
      const img = document.createElement('img');
      img.src = item.previewUrl;
      img.alt = item.name;
      img.loading = 'lazy';
      if (item.category === 'codex-pet') {
        img.classList.add('is-spritesheet');
      }
      thumb.appendChild(img);
    }

    const hoverBadge = document.createElement('span');
    hoverBadge.className = 'hover-badge';
    hoverBadge.textContent = 'Hover preview';
    thumb.appendChild(hoverBadge);

    const body = document.createElement('div');
    body.className = 'card-body';

    const title = document.createElement('div');
    title.className = 'card-title';
    title.textContent = item.name;
    title.title = item.name;

    const desc = document.createElement('div');
    desc.className = 'card-desc';
    desc.textContent =
      item.description || (item.tags && item.tags.length ? item.tags.slice(0, 3).join(', ') : item.category);
    desc.title = desc.textContent;

    body.appendChild(title);
    body.appendChild(desc);

    const actions = document.createElement('div');
    actions.className = 'card-actions';

    const summonBtn = document.createElement('button');
    summonBtn.type = 'button';
    summonBtn.className = 'primary-btn';
    summonBtn.textContent = 'Summon';
    summonBtn.addEventListener('click', () => {
      if (state.overlayStatus && state.overlayStatus.state === 'missing-runtime') {
        openSidebarPreview(item);
      }
      vscode.postMessage({ type: 'summon', item });
    });
    actions.appendChild(summonBtn);

    const previewBtn = document.createElement('button');
    previewBtn.type = 'button';
    previewBtn.className = 'secondary-btn';
    previewBtn.textContent = 'Preview';
    previewBtn.title = 'Preview in sidebar';
    previewBtn.addEventListener('click', () => {
      openSidebarPreview(item);
    });
    actions.appendChild(previewBtn);

    if (opts.allowDelete) {
      const delBtn = document.createElement('button');
      delBtn.type = 'button';
      delBtn.className = 'secondary-btn';
      delBtn.textContent = '✕';
      delBtn.title = 'Delete custom character';
      delBtn.addEventListener('click', () => {
        vscode.postMessage({ type: 'removeCustomItem', id: item.id });
      });
      actions.appendChild(delBtn);
    }

    card.appendChild(thumb);
    card.appendChild(body);
    card.appendChild(actions);
    return card;
  }

  function renderBuiltinGrid() {
    els.builtinGrid.innerHTML = '';
    for (let i = 0; i < state.builtinCatalog.length; i += 1) {
      const item = state.builtinCatalog[i];
      els.builtinGrid.appendChild(
        createCatalogCard(item, { featured: i === 0 }),
      );
    }
  }

  function renderSevenTvChips() {
    els.chips7tv.innerHTML = '';
    for (const tag of state.presetTags) {
      const chip = document.createElement('button');
      chip.type = 'button';
      chip.className = `filter-chip ${state.sevenTvQuery.toLowerCase() === tag.toLowerCase() ? 'is-selected' : ''}`;
      chip.textContent = tag;
      chip.addEventListener('click', () => {
        els.input7tv.value = tag;
        runSevenTvSearch(tag);
      });
      els.chips7tv.appendChild(chip);
    }
  }

  function runSevenTvSearch(query) {
    state.sevenTvLoaded = true;
    state.sevenTvQuery = query || 'aemeath';
    renderSevenTvChips();
    els.status7tv.classList.remove('is-hidden', 'is-error');
    els.status7tv.textContent = `Searching 7TV for "${state.sevenTvQuery}"...`;
    vscode.postMessage({ type: 'search7tv', query: state.sevenTvQuery });
  }

  function renderSevenTvResults(payload) {
    els.grid7tv.innerHTML = '';
    if (payload.error) {
      els.status7tv.classList.remove('is-hidden');
      els.status7tv.classList.add('is-error');
      els.status7tv.textContent = payload.error;
      return;
    }

    const items = payload.items || [];
    if (items.length === 0) {
      els.status7tv.classList.remove('is-hidden', 'is-error');
      els.status7tv.textContent = `No animated 7TV emotes found for "${payload.query}".`;
      return;
    }

    els.status7tv.classList.add('is-hidden');
    for (const item of items) {
      els.grid7tv.appendChild(createCatalogCard(item));
    }
  }

  function renderCodexChips() {
    const quickTags = ['aemeath', 'doro', 'miyabi', 'frieren', 'miku', 'cat'];
    els.chipsCodex.innerHTML = '';
    for (const term of quickTags) {
      const chip = document.createElement('button');
      chip.type = 'button';
      chip.className = `filter-chip ${state.codexQuery.toLowerCase() === term ? 'is-selected' : ''}`;
      chip.textContent = term;
      chip.addEventListener('click', () => {
        if (state.codexSearchTimer !== null) {
          clearTimeout(state.codexSearchTimer);
          state.codexSearchTimer = null;
        }
        const nextQuery = state.codexQuery.toLowerCase() === term ? '' : term;
        state.codexQuery = nextQuery;
        els.inputCodex.value = nextQuery;
        renderCodexChips();
        vscode.postMessage({ type: 'searchCodexPets', query: nextQuery });
      });
      els.chipsCodex.appendChild(chip);
    }
  }

  function renderCodexGrid(items, totalCount, statusNote, isError) {
    els.gridCodex.innerHTML = '';
    if (statusNote) {
      els.statusCodex.classList.remove('is-hidden', 'is-error');
      if (isError) {
        els.statusCodex.classList.add('is-error');
      }
      els.statusCodex.textContent = statusNote;
    } else if (totalCount > items.length) {
      els.statusCodex.classList.remove('is-hidden', 'is-error');
      els.statusCodex.textContent = `Showing ${items.length} of ${totalCount} matching pets — type to narrow results.`;
    } else {
      els.statusCodex.classList.remove('is-hidden', 'is-error');
      els.statusCodex.textContent = `${totalCount} pets ready`;
    }

    for (const item of items) {
      els.gridCodex.appendChild(createCatalogCard(item));
    }
  }

  function renderCustomList() {
    const items = state.customItems || [];
    els.customCountBadge.textContent = String(items.length);
    els.customList.innerHTML = '';

    if (items.length === 0) {
      const empty = document.createElement('div');
      empty.className = 'empty-note';
      empty.textContent = 'No custom characters saved yet.';
      els.customList.appendChild(empty);
      return;
    }

    for (const item of items) {
      els.customList.appendChild(createCatalogCard(item, { allowDelete: true }));
    }
  }

  function renderCuratedSites() {
    els.curatedSitesList.innerHTML = '';
    for (const site of state.curatedSites || []) {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'site-row';

      const title = document.createElement('span');
      title.className = 'site-title';
      title.textContent = `${site.name} ↗`;

      const desc = document.createElement('span');
      desc.className = 'site-desc';
      desc.textContent = site.description;

      btn.appendChild(title);
      btn.appendChild(desc);
      btn.addEventListener('click', () => {
        vscode.postMessage({ type: 'openExternal', url: site.url });
      });
      els.curatedSitesList.appendChild(btn);
    }
  }

  function switchTab(tabId) {
    state.activeTab = tabId;
    document.querySelectorAll('.tab-btn').forEach((btn) => {
      const active = btn.getAttribute('data-tab') === tabId;
      btn.classList.toggle('is-active', active);
      btn.setAttribute('aria-selected', active ? 'true' : 'false');
    });

    const panelIds = {
      builtin: 'panel-builtin',
      '7tv': 'panel-7tv',
      codex: 'panel-codex',
      custom: 'panel-custom',
    };

    for (const [id, domId] of Object.entries(panelIds)) {
      const el = document.getElementById(domId);
      if (el) {
        el.classList.toggle('is-hidden', id !== tabId);
        el.classList.toggle('is-active', id === tabId);
      }
    }

    if (tabId === '7tv' && !state.sevenTvLoaded) {
      els.input7tv.value = state.sevenTvQuery;
      runSevenTvSearch(state.sevenTvQuery);
    } else if (tabId === 'codex' && !state.codexLoaded && !state.codexLoading) {
      state.codexLoading = true;
      els.statusCodex.classList.remove('is-hidden', 'is-error');
      els.statusCodex.textContent = 'Loading Codex Pet catalog...';
      vscode.postMessage({ type: 'loadCodexPets', forceRefresh: false });
    }
  }

  // Event bindings
  document.querySelectorAll('.tab-btn').forEach((btn) => {
    btn.addEventListener('click', () => {
      const tab = btn.getAttribute('data-tab');
      if (tab) {
        switchTab(tab);
      }
    });
  });

  if (els.btnRestoreOverlay) {
    els.btnRestoreOverlay.addEventListener('click', () => {
      vscode.postMessage({ type: 'restoreOverlay' });
    });
  }

  document.getElementById('btn-toggle-visibility').addEventListener('click', () => {
    vscode.postMessage({ type: 'toggleAllVisibility' });
  });

  document.getElementById('btn-stop-overlay').addEventListener('click', () => {
    vscode.postMessage({ type: 'stopOverlay' });
  });

  const btnInstallRuntime = document.getElementById('btn-install-runtime');
  if (btnInstallRuntime) {
    btnInstallRuntime.addEventListener('click', () => {
      vscode.postMessage({ type: 'installOverlayRuntime' });
    });
  }

  document.getElementById('btn-configure-path').addEventListener('click', () => {
    vscode.postMessage({ type: 'configureOverlayPath' });
  });

  document.getElementById('btn-retry-overlay').addEventListener('click', () => {
    vscode.postMessage({ type: 'retryOverlay' });
  });

  document.getElementById('btn-close-preview').addEventListener('click', () => {
    clearPreviewTimer();
    state.previewItem = null;
    els.previewCard.classList.add('is-hidden');
  });

  els.form7tv.addEventListener('submit', (e) => {
    e.preventDefault();
    runSevenTvSearch(els.input7tv.value.trim() || 'aemeath');
  });

  els.inputCodex.addEventListener('input', () => {
    state.codexQuery = els.inputCodex.value.trim();
    renderCodexChips();
    if (state.codexSearchTimer !== null) {
      clearTimeout(state.codexSearchTimer);
    }
    state.codexSearchTimer = setTimeout(() => {
      state.codexSearchTimer = null;
      vscode.postMessage({ type: 'searchCodexPets', query: state.codexQuery });
    }, 150);
  });

  document.getElementById('btn-refresh-codex').addEventListener('click', () => {
    if (state.codexSearchTimer !== null) {
      clearTimeout(state.codexSearchTimer);
      state.codexSearchTimer = null;
    }
    state.codexLoading = true;
    els.statusCodex.classList.remove('is-hidden', 'is-error');
    els.statusCodex.textContent = 'Refreshing Codex Pet catalog...';
    vscode.postMessage({ type: 'loadCodexPets', forceRefresh: true });
  });

  document.getElementById('link-7tv-browse').addEventListener('click', () => {
    vscode.postMessage({ type: 'openExternal', url: 'https://7tv.app/emotes' });
  });

  document.getElementById('link-codex-browse').addEventListener('click', () => {
    vscode.postMessage({ type: 'openExternal', url: 'https://codex-pet.org' });
  });

  document.getElementById('form-custom-url').addEventListener('submit', (e) => {
    e.preventDefault();
    vscode.postMessage({
      type: 'importCustomUrl',
      url: els.customUrlInput.value,
      caption: els.customUrlCaption.value,
      summonImmediately: true,
    });
  });

  document.getElementById('btn-import-url-save').addEventListener('click', () => {
    vscode.postMessage({
      type: 'importCustomUrl',
      url: els.customUrlInput.value,
      caption: els.customUrlCaption.value,
      summonImmediately: false,
    });
  });

  document.getElementById('btn-pick-image').addEventListener('click', () => {
    vscode.postMessage({ type: 'pickLocalImage' });
  });

  document.getElementById('btn-pick-audio').addEventListener('click', () => {
    vscode.postMessage({ type: 'pickLocalAudio' });
  });

  els.btnClearAudio.addEventListener('click', () => {
    state.pickedAudioPath = '';
    els.pickedAudioLabel.textContent = 'None';
    els.btnClearAudio.classList.add('is-hidden');
  });

  document.getElementById('btn-save-local-only').addEventListener('click', () => {
    vscode.postMessage({
      type: 'saveCustomLocal',
      imagePath: state.pickedImagePath,
      name: els.customLocalName.value,
      caption: els.customLocalCaption.value,
      audioPath: state.pickedAudioPath,
      summonImmediately: false,
    });
  });

  document.getElementById('btn-save-local-summon').addEventListener('click', () => {
    vscode.postMessage({
      type: 'saveCustomLocal',
      imagePath: state.pickedImagePath,
      name: els.customLocalName.value,
      caption: els.customLocalCaption.value,
      audioPath: state.pickedAudioPath,
      summonImmediately: true,
    });
  });

  window.addEventListener('message', (event) => {
    const msg = event.data;
    if (!msg || typeof msg !== 'object') {
      return;
    }

    switch (msg.type) {
      case 'state': {
        state.builtinCatalog = msg.builtinCatalog || [];
        state.companions = msg.companions || [];
        state.savedCount = typeof msg.savedCount === 'number' ? msg.savedCount : 0;
        state.customItems = msg.customItems || [];
        state.overlayStatus = msg.overlayStatus || { state: 'disconnected' };
        state.presetTags = msg.presetTags || [];
        if (Array.isArray(msg.soundPresets) && msg.soundPresets.length > 0) {
          state.soundPresets = msg.soundPresets;
        }
        state.curatedSites = msg.curatedSites || [];
        state.maxCompanions = msg.maxCompanions || 8;
        state.poseCycleMs = msg.poseCycleMs || 2500;

        renderOverlayStatus();
        renderActiveCompanions();
        renderBuiltinGrid();
        renderSevenTvChips();
        renderCodexChips();
        renderCustomList();
        renderCuratedSites();
        break;
      }

      case 'companionsUpdated': {
        state.companions = msg.companions || [];
        if (typeof msg.savedCount === 'number') {
          state.savedCount = msg.savedCount;
        }
        if (typeof msg.poseCycleMs === 'number' && Number.isFinite(msg.poseCycleMs)) {
          const prevCycleMs = state.poseCycleMs;
          state.poseCycleMs = msg.poseCycleMs;
          if (prevCycleMs !== state.poseCycleMs && state.previewTimer !== null) {
            startPreviewCycleTimer();
          }
        }
        if (msg.overlayStatus) {
          state.overlayStatus = msg.overlayStatus;
        }
        renderOverlayStatus();
        renderActiveCompanions();
        break;
      }

      case 'overlayStatus': {
        state.overlayStatus = msg.overlayStatus || { state: 'disconnected' };
        if (Array.isArray(msg.companions)) {
          state.companions = msg.companions;
        }
        if (typeof msg.savedCount === 'number') {
          state.savedCount = msg.savedCount;
        }
        renderOverlayStatus();
        renderActiveCompanions();
        break;
      }

      case 'search7tvResult': {
        renderSevenTvResults(msg);
        break;
      }

      case 'codexPetsResult': {
        state.codexLoading = false;
        if (msg.error) {
          state.codexLoaded = false;
          renderCodexGrid([], 0, msg.error, true);
        } else {
          state.codexLoaded = true;
          state.codexItems = msg.items || [];
          state.codexTotalCount = msg.totalCount || 0;
          if (state.codexQuery) {
            vscode.postMessage({ type: 'searchCodexPets', query: state.codexQuery });
          } else {
            renderCodexGrid(state.codexItems, state.codexTotalCount);
          }
        }
        break;
      }

      case 'codexSearchResult': {
        renderCodexGrid(msg.items || [], msg.totalCount || 0);
        break;
      }

      case 'pickedLocalImage': {
        state.pickedImagePath = msg.filePath || '';
        state.pickedImagePreview = msg.previewUrl || '';
        els.pickedImageLabel.textContent = msg.suggestedName || 'Selected';
        if (!els.customLocalName.value && msg.suggestedName) {
          els.customLocalName.value = msg.suggestedName;
        }
        break;
      }

      case 'pickedLocalAudio': {
        state.pickedAudioPath = msg.filePath || '';
        els.pickedAudioLabel.textContent = msg.fileName || 'Audio selected';
        els.btnClearAudio.classList.remove('is-hidden');
        break;
      }

      case 'customImportResult': {
        if (!msg.ok) {
          showToast('error', msg.error || 'Import failed.');
          return;
        }
        if (Array.isArray(msg.customItems)) {
          state.customItems = msg.customItems;
          renderCustomList();
        }
        state.pickedImagePath = '';
        state.pickedImagePreview = '';
        state.pickedAudioPath = '';
        els.pickedImageLabel.textContent = 'No image selected';
        els.pickedAudioLabel.textContent = 'None';
        els.btnClearAudio.classList.add('is-hidden');
        els.customLocalName.value = '';
        els.customLocalCaption.value = '';
        els.customUrlInput.value = '';
        els.customUrlCaption.value = '';
        showToast(
          'info',
          msg.summoned
            ? `Imported and summoned "${msg.item ? msg.item.name : 'character'}"!`
            : `Saved "${msg.item ? msg.item.name : 'character'}" to Custom Characters.`,
        );
        break;
      }

      case 'customItemsUpdated': {
        state.customItems = msg.customItems || [];
        renderCustomList();
        break;
      }

      case 'toast': {
        showToast(msg.level || 'info', msg.message || '');
        break;
      }
    }
  });

  vscode.postMessage({ type: 'init' });
})();
