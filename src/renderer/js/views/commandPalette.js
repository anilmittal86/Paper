import { escapeHtml, hydrateIcons } from '../markdownRenderer.js';

export function openCommandPalette(backdrop, state, handlers) {
  const staticCommands = [
    { id: 'cmd:new-entry', label: 'New Note', meta: 'Ctrl+N', run: handlers.onNewEntry },
    { id: 'cmd:toggle-theme', label: 'Toggle Light / Dark Paper', meta: 'Ctrl+Shift+D', run: handlers.onToggleTheme },
    { id: 'cmd:toggle-sidebar', label: 'Toggle Navigation Sidebar', meta: 'Ctrl+\\', run: handlers.onToggleSidebar },
    { id: 'cmd:backup-now', label: 'Create Local Backup Snapshot', meta: 'Backup', run: handlers.onCreateBackup },
    { id: 'cmd:settings', label: 'Open Settings', meta: 'Ctrl+,', run: () => handlers.onOpenSettings('general') },
  ];

  let activeIndex = 0;
  let items = [];

  backdrop.hidden = false;
  backdrop.innerHTML = `
    <div class="palette-card" role="dialog" aria-modal="true" aria-label="Command Palette">
      <div class="palette-input-wrap">
        <i data-lucide="search" style="width:16px;height:16px;color:var(--ink-muted)"></i>
        <input id="paletteSearchInput" class="palette-input" type="text" placeholder="Type a command or jump to a note..." />
        <kbd>Esc</kbd>
      </div>
      <div id="paletteResults" class="palette-results"></div>
    </div>
  `;
  hydrateIcons(backdrop);

  const input = backdrop.querySelector('#paletteSearchInput');
  const resultsEl = backdrop.querySelector('#paletteResults');

  function close() {
    backdrop.hidden = true;
    backdrop.innerHTML = '';
  }

  function renderResults() {
    const q = input.value.trim().toLowerCase();
    const entryItems = (state.allCachedEntries || state.entries || [])
      .filter((e) => {
        if (!q) return true;
        return `${e.title || ''} ${e.excerpt || ''} ${(e.tags || []).join(' ')}`.toLowerCase().includes(q);
      })
      .slice(0, 8)
      .map((e) => ({
        id: `entry:${e.id}`,
        label: e.title || e.excerpt?.slice(0, 56) || 'Untitled',
        meta: (e.tags || []).slice(0, 2).map((t) => `#${t}`).join(' ') || 'Note',
        run: () => handlers.onSelectEntry(e.id),
      }));

    const cmdItems = staticCommands.filter((c) => !q || c.label.toLowerCase().includes(q));
    items = [...cmdItems, ...entryItems];
    if (activeIndex >= items.length) activeIndex = Math.max(0, items.length - 1);

    resultsEl.innerHTML =
      items.length > 0
        ? items
            .map(
              (item, idx) => `
          <button class="palette-item ${idx === activeIndex ? 'is-active' : ''}" type="button" data-idx="${idx}">
            <span>${escapeHtml(item.label)}</span>
            <span class="palette-item-meta">${escapeHtml(item.meta)}</span>
          </button>`
            )
            .join('')
        : '<div style="padding:18px;text-align:center;color:var(--ink-muted);font-size:0.84rem;">No matching commands or notes.</div>';

    resultsEl.querySelectorAll('[data-idx]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const idx = Number(btn.dataset.idx);
        const chosen = items[idx];
        close();
        chosen?.run();
      });
    });
  }

  input.addEventListener('input', () => {
    activeIndex = 0;
    renderResults();
  });

  input.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') {
      e.preventDefault();
      close();
    } else if (e.key === 'ArrowDown') {
      e.preventDefault();
      if (items.length) {
        activeIndex = (activeIndex + 1) % items.length;
        renderResults();
        resultsEl.querySelector('.palette-item.is-active')?.scrollIntoView({ block: 'nearest' });
      }
    } else if (e.key === 'ArrowUp') {
      e.preventDefault();
      if (items.length) {
        activeIndex = (activeIndex - 1 + items.length) % items.length;
        renderResults();
        resultsEl.querySelector('.palette-item.is-active')?.scrollIntoView({ block: 'nearest' });
      }
    } else if (e.key === 'Enter') {
      e.preventDefault();
      const chosen = items[activeIndex];
      close();
      chosen?.run();
    }
  });

  backdrop.onclick = (e) => {
    if (e.target === backdrop) close();
  };

  renderResults();
  setTimeout(() => input.focus(), 10);
}
