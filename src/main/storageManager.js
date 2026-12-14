'use strict';

const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');

const MAX_BACKUPS = 10;

function ensureDir(dirPath) {
  if (!fs.existsSync(dirPath)) {
    fs.mkdirSync(dirPath, { recursive: true });
  }
}

function readJsonSafe(filePath, fallback = null) {
  try {
    if (!fs.existsSync(filePath)) return fallback;
    return JSON.parse(fs.readFileSync(filePath, 'utf8'));
  } catch {
    return fallback;
  }
}

function writeFileAtomic(filePath, content, encoding = 'utf8') {
  ensureDir(path.dirname(filePath));
  const tmpPath = `${filePath}.${process.pid}.${crypto.randomUUID()}.tmp`;
  try {
    fs.writeFileSync(tmpPath, content, encoding);
    fs.renameSync(tmpPath, filePath);
  } catch (err) {
    try {
      if (fs.existsSync(tmpPath)) fs.unlinkSync(tmpPath);
    } catch {
      // ignore temp cleanup failure
    }
    throw err;
  }
}

function writeJsonAtomic(filePath, data) {
  writeFileAtomic(filePath, JSON.stringify(data, null, 2), 'utf8');
}

/**
 * Resolves and manages Paper's local data directory (SQLite database,
 * image attachments, and rolling backups) inside standard user data.
 */
class StorageManager {
  constructor({ userDataDir, portableExeDir = null, envDataDir = null }) {
    this.userDataDir = userDataDir;
    this.portableExeDir = portableExeDir;
    this.envDataDir = envDataDir;
  }

  resolveDataDir() {
    if (this.envDataDir) {
      return path.resolve(this.envDataDir);
    }

    // Optional portable mode if a "PaperData" folder exists beside Paper.exe
    if (this.portableExeDir) {
      const adjacent = path.join(this.portableExeDir, 'PaperData');
      if (fs.existsSync(adjacent)) {
        return adjacent;
      }
    }

    return path.join(this.userDataDir, 'data');
  }

  ensureLayout(dataDir) {
    ensureDir(dataDir);
    ensureDir(path.join(dataDir, 'attachments'));
    ensureDir(path.join(dataDir, 'backups'));
    ensureDir(path.join(dataDir, 'exports'));
    return {
      dataDir,
      dbPath: path.join(dataDir, 'paper.db'),
      attachmentsDir: path.join(dataDir, 'attachments'),
      backupsDir: path.join(dataDir, 'backups'),
      exportsDir: path.join(dataDir, 'exports'),
    };
  }

  createRollingBackup(db, backupsDir, reason = 'auto') {
    ensureDir(backupsDir);
    const stamp = new Date().toISOString().replace(/[:.]/g, '-');
    const safeReason = String(reason).replace(/[^a-z0-9_-]/gi, '').slice(0, 20) || 'auto';
    const destPath = path.join(backupsDir, `paper-${stamp}-${safeReason}.db`);

    db.backupTo(destPath);
    this.pruneOldBackups(backupsDir, MAX_BACKUPS);
    return destPath;
  }

  listBackups(backupsDir) {
    if (!fs.existsSync(backupsDir)) return [];
    return fs
      .readdirSync(backupsDir)
      .filter((name) => name.endsWith('.db'))
      .map((name) => {
        const fullPath = path.join(backupsDir, name);
        const stat = fs.statSync(fullPath);
        return {
          name,
          path: fullPath,
          sizeBytes: stat.size,
          createdAt: stat.mtime.toISOString(),
        };
      })
      .sort((a, b) => new Date(b.createdAt) - new Date(a.createdAt));
  }

  pruneOldBackups(backupsDir, keepCount = MAX_BACKUPS) {
    const backups = this.listBackups(backupsDir);
    for (const stale of backups.slice(keepCount)) {
      try {
        fs.unlinkSync(stale.path);
      } catch {
        // Ignore locked files during cleanup
      }
    }
  }
}

module.exports = {
  StorageManager,
  ensureDir,
  readJsonSafe,
  writeFileAtomic,
  writeJsonAtomic,
};
