'use strict';

const fs = require('node:fs');
const path = require('node:path');
const { isSafeExternalUrl, isValidEntryId } = require('../shared/validation');
const { MAX_ATTACHMENT_BYTES } = require('./attachmentService');

const MAX_IMPORT_JSON_BYTES = 50 * 1024 * 1024;

function isPlainObject(val) {
  return Boolean(val) && typeof val === 'object' && !Array.isArray(val);
}

function assertPlainObject(val, label = 'payload') {
  if (!isPlainObject(val)) {
    throw Object.assign(new Error(`Invalid ${label}: expected object.`), { statusCode: 400 });
  }
  return val;
}

function assertNonEmptyString(val, label = 'identifier', maxLen = 200) {
  if (typeof val !== 'string' || !val.trim() || val.length > maxLen) {
    throw Object.assign(new Error(`Invalid ${label}.`), { statusCode: 400 });
  }
  return val.trim();
}

function assertValidId(val, label = 'entry ID') {
  const str = assertNonEmptyString(val, label, 128);
  if (!isValidEntryId(str)) {
    throw Object.assign(new Error(`Invalid ${label}.`), { statusCode: 400 });
  }
  return str;
}

function assertPositiveInt(val, label = 'revision ID') {
  const num = Number(val);
  if (!Number.isSafeInteger(num) || num <= 0) {
    throw Object.assign(new Error(`Invalid ${label}.`), { statusCode: 400 });
  }
  return num;
}

function toBoundedAttachmentBuffer(bytes) {
  let byteLength = 0;
  let view = null;

  if (Buffer.isBuffer(bytes)) {
    byteLength = bytes.byteLength;
    view = bytes;
  } else if (ArrayBuffer.isView(bytes)) {
    byteLength = bytes.byteLength;
    view = new Uint8Array(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  } else if (bytes instanceof ArrayBuffer) {
    byteLength = bytes.byteLength;
    view = new Uint8Array(bytes);
  } else {
    throw Object.assign(new Error('Invalid attachment byte payload.'), { statusCode: 400 });
  }

  if (byteLength === 0) {
    throw Object.assign(new Error('Empty attachment data.'), { statusCode: 400 });
  }
  if (byteLength > MAX_ATTACHMENT_BYTES) {
    throw Object.assign(new Error('Image exceeds 15 MB limit.'), { statusCode: 413 });
  }

  return Buffer.isBuffer(view) ? view : Buffer.from(view);
}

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
      const safeFilter = filter === undefined || filter === null ? {} : assertPlainObject(filter, 'filter');
      return {
        entries: db.listEntries(safeFilter),
        counts: db.getCounts(),
        tags: db.listTags({ status: 'active' }),
      };
    })
  );

  ipcMain.handle(
    'entries:get',
    wrapHandler((_e, idOrSlug) => {
      const key = assertNonEmptyString(idOrSlug, 'entry identifier', 180);
      const entry = db.getEntry(key);
      if (!entry) {
        throw Object.assign(new Error('Entry not found.'), { statusCode: 404 });
      }
      return entry;
    })
  );

  ipcMain.handle(
    'entries:create',
    wrapHandler((_e, payload) => {
      const validPayload = assertPlainObject(payload, 'entry payload');
      const entry = db.createEntry(validPayload);
      return {
        entry,
        counts: db.getCounts(),
        tags: db.listTags({ status: 'active' }),
      };
    })
  );

  ipcMain.handle(
    'entries:update',
    wrapHandler((_e, payload) => {
      const body = assertPlainObject(payload, 'update payload');
      const id = assertValidId(body.id, 'entry ID');
      const patch = body.patch === undefined ? {} : assertPlainObject(body.patch, 'entry patch');
      const saveRevision = body.saveRevision === undefined ? true : Boolean(body.saveRevision);
      const forceSnapshot = Boolean(body.forceSnapshot);
      const entry = db.updateEntry(id, patch, { saveRevision, forceSnapshot });
      return {
        entry,
        snapshotCreated: Boolean(entry.snapshotCreated),
        counts: db.getCounts(),
        tags: db.listTags({ status: 'active' }),
      };
    })
  );

  ipcMain.handle(
    'entries:deletePermanent',
    wrapHandler((_e, id) => {
      const validId = assertValidId(id, 'entry ID');
      db.deleteEntryPermanently(validId);
      db.pruneOrphanedAttachments(ctx.layout.attachmentsDir, { graceMs: 60 * 60 * 1000 });
      return {
        counts: db.getCounts(),
        tags: db.listTags({ status: 'active' }),
      };
    })
  );

  ipcMain.handle(
    'entries:revisions',
    wrapHandler((_e, entryId) => {
      const validId = assertValidId(entryId, 'entry ID');
      return db.listRevisions(validId);
    })
  );

  ipcMain.handle(
    'entries:restoreRevision',
    wrapHandler((_e, payload) => {
      const body = assertPlainObject(payload, 'restore payload');
      const entryId = assertValidId(body.entryId, 'entry ID');
      const revisionId = assertPositiveInt(body.revisionId, 'revision ID');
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
      const validProfile = assertPlainObject(profile, 'workspace profile');
      return db.setSiteProfile(validProfile);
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
      const body = assertPlainObject(payload, 'attachment payload');
      const buf = toBoundedAttachmentBuffer(body.bytes);
      const filename =
        typeof body.filename === 'string' && body.filename.trim()
          ? body.filename.trim().slice(0, 180)
          : 'image.png';
      const mimeType =
        typeof body.mimeType === 'string' ? body.mimeType.trim().slice(0, 80) : '';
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
      const stamp = new Date().toISOString().replace(/:/g, '').replace('T', '-').slice(0, 17);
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
      const filePath = res.filePaths[0];
      const stat = fs.statSync(filePath);
      if (stat.size > MAX_IMPORT_JSON_BYTES) {
        throw Object.assign(new Error('Backup JSON file exceeds 50 MB limit.'), { statusCode: 413 });
      }
      let raw;
      try {
        raw = JSON.parse(fs.readFileSync(filePath, 'utf8'));
      } catch {
        throw Object.assign(new Error('Invalid JSON backup file.'), { statusCode: 400 });
      }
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
      if (typeof rawUrl !== 'string' || !isSafeExternalUrl(rawUrl)) {
        throw Object.assign(new Error('Blocked unsafe URL protocol.'), { statusCode: 400 });
      }
      const parsed = new URL(rawUrl.trim());
      await shell.openExternal(parsed.toString());
      return { ok: true };
    })
  );
}

module.exports = {
  registerIpcHandlers,
  toBoundedAttachmentBuffer,
  assertPlainObject,
  assertValidId,
};
