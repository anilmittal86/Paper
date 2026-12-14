'use strict';

const fs = require('node:fs');
const path = require('node:path');
const esbuild = require('esbuild');

const rootDir = path.resolve(__dirname, '..');
const nodeModulesDir = path.join(rootDir, 'node_modules');
const vendorDir = path.join(rootDir, 'src', 'renderer', 'vendor');

function ensureDir(dir) {
  if (!fs.existsSync(dir)) {
    fs.mkdirSync(dir, { recursive: true });
  }
}

function copyDirRecursive(src, dest) {
  ensureDir(dest);
  for (const entry of fs.readdirSync(src, { withFileTypes: true })) {
    const srcPath = path.join(src, entry.name);
    const destPath = path.join(dest, entry.name);
    if (entry.isDirectory()) {
      copyDirRecursive(srcPath, destPath);
    } else {
      fs.copyFileSync(srcPath, destPath);
    }
  }
}

function copyFontPackage(pkgName, targetSubdir) {
  const pkgRoot = path.join(nodeModulesDir, pkgName);
  const outRoot = path.join(vendorDir, 'fonts', targetSubdir);
  ensureDir(outRoot);

  for (const cssFile of ['wght.css', 'wght-italic.css']) {
    const srcCss = path.join(pkgRoot, cssFile);
    if (fs.existsSync(srcCss)) {
      fs.copyFileSync(srcCss, path.join(outRoot, cssFile));
    }
  }

  const filesSrc = path.join(pkgRoot, 'files');
  const filesDest = path.join(outRoot, 'files');
  if (fs.existsSync(filesSrc)) {
    ensureDir(filesDest);
    for (const file of fs.readdirSync(filesSrc)) {
      // Only keep wght woff2 files to keep desktop bundle lean
      if (file.includes('-wght-') && file.endsWith('.woff2')) {
        fs.copyFileSync(path.join(filesSrc, file), path.join(filesDest, file));
      }
    }
  }
}

async function buildVendorBundle() {
  ensureDir(vendorDir);

  const entrySource = `
    export { marked, Marked } from 'marked';
    import DOMPurify from 'dompurify';
    import hljs from 'highlight.js/lib/common';
    import {
      createIcons,
      Check,
      Command,
      Hash,
      History,
      Image,
      Layers,
      Maximize2,
      Minimize2,
      Moon,
      PanelLeft,
      Pin,
      Plus,
      Search,
      Settings,
      Sun,
      Trash2,
      X,
    } from 'lucide';
    export { Editor } from '@tiptap/core';
    export { default as StarterKit } from '@tiptap/starter-kit';
    export { default as Placeholder } from '@tiptap/extension-placeholder';
    export { default as Image } from '@tiptap/extension-image';
    export { default as TaskList } from '@tiptap/extension-task-list';
    export { default as TaskItem } from '@tiptap/extension-task-item';
    export { default as Typography } from '@tiptap/extension-typography';
    export { Markdown } from '@tiptap/markdown';

    const icons = {
      Check,
      Command,
      Hash,
      History,
      Image,
      Layers,
      Maximize2,
      Minimize2,
      Moon,
      PanelLeft,
      Pin,
      Plus,
      Search,
      Settings,
      Sun,
      Trash2,
      X,
    };

    export { DOMPurify, hljs, createIcons, icons };
  `;

  await esbuild.build({
    stdin: {
      contents: entrySource,
      resolveDir: rootDir,
      loader: 'js',
    },
    bundle: true,
    format: 'esm',
    platform: 'browser',
    target: ['chrome120'],
    minify: true,
    outfile: path.join(vendorDir, 'vendor.mjs'),
  });
}

function copyHighlightStyles() {
  const hljsOut = path.join(vendorDir, 'hljs');
  ensureDir(hljsOut);
  const stylesSrc = path.join(nodeModulesDir, 'highlight.js', 'styles');
  fs.copyFileSync(path.join(stylesSrc, 'github.min.css'), path.join(hljsOut, 'github.min.css'));
  fs.copyFileSync(
    path.join(stylesSrc, 'github-dark.min.css'),
    path.join(hljsOut, 'github-dark.min.css')
  );
}

async function main() {
  if (fs.existsSync(vendorDir)) {
    fs.rmSync(vendorDir, { recursive: true, force: true });
  }
  ensureDir(vendorDir);

  await buildVendorBundle();
  copyFontPackage('@fontsource-variable/newsreader', 'newsreader');
  copyFontPackage('@fontsource-variable/inter', 'inter');
  copyFontPackage('@fontsource-variable/jetbrains-mono', 'jetbrains-mono');
  copyHighlightStyles();

  // Copy logo assets into renderer assets
  const buildLogoSvg = path.join(rootDir, 'build', 'logo.svg');
  const buildIconPng = path.join(rootDir, 'build', 'icon.png');
  const rendererAssets = path.join(rootDir, 'src', 'renderer', 'assets');
  ensureDir(rendererAssets);
  if (fs.existsSync(buildLogoSvg)) {
    fs.copyFileSync(buildLogoSvg, path.join(rendererAssets, 'logo.svg'));
  }
  if (fs.existsSync(buildIconPng)) {
    fs.copyFileSync(buildIconPng, path.join(rendererAssets, 'logo.png'));
  }

  console.log('Synced offline vendor bundles, fonts, and icons to src/renderer/vendor');
}

main().catch((err) => {
  console.error('Vendor sync failed:', err);
  process.exit(1);
});
