# Meme Companion for VS Code

Floating, hover-to-play anime & meme desktop companions with sound for Visual Studio Code — drag anywhere on screen, search **7TV Emotes** & **Codex Pet Gallery (1,270+ pets)**, or import your own GIFs & MP3s.

## Features

- **Drag-Anywhere Transparent Overlay:** Always-on-top, frameless, click-through margins, zero keyboard focus stealing, multi-monitor clamping, and clean auto-exit when VS Code closes.
- **Hover-to-Play + Click Sound Bursts:** 7 built-in meme sound presets (`Lalala`, `Pipipi`, `Beep-Beep Honk`, `Boing`, `Bongo`, `OIIA`, `Sparkle`) plus one-click custom `.mp3` / `.wav` / `.ogg` / `.m4a` attachment on any companion.
- **4-Tab Character Gallery in VS Code Sidebar:**
  1. **Built-in Offline Rigs:** 6-pose Aemeath (*Lalala / 飞飞飞 / 啦啦啦啦啦*), 6 individual poses, Bongo Cat, OIIA Spinning Cat, and Doro Chibi.
  2. **7TV Emotes (`7tv.app`):** Live search for animated transparent emotes.
  3. **Codex Pet (`codex-pet.org`):** 1,270+ animated spritesheet pets cached locally for 24 hours.
  4. **Custom & Sites:** Local GIF/WebP/PNG + audio import, URL auto-resolver (`7tv.app/emotes/...`, direct images, Tenor/GIPHY), and curated discovery links.
- **One-Click Marketplace Setup:** Bundles the lightweight overlay source inside `.vsix` (~100 KB) and installs the Electron runtime once into VS Code `globalStorageUri` on first use.

## Monorepo Layout

```text
├── packages/
│   ├── shared/     # Shared TypeScript types, built-in packs, 7TV & Codex Pet clients, URL resolver
│   ├── overlay/    # Singleton Electron transparent overlay, 60fps SVG rigs, sound engine, GIF/spritesheet players
│   └── extension/  # VS Code extension, 4-tab sidebar gallery, overlay client & auto-installer
└── scripts/
    └── smoke-test.mjs
```

## Development

```bash
npm install
npm run build
npm test
npm run smoke
npm run package:vsix
```

Install locally into VS Code:

```bash
code --install-extension packages/extension/vscode-meme-companion-0.1.0.vsix --force
```

## Publishing to VS Code Marketplace

```bash
cd packages/extension
npx vsce login kitkungza
npx vsce publish --no-dependencies
```

## License

MIT © 2026 [kitkungza](https://github.com/kitkungza/Meme-Companion)
