# Design Doc: Meme Companion for VS Code (Floating Hover-to-Play Overlay + Multi-Character Gallery)

## 1. Intent & Why

The user wants a playful, meme-style character companion for VS Code inspired by the viral chibi **Aemeath ("lalalalala / 飞飞飞 / 啦啦啦啦啦")** 6-pose TikTok meme (`@zellydo`), with four core goals:

1. **Hover-to-play:** Moving the mouse cursor over the character automatically wakes it up to play its animation; when not hovered, it pauses calmly so it doesn't distract while coding.
2. **Drag anywhere on screen:** Move the character freely to any corner or spot on the screen (over VS Code or anywhere on the desktop), not trapped inside a VS Code sidebar panel.
3. **Multiple selectable characters:** Choose from many anime/chibi meme characters, and summon multiple companions onto the screen at once.
4. **Dedicated character websites integrated:** Connect directly to real character libraries (**7TV Emotes** and **Codex Pet Gallery**) plus provide direct links and custom GIF/WebP/audio import so anyone can easily pick their favorite characters.

---

## 2. Goals, Non-Goals, and Anti-Goals

### Goals
- **True floating, transparent, always-on-top characters on Windows** (portable to macOS/Linux) with smooth drag-anywhere movement and saved screen positions.
- **Reliable hover-to-play across all asset types:**
  - **Built-in Animated Rigs (Offline-ready):**
    - **Aemeath — Lalala 6-Pose Pack** (cycles all 6 poses from the TikTok clip: Bell `lalalalalalalalala`, Red Button Slam `飞飞飞飞飞飞飞飞`, Dual Lightsticks `> <` `啦啦啦啦啦啦啦啦啦`, Megaphone `啦啦啦啦啦啦啦啦啦`, Headpat with hearts `lalalalalalalalala`, Cat-Ears & Red Glasses Wave `啦啦啦啦~`) + 6 individual locked-pose cards.
    - **3 Additional Built-in Offline Meme Rigs:** Bongo Cat (`BONGO BONGO!`), Spinning Cat (`O-I-I-A-I`), and Gremlin Pink Chibi (`DORO DORO~`).
  - **Animated WebP / GIF** (from 7TV or custom import) — pauses cleanly on frame 0 via `<canvas>` snapshot when idle, swaps seamlessly to live animated `<img>` when hovered.
  - **Codex Pet Spritesheets** (`spritesheet.webp` from `codex-pet.org`) — displays idle frame 0 when un-hovered, plays spritesheet animation on `<canvas>` when hovered.
- **VS Code Sidebar Gallery ("Meme Companion")** with 4 tabs:
  1. **Built-in Pack** — Aemeath 6-Pose Pack, 6 individual Aemeath poses, and 3 extra offline meme rigs.
  2. **7TV Emotes** — Live search via `https://7tv.io/v3/gql` + preset filter chips (`aemeath`, `doro`, `miyabi`, `chibi`, `lalala`, `frieren`, `kuru`, `cat`) + link to `https://7tv.app/emotes`.
  3. **Codex Pet Gallery** — Live catalog via `https://codex-pet.org/api/pets` (1,270+ pets including Aemeath, Aemeath Mini, Doro, Miyabi, Phrolova, Phoebe, Frieren, Silver Wolf, Nahida, Miku) cached locally with instant search/tag filters + link to `https://codex-pet.org`.
  4. **Custom & Sites** — Import local `.gif`/`.webp`/`.png` + optional `.mp3`/`.wav` sound + optional meme subtitle text, paste direct image URL or `7tv.app/emotes/...` / `tenor.com` / `giphy.com` link, plus quick-links to curated character sites (`7tv.app`, `codex-pet.org`, `shimejis.xyz`, `tenor.com`, `giphy.com`).
- **Per-companion controls** via right-click context menu on the floating character AND from the VS Code sidebar:
  - Play mode: `Hover to Play` (default) vs `Always Play`
  - Size: `Small (120px)` / `Medium (180px)` / `Large (240px)` (plus scroll-wheel zoom)
  - Sound: `Muted` (default) / `Unmuted` (cute Web Audio synth SFX for built-in pack, or custom audio clip if imported)
  - Next pose (for multi-pose packs), Remove companion, Open Gallery
- **Multiple simultaneous companions** (up to 8 on screen at once), persisted across VS Code restarts.
- **Clean multi-window & shutdown lifecycle:** Works seamlessly when multiple VS Code windows are open (single shared overlay, no duplicates), and auto-exits cleanly once all VS Code windows close.

