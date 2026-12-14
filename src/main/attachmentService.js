'use strict';

const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');

const { isWindowsReservedName } = require('../shared/validation');

const ALLOWED_MIME = new Map([
  ['image/png', '.png'],
  ['image/jpeg', '.jpg'],
  ['image/jpg', '.jpg'],
  ['image/webp', '.webp'],
  ['image/gif', '.gif'],
  ['image/svg+xml', '.svg'],
]);

const EXT_TO_MIME = new Map([
  ['.png', 'image/png'],
  ['.jpg', 'image/jpeg'],
  ['.jpeg', 'image/jpeg'],
  ['.webp', 'image/webp'],
  ['.gif', 'image/gif'],
  ['.svg', 'image/svg+xml'],
]);

const MAX_ATTACHMENT_BYTES = 15 * 1024 * 1024;

function isValidSvgBuffer(buffer) {
  if (!Buffer.isBuffer(buffer) || buffer.length < 10) return false;
  // Reject NUL bytes (binary masquerading as XML text)
  if (buffer.includes(0)) return false;
  const sample = buffer
    .subarray(0, Math.min(buffer.length, 4096))
    .toString('utf8')
    .replace(/^\uFEFF/, '')
    .trimStart();
  if (/^<!doctype\s+html/i.test(sample) || /^<html[\s>]/i.test(sample)) {
    return false;
  }
  const stripped = sample
    .replace(/^(<\?xml[\s\S]*?\?>\s*)*/i, '')
    .replace(/^(<!--[\s\S]*?-->\s*)*/g, '')
    .replace(/^(<!DOCTYPE\s+svg[\s\S]*?>\s*)*/i, '')
    .replace(/^(<!--[\s\S]*?-->\s*)*/g, '')
    .trimStart();
  return /^<svg(?=[\s>/])/i.test(stripped);
}

function detectImageSignature(buffer) {
  if (!Buffer.isBuffer(buffer) || buffer.length < 3) return null;

  if (
    buffer.length >= 8 &&
    buffer[0] === 0x89 &&
    buffer[1] === 0x50 &&
    buffer[2] === 0x4e &&
    buffer[3] === 0x47 &&
    buffer[4] === 0x0d &&
    buffer[5] === 0x0a &&
    buffer[6] === 0x1a &&
    buffer[7] === 0x0a
  ) {
    return { ext: '.png', mime: 'image/png' };
  }
  if (buffer[0] === 0xff && buffer[1] === 0xd8 && buffer[2] === 0xff) {
    return { ext: '.jpg', mime: 'image/jpeg' };
  }
  if (buffer.length >= 6) {
    const head6 = buffer.subarray(0, 6).toString('ascii');
    if (head6 === 'GIF87a' || head6 === 'GIF89a') {
      return { ext: '.gif', mime: 'image/gif' };
    }
  }
  if (
    buffer.length >= 12 &&
    buffer.subarray(0, 4).toString('ascii') === 'RIFF' &&
    buffer.subarray(8, 12).toString('ascii') === 'WEBP'
  ) {
    return { ext: '.webp', mime: 'image/webp' };
  }
  if (isValidSvgBuffer(buffer)) {
    return { ext: '.svg', mime: 'image/svg+xml' };
  }
  return null;
}

class AttachmentService {
  constructor(db, attachmentsDir) {
    this.db = db;
    this.attachmentsDir = attachmentsDir;
  }

  setAttachmentsDir(nextDir) {
    this.attachmentsDir = nextDir;
    if (!fs.existsSync(this.attachmentsDir)) {
      fs.mkdirSync(this.attachmentsDir, { recursive: true });
    }
  }

