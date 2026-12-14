'use strict';

const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const { computeStats } = require('../shared/markdown');
const {
  isValidEntryId,
  makeUniqueSlug,
  normalizeEntryInput,
  validateEntryFields,
  normalizeSiteProfile,
} = require('../shared/validation');

const MAX_REVISIONS_PER_ENTRY = 30;
const PERIODIC_SNAPSHOT_MS = 5 * 60 * 1000;
const ASSET_REF_RE = /vault-asset:\/\/local\/([A-Za-z0-9._-]+)/g;

function createSqliteConnection(dbPath) {
  const { DatabaseSync } = require('node:sqlite');
  return new DatabaseSync(dbPath);
}

class JournalDatabase {
  constructor(dbPath) {
    this.dbPath = dbPath;
    this.db = null;
    this.ftsAvailable = false;
    this._txDepth = 0;
  }

  open() {
    if (this.db) return this;
    const dir = path.dirname(this.dbPath);
    if (!fs.existsSync(dir)) {
      fs.mkdirSync(dir, { recursive: true });
    }
    this.db = createSqliteConnection(this.dbPath);
    this.db.exec('PRAGMA journal_mode = WAL;');
    this.db.exec('PRAGMA foreign_keys = ON;');
    this.db.exec('PRAGMA synchronous = NORMAL;');
    this.db.exec('PRAGMA busy_timeout = 5000;');
    this._migrate();
    return this;
  }

  close() {
    if (this.db) {
      this.db.close();
      this.db = null;
    }
  }

  _inTransaction(fn) {
    const depth = this._txDepth;
    if (depth === 0) {
      this.db.exec('BEGIN IMMEDIATE');
    } else {
      this.db.exec(`SAVEPOINT sp_${depth}`);
    }
    this._txDepth += 1;
    try {
      const result = fn();
      this._txDepth -= 1;
      if (depth === 0) {
        this.db.exec('COMMIT');
      } else {
        this.db.exec(`RELEASE SAVEPOINT sp_${depth}`);
      }
      return result;
    } catch (err) {
      this._txDepth -= 1;
      try {
        if (depth === 0) {
          this.db.exec('ROLLBACK');
        } else {
          this.db.exec(`ROLLBACK TO SAVEPOINT sp_${depth}`);
          this.db.exec(`RELEASE SAVEPOINT sp_${depth}`);
        }
      } catch {
        // ignore rollback error if already rolled back
      }
      throw err;
    }
  }

