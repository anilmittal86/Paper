'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const {
  isValidEntryId,
  isSafeExternalUrl,
  slugify,
  makeUniqueSlug,
  sanitizeTags,
  normalizeEntryInput,
  validateEntryFields,
} = require('../src/shared/validation');

test('slugify normalizes unicode, punctuation, and falls back for empty input', () => {
  assert.equal(slugify('Hello, World! — 2026'), 'hello-world-2026');
  assert.equal(slugify('Café & Résumé'), 'cafe-resume');
  assert.match(slugify('   ', 'dream'), /^dream-[0-9a-f]{6}$/);
});

test('makeUniqueSlug appends numeric suffixes on collisions', () => {
  const taken = new Set(['my-essay', 'my-essay-2']);
  assert.equal(makeUniqueSlug('My Essay', taken), 'my-essay-3');
  assert.equal(makeUniqueSlug('Fresh Title', taken), 'fresh-title');
});

test('sanitizeTags deduplicates, normalizes, strips hashes, and caps at 12', () => {
  const result = sanitizeTags('#Architecture, architecture, AI Systems, dreams!, a,b,c,d,e,f,g,h,i,j');
  assert.deepEqual(result, [
    'architecture',
    'ai-systems',
    'dreams',
    'a',
    'b',
    'c',
    'd',
    'e',
    'f',
    'g',
    'h',
    'i',
  ]);
});

test('normalizeEntryInput unifies entries as local private notes with optional titles', () => {
  const entry = normalizeEntryInput({ type: 'blog', noteKind: 'dream', visibility: 'public', title: 'Test', content: 'Body' });
  assert.equal(entry.noteKind, null);
  assert.equal(entry.visibility, 'private');

  const untitled = normalizeEntryInput({ title: '', content: 'Quick body without title' });
  assert.equal(validateEntryFields(untitled), null);

  assert.equal(
    validateEntryFields(normalizeEntryInput({ title: '', content: '   ' })),
    'Write something before saving.'
  );
});

test('slugify guards Windows reserved device names and validation helpers enforce safe IDs and URLs', () => {
  for (const reserved of ['con', 'PRN', 'Aux', 'nul', 'com1', 'LPT9']) {
    const slug = slugify(reserved);
    assert.equal(slug, `${reserved.toLowerCase()}-note`);
  }

  assert.equal(isValidEntryId('123e4567-e89b-12d3-a456-426614174000'), true);
  assert.equal(isValidEntryId('note_1-a'), true);
  assert.equal(isValidEntryId(''), false);
  assert.equal(isValidEntryId('../escape'), false);
  assert.equal(isValidEntryId('a/b'), false);
  assert.equal(isValidEntryId(null), false);

  assert.equal(isSafeExternalUrl('https://example.com/path?q=1'), true);
  assert.equal(isSafeExternalUrl('http://localhost:3000'), true);
  assert.equal(isSafeExternalUrl('mailto:team@example.com'), true);
  assert.equal(isSafeExternalUrl('javascript:alert(1)'), false);
  assert.equal(isSafeExternalUrl('data:text/html,<script>alert(1)</script>'), false);
  assert.equal(isSafeExternalUrl('file:///C:/Windows/System32/calc.exe'), false);
  assert.equal(isSafeExternalUrl('vbscript:msgbox(1)'), false);
});
