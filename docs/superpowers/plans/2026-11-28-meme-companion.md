# Meme Companion for VS Code Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Build **Meme Companion**, a VS Code Extension paired with a lightweight transparent always-on-top Electron overlay that lets users summon hover-to-play, drag-anywhere meme characters (led by the 6-pose Aemeath `"lalalalala / 飞飞飞 / 啦啦啦啦啦"` pack, 3 extra offline meme rigs, 7TV Emotes live search, Codex Pet's 1,270+ catalog, and custom GIF/WebP/audio imports).

**Architecture:** An npm-workspaces monorepo (`packages/shared`, `packages/overlay`, `packages/extension`) located at `C:\Users\asus\.gemini\antigravity\scratch\vscode-meme-companion`. The Electron overlay runs as a single shared localhost WebSocket server (`127.0.0.1:0`, token-authenticated) so multiple VS Code windows stay synchronized without duplicate companions and cleanly auto-exit when the last VS Code window closes. Floating windows use `focusable: false`, click-through margin toggling (`setIgnoreMouseEvents`), and custom pointer-event IPC dragging so hover-to-play, click-to-cycle, and drag-anywhere coexist seamlessly without stealing keyboard focus.

**Tech Stack:** TypeScript, Node.js v26 (`node:test`, IPv4-first `fetch`), Electron (transparent frameless `BrowserWindow`), `ws`, `esbuild`, VS Code Extension API (`^1.90.0`), `@vscode/vsce`.