  _migrate() {
    this.db.exec(`
      CREATE TABLE IF NOT EXISTS schema_migrations (
        version INTEGER PRIMARY KEY,
        name TEXT NOT NULL,
        applied_at TEXT NOT NULL
      );
    `);

    const applied = new Set(
      this.db
        .prepare('SELECT version FROM schema_migrations')
        .all()
        .map((r) => r.version)
    );

    const migrations = [
      {
        version: 1,
        name: 'initial_schema',
        up: () => {
          this.db.exec(`
            CREATE TABLE IF NOT EXISTS settings (
              key TEXT PRIMARY KEY,
              value TEXT NOT NULL,
              updated_at TEXT NOT NULL
            );

            CREATE TABLE IF NOT EXISTS entries (
              id TEXT PRIMARY KEY,
              slug TEXT NOT NULL UNIQUE,
              type TEXT NOT NULL CHECK(type IN ('blog', 'note')),
              note_kind TEXT CHECK(note_kind IN ('thought', 'idea', 'dream') OR note_kind IS NULL),
              visibility TEXT NOT NULL CHECK(visibility IN ('private', 'public')) DEFAULT 'private',
              status TEXT NOT NULL CHECK(status IN ('active', 'archived', 'trashed')) DEFAULT 'active',
              pinned INTEGER NOT NULL DEFAULT 0,
              title TEXT NOT NULL DEFAULT '',
              content TEXT NOT NULL DEFAULT '',
              excerpt TEXT NOT NULL DEFAULT '',
              word_count INTEGER NOT NULL DEFAULT 0,
              reading_minutes INTEGER NOT NULL DEFAULT 1,
              created_at TEXT NOT NULL,
              updated_at TEXT NOT NULL,
              published_at TEXT,
              trashed_at TEXT
            );

            CREATE INDEX IF NOT EXISTS idx_entries_status_type_created
              ON entries(status, type, created_at DESC);
            CREATE INDEX IF NOT EXISTS idx_entries_visibility
              ON entries(visibility, status);
            CREATE INDEX IF NOT EXISTS idx_entries_pinned
              ON entries(pinned DESC, created_at DESC);

            CREATE TABLE IF NOT EXISTS tags (
              id INTEGER PRIMARY KEY AUTOINCREMENT,
              name TEXT NOT NULL UNIQUE
            );

            CREATE TABLE IF NOT EXISTS entry_tags (
              entry_id TEXT NOT NULL REFERENCES entries(id) ON DELETE CASCADE,
              tag_id INTEGER NOT NULL REFERENCES tags(id) ON DELETE CASCADE,
              PRIMARY KEY (entry_id, tag_id)
            );

            CREATE INDEX IF NOT EXISTS idx_entry_tags_tag ON entry_tags(tag_id);

            CREATE TABLE IF NOT EXISTS entry_revisions (
              id INTEGER PRIMARY KEY AUTOINCREMENT,
              entry_id TEXT NOT NULL REFERENCES entries(id) ON DELETE CASCADE,
              title TEXT NOT NULL,
              content TEXT NOT NULL,
              tags_json TEXT NOT NULL,
              saved_at TEXT NOT NULL
            );

            CREATE INDEX IF NOT EXISTS idx_revisions_entry
              ON entry_revisions(entry_id, id DESC);

            CREATE TABLE IF NOT EXISTS attachments (
              id TEXT PRIMARY KEY,
              filename TEXT NOT NULL,
              mime_type TEXT NOT NULL,
              byte_size INTEGER NOT NULL,
              sha256 TEXT NOT NULL,
              relative_path TEXT NOT NULL,
              created_at TEXT NOT NULL
            );
          `);
        },
      },
      {
        version: 2,
        name: 'fts5_index',
        up: () => {
          try {
            this.db.exec(`
              CREATE VIRTUAL TABLE IF NOT EXISTS entries_fts USING fts5(
                entry_id UNINDEXED,
                title,
                content,
                tags_text,
                tokenize='unicode61'
              );
            `);
            this.ftsAvailable = true;
          } catch {
            this.ftsAvailable = false;
          }
        },
      },
    ];

    for (const m of migrations) {
      if (!applied.has(m.version)) {
        this._inTransaction(() => {
          m.up();
          this.db
            .prepare('INSERT INTO schema_migrations (version, name, applied_at) VALUES (?, ?, ?)')
            .run(m.version, m.name, new Date().toISOString());
        });
      }
    }

    // Check FTS availability on subsequent opens
    try {
      const ftsRow = this.db
        .prepare("SELECT name FROM sqlite_master WHERE type='table' AND name='entries_fts'")
        .get();
      this.ftsAvailable = Boolean(ftsRow);
    } catch {
      this.ftsAvailable = false;
    }

    this._ensureDefaultSettings();
  }

  _ensureDefaultSettings() {
    const defaults = {
      'site.title': 'Paper',
      'site.subtitle': 'Minimalist Writing App. Your data is local and private.',
      'site.author': '',
    };
    const now = new Date().toISOString();
    const stmt = this.db.prepare(
      'INSERT OR IGNORE INTO settings (key, value, updated_at) VALUES (?, ?, ?)'
    );
    for (const [k, v] of Object.entries(defaults)) {
      stmt.run(k, v, now);
    }
  }

  getSetting(key, fallback = null) {
    const row = this.db.prepare('SELECT value FROM settings WHERE key = ?').get(key);
    return row ? row.value : fallback;
  }

  setSetting(key, value) {
    const now = new Date().toISOString();
    this.db
      .prepare(
        `INSERT INTO settings (key, value, updated_at) VALUES (?, ?, ?)
         ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at`
      )
      .run(key, String(value ?? ''), now);
  }

  getSiteProfile() {
    return {
      title: this.getSetting('site.title', 'Paper'),
      subtitle: this.getSetting('site.subtitle', 'Minimalist Writing App. Your data is local and private.'),
      author: this.getSetting('site.author', ''),
    };
  }

