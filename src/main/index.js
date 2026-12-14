'use strict';

const fs = require('node:fs');
const path = require('node:path');
const {
  app,
  BrowserWindow,
  Menu,
  ipcMain,
  dialog,
  shell,
  protocol,
  net,
} = require('electron');
const { pathToFileURL } = require('node:url');

const { StorageManager, readJsonSafe, writeJsonAtomic } = require('./storageManager');
const { JournalDatabase } = require('./database');
const { AttachmentService } = require('./attachmentService');
const { ExportService } = require('./exportService');
const { registerIpcHandlers } = require('./ipcHandlers');

const APP_ROOT = path.resolve(__dirname, '..', '..');
const RENDERER_ROOT = path.resolve(__dirname, '..', 'renderer');
const IS_SMOKE_TEST = process.argv.includes('--smoke-test');

if (process.env.PAPER_USER_DATA_DIR) {
  app.setPath('userData', path.resolve(process.env.PAPER_USER_DATA_DIR));
}

// Register custom schemes before app.whenReady()
protocol.registerSchemesAsPrivileged([
  {
    scheme: 'app',
    privileges: {
      standard: true,
      secure: true,
      supportFetchAPI: true,
      corsEnabled: true,
      stream: true,
    },
  },
  {
    scheme: 'vault-asset',
    privileges: {
      standard: true,
      secure: true,
      supportFetchAPI: true,
    },
  },
]);

let mainWindow = null;
let startupBackupTimer = null;
const ctx = {
  db: null,
  storageManager: null,
  attachmentService: null,
  exportService: null,
  layout: null,
};

const MIME_MAP = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.mjs': 'application/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.ico': 'image/x-icon',
  '.woff2': 'font/woff2',
};

function registerProtocols() {
  protocol.handle('app', (request) => {
    const url = new URL(request.url);
    let rel = decodeURIComponent(url.pathname).replace(/^\/+/, '');
    if (!rel) rel = 'index.html';

    const target = path.resolve(RENDERER_ROOT, rel);
    const rootWithSep = RENDERER_ROOT + path.sep;
    if (!target.startsWith(rootWithSep) && target !== RENDERER_ROOT) {
      return new Response('Forbidden', { status: 403 });
    }
    if (!fs.existsSync(target) || !fs.statSync(target).isFile()) {
      return new Response('Not Found', { status: 404 });
    }

    const ext = path.extname(target).toLowerCase();
    const contentType = MIME_MAP[ext] || 'application/octet-stream';
    const data = fs.readFileSync(target);
    return new Response(data, {
      status: 200,
      headers: {
        'Content-Type': contentType,
        'X-Content-Type-Options': 'nosniff',
      },
    });
  });

  protocol.handle('vault-asset', (request) => {
    if (!ctx.attachmentService) {
      return new Response('Not Ready', { status: 503 });
    }
    const url = new URL(request.url);
    const hostPart = url.host && url.host !== 'local' ? url.host : '';
    const pathPart = (url.pathname || '').replace(/^\/+|\/+$/g, '');
    const rel = decodeURIComponent(hostPart && pathPart ? `${hostPart}/${pathPart}` : hostPart || pathPart);
    const fullPath = ctx.attachmentService.resolveAttachmentPath(rel);
    if (!fullPath || !fs.existsSync(fullPath)) {
      return new Response('Not Found', { status: 404 });
    }
    return net.fetch(pathToFileURL(fullPath).toString());
  });
}

function getIconPath() {
  const candidates = [
    path.join(APP_ROOT, 'build', 'app.ico'),
    path.join(APP_ROOT, 'build', 'icon.png'),
    path.join(RENDERER_ROOT, 'assets', 'logo.png'),
  ];
  return candidates.find((p) => fs.existsSync(p));
}

function loadWindowBounds(userDataDir) {
  const boundsPath = path.join(userDataDir, 'window-state.json');
  const saved = readJsonSafe(boundsPath, null);
  return {
    width: Math.max(920, Number(saved?.width) || 1240),
    height: Math.max(640, Number(saved?.height) || 800),
    x: typeof saved?.x === 'number' ? saved.x : undefined,
    y: typeof saved?.y === 'number' ? saved.y : undefined,
    isMaximized: Boolean(saved?.isMaximized),
  };
}