### Non-Goals
- Publishing to the public VS Code Marketplace in this initial build (packaged as a local `.vsix` installable via `code --install-extension`).
- Scraping or downloading copyrighted audio/video from TikTok.
- Patching VS Code's internal Workbench CSS/JS files (avoids "VS Code installation corrupt" warnings).
- Full Shimeji gravity/physics engine (climbing walls, throwing windows) or full Java Shimeji XML action-script execution.

### Anti-Goals (Failure Conditions)
- **Broken hover/drag interaction:** CSS `-webkit-app-region: drag` MUST NOT be used because it swallows hover/click events on Windows.
- **Visible rectangular background box or blocked clicks:** Floating windows MUST be genuinely transparent, avoid stealing VS Code keyboard focus, and pass clicks through transparent padding around the character.
- **Hanging UI on slow external APIs:** Both `7tv.io` and `codex-pet.org` can occasionally stall; the gallery MUST have timeouts, IPv4-first DNS, local caching, retry controls, and instant offline-ready built-in characters.
- **Orphan overlay processes or duplicate companions across VS Code windows.**

---

## 3. Approaches Considered

| Approach | Summary | Tradeoffs |
|---|---|---|
| **1. VS Code Extension + Transparent Electron Overlay *(Selected)*** | VS Code Extension hosts the Sidebar Gallery & controls a shared lightweight Electron transparent overlay over localhost WebSocket (`127.0.0.1`). | **Pros:** 100% fulfills drag-anywhere on screen + hover-to-play + native animated WebP/GIF/Canvas/Web Audio support + clean VS Code integration. **Cons:** Uses a local Electron companion runtime alongside the thin `.vsix`. |
| **2. Pure VS Code Extension (Sidebar / Panel Webview only)** | Everything runs inside a standard VS Code WebviewView. | **Pros:** Single `.vsix`, zero external runtime, Marketplace-ready. **Cons:** Cannot float freely over the code editor or anywhere on screen due to VS Code Webview sandboxing. |
| **3. Separate Web Hub + Standalone Desktop App + VS Code Bridge** | Build a full public web gallery site plus standalone desktop installer and VS Code plugin. | **Pros:** Shareable web catalog for non-VS Code users. **Cons:** Larger scope than needed for v1 since 7TV and Codex Pet already serve as live web catalogs browseable inside VS Code. |

**Decision:** User approved **Approach 1**.

---

## 4. Architecture & Technical Decisions

### 4.1 Project Location & Structure
Created at `C:\Users\asus\.gemini\antigravity\scratch\vscode-meme-companion`:

```text
vscode-meme-companion/
├── package.json                  # npm workspaces root + build/test/package scripts
├── packages/
│   ├── shared/                   # Shared TypeScript types, protocol, API clients & cache helpers
│   │   ├── src/
│   │   │   ├── types.ts          # CompanionSpec, CharacterAsset, BridgeMessage, PersistedState
│   │   │   ├── sevenTv.ts        # 7TV GraphQL client (search + emote-by-ID resolver, IPv4-first)
│   │   │   ├── codexPet.ts       # Codex Pet catalog fetcher, filter, spritesheet grid inference
│   │   │   ├── urlResolver.ts    # Custom URL resolver (direct image, 7TV page URL, best-effort Tenor/GIPHY og:image)
│   │   │   └── builtinPacks.ts   # Built-in 6-pose Aemeath + 3 extra offline meme character definitions
│   │   └── test/                 # Unit tests (Node built-in test runner)
│   ├── overlay/                  # Lightweight Electron Transparent Overlay Runtime
│   │   ├── package.json          # Declares electron dependency + overlay entrypoint
│   │   ├── main.js               # Singleton overlay server (127.0.0.1 WS), window pool, IPC drag, menu, auto-exit
│   │   ├── preload.js            # Safe contextBridge API (move, interactive hit-test toggle, menu, resize)
│   │   └── renderer/
│   │       ├── index.html        # Transparent overlay page
│   │       ├── overlay.js        # Hover-to-play state machine, custom pointer drag, canvas freeze, spritesheet loop
│   │       ├── memeRigs.js       # 60fps animated SVG/Canvas engines (Aemeath 6-pose + Bongo Cat + OIIA Cat + Doro-style)
│   │       └── styles.css        # Transparent layout, crisp meme subtitle styling
│   └── extension/                # Thin VS Code Extension (< 1 MB .vsix)
│       ├── package.json          # Extension manifest (Activity Bar view, commands, settings)
│       ├── media/                # Activity Bar SVG icon + Gallery webview CSS/JS
│       └── src/
│           ├── extension.ts      # Activation, lifecycle, commands, status bar toggle
│           ├── overlayClient.ts  # Connects to shared overlay singleton (spawns if not running), syncs state
│           ├── galleryProvider.ts# WebviewViewProvider for the 4-tab character gallery & active roster
│           └── stateStore.ts     # Persistence + local cache in globalStorageUri
```

