import { DOMPurify, createIcons, icons } from '../vendor/vendor.mjs';

function escapeHtml(text) {
  return String(text || '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

export function sanitizeSnippetHtml(snippet) {
  if (!snippet) return '';
  return DOMPurify.sanitize(String(snippet), {
    ALLOWED_TAGS: ['mark'],
    ALLOWED_ATTR: [],
  });
}

export function hydrateIcons(root = document) {
  createIcons({
    icons,
    root,
    attrs: {
      'stroke-width': 1.8,
    },
  });
}

export function wordStats(markdown) {
  const plain = String(markdown || '')
    .replace(/```[\s\S]*?```/g, ' ')
    .replace(/!\[([^\]]*)\]\([^)]+\)/g, '$1')
    .replace(/\[([^\]]+)\]\([^)]+\)/g, '$1')
    .replace(/[#>*_`~|-]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  const words = plain ? plain.split(/\s+/).filter(Boolean).length : 0;
  const chars = String(markdown || '').length;
  const minutes = Math.max(1, Math.ceil(words / 210));
  return { words, chars, minutes };
}

export { escapeHtml };