function saveWindowBounds(userDataDir, win) {
  if (!win || win.isDestroyed()) return;
  const boundsPath = path.join(userDataDir, 'window-state.json');
  const isMaximized = win.isMaximized();
  const bounds = isMaximized ? win.getNormalBounds() : win.getBounds();
  writeJsonAtomic(boundsPath, { ...bounds, isMaximized });
}

function buildApplicationMenu() {
  const sendCmd = (cmd) => {
    if (mainWindow && !mainWindow.isDestroyed()) {
      mainWindow.webContents.send('app:menu-command', cmd);
    }
  };

  const template = [
    {
      label: 'File',
      submenu: [
        { label: 'New Note', accelerator: 'CmdOrCtrl+N', click: () => sendCmd('new-entry') },
        { type: 'separator' },
        { label: 'Command Palette…', accelerator: 'CmdOrCtrl+K', click: () => sendCmd('command-palette') },
        { label: 'Settings…', accelerator: 'CmdOrCtrl+,', click: () => sendCmd('open-settings') },
        { type: 'separator' },
        { role: 'quit' },
      ],
    },
    {
      label: 'Edit',
      submenu: [
        { role: 'undo' },
        { role: 'redo' },
        { type: 'separator' },
        { role: 'cut' },
        { role: 'copy' },
        { role: 'paste' },
        { role: 'selectAll' },
      ],
    },
    {
      label: 'View',
      submenu: [
        { label: 'Toggle Sidebar', accelerator: 'CmdOrCtrl+\\', click: () => sendCmd('toggle-sidebar') },
        { label: 'Toggle Light / Dark Paper', accelerator: 'CmdOrCtrl+Shift+D', click: () => sendCmd('toggle-theme') },
        { type: 'separator' },
        { role: 'resetZoom' },
        { role: 'zoomIn' },
        { role: 'zoomOut' },
        { role: 'togglefullscreen' },
      ],
    },
  ];

  if (process.argv.includes('--dev') || !app.isPackaged) {
    template[2].submenu.push({ type: 'separator' }, { role: 'toggleDevTools' });
  }

  Menu.setApplicationMenu(Menu.buildFromTemplate(template));
}

function initializeServices() {
  const userDataDir = app.getPath('userData');
  const portableExeDir = process.env.PORTABLE_EXECUTABLE_DIR || null;
  const envDataDir = process.env.PAPER_DATA_DIR || null;

  ctx.storageManager = new StorageManager({
    userDataDir,
    portableExeDir,
    envDataDir,
  });

  const dataDir = ctx.storageManager.resolveDataDir();
  const layout = ctx.storageManager.ensureLayout(dataDir);

  ctx.layout = layout;
  ctx.db = new JournalDatabase(layout.dbPath).open();
  ctx.attachmentService = new AttachmentService(ctx.db, layout.attachmentsDir);
  ctx.exportService = new ExportService(ctx.db, layout.attachmentsDir);

  // Defer automatic startup backup so window appears immediately
  if (!IS_SMOKE_TEST) {
    startupBackupTimer = setTimeout(() => {
      try {
        if (ctx.db && ctx.db.getCounts().total > 0) {
          const existing = ctx.storageManager.listBackups(layout.backupsDir);
          const latest = existing[0];
          const sixHoursMs = 6 * 60 * 60 * 1000;
          if (!latest || Date.now() - new Date(latest.createdAt).getTime() > sixHoursMs) {
            ctx.storageManager.createRollingBackup(ctx.db, layout.backupsDir, 'startup');
          }
        }
      } catch {
        // Do not fail if backup disk is temporarily read-only
      }
    }, 5000);
  }
}