  setSiteProfile(input) {
    const clean = normalizeSiteProfile(input, this.getSiteProfile());
    this._inTransaction(() => {
      this.setSetting('site.title', clean.title);
      this.setSetting('site.subtitle', clean.subtitle);
      this.setSetting('site.author', clean.author);
    });
    return clean;
  }

  _takenSlugs(excludeId = null) {
    const rows = excludeId
      ? this.db.prepare('SELECT slug FROM entries WHERE id != ?').all(excludeId)
      : this.db.prepare('SELECT slug FROM entries').all();
    return new Set(rows.map((r) => r.slug));
  }

  _syncTagsForEntry(entryId, tags) {
    this.db.prepare('DELETE FROM entry_tags WHERE entry_id = ?').run(entryId);
    if (!tags || tags.length === 0) return;

    const insertTag = this.db.prepare('INSERT OR IGNORE INTO tags (name) VALUES (?)');
    const getTagId = this.db.prepare('SELECT id FROM tags WHERE name = ?');
    const linkTag = this.db.prepare('INSERT OR IGNORE INTO entry_tags (entry_id, tag_id) VALUES (?, ?)');

    for (const name of tags) {
      insertTag.run(name);
      const row = getTagId.get(name);
      if (row) {
        linkTag.run(entryId, row.id);
      }
    }
  }

  _syncFtsForEntry(entryId, title, content, tags) {
    if (!this.ftsAvailable) return;
    this.db.prepare('DELETE FROM entries_fts WHERE entry_id = ?').run(entryId);
    this.db
      .prepare('INSERT INTO entries_fts (entry_id, title, content, tags_text) VALUES (?, ?, ?, ?)')
      .run(entryId, title || '', content || '', (tags || []).join(' '));
  }

  _hydrateEntries(rows) {
    if (!rows.length) return [];
    const tagsByEntry = new Map();
    const revByEntry = new Map();
    const CHUNK_SIZE = 500;

    for (let i = 0; i < rows.length; i += CHUNK_SIZE) {
      const chunk = rows.slice(i, i + CHUNK_SIZE);
      const ids = chunk.map((r) => r.id);
      const placeholders = ids.map(() => '?').join(',');

      const tagRows = this.db
        .prepare(
          `SELECT et.entry_id, t.name
           FROM entry_tags et
           JOIN tags t ON t.id = et.tag_id
           WHERE et.entry_id IN (${placeholders})
           ORDER BY t.name ASC`
        )
        .all(...ids);

      const revRows = this.db
        .prepare(
          `SELECT entry_id, COUNT(*) AS cnt
           FROM entry_revisions
           WHERE entry_id IN (${placeholders})
           GROUP BY entry_id`
        )
        .all(...ids);

      for (const r of tagRows) {
        if (!tagsByEntry.has(r.entry_id)) tagsByEntry.set(r.entry_id, []);
        tagsByEntry.get(r.entry_id).push(r.name);
      }
      for (const r of revRows) {
        revByEntry.set(r.entry_id, Number(r.cnt));
      }
    }

    return rows.map((row) => ({
      id: row.id,
      slug: row.slug,
      type: row.type,
      noteKind: row.note_kind,
      status: row.status,
      pinned: Boolean(row.pinned),
      title: row.title,
      content: row.content,
      excerpt: row.excerpt,
      wordCount: Number(row.word_count),
      readingMinutes: Number(row.reading_minutes),
      tags: tagsByEntry.get(row.id) || [],
      revisionCount: revByEntry.get(row.id) || 0,
      snippet: row.snippet || null,
      createdAt: row.created_at,
      updatedAt: row.updated_at,
      trashedAt: row.trashed_at,
    }));
  }

