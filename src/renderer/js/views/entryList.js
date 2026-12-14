import { escapeHtml, hydrateIcons, sanitizeSnippetHtml } from '../markdownRenderer.js';

const NAV_LABELS = {
  all: 'All Notes',
  pinned: 'Pinned',
};

function formatShortDate(iso) {
  if (!iso) return '';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '';
  const now = new Date();
  const sameYear = d.getFullYear() === now.getFullYear();
  return d.toLocaleDateString(undefined, {
    month: 'short',
    day: 'numeric',
    ...(sameYear ? {} : { year: 'numeric' }),
  });
}

function buildCardsMarkup(entries, selectedEntryId, filter) {
  if (entries.length === 0) {
    return `
      <div style="text-align:center;padding:44px 14px;color:var(--ink-muted);font-size:0.86rem;">
        <p style="margin:0 0 12px;">No notes yet.</p>
        ${
          filter.search || filter.tag
            ? '<button id="clearFiltersBtn" class="btn btn-sm" type="button">Clear Search</button>'
            : '<button id="emptyNewBtn" class="btn btn-primary btn-sm" type="button">Write First Note</button>'
        }
      </div>
    `;
  }

  return entries
    .map((entry) => {
      const isSelected = entry.id === selectedEntryId;
      const snippetHtml = entry.snippet
        ? sanitizeSnippetHtml(entry.snippet)
        : escapeHtml(entry.excerpt || '');
      const displayTitle = entry.title || entry.excerpt?.slice(0, 60) || 'Untitled';

      return `
        <button
          class="entry-card ${isSelected ? 'is-selected' : ''}"
          type="button"
          data-entry-id="${escapeHtml(entry.id)}"
        >
          <div class="entry-card-top">
            <div class="entry-card-badges">
              ${entry.pinned ? '<i data-lucide="pin" style="width:12px;height:12px;color:var(--accent)"></i>' : ''}
            </div>
            <span class="entry-card-date">${escapeHtml(formatShortDate(entry.updatedAt))}</span>
          </div>
          <div class="entry-card-title">${escapeHtml(displayTitle)}</div>
          ${entry.title && snippetHtml ? `<p class="entry-card-excerpt">${snippetHtml}</p>` : entry.snippet ? `<p class="entry-card-excerpt">${snippetHtml}</p>` : ''}
          ${
            entry.tags?.length
              ? `<div class="entry-card-tags">${entry.tags
                  .slice(0, 4)
                  .map((t) => `<span class="tag-chip">#${escapeHtml(t)}</span>`)
                  .join('')}</div>`
              : ''
          }
        </button>
      `;
    })
    .join('');
}

export function updateEntryListCards(container, state, handlers) {
  const scrollEl = container.querySelector('#entryListScroll');
  const countEl = container.querySelector('#listCountLabel');
  if (!scrollEl) return false;

  const { entries, filter, selectedEntryId } = state;
  if (countEl) {
    countEl.textContent = `${entries.length}`;
  }
  const clearBtn = container.querySelector('#clearSearchBtn');
  if (clearBtn) {
    clearBtn.hidden = !filter.search;
  }

  scrollEl.innerHTML = buildCardsMarkup(entries, selectedEntryId, filter);
  hydrateIcons(scrollEl);

  scrollEl.querySelector('#clearFiltersBtn')?.addEventListener('click', handlers.onClearFilters);
  scrollEl.querySelector('#emptyNewBtn')?.addEventListener('click', handlers.onNewEntry);
  scrollEl.querySelectorAll('[data-entry-id]').forEach((card) => {
    card.addEventListener('click', () => handlers.onSelectEntry(card.dataset.entryId));
  });
  return true;
}

export function renderEntryList(container, state, handlers) {
  const { entries, filter, selectedEntryId } = state;
  const heading = filter.tag ? `#${filter.tag}` : NAV_LABELS[filter.navKey] || 'Entries';

  container.innerHTML = `
    <div class="list-header">
      <div class="list-header-top">
        <div class="list-title-wrap">
          <button id="toggleSidebarMiniBtn" class="btn btn-ghost btn-icon" type="button" title="Toggle Sidebar (Ctrl+\\)" style="width:26px;height:26px;min-width:26px;">
            <i data-lucide="panel-left" style="width:14px;height:14px"></i>
          </button>
          <h2 class="list-heading">${escapeHtml(heading)}</h2>
        </div>
        <span id="listCountLabel" style="font-family:var(--font-mono);font-size:0.75rem;color:var(--ink-muted);">${entries.length}</span>
      </div>

      <div class="search-box">
        <span class="search-icon"><i data-lucide="search" style="width:14px;height:14px"></i></span>
        <input
          id="vaultSearchInput"
          class="search-input"
          type="text"
          placeholder="Search notes (Ctrl+F)..."
          value="${escapeHtml(filter.search || '')}"
        />
        <button id="clearSearchBtn" class="search-clear-btn" type="button" title="Clear search" ${
          filter.search ? '' : 'hidden'
        }>
          <i data-lucide="x" style="width:13px;height:13px"></i>
        </button>
      </div>
    </div>

    <div id="entryListScroll" class="list-scroll">
      ${buildCardsMarkup(entries, selectedEntryId, filter)}
    </div>
  `;

  hydrateIcons(container);

  container.querySelector('#toggleSidebarMiniBtn').addEventListener('click', handlers.onToggleSidebar);

  const searchInput = container.querySelector('#vaultSearchInput');
  const clearBtn = container.querySelector('#clearSearchBtn');
  let searchTimer = null;

  searchInput.addEventListener('input', () => {
    clearTimeout(searchTimer);
    const val = searchInput.value;
    if (clearBtn) clearBtn.hidden = !val;
    searchTimer = setTimeout(() => handlers.onSearchChange(val), 140);
  });

  clearBtn?.addEventListener('click', () => {
    clearTimeout(searchTimer);
    searchInput.value = '';
    clearBtn.hidden = true;
    searchInput.focus();
    handlers.onSearchChange('');
  });

  container.querySelector('#clearFiltersBtn')?.addEventListener('click', handlers.onClearFilters);
  container.querySelector('#emptyNewBtn')?.addEventListener('click', handlers.onNewEntry);

  container.querySelectorAll('[data-entry-id]').forEach((card) => {
    card.addEventListener('click', () => handlers.onSelectEntry(card.dataset.entryId));
  });
}
