'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const { JournalDatabase } = require('../src/main/database');
const { StorageManager } = require('../src/main/storageManager');
const { AttachmentService, MAX_ATTACHMENT_BYTES } = require('../src/main/attachmentService');
const { ExportService } = require('../src/main/exportService');
const { registerIpcHandlers } = require('../src/main/ipcHandlers');

function createHarness() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'paper-ipc-test-'));
  const storageManager = new StorageManager({ userDataDir: dir });
  const layout = storageManager.ensureLayout(storageManager.resolveDataDir());
  const db = new JournalDatabase(layout.dbPath).open();
  const attachmentService = new AttachmentService(db, layout.attachmentsDir);
  const exportService = new ExportService(db, layout.attachmentsDir);

  const handlers = new Map();
  let dialogOpenResult = { canceled: true, filePaths: [] };
  const openedExternal = [];

  const ipcMain = {
    handle(channel, fn) {
      handlers.set(channel, fn);
    },
  };

  registerIpcHandlers({
    ipcMain,
    dialog: {
      showOpenDialog: async () => dialogOpenResult,
      showSaveDialog: async () => ({ canceled: true }),
    },
    shell: {
      openExternal: async (u) => openedExternal.push(u),
      openPath: async () => '',
    },
    app: {
      getVersion: () => '3.0.0',
      getPath: () => dir,
    },
    getWindow: () => null,
    ctx: { db, storageManager, attachmentService, exportService, layout },
  });

  return {
    dir,
    db,
    handlers,
    openedExternal,
    setDialogOpenResult: (next) => {
      dialogOpenResult = next;
    },
    call: (channel, arg) => handlers.get(channel)({}, arg),
    cleanup: () => {
      db.close();
      fs.rmSync(dir, { recursive: true, force: true });
    },
  };
}

test('IPC handlers enforce input validation, bounded attachments, safe URLs, and 400 JSON errors', async () => {
  const h = createHarness();
  try {
    const badGet = await h.call('entries:get', { bad: true });
    assert.equal(badGet.ok, false);
    assert.equal(badGet.statusCode, 400);

    const badUpdate = await h.call('entries:update', null);
    assert.equal(badUpdate.ok, false);
    assert.equal(badUpdate.statusCode, 400);

    const created = await h.call('entries:create', { title: 'IPC Note', content: 'Body' });
    assert.equal(created.ok, true);
    const id = created.data.entry.id;

    // Autosave without revision followed by explicit Ctrl+S forceSnapshot creates revision
    const autoSaved = await h.call('entries:update', {
      id,
      patch: { title: 'IPC Note', content: 'Autosaved body' },
      saveRevision: false,
      forceSnapshot: false,
    });
    assert.equal(autoSaved.ok, true);
    assert.equal(autoSaved.data.snapshotCreated, false);

    const forced = await h.call('entries:update', {
      id,
      patch: { title: 'IPC Note', content: 'Autosaved body' },
      saveRevision: true,
      forceSnapshot: true,
    });
    assert.equal(forced.ok, true);
    assert.equal(forced.data.snapshotCreated, true);
    assert.equal(forced.data.entry.revisionCount, 1);

    const badRestore = await h.call('entries:restoreRevision', { entryId: id, revisionId: -5 });
    assert.equal(badRestore.ok, false);
    assert.equal(badRestore.statusCode, 400);

    const badBytesType = await h.call('attachments:saveBytes', {
      bytes: 'not-a-typed-array',
      filename: 'a.png',
      mimeType: 'image/png',
    });
    assert.equal(badBytesType.ok, false);
    assert.equal(badBytesType.statusCode, 400);

    const oversized = await h.call('attachments:saveBytes', {
      bytes: new Uint8Array(MAX_ATTACHMENT_BYTES + 1),
      filename: 'big.png',
      mimeType: 'image/png',
    });
    assert.equal(oversized.ok, false);
    assert.equal(oversized.statusCode, 413);

    const validPng = await h.call('attachments:saveBytes', {
      bytes: Uint8Array.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00]),
      filename: 'ok.png',
      mimeType: 'image/png',
    });
    assert.equal(validPng.ok, true);
    assert.match(validPng.data.url, /^vault-asset:\/\/local\//);

    // Corrupt JSON backup import fails cleanly with 400 instead of unhandled 500
    const corruptJsonPath = path.join(h.dir, 'corrupt.json');
    fs.writeFileSync(corruptJsonPath, '{broken json', 'utf8');
    h.setDialogOpenResult({ canceled: false, filePaths: [corruptJsonPath] });
    const badImport = await h.call('import:json');
    assert.equal(badImport.ok, false);
    assert.equal(badImport.statusCode, 400);

    // system:openExternal blocks dangerous schemes
    const blockedUrl = await h.call('system:openExternal', 'javascript:alert(1)');
    assert.equal(blockedUrl.ok, false);
    assert.equal(blockedUrl.statusCode, 400);

    const allowedUrl = await h.call('system:openExternal', 'https://example.com');
    assert.equal(allowedUrl.ok, true);
    assert.deepEqual(h.openedExternal, ['https://example.com/']);
  } finally {
    h.cleanup();
  }
});
