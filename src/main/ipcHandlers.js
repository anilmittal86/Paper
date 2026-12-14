'use strict';

const fs = require('node:fs');
const path = require('node:path');

function wrapHandler(fn) {
  return async (event, ...args) => {
    try {
      const data = await fn(event, ...args);
      return { ok: true, data };
    } catch (err) {
      return {
        ok: false,
        error: err?.message || 'Unexpected internal error.',
        statusCode: err?.statusCode || 500,
      };
    }
  };
}

function registerIpcHandlers({
  ipcMain,
  dialog,
  shell,
  app,
  getWindow,
  ctx,
}) {
  const {
    db,
    storageManager,
    attachmentService,
    exportService,
  } = ctx;

  function buildBootstrapPayload() {
    return {
      appVersion: app.getVersion(),
      site: db.getSiteProfile(),
      counts: db.getCounts(),
      tags: db.listTags({ status: 'active' }),
      backups: storageManager.listBackups(ctx.layout.backupsDir),
    };
  }

  ipcMain.handle(
    'app:bootstrap',
    wrapHandler(() => {
      return buildBootstrapPayload();
    })
  );

  ipcMain.handle(
    'entries:list',
    wrapHandler((_e, filter) => {
      return {
        entries: db.listEntries(filter || {}),
        counts: db.getCounts(),
        tags: db.listTags({ status: 'active' }),
      };
    })
  );

  ipcMain.handle(
    'entries:get',
    wrapHandler((_e, idOrSlug) => {
      const entry = db.getEntry(idOrSlug);
      if (!entry) {
        throw Object.assign(new Error('Entry not found.'), { statusCode: 404 });
      }
      return entry;
    })
  );

  ipcMain.handle(
    'entries:create',
    wrapHandler((_e, payload) => {
      const entry = db.createEntry(payload || {});
      return {
        entry,
        counts: db.getCounts(),
        tags: db.listTags({ status: 'active' }),
      };
    })
  );

  ipcMain.handle(
    'entries:update',
    wrapHandler((_e, { id, patch, saveRevision = true }) => {
      const entry = db.updateEntry(id, patch || {}, { saveRevision });
      return {
        entry,
        counts: db.getCounts(),
        tags: db.listTags({ status: 'active' }),
      };
    })
  );

  ipcMain.handle(
    'entries:deletePermanent',
    wrapHandler((_e, id) => {
      db.deleteEntryPermanently(id);
      return {
        counts: db.getCounts(),
        tags: db.listTags({ status: 'active' }),
      };
    })
  );

  ipcMain.handle(
    'entries:revisions',
    wrapHandler((_e, entryId) => {
      return db.listRevisions(entryId);
    })
  );

  ipcMain.handle(
    'entries:restoreRevision',
    wrapHandler((_e, { entryId, revisionId }) => {
      const entry = db.restoreRevision(entryId, revisionId);
      return {
        entry,
        counts: db.getCounts(),
        tags: db.listTags({ status: 'active' }),
      };
    })
  );

  ipcMain.handle(
    'site:update',
    wrapHandler((_e, profile) => {
      return db.setSiteProfile(profile);
    })
  );

  ipcMain.handle(
    'attachments:pickAndSave',
    wrapHandler(async () => {
      const win = getWindow();
      const result = await dialog.showOpenDialog(win, {
        title: 'Insert Local Image',
        properties: ['openFile'],
        filters: [
          { name: 'Images', extensions: ['png', 'jpg', 'jpeg', 'webp', 'gif', 'svg'] },
        ],
      });
      if (result.canceled || !result.filePaths?.length) {
        return { canceled: true };
      }
      const saved = attachmentService.saveFromFilePath(result.filePaths[0]);
      return { canceled: false, attachment: saved };
    })
  );

  ipcMain.handle(
    'attachments:saveBytes',
    wrapHandler((_e, payload) => {
      const { bytes, filename, mimeType } = payload || {};
      const buf = Buffer.from(bytes);
      return attachmentService.saveBuffer({ buffer: buf, filename, mimeType });
    })
  );

  ipcMain.handle(
    'backup:create',
    wrapHandler(() => {
      const destPath = storageManager.createRollingBackup(db, ctx.layout.backupsDir, 'manual');
      return {
        createdPath: destPath,
        backups: storageManager.listBackups(ctx.layout.backupsDir),
      };
    })
  );

  ipcMain.handle(
    'export:json',
    wrapHandler(async () => {
      const win = getWindow();
      const stamp = new Date().toISOString().slice(0, 10);
      const res = await dialog.showSaveDialog(win, {
        title: 'Export Notes Backup (JSON)',
        defaultPath: path.join(app.getPath('documents'), `paper-backup-${stamp}.json`),
        filters: [{ name: 'JSON Archive', extensions: ['json'] }],
      });
      if (res.canceled || !res.filePath) return { canceled: true };
      const out = exportService.exportJsonFile(res.filePath);
      return { canceled: false, ...out };
    })
  );

  ipcMain.handle(
    'export:markdown',
    wrapHandler(async () => {
      const win = getWindow();
      const res = await dialog.showOpenDialog(win, {
        title: 'Choose Folder for Markdown Export',
        defaultPath: app.getPath('documents'),
        properties: ['openDirectory', 'createDirectory'],
      });
      if (res.canceled || !res.filePaths?.length) return { canceled: true };
      const stamp = new Date().toISOString().slice(0, 10);
      const target = path.join(res.filePaths[0], `paper-markdown-${stamp}`);
      const out = exportService.exportMarkdownFolder(target);
      await shell.openPath(out.path);
      return { canceled: false, ...out };
    })
  );

  ipcMain.handle(
    'import:json',
    wrapHandler(async () => {
      const win = getWindow();
      const res = await dialog.showOpenDialog(win, {
        title: 'Import JSON Backup',
        defaultPath: app.getPath('documents'),
        properties: ['openFile'],
        filters: [{ name: 'JSON Archive', extensions: ['json'] }],
      });
      if (res.canceled || !res.filePaths?.length) return { canceled: true };
      const raw = JSON.parse(fs.readFileSync(res.filePaths[0], 'utf8'));
      const result = db.importBackupBundle(raw);
      return {
        canceled: false,
        ...result,
        counts: db.getCounts(),
        tags: db.listTags({ status: 'active' }),
      };
    })
  );

  ipcMain.handle(
    'system:openExternal',
    wrapHandler(async (_e, rawUrl) => {
      const parsed = new URL(String(rawUrl || ''));
      if (!['http:', 'https:', 'mailto:'].includes(parsed.protocol)) {
        throw Object.assign(new Error('Blocked unsafe URL protocol.'), { statusCode: 400 });
      }
      await shell.openExternal(parsed.toString());
      return { ok: true };
    })
  );
}

module.exports = { registerIpcHandlers };
