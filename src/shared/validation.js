'use strict';

const crypto = require('node:crypto');

const ENTRY_TYPES = new Set(['blog', 'note']);
const STATUSES = new Set(['active', 'archived', 'trashed']);
const WINDOWS_RESERVED_NAMES = new Set([
  'con',
  'prn',
  'aux',
  'nul',
  'com1',
  'com2',
  'com3',
  'com4',
  'com5',
  'com6',
  'com7',
  'com8',
  'com9',
  'lpt1',
  'lpt2',
  'lpt3',
  'lpt4',
  'lpt5',
  'lpt6',
  'lpt7',
  'lpt8',
  'lpt9',
]);

function isWindowsReservedName(name) {
  const stem = String(name || '').trim().split('.')[0].toLowerCase();
  return WINDOWS_RESERVED_NAMES.has(stem);
}

function isValidEntryId(id) {
  return typeof id === 'string' && id.length >= 1 && id.length <= 128 && /^[A-Za-z0-9_-]+$/.test(id);
}

function isSafeExternalUrl(rawUrl) {
  try {
    const parsed = new URL(String(rawUrl || '').trim());
    return parsed.protocol === 'http:' || parsed.protocol === 'https:' || parsed.protocol === 'mailto:';
  } catch {
    return false;
  }
}

function slugify(text, fallbackPrefix = 'entry') {
  const base = String(text || '')
    .toLowerCase()
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 64);

  if (base) {
    return isWindowsReservedName(base) ? `${base}-note` : base;
  }
  return `${fallbackPrefix}-${crypto.randomBytes(3).toString('hex')}`;
}

function makeUniqueSlug(desiredText, takenSlugs, fallbackPrefix = 'entry') {
  const base = slugify(desiredText, fallbackPrefix);
  const taken = takenSlugs instanceof Set ? takenSlugs : new Set(takenSlugs || []);
  if (!taken.has(base)) return base;

  let counter = 2;
  while (taken.has(`${base}-${counter}`)) {
    counter += 1;
  }
  return `${base}-${counter}`;
}

function sanitizeTags(tags) {
  const list = Array.isArray(tags)
    ? tags
    : typeof tags === 'string'
      ? tags.split(',')
      : [];

  const seen = new Set();
  const clean = [];
  for (const raw of list) {
    const normalized = String(raw || '')
      .trim()
      .toLowerCase()
      .replace(/^#+/, '')
      .replace(/[^a-z0-9\-_ ]+/g, '')
      .replace(/\s+/g, '-')
      .slice(0, 32);

    if (normalized && !seen.has(normalized)) {
      seen.add(normalized);
      clean.push(normalized);
    }
    if (clean.length >= 12) break;
  }
  return clean;
}

function normalizeEntryInput(input, existing = null) {
  const rawType = input.type !== undefined ? input.type : existing?.type || 'note';
  const type = ENTRY_TYPES.has(rawType) ? rawType : 'note';
  const noteKind = null;
  const visibility = 'private';

  const rawStatus = input.status !== undefined ? input.status : existing?.status || 'active';
  const status = STATUSES.has(rawStatus) ? rawStatus : 'active';

  const pinned = input.pinned !== undefined ? Boolean(input.pinned) : Boolean(existing?.pinned);

  const title =
    input.title !== undefined
      ? String(input.title || '').trim().slice(0, 180)
      : existing?.title || '';

  const content =
    input.content !== undefined
      ? String(input.content || '').replace(/\r\n?/g, '\n').trimEnd()
      : existing?.content || '';

  const tags = input.tags !== undefined ? sanitizeTags(input.tags) : existing?.tags || [];

  const slug =
    input.slug !== undefined && String(input.slug || '').trim()
      ? String(input.slug).trim()
      : existing?.slug || '';

  return {
    type,
    noteKind,
    visibility,
    status,
    pinned,
    title,
    content,
    tags,
    slug,
  };
}

function validateEntryFields(normalized) {
  if (!normalized.title && !normalized.content.trim()) {
    return 'Write something before saving.';
  }
  return null;
}

function normalizeSiteProfile(input, current = {}) {
  const title = String(input?.title ?? current.title ?? 'Paper').trim().slice(0, 80);
  const subtitle = String(input?.subtitle ?? current.subtitle ?? '').trim().slice(0, 200);
  const author = String(input?.author ?? current.author ?? '').trim().slice(0, 80);

  if (!title) {
    throw Object.assign(new Error('Workspace title cannot be empty.'), { statusCode: 400 });
  }

  return {
    title,
    subtitle,
    author,
  };
}

module.exports = {
  ENTRY_TYPES,
  STATUSES,
  WINDOWS_RESERVED_NAMES,
  isWindowsReservedName,
  isValidEntryId,
  isSafeExternalUrl,
  slugify,
  makeUniqueSlug,
  sanitizeTags,
  normalizeEntryInput,
  validateEntryFields,
  normalizeSiteProfile,
};
