'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { JournalDatabase } = require('../src/main/database');
const { AttachmentService, MAX_ATTACHMENT_BYTES } = require('../src/main/attachmentService');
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

    // Markdown Export rewrites vault-asset URLs to ./attachments/<file>
    const mdDir = path.join(dir, 'md-export');
    const mdRes = exporter.exportMarkdownFolder(mdDir);
    assert.equal(mdRes.count, 2);
    const mdFile = path.join(mdDir, 'architecture-note.md');
    assert.equal(fs.existsSync(mdFile), true);
    const mdBody = fs.readFileSync(mdFile, 'utf8');
    assert.doesNotMatch(mdBody, /visibility:/);
    assert.doesNotMatch(mdBody, /vault-asset:\/\//);
    assert.match(mdBody, new RegExp(`\\./attachments/${saved1.relativePath}`));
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

test('Attachments verify magic bytes & recover missing files; Export paginates past 2000 notes, escapes YAML, guards Windows reserved names, and excludes orphans', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'paper-export-security-test-'));
  const attDir = path.join(dir, 'attachments');
  const db = new JournalDatabase(path.join(dir, 'paper.db')).open();
  const attachments = new AttachmentService(db, attDir);
  const exporter = new ExportService(db, attDir);

  try {
    // Valid SVG signature accepted (sandboxed on serve)
    const svgSaved = attachments.saveBuffer({
      buffer: Buffer.from('<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 10 10"><circle cx="5" cy="5" r="4"/></svg>'),
      filename: 'diagram.svg',
      mimeType: 'image/svg+xml',
    });
    assert.match(svgSaved.relativePath, /\.svg$/);

    // Reject HTML disguised as SVG or PNG
    assert.throws(
      () =>
        attachments.saveBuffer({
          buffer: Buffer.from('<!DOCTYPE html><html><script>alert(1)</script></html>'),
          filename: 'payload.svg',
          mimeType: 'image/svg+xml',
        }),
      (err) => err.statusCode === 400
    );
    assert.throws(
      () =>
        attachments.saveBuffer({
          buffer: Buffer.from('<html><script>alert(1)</script></html>'),
          filename: 'fake.png',
          mimeType: 'image/png',
        }),
      (err) => err.statusCode === 400
    );

    // Reject oversized file before full read
    const hugePath = path.join(dir, 'huge.png');
    const fd = fs.openSync(hugePath, 'w');
    fs.ftruncateSync(fd, MAX_ATTACHMENT_BYTES + 1024);
    fs.closeSync(fd);
    assert.throws(() => attachments.saveFromFilePath(hugePath), (err) => err.statusCode === 413);

    // Missing disk file replaces existing SHA row rather than creating duplicate DB rows
    const validPng = Buffer.from('89504e470d0a1a0a0000000d49484452', 'hex');
    const orphan = attachments.saveBuffer({ buffer: validPng, filename: 'orphan.png', mimeType: 'image/png' });
    fs.unlinkSync(path.join(attDir, orphan.relativePath));
    const recovered = attachments.saveBuffer({ buffer: validPng, filename: 'orphan.png', mimeType: 'image/png' });
    assert.equal(recovered.id, orphan.id);
    assert.equal(fs.existsSync(path.join(attDir, recovered.relativePath)), true);

    assert.equal(attachments.resolveAttachmentPath('con.png'), null);

    // Create Windows reserved title note + note with backslashes/quotes/newlines in title
    db.createEntry({
      title: 'CON',
      content: 'Reserved name check.',
    });
    const yamlNote = db.createEntry({
      title: 'Quote "Here" \\ Slash\nLine2',
      content: 'Frontmatter escaping test.',
    });

    // Bulk insert 2050 entries in one transaction to exceed 2000 listEntries cap
    db._inTransaction(() => {
      for (let i = 0; i < 2050; i += 1) {
        db.createEntry({
          title: `Note ${i}`,
          content: `Body number ${i}`,
        });
      }
    });

    const jsonArchive = exporter.buildJsonArchive();
    assert.equal(jsonArchive.posts.length, 2052);

    const mdDir = path.join(dir, 'md-full');
    const mdRes = exporter.exportMarkdownFolder(mdDir);
    assert.equal(mdRes.count, 2052);
    assert.equal(fs.existsSync(path.join(mdDir, 'con-note.md')), true);
    // Unreferenced orphan attachment must NOT be copied into Markdown export
    assert.equal(fs.existsSync(path.join(mdDir, 'attachments', orphan.relativePath)), false);

    const escapedContent = fs.readFileSync(path.join(mdDir, `${yamlNote.slug}.md`), 'utf8');
    assert.match(escapedContent, /title: "Quote \\"Here\\" \\\\ Slash\\nLine2"/);
  } finally {
    db.close();
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