  saveBuffer({ buffer, filename = 'image.png', mimeType = 'image/png' }) {
    if (!Buffer.isBuffer(buffer) || buffer.length === 0) {
      throw Object.assign(new Error('Empty attachment data.'), { statusCode: 400 });
    }
    if (buffer.length > MAX_ATTACHMENT_BYTES) {
      throw Object.assign(new Error('Image exceeds 15 MB limit.'), { statusCode: 413 });
    }

    const cleanMime = String(mimeType || '').trim().toLowerCase();
    const extFromMime = cleanMime ? ALLOWED_MIME.get(cleanMime) : null;
    const extFromName = path.extname(String(filename || '')).toLowerCase();
    const mimeFromName = extFromName ? EXT_TO_MIME.get(extFromName) || null : null;

    if ((cleanMime && !extFromMime) || (extFromName && !mimeFromName)) {
      throw Object.assign(
        new Error('Unsupported image format. Supported: PNG, JPG, WebP, GIF, SVG.'),
        { statusCode: 400 }
      );
    }

    const detected = detectImageSignature(buffer);
    if (!detected) {
      throw Object.assign(
        new Error('Invalid or corrupted image data. Supported: PNG, JPG, WebP, GIF, SVG.'),
        { statusCode: 400 }
      );
    }

    // Reject spoofed file type (e.g. HTML/SVG bytes disguised with image/png mime or .png extension)
    if (mimeFromName && mimeFromName !== detected.mime) {
      throw Object.assign(
        new Error('Image content does not match file extension.'),
        { statusCode: 400 }
      );
    }
    const normalizedDeclaredMime = cleanMime === 'image/jpg' ? 'image/jpeg' : cleanMime;
    if (normalizedDeclaredMime && normalizedDeclaredMime !== detected.mime) {
      throw Object.assign(
        new Error('Image content does not match declared MIME type.'),
        { statusCode: 400 }
      );
    }

    const resolvedExt = detected.ext;
    const resolvedMime = detected.mime;

    const sha256 = crypto.createHash('sha256').update(buffer).digest('hex');
    const existing = this.db.findAttachmentBySha(sha256);
    if (existing) {
      const existingFullPath = this.resolveAttachmentPath(existing.relativePath);
      if (existingFullPath && fs.existsSync(existingFullPath)) {
        return {
          ...existing,
          url: `vault-asset://local/${existing.relativePath}`,
        };
      }
    }

    if (!fs.existsSync(this.attachmentsDir)) {
      fs.mkdirSync(this.attachmentsDir, { recursive: true });
    }

    const id = existing ? existing.id : crypto.randomUUID();
    const safeName = `${id}${resolvedExt}`;
    const destPath = path.join(this.attachmentsDir, safeName);
    fs.writeFileSync(destPath, buffer);

    let record;
    const cleanFilename = path.basename(String(filename || safeName)).slice(0, 120);
    try {
      record = existing
        ? this.db.replaceAttachmentRecord(id, {
            filename: cleanFilename,
            mimeType: resolvedMime,
            byteSize: buffer.length,
            sha256,
            relativePath: safeName,
          })
        : this.db.registerAttachment({
            id,
            filename: cleanFilename,
            mimeType: resolvedMime,
            byteSize: buffer.length,
            sha256,
            relativePath: safeName,
          });
    } catch (err) {
      try {
        if (fs.existsSync(destPath)) fs.unlinkSync(destPath);
      } catch {
        // ignore cleanup error
      }
      throw err;
    }

    return {
      ...record,
      url: `vault-asset://local/${record.relativePath}`,
    };
  }

  saveFromFilePath(filePath) {
    const resolved = path.resolve(String(filePath || ''));
    if (!fs.existsSync(resolved)) {
      throw Object.assign(new Error('Selected file does not exist.'), { statusCode: 404 });
    }
    const stat = fs.statSync(resolved);
    if (!stat.isFile()) {
      throw Object.assign(new Error('Selected path is not a file.'), { statusCode: 400 });
    }
    if (stat.size <= 0) {
      throw Object.assign(new Error('Empty attachment data.'), { statusCode: 400 });
    }
    if (stat.size > MAX_ATTACHMENT_BYTES) {
      throw Object.assign(new Error('Image exceeds 15 MB limit.'), { statusCode: 413 });
    }
    const ext = path.extname(resolved).toLowerCase();
    const mimeType = EXT_TO_MIME.get(ext);
    if (!mimeType) {
      throw Object.assign(new Error('Unsupported image file extension. Supported: PNG, JPG, WebP, GIF, SVG.'), {
        statusCode: 400,
      });
    }
    const buffer = fs.readFileSync(resolved);
    return this.saveBuffer({
      buffer,
      filename: path.basename(resolved),
      mimeType,
    });
  }

  resolveAttachmentPath(relPath) {
    const clean = String(relPath || '').replace(/^[/\\]+/, '');
    if (
      !clean ||
      clean.includes('\0') ||
      clean.includes('..') ||
      clean.includes('/') ||
      clean.includes('\\') ||
      isWindowsReservedName(clean)
    ) {
      return null;
    }
    const ext = path.extname(clean).toLowerCase();
    if (!EXT_TO_MIME.has(ext)) {
      return null;
    }
    const baseDir = path.resolve(this.attachmentsDir);
    const full = path.resolve(baseDir, clean);
    const rel = path.relative(
      process.platform === 'win32' ? baseDir.toLowerCase() : baseDir,
      process.platform === 'win32' ? full.toLowerCase() : full
    );
    if (!rel || rel.startsWith('..') || path.isAbsolute(rel)) return null;
    return full;
  }

  getMimeForFile(filePath) {
    const ext = path.extname(filePath).toLowerCase();
    return EXT_TO_MIME.get(ext) || 'application/octet-stream';
  }
}

module.exports = { AttachmentService, MAX_ATTACHMENT_BYTES };