**Spec:** [design_doc.md](file:///C:/Users/asus/.gemini/antigravity/brain/36f3df23-5430-437a-b2e3-7e5d3cd66a30/design_doc.md)

## Global Constraints
- Project root: `C:\Users\asus\.gemini\antigravity\scratch\vscode-meme-companion`.
- Primary target OS: Windows 10/11 x64 (portable Node/Electron structure).
- Never use CSS `-webkit-app-region: drag` in the floating overlay; dragging MUST use custom pointer-event IPC.
- Floating windows MUST use `transparent: true`, `frame: false`, `alwaysOnTop: true`, `skipTaskbar: true`, `hasShadow: false`, `focusable: false`.
- Maximum simultaneous floating companions capped at `8`.
- Default play mode: `'hover'`; default sound state: `muted: true`; default size: `'medium'` (`180px`, presets `'small'=120`, `'medium'=180`, `'large'=240`).
- Localhost bridge MUST bind only to `127.0.0.1` with a 32-byte random hex session token; overlay auto-exits 5 seconds after the last VS Code client disconnects.
- Thin `.vsix` (< 1 MB) without bundling Electron binaries; resolves overlay via `memeCompanion.overlayPath` → build-time `default-paths.json` → fallback setup banner.
- All external HTTP requests use IPv4-first DNS (`dns.setDefaultResultOrder('ipv4first')`) and explicit 8–10s timeouts.

## Review Focus
1. **Stale session file after crash/reboot:** `overlay-session.json` pointing to a dead PID or closed port must be detected, cleaned up, and replaced by a fresh singleton without blocking startup (pinned in Task 3).
2. **Multi-window startup race:** Two VS Code windows spawning simultaneously must serialize through an atomic lock file so only one Electron overlay process runs (pinned in Task 3).
3. **Disconnected-monitor off-screen coordinates:** Restored `(x, y)` coordinates outside current display bounds must clamp cleanly so at least `48px` of the companion remains visible (pinned in Task 3).
4. **Slow/failing external catalogs & untrusted URLs:** Timeouts, non-JSON error pages, `javascript:`/`file:` URLs, or blocked Tenor/GIPHY pages must fail gracefully with actionable user messages while keeping offline packs and cached catalogs working (pinned in Task 2).
5. **Drag vs. click & mid-drag hover stability:** Pointer displacement `<= 4px` triggers click (pose cycle), `> 4px` enters drag mode without firing a spurious hover-leave pause while moving fast (pinned in Task 4).

---

## File Structure Map

```text
C:\Users\asus\.gemini\antigravity\scratch\vscode-meme-companion\
├── package.json
├── tsconfig.base.json
├── .gitignore
├── scripts/
│   └── smoke-test.mjs
└── packages/
    ├── shared/
    │   ├── package.json
    │   ├── tsconfig.json
    │   ├── src/
    │   │   ├── types.ts
    │   │   ├── builtinPacks.ts
    │   │   ├── net.ts
    │   │   ├── sevenTv.ts
    │   │   ├── codexPet.ts
    │   │   ├── urlResolver.ts
    │   │   └── index.ts
    │   └── test/
    │       ├── builtinPacks.test.ts
    │       └── catalogClients.test.ts
    ├── overlay/
    │   ├── package.json
    │   ├── main.js
    │   ├── preload.js
    │   ├── src/
    │   │   ├── bounds.js
    │   │   └── sessionManager.js
    │   ├── renderer/
    │   │   ├── index.html
    │   │   ├── styles.css
    │   │   ├── interactionState.js
    │   │   ├── memeRigs.js
    │   │   └── overlay.js
    │   └── test/
    │       ├── overlayCore.test.js
    │       └── rendererState.test.js
    └── extension/
        ├── package.json
        ├── tsconfig.json
        ├── .vscodeignore
        ├── scripts/build.mjs
        ├── media/
        │   ├── activity-icon.svg
        │   ├── gallery.css
        │   └── gallery.js
        ├── src/
        │   ├── stateStore.ts
        │   ├── overlayDiscovery.ts
        │   ├── overlayClient.ts
        │   ├── galleryProvider.ts
        │   └── extension.ts
        └── test/
            └── extensionCore.test.ts
```

---

### Task 1: Workspace Scaffold, Shared Types & Built-in Meme Packs (`packages/shared`)

**Files:**
- Create: `package.json`, `tsconfig.base.json`, `.gitignore`
- Create: `packages/shared/package.json`, `packages/shared/tsconfig.json`
- Create: `packages/shared/src/types.ts`
- Create: `packages/shared/src/builtinPacks.ts`
- Create: `packages/shared/src/index.ts`
- Test: `packages/shared/test/builtinPacks.test.ts`

**Interfaces:**
- Consumes: None
- Produces:
  - `types.ts`: `PlayMode`, `SizePreset`, `SIZE_PX`, `MAX_COMPANIONS`, `AemeathPoseId`, `BuiltinRigId`, `CharacterAsset`, `CompanionInstance`, `CatalogItem`, `SessionInfo`, `BridgeCommand`, `BridgeEvent`, `PersistedState`
  - `builtinPacks.ts`: `AEMEATH_POSES`, `BUILTIN_CATALOG: CatalogItem[]`, `getNextAemeathPose(current: AemeathPoseId): AemeathPoseId`, `createDefaultCompanion(asset: CharacterAsset, id: string, pos?: { x: number; y: number }): CompanionInstance`

- [ ] **Step 1: Initialize git repo & workspace scaffold**
  Create `C:\Users\asus\.gemini\antigravity\scratch\vscode-meme-companion` with `git init`, root `package.json` (`workspaces: ["packages/*"]`, scripts `build`, `test`, `package:vsix`), `tsconfig.base.json`, `.gitignore`, and `packages/shared/{package.json,tsconfig.json}`. Copy `design_doc.md` into `docs/superpowers/specs/`.

- [ ] **Step 2: Write failing tests in `packages/shared/test/builtinPacks.test.ts`**
  ```ts
  test("AEMEATH_POSES defines all 6 TikTok poses with exact captions", () => {
    assert.equal(AEMEATH_POSES.length, 6);
    assert.deepEqual(AEMEATH_POSES.map(p => p.id), ["bell", "red-button", "lightsticks", "megaphone", "headpat", "cat-glasses"]);
    assert.equal(AEMEATH_POSES[1].caption, "飞飞飞飞飞飞飞飞");
    assert.equal(AEMEATH_POSES[2].caption, "啦啦啦啦啦啦啦啦啦");
    assert.equal(AEMEATH_POSES[5].caption, "啦啦啦啦~");
  });
  test("BUILTIN_CATALOG contains full 6-pose Aemeath + 6 single poses + 3 extra offline rigs (10 items)", () => {
    assert.equal(BUILTIN_CATALOG.length, 10);
  });
  test("getNextAemeathPose wraps from cat-glasses back to bell", () => {
    assert.equal(getNextAemeathPose("cat-glasses"), "bell");
  });
  test("createDefaultCompanion applies hover mode, muted=true, medium size (180px)", () => {
    const c = createDefaultCompanion(BUILTIN_CATALOG[0].asset, "c1");
    assert.equal(c.playMode, "hover");
    assert.equal(c.muted, true);
    assert.equal(c.size, 180);
  });
  ```

- [ ] **Step 3: Run test to verify it fails**
  Run: `npm test --workspace=@meme-companion/shared`
  Expected: FAIL (missing `types.ts` / `builtinPacks.ts`).

- [ ] **Step 4: Implement `types.ts`, `builtinPacks.ts`, and `index.ts`**
  Define discriminated union `CharacterAsset` (`builtin-rig` | `animated-image` | `codex-spritesheet`), `BridgeCommand` (`sync-all` | `spawn` | `update` | `remove` | `next-pose` | `set-all-visibility` | `shutdown`), `BridgeEvent` (`hello` | `state-sync` | `moved` | `updated` | `closed` | `open-gallery`), and the 10 offline built-in items (`aemeath-lalala`, 6 locked poses, `bongo-cat`, `oiia-cat`, `doro-chibi`).

- [ ] **Step 5: Run build & tests to verify pass, then commit**
  Run: `npm run build --workspace=@meme-companion/shared && npm test --workspace=@meme-companion/shared`
  Expected: PASS (4/4 tests green). Commit `"feat(shared): scaffold workspace, protocol types, and built-in meme packs"`.

---

### Task 2: Live Catalog Clients (7TV & Codex Pet) and Custom URL Resolver (`packages/shared`)

**Files:**
- Create: `packages/shared/src/net.ts`
- Create: `packages/shared/src/sevenTv.ts`
- Create: `packages/shared/src/codexPet.ts`
- Create: `packages/shared/src/urlResolver.ts`
- Modify: `packages/shared/src/index.ts`
- Test: `packages/shared/test/catalogClients.test.ts`

**Interfaces:**
- Consumes: `CatalogItem`, `CharacterAsset` from `types.ts`
- Produces:
  - `net.ts`: `ensureIpv4First(): void`, `fetchWithTimeout(url: string, init?: RequestInit, timeoutMs?: number): Promise<Response>`
  - `sevenTv.ts`: `SEVEN_TV_PRESET_TAGS: string[]`, `parseSevenTvEmoteId(input: string): string | null`, `searchSevenTvEmotes(query: string, limit?: number, fetchImpl?: typeof fetch): Promise<CatalogItem[]>`, `resolveSevenTvEmoteById(id: string, fetchImpl?: typeof fetch): Promise<CatalogItem | null>`
  - `codexPet.ts`: `fetchCodexPets(fetchImpl?: typeof fetch): Promise<CatalogItem[]>`, `filterCodexPets(items: CatalogItem[], query: string, tag?: string): CatalogItem[]`, `inferSpritesheetGrid(width: number, height: number, petJson?: unknown): { frameWidth: number; frameHeight: number; cols: number; rows: number; frameCount: number; fps: number }`
  - `urlResolver.ts`: `resolveCustomMediaUrl(rawUrl: string, fetchImpl?: typeof fetch): Promise<{ imageUrl: string; title: string; source: 'direct' | '7tv' | 'og-image' }>`

- [ ] **Step 1: Write failing tests in `packages/shared/test/catalogClients.test.ts`**
  Cover:
  - `parseSevenTvEmoteId` parses `https://7tv.app/emotes/01KGXH51P4Q9JG7THXVBJ4ECHD` and rejects unrelated URLs.
  - `searchSevenTvEmotes` normalizes GraphQL response preferring `4x.webp` over `3x.webp`/`1x.gif` and rejects gracefully on timeout or non-JSON 502 HTML.
  - `filterCodexPets` matches case-insensitively on name/slug/description/tags (`"aemeath"`, `"doro"`).
  - `inferSpritesheetGrid` reads explicit `pet.json` metadata when present, falls back to horizontal strip (`1024x128` → 8 frames of `128x128`), and handles multi-row square grids (`512x512` → 4×4 or 1×1 safely).
  - `resolveCustomMediaUrl` rejects `javascript:` and `file:` schemes, accepts direct `.gif`/`.webp`/`.png`, auto-resolves `7tv.app/emotes/<id>`, extracts `og:image` from mocked Tenor/GIPHY HTML, and throws an actionable message if an HTML page yields no image.

- [ ] **Step 2: Run test to verify it fails**
  Run: `npm test --workspace=@meme-companion/shared`
  Expected: FAIL (modules missing).

- [ ] **Step 3: Implement `net.ts`, `sevenTv.ts`, `codexPet.ts`, `urlResolver.ts` and export from `index.ts`**
  Inject optional `fetchImpl` for deterministic offline unit tests. Call `dns.setDefaultResultOrder('ipv4first')` safely in `ensureIpv4First()`. Enforce `http:`/`https:` scheme allowlist in `resolveCustomMediaUrl`.

- [ ] **Step 4: Run build & tests to verify pass, then commit**
  Run: `npm run build --workspace=@meme-companion/shared && npm test --workspace=@meme-companion/shared`
  Expected: PASS (all tests green). Commit `"feat(shared): add 7TV, Codex Pet, spritesheet grid inference, and URL resolver"`.

---

### Task 3: Electron Overlay Singleton Server, Display Clamping & Window Pool (`packages/overlay`)

**Files:**
- Create: `packages/overlay/package.json` (deps: `electron`, `ws`)
- Create: `packages/overlay/src/bounds.js`
- Create: `packages/overlay/src/sessionManager.js`
- Create: `packages/overlay/preload.js`
- Create: `packages/overlay/main.js`
- Test: `packages/overlay/test/overlayCore.test.js`

**Interfaces:**
- Consumes: `BridgeCommand`, `BridgeEvent`, `CompanionInstance`, `MAX_COMPANIONS` conventions from `@meme-companion/shared`
- Produces:
  - `bounds.js`: `clampToDisplays(x, y, width, height, displays, minVisible = 48) -> { x, y }`
  - `sessionManager.js`: `acquireStartupLock(lockPath, staleMs = 15000)`, `writeSessionFile(path, info)`, `readLiveSession(path, isPidAlive)`, `createIdleShutdownController(delayMs, onShutdown)`
  - `preload.js`: `window.companionApi` (`onInit`, `onUpdate`, `setInteractive`, `setPosition`, `reportMoved`, `reportUpdated`, `openContextMenu`, `fetchImageDataUrl`, `openGallery`)
  - CLI entrypoint: `electron main.js --session-file <path> --state-file <path> [--idle-exit-ms 5000]`

- [ ] **Step 1: Set up `packages/overlay/package.json` and install dependencies (`electron`, `ws`)**
  Run: `npm install` at workspace root and verify `packages/overlay/node_modules/.bin/electron` or hoisted `node_modules/.bin/electron` resolves cleanly.

- [ ] **Step 2: Write failing tests in `packages/overlay/test/overlayCore.test.js`**
  Cover Review Focus #1, #2, #3:
  - `clampToDisplays` clamps off-screen coordinates from a disconnected second monitor (`x=3200, y=1500`) into primary `1920x1080` keeping at least `48px` visible, and preserves valid multi-monitor coordinates.
  - `readLiveSession` returns `null` and cleans up stale `overlay-session.json` when `pid` is dead or JSON is corrupted.
  - `acquireStartupLock` prevents a second simultaneous starter from acquiring the lock while the first holds it, and breaks locks older than `staleMs`.
  - `createIdleShutdownController` triggers `onShutdown` after `delayMs` when client count hits `0`, and cancels shutdown if a client reconnects before the timer fires.

- [ ] **Step 3: Run test to verify it fails**
  Run: `npm test --workspace=@meme-companion/overlay`
  Expected: FAIL (missing `bounds.js` / `sessionManager.js`).

- [ ] **Step 4: Implement `bounds.js`, `sessionManager.js`, `preload.js`, and `main.js`**
  - `main.js` boots singleton WS server on `127.0.0.1:0` with random 32-byte hex token, writes `overlay-session.json` atomically, persists canonical companion state to `--state-file`, broadcasts state changes to all connected VS Code windows, spawns per-companion `BrowserWindow`s (`transparent: true`, `frame: false`, `alwaysOnTop: true`, `skipTaskbar: true`, `hasShadow: false`, `focusable: false`, starts with `setIgnoreMouseEvents(true, { forward: true })`, caps at `8` windows), handles `fetchImageDataUrl` in main process (Node IPv4-first `fetch` + in-memory cache returning `data:` URL to avoid CORS canvas tainting), and builds native `Menu.popup({ window: win })` right-click menus (Play Mode, Size S/M/L, Mute/Unmute, Next Pose, Open Gallery, Remove).

- [ ] **Step 5: Run tests to verify pass, then commit**
  Run: `npm test --workspace=@meme-companion/overlay`
  Expected: PASS. Commit `"feat(overlay): add singleton Electron overlay server, display clamping, and window pool"`.

---

### Task 4: Floating Renderer — 6-Pose Aemeath & Extra Meme Rigs, Hover-to-Play, Drag & Media Players (`packages/overlay/renderer`)

**Files:**
- Create: `packages/overlay/renderer/interactionState.js` (pure JS state machine usable in both browser and Node tests)
- Create: `packages/overlay/renderer/memeRigs.js` (60fps animated SVG/Canvas rigs + Web Audio cute synth SFX)
- Create: `packages/overlay/renderer/styles.css`
- Create: `packages/overlay/renderer/index.html`
- Create: `packages/overlay/renderer/overlay.js`
- Test: `packages/overlay/test/rendererState.test.js`

**Interfaces:**
- Consumes: `window.companionApi` from `preload.js`, `CompanionInstance` schema from Task 1
- Produces:
  - `interactionState.js`: `createInteractionController({ playMode, dragThresholdPx = 4 })` with `onPointerEnter()`, `onPointerLeave()`, `onPointerDown(sx, sy)`, `onPointerMove(sx, sy)`, `onPointerUp()`, `setPlayMode(mode)`, `isPlaying()`, `isDragging()`
  - `memeRigs.js`: `createMemeRig(containerEl, rigId, lockedPoseId?)` returning `{ setPlaying(playing), nextPose(), setPose(poseId), setMuted(muted), getCaption(), destroy() }`

- [ ] **Step 1: Write failing tests in `packages/overlay/test/rendererState.test.js`**
  Cover Review Focus #5:
  - In `'hover'` mode: starts paused (`isPlaying() === false`), plays on `onPointerEnter()`, pauses on `onPointerLeave()`.
  - In `'always'` mode: stays playing even when not hovered.
  - Pointer down + move `<= 4px` + up reports `{ clicked: true, dragged: false }`.
  - Pointer down + move `> 4px` enters `isDragging() === true`; calling `onPointerLeave()` mid-drag does NOT stop dragging or pause playback until `onPointerUp()` reports `{ clicked: false, dragged: true }`.

- [ ] **Step 2: Run test to verify it fails**
  Run: `npm test --workspace=@meme-companion/overlay`
  Expected: FAIL (`interactionState.js` missing).

- [ ] **Step 3: Implement `interactionState.js`, `memeRigs.js`, `styles.css`, `index.html`, and `overlay.js`**
  - `memeRigs.js`: Build rich, expressive, unmistakable 60fps SVG/Canvas chibi rigs:
    - **Aemeath 6-Pose Rig:** Pink hair with parted bangs + ahoge, light-blue holographic broken halo behind head, white ribbon hairclip with yellow 4-point star, white/gold collar — with animated props & faces for all 6 poses (`bell` + `lalalalalalalalala`, `red-button` + `飞飞飞飞飞飞飞飞`, `lightsticks` with `> <` eyes + purple/pink glowsticks + `啦啦啦啦啦啦啦啦啦`, `megaphone` + `啦啦啦啦啦啦啦啦啦`, `headpat` with closed eyes + white hand + floating hearts + `lalalalalalalalala`, `cat-glasses` with pink cat ears + red-framed glasses + waving yellow paw + `啦啦啦啦~`) + cute Web Audio synth SFX when unmuted.
    - **3 Extra Rigs:** `bongo-cat`, `oiia-cat`, `doro-chibi`.
  - `overlay.js`: Implements hit-region detection on forwarded `mousemove` (toggles `setInteractive(true/false)` cleanly so transparent margins pass clicks through to VS Code), custom `rAF`-throttled IPC drag, scroll-wheel zoom (`100px`–`280px`), right-click context menu trigger, `<canvas>` frame-0 freeze snapshot for 7TV/custom GIF & WebP (loaded via `fetchImageDataUrl` for zero CORS tainting), Codex Pet spritesheet player on `<canvas>`, and optional local audio playback on hover.

- [ ] **Step 4: Run tests to verify pass, then commit**
  Run: `npm test --workspace=@meme-companion/overlay`
  Expected: PASS. Commit `"feat(overlay): implement hover-to-play renderer, 6-pose Aemeath & meme rigs, GIF freeze, and spritesheet player"`.

---

### Task 5: VS Code Extension, Overlay Client, Persistence & 4-Tab Sidebar Gallery (`packages/extension`)

**Files:**
- Create: `packages/extension/package.json`, `packages/extension/tsconfig.json`, `packages/extension/.vscodeignore`
- Create: `packages/extension/scripts/build.mjs`
- Create: `packages/extension/media/activity-icon.svg`, `packages/extension/media/gallery.css`, `packages/extension/media/gallery.js`
- Create: `packages/extension/src/stateStore.ts`
- Create: `packages/extension/src/overlayDiscovery.ts`
- Create: `packages/extension/src/overlayClient.ts`
- Create: `packages/extension/src/galleryProvider.ts`
- Create: `packages/extension/src/extension.ts`
- Test: `packages/extension/test/extensionCore.test.ts`

**Interfaces:**
- Consumes: All exports from `@meme-companion/shared`, singleton overlay CLI contract from Task 3
- Produces:
  - VS Code View: `memeCompanion.galleryView` inside Activity Bar container `memeCompanion`
  - VS Code Commands: `memeCompanion.openGallery`, `memeCompanion.summonDefault`, `memeCompanion.toggleAllVisibility`, `memeCompanion.hideAll`, `memeCompanion.stopOverlay`
  - VS Code Settings: `memeCompanion.overlayPath`, `memeCompanion.poseCycleMs`, `memeCompanion.autoRestore`
  - Bundled artifact: `packages/extension/dist/extension.js` + `packages/extension/dist/default-paths.json`

- [ ] **Step 1: Write failing tests in `packages/extension/test/extensionCore.test.ts`**
  Cover:
  - `resolveOverlayRuntime(configuredPath, extensionPath, defaultPathsFile, existsFn)` prioritizes explicit user setting → `default-paths.json` → returns `{ ok: false, reason }` when missing.
  - `StateStore` persists and reloads companions, custom items, and 24-hour Codex Pet cache cleanly on disk (including invalidating expired cache > 24h and enforcing `MAX_COMPANIONS = 8`).

- [ ] **Step 2: Run test to verify it fails**
  Run: `npm test --workspace=@meme-companion/extension`
  Expected: FAIL (source files missing).

- [ ] **Step 3: Implement `stateStore.ts`, `overlayDiscovery.ts`, `overlayClient.ts`, `galleryProvider.ts`, `extension.ts`, `build.mjs`, and Gallery UI (`media/*`)**
  - `gallery.js` / `gallery.css`: Clean VS Code-themed 4-tab UI (**Built-in**, **7TV Emotes**, **Codex Pet**, **Custom & Sites**) + top **Active on Screen** bar showing live companions (toggle Hover/Always, Mute/Unmute, Size, Next Pose, Remove) + hover-preview on cards + one-click **"Summon"** + local file upload (GIF/WebP/PNG + optional MP3/WAV + custom caption) + URL paste auto-resolver + curated site links (`7tv.app/emotes`, `codex-pet.org`, `shimejis.xyz`, `tenor.com`, `giphy.com`).
  - `extension.ts`: Registers Activity Bar view, commands, status bar shortcut (`$(sparkle) Meme Companion`), auto-restores saved companions if `autoRestore` is true, cleanly closes WS client on `deactivate()`.

- [ ] **Step 4: Run build & tests to verify pass, then commit**
  Run: `npm run build --workspace=@meme-companion/extension && npm test --workspace=@meme-companion/extension`
  Expected: PASS (`dist/extension.js` and `dist/default-paths.json` created, all tests green). Commit `"feat(extension): add VS Code extension, overlay client, state store, and 4-tab character gallery"`.

---

### Task 6: Live Windows End-to-End Smoke Verification, `.vsix` Packaging & Local VS Code Install

**Files:**
- Create: `scripts/smoke-test.mjs`
- Modify: `package.json` (ensure `npm test`, `npm run build`, `npm run smoke`, `npm run package:vsix` all work from root)

**Interfaces:**
- Consumes: Built `packages/shared`, `packages/overlay`, `packages/extension`
- Produces: Verified `.vsix` at `packages/extension/vscode-meme-companion-0.1.0.vsix` installed in local VS Code

- [ ] **Step 1: Write live Windows end-to-end smoke test `scripts/smoke-test.mjs`**
  Spawns the real Electron overlay process with temp `--session-file` and `--state-file` and `--idle-exit-ms 1500`:
  1. Verifies `overlay-session.json` appears with valid `port`, `token`, `pid`.
  2. Verifies unauthenticated WS connection is rejected (`4401` / close).
  3. Connects **two** authenticated WS clients (simulating 2 VS Code windows).
  4. Client 1 spawns **Aemeath 6-Pose Pack** and a custom animated image companion → asserts Client 2 receives `state-sync` with both companions.
  5. Sends `update` (pose cycle, size change, move off-screen `x: 99999`) → asserts clamped coordinates persisted to `--state-file`.
  6. Disconnects Client 1 → verifies overlay stays alive for Client 2.
  7. Disconnects Client 2 → verifies Electron overlay process exits cleanly within 4s (0 orphan processes).

- [ ] **Step 2: Run full test suite, build, and live smoke test**
  Run: `npm run build && npm test && node scripts/smoke-test.mjs`
  Expected: All unit tests PASS, build succeeds with 0 errors, smoke test logs `SMOKE TEST PASSED` and exits 0.

- [ ] **Step 3: Package thin `.vsix` and verify size < 1 MB**
  Run: `npm run package:vsix`
  Expected: Produces `packages/extension/vscode-meme-companion-0.1.0.vsix` (< 1 MB, no `electron` binary bundled inside).

- [ ] **Step 4: Install `.vsix` into local VS Code and verify registration**
  Run: `code --install-extension packages/extension/vscode-meme-companion-0.1.0.vsix --force && code --list-extensions`
  Expected: `meme-companion.vscode-meme-companion` appears in installed extensions list.

- [ ] **Step 5: Commit final scripts & verification artifacts**
  Commit `"chore: add Windows e2e smoke test and VSIX packaging"`.
