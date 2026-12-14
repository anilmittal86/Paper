'use strict';

const fs = require('node:fs');
const path = require('node:path');

function ensureDir(dirPath) {
  if (!fs.existsSync(dirPath)) {
    fs.mkdirSync(dirPath, { recursive: true });
  }
}

function sanitizeMarkdownFrontmatterVal(val) {
  return String(val || '').replace(/"/g, '\\"');
}

class ExportService {
  constructor(db, attachmentsDir) {
    this.db = db;
    this.attachmentsDir = attachmentsDir;
  }

  buildJsonArchive() {
    const site = this.db.getSiteProfile();
    const posts = this.db.listEntries({
      status: 'all',
      limit: 5000,
    });
    return {
      format: 'paper-notes-v1',
      exportedAt: new Date().toISOString(),
      site,
      posts,
    };
  }

  exportJsonFile(destPath) {
    const payload = this.buildJsonArchive();
    ensureDir(path.dirname(destPath));
    fs.writeFileSync(destPath, JSON.stringify(payload, null, 2), 'utf8');
    return { path: destPath, count: payload.posts.length };
  }

  exportMarkdownFolder(destDir) {
    ensureDir(destDir);
    const posts = this.db.listEntries({
      status: 'active',
      limit: 5000,
    });

    for (const post of posts) {
      const frontmatter = [
        '---',
        `id: "${sanitizeMarkdownFrontmatterVal(post.id)}"`,
        `slug: "${sanitizeMarkdownFrontmatterVal(post.slug)}"`,
        post.title ? `title: "${sanitizeMarkdownFrontmatterVal(post.title)}"` : null,
        `tags: [${(post.tags || []).map((t) => `"${sanitizeMarkdownFrontmatterVal(t)}"`).join(', ')}]`,
        `createdAt: "${post.createdAt}"`,
        `updatedAt: "${post.updatedAt}"`,
        '---',
        '',
      ]
        .filter((line) => line !== null)
        .join('\n');

      const body = post.title ? `# ${post.title}\n\n${post.content}\n` : `${post.content}\n`;
      const filename = `${post.slug}.md`;
      fs.writeFileSync(path.join(destDir, filename), `${frontmatter}${body}`, 'utf8');
    }

    if (this.attachmentsDir && fs.existsSync(this.attachmentsDir)) {
      const targetAtt = path.join(destDir, 'attachments');
      const files = fs.readdirSync(this.attachmentsDir);
      if (files.length > 0) {
        ensureDir(targetAtt);
        for (const f of files) {
          fs.copyFileSync(path.join(this.attachmentsDir, f), path.join(targetAtt, f));
        }
      }
    }

    return { path: destDir, count: posts.length };
  }
}

module.exports = { ExportService };