### 4.2 Packaging & Locating the Electron Runtime *(Engineering Call)*
- **Thin `.vsix` + Local Overlay Discovery:** Instead of bloating the `.vsix` to ~120 MB with platform-specific Electron binaries, the `.vsix` stays lightweight (< 1 MB) and locates `packages/overlay` via a 3-step chain:
  1. Explicit VS Code setting `memeCompanion.overlayPath` (if configured by user).
  2. Default workspace overlay path embedded at local build time (`default-paths.json` pointing to `C:\Users\asus\.gemini\antigravity\scratch\vscode-meme-companion\packages\overlay`) so `code --install-extension` works **immediately out-of-the-box with zero manual setup** on this machine.
  3. Graceful Setup Fallback: if the overlay runtime is ever moved or missing on another machine, the sidebar still renders a live interactive preview AND displays a clear "Configure Overlay Path / Setup Guide" button.

### 4.3 Multi-Window Singleton Coordination & Clean Shutdown *(Engineering Call)*
- **Overlay-Hosted Localhost Bridge (`127.0.0.1`):**
  - Instead of each VS Code window spawning its own duplicate Electron process, the **Electron overlay runs as a single shared instance** hosting an authenticated WebSocket server on `127.0.0.1:0` and writing `{ port, token, pid }` to a shared session file in `<globalStorageUri>/overlay-session.json` (guarded by an atomic lock file during startup).
  - When **Window #1** summons a companion (or activates with saved companions), it checks `overlay-session.json`. If no live overlay answers, it spawns `packages/overlay` passing `--session-file <path> --state-file <path>` and connects as WS client #1.
  - When **Window #2** opens, it detects the live `overlay-session.json` and connects to the **same** overlay as WS client #2 — both sidebars stay live-synced with zero duplicate characters and zero `globalState` write races!
  - **Orphan Protection:** The overlay tracks active WS connections. When the **last** VS Code window disconnects (clean close or crash) and no client reconnects within **5 seconds**, the overlay saves final positions and exits cleanly.

### 4.4 Floating Window UX: Hover + Drag + Click-Through + No Focus Stealing *(Engineering Call)*
- Each spawned companion gets its own frameless transparent `BrowserWindow`:
  - `transparent: true`, `frame: false`, `alwaysOnTop: true` (`floating` / `screen-saver` level), `skipTaskbar: true`, `hasShadow: false`, `focusable: false` (so hovering, clicking, or dragging **never steals keyboard focus** from the VS Code editor!).
  - **Click-Through Transparent Margins:** The window starts with `setIgnoreMouseEvents(true, { forward: true })`. Because Chromium forwards `mousemove` coordinates to the renderer on Windows even while click-through is enabled, the renderer checks whether the pointer is inside the character's visible hit region (circular/rounded character body, plus caption pill when shown):
    - Pointer enters hit region → IPC toggles `setIgnoreMouseEvents(false)` AND triggers `isHovered = true` (starts animation!).
    - Pointer leaves hit region (and not currently dragging) → IPC restores `setIgnoreMouseEvents(true, { forward: true })` AND sets `isHovered = false` (pauses on idle frame when `playMode === 'hover'`).
  - **Custom Pointer Drag (NO `-webkit-app-region: drag`):**
    - `pointerdown` (left button) captures pointer and records initial screen offset.
    - `pointermove` (> 4px drag threshold) moves the window smoothly via `requestAnimationFrame`-throttled IPC (`win.setPosition(x, y)`), clamped so at least 48px remains visible across connected displays.
    - `pointerup`: if not dragged, triggers click interaction (next pose on multi-pose packs, or cute bounce); if dragged, persists `(x, y)` to state.
  - **Right-Click Context Menu:** Uses Electron native `Menu.popup({ window: win })` directly from `contextmenu` IPC so all per-companion controls work even with `focusable: false`.

