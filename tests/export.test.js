'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { JournalDatabase } = require('../src/main/database');
const { AttachmentService } = require('../src/main/attachmentService');
const { ExportService } = require('../src/main/exportService');

test('Attachments SHA-256 deduplication, path traversal protection, Markdown & JSON exports', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'journal-export-test-'));
  const attDir = path.join(dir, 'attachments');
  const db = new JournalDatabase(path.join(dir, 'journal.db')).open();
  const attachments = new AttachmentService(db, attDir);
  const exporter = new ExportService(db, attDir);

  try {
    const imgBuf = Buffer.from('89504e470d0a1a0a0000000d49484452', 'hex');
    const saved1 = attachments.saveBuffer({ buffer: imgBuf, filename: 'sketch.png', mimeType: 'image/png' });
    const saved2 = attachments.saveBuffer({ buffer: imgBuf, filename: 'duplicate.png', mimeType: 'image/png' });
    assert.equal(saved1.id, saved2.id);
    assert.match(saved1.url, /^vault-asset:\/\/local\//);
    assert.equal(attachments.resolveAttachmentPath('../../etc/passwd'), null);

    db.createEntry({
      title: 'Architecture Note',
      content: `Local offline note.\n\n![Sketch](${saved1.url})`,
      tags: ['architecture'],
    });

    db.createEntry({
      title: 'Second Note',
      content: 'All notes live privately on disk.',
    });

    // Markdown Export
    const mdDir = path.join(dir, 'md-export');
    const mdRes = exporter.exportMarkdownFolder(mdDir);
    assert.equal(mdRes.count, 2);
    const mdFile = path.join(mdDir, 'architecture-note.md');
    assert.equal(fs.existsSync(mdFile), true);
    const mdBody = fs.readFileSync(mdFile, 'utf8');
    assert.doesNotMatch(mdBody, /visibility:/);
    assert.equal(fs.existsSync(path.join(mdDir, 'second-note.md')), true);
    assert.equal(fs.existsSync(path.join(mdDir, 'attachments', saved1.relativePath)), true);

    // JSON Export
    const jsonPath = path.join(dir, 'archive.json');
    exporter.exportJsonFile(jsonPath);
    const bundle = JSON.parse(fs.readFileSync(jsonPath, 'utf8'));
    assert.equal(bundle.posts.length, 2);
    assert.equal(bundle.format, 'paper-notes-v1');
  } finally {
    db.close();
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
