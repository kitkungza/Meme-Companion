# Meme Companion for VS Code

Floating, hover-to-play anime & meme desktop companions with sound for Visual Studio Code — drag them anywhere on your screen without losing editor focus!

## Highlights

- **Hover to Play, Calm While Coding:** Characters rest on a crisp idle frame while you type, then automatically spring to life when you hover or click them. Switch any companion to **Always Play** anytime.
- **Drag Anywhere on Screen:** True transparent, frameless, always-on-top floating windows — drag your companion over your editor, corners, or across multiple monitors. Transparent edges pass clicks straight through to VS Code without stealing keyboard focus.
- **Built-in Offline Packs:**
  - **Aemeath — Lalala 6-Pose Pack** (Bell `lalalalalalalalala`, Red Button Slam `飞飞飞飞飞飞飞飞`, Dual Lightsticks `啦啦啦啦啦啦啦啦啦`, Megaphone `啦啦啦啦啦啦啦啦啦`, Headpat, Cat-Ears & Glasses `啦啦啦啦~`) — full cycling pack + 6 individual locked poses.
  - **Bongo Cat**, **OIIA Spinning Cat**, and **Doro Chibi**.
- **Built-in Live Character Galleries:**
  - **7TV Emotes (`7tv.app`):** Search thousands of transparent animated anime & meme emotes (Aemeath, Doro, Miyabi, Chibi, Kuru, Frieren, Cat, and more).
  - **Codex Pet Gallery (`codex-pet.org`):** Browse and search **1,270+ animated pixel & chibi pets** with local 24-hour caching.
  - **Custom Import:** Drop in your own `.gif`, `.webp`, `.png`, `.apng` files or paste direct image / `7tv.app/emotes/...` / Tenor / GIPHY links with custom meme captions.
- **Built-in Meme Sound Engine + Custom MP3s:**
  - 7 built-in meme sound presets (`Lalala Meme ♪`, `Pipipi / Fei-Fei ⚡`, `Beep-Beep Honk 🚗`, `Cartoon Boing 🎈`, `Bongo Tap 🥁`, `OIIA Spin 🌀`, `Anime Sparkle ✨`) with instant click SFX + hover playback.
  - Attach any local `.mp3`, `.wav`, `.ogg`, or `.m4a` sound clip to any companion in 1 click (from the sidebar or right-click menu).
- **Multi-Window & Clean Shutdown:** Summon up to **8 companions** at once, stay synced across multiple VS Code windows, and automatically exit the overlay when all VS Code windows close.

## Quick Start

1. Click the **Meme Companion** icon in the VS Code Activity Bar (or the `Meme Companion` status bar button).
2. On first summon, click **Install Floating Overlay** for the one-time setup *(requires Node.js/npm on PATH; installs the lightweight Electron runtime into VS Code extension storage)*.
3. Pick a character from **Built-in**, **7TV Emotes**, **Codex Pet**, or **Custom & Sites**, then click **Summon**!

### Controls on Floating Companions
- **Hover:** Play animation + sound
- **Left-Click:** Instant click sound burst + next pose (for multi-pose packs)
- **Click & Drag:** Move anywhere on screen (position is remembered)
- **Mouse Wheel:** Resize smoothly (`100px` – `280px`)
- **Right-Click:** Switch Play Mode (`Hover` / `Always`), Size (`S` / `M` / `L`), Sound Effect presets, attach custom `.mp3`/`.wav`, Hide, or Remove

## Settings

| Setting | Default | Description |
|---|---|---|
| `memeCompanion.poseCycleMs` | `2500` | Pose cycle interval (ms) for multi-pose packs |
| `memeCompanion.autoRestore` | `true` | Automatically restore saved companions when VS Code starts |
| `memeCompanion.overlayPath` | `""` | Optional custom path to an overlay runtime folder |

## Disclaimer

This is an unofficial, fan-made open-source project. All built-in rigs are original procedural vector animations; external emotes and pets are fetched directly by the user from public community catalogs ([7TV](https://7tv.app) and [Codex Pet Gallery](https://codex-pet.org)). Source code & issues: [github.com/kitkungza/Meme-Companion](https://github.com/kitkungza/Meme-Companion).