  _buildFtsQuery(raw) {
    const tokens = String(raw || '')
      .trim()
      .split(/\s+/)
      .map((t) => t.replace(/["'()*^:]/g, ''))
      .filter((t) => t.length > 0);
    if (!tokens.length) return null;
    return tokens.map((t) => `"${t}"*`).join(' AND ');
  }

  listEntries(options = {}, { useFts = this.ftsAvailable } = {}) {
    const {
      type = null,
      noteKind = null,
      status = 'active',
      pinnedOnly = false,
      tag = null,
      search = '',
      sort = 'updated',
      limit = 5000,
      offset = 0,
    } = options;

    const where = [];
    const params = [];

    if (status && status !== 'all') {
      where.push('e.status = ?');
      params.push(status);
    }
    if (type && type !== 'all') {
      where.push('e.type = ?');
      params.push(type);
    }
    if (noteKind) {
      where.push('e.note_kind = ?');
      params.push(noteKind);
    }
    if (pinnedOnly) {
      where.push('e.pinned = 1');
    }
    if (tag) {
      where.push(
        'EXISTS (SELECT 1 FROM entry_tags et JOIN tags t ON t.id = et.tag_id WHERE et.entry_id = e.id AND t.name = ?)'
      );
      params.push(String(tag).trim().toLowerCase());
    }

    const trimmedSearch = String(search || '').trim();
    const ftsQuery = trimmedSearch && useFts ? this._buildFtsQuery(trimmedSearch) : null;

    let selectSnippet = 'NULL AS snippet';
    let joinClause = '';

    if (trimmedSearch) {
      if (ftsQuery) {
        joinClause = 'JOIN entries_fts fts ON fts.entry_id = e.id';
        where.push('entries_fts MATCH ?');
        params.push(ftsQuery);
        selectSnippet = "snippet(entries_fts, 2, '<mark>', '</mark>', '…', 24) AS snippet";
      } else {
        const escaped = trimmedSearch.toLowerCase().replace(/[\\%_]/g, '\\$&');
        const like = `%${escaped}%`;
        where.push(
          "(LOWER(e.title) LIKE ? ESCAPE '\\' OR LOWER(e.content) LIKE ? ESCAPE '\\' OR EXISTS (SELECT 1 FROM entry_tags et JOIN tags t ON t.id = et.tag_id WHERE et.entry_id = e.id AND LOWER(t.name) LIKE ? ESCAPE '\\'))"
        );
        params.push(like, like, like);
      }
    }

    const whereSql = where.length ? `WHERE ${where.join(' AND ')}` : '';
    const orderBy =
      sort === 'created'
        ? 'e.pinned DESC, e.created_at DESC'
        : sort === 'title'
          ? 'e.pinned DESC, LOWER(e.title) ASC, e.updated_at DESC'
          : ftsQuery
            ? 'e.pinned DESC, bm25(entries_fts), e.updated_at DESC'
            : 'e.pinned DESC, e.updated_at DESC';

    const sql = `
      SELECT e.*, ${selectSnippet}
      FROM entries e
      ${joinClause}
      ${whereSql}
      ORDER BY ${orderBy}
      LIMIT ? OFFSET ?
    `;

    params.push(Math.max(1, Math.min(10000, Number(limit) || 5000)), Math.max(0, Number(offset) || 0));

    let rows;
    try {
      rows = this.db.prepare(sql).all(...params);
    } catch {
      // Fallback to LIKE if FTS syntax fails on edge-case punctuation
      if (trimmedSearch && ftsQuery) {
        return this._listWithLikeFallback({ ...options, search: trimmedSearch });
      }
      throw new Error('Failed to query entries.');
    }

    return this._hydrateEntries(rows);
  }

  _listWithLikeFallback(options) {
    return this.listEntries(options, { useFts: false });
  }

  listAllEntriesForExport({ status = 'all' } = {}) {
    const where = status && status !== 'all' ? 'WHERE e.status = ?' : '';
    const params = status && status !== 'all' ? [status] : [];
    const rows = this.db
      .prepare(
        `SELECT e.*, NULL AS snippet
         FROM entries e
         ${where}
         ORDER BY e.pinned DESC, e.updated_at DESC`
      )
      .all(...params);
    return this._hydrateEntries(rows);
  }

  getEntry(idOrSlug) {
    const row = this.db
      .prepare('SELECT *, NULL AS snippet FROM entries WHERE id = ? OR slug = ? LIMIT 1')
      .get(idOrSlug, idOrSlug);
    if (!row) return null;
    return this._hydrateEntries([row])[0];
  }

  createEntry(input) {
    if (!input || typeof input !== 'object' || Array.isArray(input)) {
      throw Object.assign(new Error('Invalid entry payload.'), { statusCode: 400 });
    }
    const normalized = normalizeEntryInput(input);
    const errMsg = validateEntryFields(normalized);
    if (errMsg) {
      throw Object.assign(new Error(errMsg), { statusCode: 400 });
    }

    if (input.id !== undefined && !isValidEntryId(input.id)) {
      throw Object.assign(new Error('Invalid entry ID.'), { statusCode: 400 });
    }
    const id = input.id || crypto.randomUUID();
    const validIso = (v, fallback) =>
      typeof v === 'string' && !Number.isNaN(Date.parse(v)) ? v : fallback;
    const defaultNow = new Date().toISOString();
    const nowIso = validIso(input.createdAt, defaultNow);
    const updatedIso = validIso(input.updatedAt, nowIso);

    const stats = computeStats(normalized.content);

    return this._inTransaction(() => {
      const taken = this._takenSlugs();
      const slugSource =
        normalized.slug || normalized.title || normalized.content.slice(0, 48);
      const slug = makeUniqueSlug(slugSource, taken, normalized.noteKind || normalized.type);

      this.db
        .prepare(
          `INSERT INTO entries (
            id, slug, type, note_kind, visibility, status, pinned,
            title, content, excerpt, word_count, reading_minutes,
            created_at, updated_at, published_at, trashed_at
          ) VALUES (?, ?, ?, ?, 'private', ?, ?, ?, ?, ?, ?, ?, ?, ?, NULL, ?)`
        )
        .run(
          id,
          slug,
          normalized.type,
          normalized.noteKind,
          normalized.status,
          normalized.pinned ? 1 : 0,
          normalized.title,
          normalized.content,
          stats.excerpt,
          stats.words,
          stats.readingMinutes,
          nowIso,
          updatedIso,
          normalized.status === 'trashed' ? updatedIso : null
        );

      this._syncTagsForEntry(id, normalized.tags);
      this._syncFtsForEntry(id, normalized.title, normalized.content, normalized.tags);
      return this.getEntry(id);
    });
  }

  updateEntry(id, patch, { saveRevision = true, forceSnapshot = false } = {}) {
    const existing = this.getEntry(id);
    if (!existing) {
      throw Object.assign(new Error('Entry not found.'), { statusCode: 404 });
    }

    const normalized = normalizeEntryInput(patch, existing);
    const errMsg = validateEntryFields(normalized);
    if (errMsg) {
      throw Object.assign(new Error(errMsg), { statusCode: 400 });
    }

    const nowIso = new Date().toISOString();
    const stats = computeStats(normalized.content);
    const existingTagsJson = JSON.stringify(existing.tags || []);
    const newTagsJson = JSON.stringify(normalized.tags);
    const contentChanged =
      existing.title !== normalized.title ||
      existing.content !== normalized.content ||
      existingTagsJson !== newTagsJson;

    const differsFromRevision = (title, content, tagsJson, rev) => {
      if (!rev) return Boolean(title || content);
      return rev.title !== title || rev.content !== content || rev.tags_json !== tagsJson;
    };

    return this._inTransaction(() => {
      const latestRev = this.db
        .prepare(
          `SELECT id, title, content, tags_json, saved_at
           FROM entry_revisions
           WHERE entry_id = ?
           ORDER BY id DESC
           LIMIT 1`
        )
        .get(existing.id);

      const referenceIso = latestRev ? latestRev.saved_at : existing.createdAt;
      const referenceMs = Date.parse(referenceIso);
      const periodicDue = !Number.isNaN(referenceMs) && Date.now() - referenceMs >= PERIODIC_SNAPSHOT_MS;

      const hasNewContent = Boolean(normalized.title || normalized.content);
      const hasExistingContent = Boolean(existing.title || existing.content);

      let revisionToWrite = null;
      if (saveRevision && forceSnapshot) {
        if (hasNewContent && differsFromRevision(normalized.title, normalized.content, newTagsJson, latestRev)) {
          revisionToWrite = {
            title: normalized.title,
            content: normalized.content,
            tagsJson: newTagsJson,
            savedAt: nowIso,
          };
        }
      } else if (saveRevision) {
        if (
          contentChanged &&
          hasExistingContent &&
          differsFromRevision(existing.title, existing.content, existingTagsJson, latestRev)
        ) {
          revisionToWrite = {
            title: existing.title,
            content: existing.content,
            tagsJson: existingTagsJson,
            savedAt: existing.updatedAt || nowIso,
          };
        } else if (
          hasNewContent &&
          differsFromRevision(normalized.title, normalized.content, newTagsJson, latestRev)
        ) {
          revisionToWrite = {
            title: normalized.title,
            content: normalized.content,
            tagsJson: newTagsJson,
            savedAt: nowIso,
          };
        }
      } else if (
        periodicDue &&
        hasNewContent &&
        differsFromRevision(normalized.title, normalized.content, newTagsJson, latestRev)
      ) {
        revisionToWrite = {
          title: normalized.title,
          content: normalized.content,
          tagsJson: newTagsJson,
          savedAt: nowIso,
        };
      }

      let snapshotCreated = false;
      if (revisionToWrite) {
        this.db
          .prepare(
            `INSERT INTO entry_revisions (entry_id, title, content, tags_json, saved_at)
             VALUES (?, ?, ?, ?, ?)`
          )
          .run(
            existing.id,
            revisionToWrite.title,
            revisionToWrite.content,
            revisionToWrite.tagsJson,
            revisionToWrite.savedAt
          );

        // Trim older revisions beyond MAX_REVISIONS_PER_ENTRY
        this.db
          .prepare(
            `DELETE FROM entry_revisions
             WHERE entry_id = ?
               AND id NOT IN (
                 SELECT id FROM entry_revisions WHERE entry_id = ? ORDER BY id DESC LIMIT ?
               )`
          )
          .run(existing.id, existing.id, MAX_REVISIONS_PER_ENTRY);

        snapshotCreated = true;
      }

      const taken = this._takenSlugs(existing.id);
      const slug =
        patch.slug !== undefined && String(patch.slug).trim()
          ? makeUniqueSlug(patch.slug, taken, normalized.noteKind || normalized.type)
          : existing.slug;

      const trashedAt =
        normalized.status === 'trashed'
          ? existing.trashedAt || nowIso
          : null;

      this.db
        .prepare(
          `UPDATE entries SET
             slug = ?,
             type = ?,
             note_kind = ?,
             visibility = 'private',
             status = ?,
             pinned = ?,
             title = ?,
             content = ?,
             excerpt = ?,
             word_count = ?,
             reading_minutes = ?,
             updated_at = ?,
             published_at = NULL,
             trashed_at = ?
           WHERE id = ?`
        )
        .run(
          slug,
          normalized.type,
          normalized.noteKind,
          normalized.status,
          normalized.pinned ? 1 : 0,
          normalized.title,
          normalized.content,
          stats.excerpt,
          stats.words,
          stats.readingMinutes,
          nowIso,
          trashedAt,
          existing.id
        );

      this._syncTagsForEntry(existing.id, normalized.tags);
      this._pruneUnusedTags();
      this._syncFtsForEntry(existing.id, normalized.title, normalized.content, normalized.tags);
      const updated = this.getEntry(existing.id);
      updated.snapshotCreated = snapshotCreated;
      return updated;
    });
  }

  trashEntry(id) {
    return this.updateEntry(id, { status: 'trashed', pinned: false }, { saveRevision: false });
  }

  restoreEntry(id) {
    return this.updateEntry(id, { status: 'active' }, { saveRevision: false });
  }

  deleteEntryPermanently(id) {
    return this._inTransaction(() => {
      if (this.ftsAvailable) {
        this.db.prepare('DELETE FROM entries_fts WHERE entry_id = ?').run(id);
      }
      const res = this.db.prepare('DELETE FROM entries WHERE id = ?').run(id);
      if (!res.changes) {
        throw Object.assign(new Error('Entry not found.'), { statusCode: 404 });
      }
      this._pruneUnusedTags();
      return { ok: true };
    });
  }

  emptyTrash() {
    return this._inTransaction(() => {
      const trashed = this.db.prepare("SELECT id FROM entries WHERE status = 'trashed'").all();
      if (this.ftsAvailable) {
        for (const row of trashed) {
          this.db.prepare('DELETE FROM entries_fts WHERE entry_id = ?').run(row.id);
        }
      }
      const res = this.db.prepare("DELETE FROM entries WHERE status = 'trashed'").run();
      this._pruneUnusedTags();
      return { deletedCount: Number(res.changes || 0) };
    });
  }

  _pruneUnusedTags() {
    this.db.exec('DELETE FROM tags WHERE id NOT IN (SELECT DISTINCT tag_id FROM entry_tags)');
  }

  listRevisions(entryId) {
    return this.db
      .prepare(
        `SELECT id, entry_id AS entryId, title, content, tags_json AS tagsJson, saved_at AS savedAt
         FROM entry_revisions
         WHERE entry_id = ?
         ORDER BY id DESC`
      )
      .all(entryId)
      .map((r) => ({
        id: Number(r.id),
        entryId: r.entryId,
        title: r.title,
        content: r.content,
        tags: JSON.parse(r.tagsJson || '[]'),
        savedAt: r.savedAt,
      }));
  }

  restoreRevision(entryId, revisionId) {
    const rev = this.db
      .prepare('SELECT * FROM entry_revisions WHERE id = ? AND entry_id = ?')
      .get(revisionId, entryId);
    if (!rev) {
      throw Object.assign(new Error('Revision not found.'), { statusCode: 404 });
    }
    return this.updateEntry(
      entryId,
      {
        title: rev.title,
        content: rev.content,
        tags: JSON.parse(rev.tags_json || '[]'),
      },
      { saveRevision: true }
    );
  }

  listTags({ status = 'active' } = {}) {
    return this.db
      .prepare(
        `SELECT t.name, COUNT(*) AS count
         FROM tags t
         JOIN entry_tags et ON et.tag_id = t.id
         JOIN entries e ON e.id = et.entry_id
         WHERE e.status = ?
         GROUP BY t.id, t.name
         ORDER BY count DESC, t.name ASC`
      )
      .all(status)
      .map((r) => ({ name: r.name, count: Number(r.count) }));
  }

  getCounts() {
    const row = this.db
      .prepare(
        `SELECT
           COUNT(*) AS total,
           SUM(CASE WHEN status = 'active' THEN 1 ELSE 0 END) AS allActive,
           SUM(CASE WHEN status = 'active' AND pinned = 1 THEN 1 ELSE 0 END) AS pinnedCount
         FROM entries`
      )
      .get();

    return {
      total: Number(row.total || 0),
      allActive: Number(row.allActive || 0),
      pinnedCount: Number(row.pinnedCount || 0),
    };
  }

  registerAttachment({ id, filename, mimeType, byteSize, sha256, relativePath }) {
    const now = new Date().toISOString();
    this.db
      .prepare(
        `INSERT INTO attachments (id, filename, mime_type, byte_size, sha256, relative_path, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?)`
      )
      .run(id, filename, mimeType, byteSize, sha256, relativePath, now);
    return { id, filename, mimeType, byteSize, sha256, relativePath, createdAt: now };
  }

  replaceAttachmentRecord(id, { filename, mimeType, byteSize, sha256, relativePath }) {
    const now = new Date().toISOString();
    this.db
      .prepare(
        `UPDATE attachments
         SET filename = ?, mime_type = ?, byte_size = ?, sha256 = ?, relative_path = ?, created_at = ?
         WHERE id = ?`
      )
      .run(filename, mimeType, byteSize, sha256, relativePath, now, id);
    return { id, filename, mimeType, byteSize, sha256, relativePath, createdAt: now };
  }

  pruneOrphanedAttachments(attachmentsDir, { graceMs = 0 } = {}) {
    const referenced = new Set();
    for (const row of this.db.prepare('SELECT content FROM entries').all()) {
      for (const m of String(row.content || '').matchAll(ASSET_REF_RE)) {
        referenced.add(m[1]);
      }
    }
    for (const row of this.db.prepare('SELECT content FROM entry_revisions').all()) {
      for (const m of String(row.content || '').matchAll(ASSET_REF_RE)) {
        referenced.add(m[1]);
      }
    }

    const nowMs = Date.now();
    const allRows = this.db
      .prepare('SELECT id, relative_path AS relativePath, created_at AS createdAt FROM attachments')
      .all();

    let removedCount = 0;
    const rootResolved = attachmentsDir ? path.resolve(attachmentsDir) : null;
    for (const att of allRows) {
      if (referenced.has(att.relativePath)) continue;
      if (graceMs > 0) {
        const createdMs = Date.parse(att.createdAt);
        if (!Number.isNaN(createdMs) && nowMs - createdMs < graceMs) continue;
      }

      this.db.prepare('DELETE FROM attachments WHERE id = ?').run(att.id);
      if (rootResolved) {
        const full = path.resolve(rootResolved, String(att.relativePath || ''));
        const rel = path.relative(
          process.platform === 'win32' ? rootResolved.toLowerCase() : rootResolved,
          process.platform === 'win32' ? full.toLowerCase() : full
        );
        if (rel && !rel.startsWith('..') && !path.isAbsolute(rel) && fs.existsSync(full)) {
          try {
            if (fs.statSync(full).isFile()) {
              fs.unlinkSync(full);
            }
          } catch {
            // ignore locked file during cleanup
          }
        }
      }
      removedCount += 1;
    }

    return removedCount;
  }

  findAttachmentBySha(sha256) {
    return this.db
      .prepare(
        `SELECT id, filename, mime_type AS mimeType, byte_size AS byteSize, sha256, relative_path AS relativePath, created_at AS createdAt
         FROM attachments WHERE sha256 = ? LIMIT 1`
      )
      .get(sha256);
  }

  getAttachment(id) {
    return this.db
      .prepare(
        `SELECT id, filename, mime_type AS mimeType, byte_size AS byteSize, sha256, relative_path AS relativePath, created_at AS createdAt
         FROM attachments WHERE id = ? LIMIT 1`
      )
      .get(id);
  }

  importBackupBundle(rawInput) {
    const bundle = Array.isArray(rawInput) ? { posts: rawInput } : rawInput;
    if (!bundle || typeof bundle !== 'object' || !Array.isArray(bundle.posts)) {
      throw Object.assign(new Error('Invalid backup archive format.'), { statusCode: 400 });
    }
    const checkByIdStmt = this.db.prepare('SELECT 1 FROM entries WHERE id = ? LIMIT 1');
    const validIsoOrNow = (val, fallback) =>
      typeof val === 'string' && !Number.isNaN(Date.parse(val)) ? val : fallback;

    let added = 0;
    let skipped = 0;
    let invalid = 0;
    this._inTransaction(() => {
      if (bundle.site && typeof bundle.site === 'object') {
        this.setSiteProfile(bundle.site);
      }
      for (const raw of bundle.posts) {
        if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
          invalid += 1;
          continue;
        }
        const safeId = isValidEntryId(raw.id) ? raw.id : undefined;
        if (safeId && checkByIdStmt.get(safeId)) {
          skipped += 1;
          continue;
        }
        const candidate = {
          id: safeId,
          slug: raw.slug,
          type: raw.type,
          status: raw.status || 'active',
          pinned: raw.pinned,
          title: raw.title,
          content: raw.content,
          tags: raw.tags,
          createdAt: validIsoOrNow(raw.createdAt, new Date().toISOString()),
          updatedAt: validIsoOrNow(raw.updatedAt, new Date().toISOString()),
        };
        if (validateEntryFields(normalizeEntryInput(candidate))) {
          invalid += 1;
          continue;
        }
        this.createEntry(candidate);
        added += 1;
      }
    });
    return { added, skipped, invalid };
  }

  backupTo(destPath) {
    if (typeof destPath !== 'string' || !destPath.trim() || destPath.includes('\0')) {
      throw Object.assign(new Error('Invalid backup destination path.'), { statusCode: 400 });
    }
    const resolved = path.resolve(destPath);
    const dir = path.dirname(resolved);
    if (!fs.existsSync(dir)) {
      fs.mkdirSync(dir, { recursive: true });
    }
    const tmpPath = `${resolved}.${process.pid}.${crypto.randomUUID()}.tmp`;
    const safeTmpPath = tmpPath.replace(/'/g, "''");
    try {
      this.db.exec(`VACUUM INTO '${safeTmpPath}'`);
      fs.renameSync(tmpPath, resolved);
    } finally {
      try {
        if (fs.existsSync(tmpPath)) fs.unlinkSync(tmpPath);
      } catch {
        // ignore temp cleanup failure
      }
    }
  }
}

module.exports = { JournalDatabase };
