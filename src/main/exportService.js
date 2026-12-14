'use strict';

const fs = require('node:fs');
const path = require('node:path');
const { isWindowsReservedName, slugify } = require('../shared/validation');
const { ensureDir, writeFileAtomic } = require('./storageManager');

const ASSET_URL_RE = /vault-asset:\/\/local\/([A-Za-z0-9._-]+)/g;

function sanitizeMarkdownFrontmatterVal(val) {
  return JSON.stringify(String(val ?? ''));
}

function resolveUniqueMarkdownFilename(rawSlug, usedNames) {
  let stem = slugify(rawSlug || 'note', 'note');
  if (isWindowsReservedName(stem)) {
    stem = `${stem}-note`;
  }
  let candidate = `${stem}.md`;
  let counter = 2;
  while (usedNames.has(candidate.toLowerCase())) {
    candidate = `${stem}-${counter}.md`;
    counter += 1;
  }
  usedNames.add(candidate.toLowerCase());
  return candidate;
}

class ExportService {
  constructor(db, attachmentsDir) {
    this.db = db;
    this.attachmentsDir = attachmentsDir;
  }

  buildJsonArchive() {
    const site = this.db.getSiteProfile();
    const posts = this.db.listAllEntriesForExport({ status: 'all' });
    return {
      format: 'paper-notes-v1',
      exportedAt: new Date().toISOString(),
      site,
      posts,
    };
  }

  exportJsonFile(destPath) {
    const payload = this.buildJsonArchive();
    writeFileAtomic(destPath, JSON.stringify(payload, null, 2), 'utf8');
    return { path: destPath, count: payload.posts.length };
  }

  exportMarkdownFolder(destDir) {
    ensureDir(destDir);
    const posts = this.db.listAllEntriesForExport({ status: 'active' });
    const usedNames = new Set();
    const referencedAssets = new Set();

    for (const post of posts) {
      const frontmatter = [
        '---',
        `id: ${sanitizeMarkdownFrontmatterVal(post.id)}`,
        `slug: ${sanitizeMarkdownFrontmatterVal(post.slug)}`,
        post.title ? `title: ${sanitizeMarkdownFrontmatterVal(post.title)}` : null,
        `tags: [${(post.tags || []).map((t) => sanitizeMarkdownFrontmatterVal(t)).join(', ')}]`,
        `createdAt: ${sanitizeMarkdownFrontmatterVal(post.createdAt)}`,
        `updatedAt: ${sanitizeMarkdownFrontmatterVal(post.updatedAt)}`,
        '---',
        '',
      ]
        .filter((line) => line !== null)
        .join('\n');

      const rawContent = String(post.content || '');
      const rewrittenContent = rawContent.replace(ASSET_URL_RE, (_full, assetName) => {
        referencedAssets.add(assetName);
        return `./attachments/${assetName}`;
      });

      const body = post.title ? `# ${post.title}\n\n${rewrittenContent}\n` : `${rewrittenContent}\n`;
      const filename = resolveUniqueMarkdownFilename(post.slug, usedNames);
      writeFileAtomic(path.join(destDir, filename), `${frontmatter}${body}`, 'utf8');
    }

    if (this.attachmentsDir && fs.existsSync(this.attachmentsDir) && referencedAssets.size > 0) {
      const targetAtt = path.join(destDir, 'attachments');
      const availableFiles = new Set(
        fs
          .readdirSync(this.attachmentsDir, { withFileTypes: true })
          .filter((entry) => entry.isFile())
          .map((entry) => entry.name)
      );
      const toCopy = [...referencedAssets].filter((name) => availableFiles.has(name));
      if (toCopy.length > 0) {
        ensureDir(targetAtt);
        for (const f of toCopy) {
          const data = fs.readFileSync(path.join(this.attachmentsDir, f));
          writeFileAtomic(path.join(targetAtt, f), data, null);
        }
      }
    }

    return { path: destDir, count: posts.length };
  }
}

module.exports = { ExportService };
