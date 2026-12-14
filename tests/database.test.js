'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { JournalDatabase } = require('../src/main/database');
const { StorageManager } = require('../src/main/storageManager');

function makeTempDir() {
  return fs.mkdtempSync(path.join(os.tmpdir(), 'paper-db-test-'));
}

test('JournalDatabase CRUD, FTS5 search, revisions, tags, delete, and hot backup', () => {
  const dir = makeTempDir();
  const dbPath = path.join(dir, 'paper.db');
  const db = new JournalDatabase(dbPath).open();

  try {
    assert.equal(db.getSiteProfile().title, 'Paper');
    assert.equal(db.getSiteProfile().subtitle, 'Minimalist Writing App. Your data is local and private.');

    const firstEntry = db.createEntry({
      title: 'Offline Architecture',
      content: 'Local-first software keeps SQLite WAL databases resilient.',
      tags: ['engineering', 'sqlite'],
    });

    assert.equal(firstEntry.slug, 'offline-architecture');
    assert.equal(firstEntry.visibility, undefined);
    assert.deepEqual(firstEntry.tags, ['engineering', 'sqlite']);
    assert.equal(firstEntry.wordCount, 7);

    const secondEntry = db.createEntry({
      title: 'Glass Library',
      content: 'Quiet courtyards and mechanical fountains.',
      tags: ['notes'],
    });
    assert.equal(secondEntry.noteKind, null);

    // Full-text search
    const searchHits = db.listEntries({ search: 'resilient' });
    assert.equal(searchHits.length, 1);
    assert.equal(searchHits[0].id, firstEntry.id);
    assert.match(searchHits[0].snippet || '', /resilient/i);

    // Update records revision history
    const updated = db.updateEntry(firstEntry.id, {
      title: 'Offline Architecture v2',
      content: 'Local-first software keeps SQLite WAL databases resilient and fast.',
      pinned: true,
    });
    assert.equal(updated.pinned, true);
    assert.equal(updated.revisionCount, 1);

    const revisions = db.listRevisions(firstEntry.id);
    assert.equal(revisions.length, 1);
    assert.equal(revisions[0].title, 'Offline Architecture');

    // Restore revision
    const restored = db.restoreRevision(firstEntry.id, revisions[0].id);
    assert.equal(restored.title, 'Offline Architecture');
    assert.equal(restored.revisionCount, 2);

    // Counts & tags
    const counts = db.getCounts();
    assert.equal(counts.allActive, 2);
    assert.equal(counts.pinnedCount, 1);

    const tags = db.listTags();
    assert.equal(tags.length, 3);

    // Permanent delete
    db.deleteEntryPermanently(secondEntry.id);
    assert.equal(db.getCounts().allActive, 1);

    // Hot SQLite backup via VACUUM INTO
    const backupFile = path.join(dir, 'backup.db');
    db.backupTo(backupFile);
    assert.equal(fs.existsSync(backupFile), true);
    const backupDb = new JournalDatabase(backupFile).open();
    assert.equal(backupDb.getCounts().allActive, 1);
    backupDb.close();
  } finally {
    db.close();
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('StorageManager resolves local data dir and creates rolling backups cleanly', () => {
  const root = makeTempDir();
  const userDataDir = path.join(root, 'userData');
  const sm = new StorageManager({ userDataDir });
  const layout = sm.ensureLayout(sm.resolveDataDir());
  const db = new JournalDatabase(layout.dbPath).open();

  try {
    db.createEntry({ title: 'First Note', content: 'Saved locally.' });
    const backupPath = sm.createRollingBackup(db, layout.backupsDir, 'manual');
    assert.equal(fs.existsSync(backupPath), true);
    assert.equal(sm.listBackups(layout.backupsDir).length, 1);

    const importedBundle = db.importBackupBundle({
      site: { title: 'Custom Workspace', subtitle: 'Local Notes', author: '' },
      posts: [
        { id: 'dup-1', title: 'One', content: 'First' },
        { id: 'new-2', title: 'Two', content: 'Second' },
      ],
    });
    assert.equal(importedBundle.added, 2);
    assert.equal(db.getEntry('new-2').title, 'Two');
  } finally {
    db.close();
    fs.rmSync(root, { recursive: true, force: true });
  }
});
