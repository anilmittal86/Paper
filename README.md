# Paper

**Minimalist Writing App. Your data is local and private.**

A self-contained, offline-first Windows desktop writing and note-taking application built on **Electron**, **TipTap Live Markdown**, and **local SQLite (WAL + FTS5)** with zero external network dependencies.

## Features

- **Minimalist Single-Canvas Editor**: Write directly in formatted Editorial Paper with live Markdown shortcuts (`# `, `> `, `- `, `- [ ] `, `**bold**`, `` `code` ``) and inline local images.
- **100% Local & Private**: Zero cloud sync, zero external CDN requests (`connect-src 'none'`), and zero open network ports. Notes are stored locally in SQLite with full-text search (FTS5), automatic revision history, and rolling snapshots.
- **Single-File Distribution**: Builds into a single Windows installer `dist/Paper-Setup.exe` (one-click install for instant sub-second launches).
- **Portable Exports**: Export your notes anytime as plain `.md` files (with attachments) or JSON backups.

## Development & Packaging

```bash
npm install          # Install dependencies
npm start            # Sync offline assets & launch Paper
npm test             # Run unit and integration tests
npm run dist         # Build single dist/Paper-Setup.exe installer
```

### Windows Code Signing

[package.json](package.json) is preconfigured (`win.signAndEditExecutable: true`) for Authenticode signing once you supply a certificate:

- **PFX Certificate**: Set `CSC_LINK` (path or base64 to `.pfx`) and `CSC_KEY_PASSWORD` before running `npm run dist`.
- **Azure Trusted Signing**: Configure `win.azureSignOptions` in `package.json` with your endpoint, account, and certificate profile.

## Keyboard Shortcuts

| Shortcut | Action |
| --- | --- |
| `Ctrl+N` | New Note |
| `Ctrl+K` | Command Palette |
| `Ctrl+F` | Search Notes |
| `Ctrl+S` | Save Snapshot |
| `Ctrl+\` | Toggle Navigation Sidebar |
| `Ctrl+Shift+D` | Toggle Light / Dark Paper |
| `Ctrl+,` | Settings |
