# Meme Companion for VS Code

Floating, hover-to-play anime & meme desktop companions right alongside VS Code — drag anywhere on screen without stealing editor focus!

## Features

- **Built-in Offline Pack:** Aemeath (*Lalala* 6-pose TikTok meme pack + 6 individual pose cards), Bongo Cat, OIIA Spinning Cat, and Doro Chibi.
- **7TV Emotes Tab:** Live search against 7TV animated emotes with quick tags (`aemeath`, `doro`, `miyabi`, `chibi`, `lalala`, `frieren`, `kuru`, `cat`).
- **Codex Pet Tab:** Browse & search 1,270+ community sprite pets from `codex-pet.org` with 24-hour local caching.
- **Custom & Sites Tab:** Import local `.gif` / `.webp` / `.png` + optional `.mp3` / `.wav` audio, paste direct URLs or `7tv.app/emotes/...` links, and jump to curated character sites.
- **Multi-Window Singleton Overlay:** Multiple VS Code windows share one transparent Electron overlay with instant sync and clean auto-exit on close.

## Settings

- `memeCompanion.overlayPath`: Optional path to `@meme-companion/overlay` if moved outside the workspace.
- `memeCompanion.poseCycleMs`: Pose cycle interval in milliseconds for multi-pose packs (`2500` default).
- `memeCompanion.autoRestore`: Automatically reconnect and restore saved companions on VS Code startup (`true` default).
