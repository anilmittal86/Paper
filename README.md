# Paper

**Minimalist Writing App. Your data is local and private.**

[![CI](https://github.com/anilmittal86/Paper/actions/workflows/ci.yml/badge.svg)](https://github.com/anilmittal86/Paper/actions/workflows/ci.yml)
[![Release](https://github.com/anilmittal86/Paper/actions/workflows/release.yml/badge.svg)](https://github.com/anilmittal86/Paper/actions/workflows/release.yml)
[![Latest Release](https://img.shields.io/github/v/release/anilmittal86/Paper?label=download&color=2f855a)](https://github.com/anilmittal86/Paper/releases/latest)

**Paper** is a focused, offline-first Windows desktop writing application built on Electron, TipTap live Markdown, and embedded SQLite (`WAL` + `FTS5`). Your notes, revisions, and images stay strictly on your machine — zero accounts, zero telemetry, zero external network requests.

---

## Download & Install (Windows x64)

1. Go to the **[Latest Release](https://github.com/anilmittal86/Paper/releases/latest)** page.
2. Download **`Paper-Setup.exe`** (single-file one-click Windows installer).
3. Double-click **`Paper-Setup.exe`** to install and launch Paper. Desktop and Start Menu shortcuts are created automatically.

### Verify Installer Checksum (Optional)

Each release includes `Paper-Setup.exe.sha256`. Verify your download in PowerShell:

```powershell
Get-FileHash .\Paper-Setup.exe -Algorithm SHA256
```

### Portable Mode (Optional)

To keep all application data beside the executable (e.g., on a USB drive), create a folder named `PaperData` in the same directory as the installed `Paper.exe` binary.

---

## Highlights

- **Single-Canvas Live Markdown Editor**: Format smoothly as you write (`# Heading`, `> Quote`, `- List`, `- [ ] Task`, `` `code` ``) with inline local images, pin support, focus mode, and Light / Dark paper themes.
- **Instant Local Search**: Indexed locally with SQLite `FTS5` (with automatic escaped `LIKE` fallback for punctuation), tag filtering, and keyboard-driven Command Palette (`Ctrl+K`).
- **Revision History & Safe Autosave**: Debounced autosave (`900ms`), automatic periodic snapshots every 5 minutes during active writing, manual snapshots (`Ctrl+S`), automatic flush on note switches and window close, and up to `30` retained revisions per note.
- **Zero Lock-In Exports & Snapshots**:
  - **Markdown Export**: Writes `.md` files with YAML frontmatter and copies referenced images into `./attachments/`.
  - **JSON Export / Import**: Portable single-file archive (`paper-notes-v1`) with duplicate-safe re-import.
  - **Rolling SQLite Backups**: Hot atomic backups via `VACUUM INTO` (latest 10 retained automatically).

---

## Privacy & Security Architecture

- **Offline by Design**: Strict Content Security Policy (`connect-src 'none'`, `script-src 'self'`, `object-src 'none'`) ensures no network connections leave the app.
- **Hardened Electron Boundary**: Runs with `contextIsolation: true`, `nodeIntegration: false`, `sandbox: true`, `webSecurity: true`, validated main-process IPC handlers, and protocol allowlists (`http:`, `https:`, `mailto:`).
- **Local Attachment Verification**: Images (PNG, JPEG, WebP, GIF, SVG) are verified by signature, deduplicated by SHA-256, and capped at `15 MB`; SVG assets are served inside a sandboxed CSP (`default-src 'none'; sandbox`).
- **On-Disk Storage Note**: Data is stored on disk in standard SQLite (`paper.db`) for zero vendor lock-in. If you require encryption at rest, enable OS full-disk encryption (such as Windows BitLocker).

---

## Local Data Layout

By default, Paper stores your workspace under your Windows user profile:

```text
%APPDATA%\Paper\data\
├── paper.db          # SQLite database (WAL + FTS5)
├── attachments\      # SHA-256 deduplicated image files
├── backups\          # Rolling hot SQLite backups (last 10 kept)
└── exports\          # Default export staging directory
```

Overrides supported for advanced workflows and testing:
- `PAPER_DATA_DIR` — store workspace files (`paper.db`, `attachments/`, `backups/`) in a custom directory.
- `PAPER_USER_DATA_DIR` — override Electron's base user-data directory.

---

## Keyboard Shortcuts

| Shortcut | Action |
| --- | --- |
| `Ctrl+N` | New Note |
| `Ctrl+K` | Open Command Palette |
| `Ctrl+F` | Search Notes |
| `Ctrl+S` | Save Snapshot |
| `Ctrl+\` | Toggle Navigation Sidebar |
| `Ctrl+Shift+D` | Toggle Light / Dark Paper |
| `Ctrl+,` | Open Settings |
| `Esc` | Close modal / exit Focus Mode |

---

## Development & Building from Source

### Prerequisites

- Windows 10/11 (`x64`)
- Node.js `>= 22.0.0` (uses Node's built-in `node:sqlite`)

### Commands

```powershell
npm ci             # Install pinned dependencies
npm start          # Bundle offline frontend assets & launch Paper
npm run dev        # Launch with DevTools toggle available
npm test           # Run unit and integration test suite
npm run smoke-test # Run end-to-end Electron smoke verification
npm run dist       # Build single-file dist/Paper-Setup.exe installer
```

---

## Automated CI, Releases & Code Signing

- **Continuous Integration** ([`.github/workflows/ci.yml`](.github/workflows/ci.yml)): Runs `npm test` and the headless Electron smoke test (`npm run smoke-test`) on every push and pull request targeting `main`.
- **Automated Releases** ([`.github/workflows/release.yml`](.github/workflows/release.yml)): Triggered on version tags (`v*`) or manually via `workflow_dispatch`. Verifies tests + smoke checks, builds `dist/Paper-Setup.exe` + `dist/Paper-Setup.exe.sha256`, and publishes them to GitHub Releases.

```powershell
git tag v3.0.1
git push origin v3.0.1
```

### Windows Authenticode Signing

[package.json](package.json) has `win.signAndEditExecutable` enabled. Configure either option to remove Windows SmartScreen warnings on customer downloads:

- **GitHub Actions Secrets (`.pfx`)**: Add `CSC_LINK` (base64 `.pfx`) and `CSC_KEY_PASSWORD` to **Settings → Secrets and variables → Actions**; the Release workflow signs `Paper-Setup.exe` automatically when present.
- **Local Build**: Set `$env:CSC_LINK` and `$env:CSC_KEY_PASSWORD` before running `npm run dist`.
- **Azure Trusted Signing**: Add `win.azureSignOptions` in [package.json](package.json) with your endpoint, account name, and certificate profile.

---

## License

Copyright © 2026 Paper. Proprietary software (`UNLICENSED`); all rights reserved.