### 4.5 Character Rendering Engines
1. **Built-in Animated Rigs (`type: 'builtin-rig'`):**
   - **Aemeath 6-Pose Pack** (`aemeath-lalala`): crisp 60fps animated SVG/Canvas chibi engine covering all 6 TikTok poses:
     1. Bell (`lalalalalalalalala`)
     2. Red Button Slam (`飞飞飞飞飞飞飞飞`)
     3. Dual Lightsticks `> <` (`啦啦啦啦啦啦啦啦啦`)
     4. Megaphone (`啦啦啦啦啦啦啦啦啦`)
     5. Headpat with floating hearts (`lalalalalalalalala`)
     6. Cat-Ears & Red Glasses Wave (`啦啦啦啦~`)
     - Hover cycles poses every 2.5s (or stays on a single locked pose if the user summoned one of the 6 individual pose cards); click skips immediately to the next pose; optional Web Audio cute synth jingle/SFX when unmuted (default: muted).
   - **3 Extra Offline Meme Rigs:** `bongo-cat`, `oiia-cat`, `doro-chibi` — all animate energetically on hover and rest calmly when idle.
2. **Animated Image / 7TV / Custom GIF & WebP (`type: 'animated-image'`):**
   - Electron main process fetches remote image bytes via Node (bypassing browser CORS tainting!) and serves/caches them to the renderer as `data:`/`blob:` URLs so `<canvas>` can **always** capture a crisp frame-0 snapshot for the paused idle state!
   - On hover (or `always` mode), hides the frozen `<canvas>` and shows the live animated `<img>` + optional meme subtitle + optional custom audio loop.
3. **Codex Pet Spritesheet (`type: 'codex-spritesheet'`):**
   - Downloads & caches `spritesheet.webp` (and optional `pet.json` next to it) locally.
   - Uses `pet.json` frame metadata if present, or auto-infers grid frames from image aspect ratio as a robust fallback; renders frame 0 when idle and animates on `<canvas>` when hovered.

### 4.6 External Catalog Integration & URL Importing *(Engineering Call)*
- **IPv4-First Networking:** Both extension and overlay set `dns.setDefaultResultOrder('ipv4first')` + 8–10s timeouts to prevent IPv6 stall timeouts on Windows.
- **7TV (`https://7tv.io/v3/gql`):** Live search + quick chips (`Aemeath`, `Doro`, `Miyabi`, `Chibi`, `Lalala`, `Frieren`, `Herta`, `Cat`), prefers `4x.webp` / `3x.webp`.
- **Codex Pet (`https://codex-pet.org/api/pets`):** 24-hour disk cache in `globalStorageUri/cache/codex-pets.json` so searching 1,270+ pets is instant and works offline after first fetch.
- **Custom Import & URL Resolver:**
  - Local files (`.gif`, `.webp`, `.png`, `.apng` + optional `.mp3`/`.wav`) copied into `globalStorageUri/custom/`.
  - Pasted URLs automatically support:
    1. Direct image URLs (`.gif`, `.webp`, `.png`)
    2. **7TV Emote Page URLs** (`https://7tv.app/emotes/<ID>`) — auto-resolved via 7TV API!
    3. **Tenor / GIPHY Page URLs** — best-effort `og:image` / media URL extraction, with a clear UI hint ("Copy Image Address" or save GIF locally) if blocked.
  - **Shimejis.xyz** is listed as a quick-link discovery site for saving sprite/GIF assets (full Java Shimeji pack parsing is out of scope for v1).

### 4.7 Left to the Builder
- Exact CSS layout and theme polish for the VS Code Sidebar Gallery (using `--vscode-*` theme tokens).
- Exact Electron version pinning and `esbuild` bundling flags.
- Exact pose-cycle timing default (2.5s, configurable in VS Code settings).

---

## 5. Verification Plan
1. **Unit tests (`packages/shared`):** Test 7TV GraphQL normalization + emote-ID URL resolution, Codex Pet catalog filtering + spritesheet grid inference, built-in 6-pose Aemeath state cycling, and custom URL validation.
2. **Build & Package:** Type-check + compile all workspaces cleanly (`npm run build`), package thin `.vsix` cleanly (`npx @vscode/vsce package`).
3. **Live Runtime Smoke Test on Windows:**
   - Spawn Electron overlay singleton, verify authenticated WebSocket handshake, test multi-client sync + clean auto-exit after all clients disconnect.
   - Spawn Aemeath 6-pose pack + a 7TV emote + a Codex Pet, verify frameless transparent window creation, verify IPC drag clamping, hover-to-play state transitions, and zero focus-steal config.
   - Install `.vsix` into local VS Code (`code --install-extension`) so the user can open the **Meme Companion** sidebar immediately!
