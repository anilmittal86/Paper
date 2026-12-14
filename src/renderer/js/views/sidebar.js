import { escapeHtml, hydrateIcons } from '../markdownRenderer.js';

export function renderSidebar(container, state, handlers) {
  const { site, counts = {}, tags = [] } = state.bootstrap;
  const f = state.filter;

  const isNavActive = (key) => f.navKey === key && !f.tag;

  const navItem = (key, label, icon, count) => `
    <button class="nav-item ${isNavActive(key) ? 'is-active' : ''}" type="button" data-nav="${key}">
      <span class="nav-item-left">
        <i data-lucide="${icon}" style="width:15px;height:15px;flex-shrink:0"></i>
        <span>${label}</span>
      </span>
      ${count ? `<span class="nav-count">${count}</span>` : ''}
    </button>
  `;

  const tagsSection =
    tags.length > 0
      ? `
      <div class="nav-section-label">Tags</div>
      <div class="sidebar-tags">
        ${tags
          .map(
            (t) => `
          <button class="nav-item ${f.tag === t.name ? 'is-active' : ''}" type="button" data-tag="${escapeHtml(t.name)}">
            <span class="nav-item-left">
              <i data-lucide="hash" style="width:14px;height:14px;flex-shrink:0"></i>
              <span>${escapeHtml(t.name)}</span>
            </span>
            <span class="nav-count">${t.count}</span>
          </button>`
          )
          .join('')}
      </div>`
      : '';

  container.innerHTML = `
    <div class="sidebar-brand">
      <img class="sidebar-logo" src="./assets/logo.svg" alt="" />
      <div class="sidebar-brand-meta">
        <h1 class="sidebar-brand-title" title="${escapeHtml(site?.title || 'Paper')}">${escapeHtml(
          site?.title || 'Paper'
        )}</h1>
        <div class="sidebar-brand-sub">
          <span class="offline-dot"></span>
          <span>Local &amp; Private</span>
        </div>
      </div>
    </div>

    <div style="padding:12px 12px 6px;">
      <button id="newEntryBtn" class="btn btn-primary" type="button" style="width:100%;" title="New Note (Ctrl+N)">
        <i data-lucide="plus" style="width:15px;height:15px"></i>
        New Note
      </button>
    </div>

    <div class="sidebar-scroll">
      <div class="nav-section-label">Notes</div>
      ${navItem('all', 'All Notes', 'layers', counts.allActive)}
      ${navItem('pinned', 'Pinned', 'pin', counts.pinnedCount)}

      ${tagsSection}
    </div>

    <div class="sidebar-footer">
      <div class="sidebar-footer-row">
        <button id="sidebarPaletteBtn" class="btn btn-ghost btn-sm" type="button" title="Command Palette (Ctrl+K)">
          <i data-lucide="command" style="width:13px;height:13px"></i>
          Palette
        </button>
        <div style="display:flex;gap:2px;">
          <button id="sidebarThemeBtn" class="btn btn-ghost btn-icon" type="button" title="Toggle Theme (Ctrl+Shift+D)">
            <i data-lucide="${state.theme === 'dark' ? 'sun' : 'moon'}" style="width:14px;height:14px"></i>
          </button>
          <button id="sidebarSettingsBtn" class="btn btn-ghost btn-icon" type="button" title="Settings (Ctrl+,)">
            <i data-lucide="settings" style="width:14px;height:14px"></i>
          </button>
        </div>
      </div>
    </div>
  `;

  hydrateIcons(container);

  container.querySelector('#newEntryBtn').addEventListener('click', handlers.onNewEntry);
  container.querySelector('#sidebarPaletteBtn').addEventListener('click', handlers.onOpenPalette);
  container.querySelector('#sidebarThemeBtn').addEventListener('click', handlers.onToggleTheme);
  container.querySelector('#sidebarSettingsBtn').addEventListener('click', () => handlers.onOpenSettings('general'));

  container.querySelectorAll('[data-nav]').forEach((btn) => {
    btn.addEventListener('click', () => handlers.onSelectNav(btn.dataset.nav));
  });

  container.querySelectorAll('[data-tag]').forEach((btn) => {
    btn.addEventListener('click', () => handlers.onSelectTag(btn.dataset.tag));
  });
}