function createMainWindow() {
  const userDataDir = app.getPath('userData');
  const bounds = loadWindowBounds(userDataDir);

  mainWindow = new BrowserWindow({
    width: bounds.width,
    height: bounds.height,
    x: bounds.x,
    y: bounds.y,
    minWidth: 860,
    minHeight: 580,
    title: 'Paper',
    icon: getIconPath(),
    backgroundColor: '#f8f6f2',
    show: false,
    webPreferences: {
      preload: path.join(__dirname, '..', 'preload', 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      webSecurity: true,
      allowRunningInsecureContent: false,
      spellcheck: true,
    },
  });

  if (bounds.isMaximized) {
    mainWindow.maximize();
  }

  mainWindow.once('ready-to-show', () => {
    if (!IS_SMOKE_TEST) {
      mainWindow.show();
    }
  });

  mainWindow.webContents.on('will-navigate', (event, targetUrl) => {
    if (!targetUrl.startsWith('app://paper/')) {
      event.preventDefault();
    }
  });

  mainWindow.webContents.setWindowOpenHandler(({ url }) => {
    if (/^https?:\/\//i.test(url) || /^mailto:/i.test(url)) {
      shell.openExternal(url).catch(() => {});
    }
    return { action: 'deny' };
  });

  mainWindow.on('close', () => {
    saveWindowBounds(userDataDir, mainWindow);
  });

  mainWindow.on('closed', () => {
    mainWindow = null;
  });

  if (IS_SMOKE_TEST) {
    mainWindow.webContents.on('console-message', (event) => {
      if (event.level >= 2) console.error('RENDERER_LOG:', event.level, event.message, event.sourceId, event.lineNumber);
    });
  }

  mainWindow.loadURL('app://paper/index.html');
}

async function runRendererSmokeTest(win) {
  const errors = [];
  win.webContents.on('console-message', (event) => {
    if (event.level >= 3) errors.push(`console.error: ${event.message}`);
  });
  win.webContents.on('did-fail-load', (_e, code, desc, url) => {
    errors.push(`did-fail-load: ${code} ${desc} (${url})`);
  });

  await new Promise((resolve) => {
    if (!win.webContents.isLoading()) return resolve();
    win.webContents.once('did-finish-load', resolve);
  });

  await new Promise((r) => setTimeout(r, 400));

  const check = await win.webContents.executeJavaScript(`(async () => {
    if (!window.paperAPI) throw new Error('Missing paperAPI preload bridge');
    const shell = document.getElementById('workspaceShell');
    if (!shell || shell.hidden) throw new Error('Workspace did not open directly without lock');

    const svgs = document.querySelectorAll('svg').length;
    if (svgs < 5) throw new Error('Lucide SVG icons did not hydrate: ' + svgs);

    const newBtn = document.getElementById('newEntryBtn');
    if (!newBtn) throw new Error('New Note button missing');
    newBtn.click();

    await new Promise(r => setTimeout(r, 200));
    const titleEl = document.getElementById('studioTitleInput');
    const pmEl = document.querySelector('.tiptap-surface');
    if (!titleEl || !pmEl) throw new Error('TipTap studio canvas did not mount');

    titleEl.value = 'Paper Smoke Entry';
    titleEl.dispatchEvent(new Event('input', { bubbles: true }));

    pmEl.focus();
    document.execCommand('insertText', false, '# Live Heading\\n\\nMinimalist writing test.');
    await new Promise(r => setTimeout(r, 150));

    document.getElementById('studioSaveBtn')?.click();
    await new Promise(r => setTimeout(r, 400));

    const saveText = document.getElementById('studioSaveIndicator')?.textContent || '';
    if (saveText !== 'Saved') {
      throw new Error('Entry did not save cleanly: ' + saveText);
    }

    const listed = await window.paperAPI.listEntries({});
    if (!listed.entries.length || !listed.entries[0].content.includes('Live Heading')) {
      throw new Error('TipTap content did not persist to SQLite: ' + JSON.stringify(listed.entries[0]));
    }

    return { ok: true, svgs, title: document.title, saveText, count: listed.entries.length };
  })()`);

  if (errors.length > 0) {
    throw new Error(errors.join('; '));
  }
  console.log('SMOKE_TEST_PASSED:', JSON.stringify(check));
}

const gotLock = app.requestSingleInstanceLock();
if (!gotLock) {
  app.quit();
} else {
  app.on('second-instance', () => {
    if (mainWindow) {
      if (mainWindow.isMinimized()) mainWindow.restore();
      mainWindow.focus();
    }
  });

  app.whenReady().then(() => {
    registerProtocols();
    initializeServices();

    registerIpcHandlers({
      ipcMain,
      dialog,
      shell,
      app,
      getWindow: () => mainWindow,
      ctx,
    });

    buildApplicationMenu();
    createMainWindow();

    if (IS_SMOKE_TEST) {
      runRendererSmokeTest(mainWindow).then(
        () => app.exit(0),
        (err) => {
          console.error('SMOKE_TEST_FAILED:', err);
          app.exit(1);
        }
      );
    }
  });
}

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') {
    app.quit();
  }
});

app.on('before-quit', () => {
  if (startupBackupTimer) clearTimeout(startupBackupTimer);
  if (ctx.db) {
    try {
      ctx.db.close();
    } catch {
      // ignore close error
    }
  }
});
