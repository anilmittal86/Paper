import { renderSidebar } from './views/sidebar.js';
import { renderEntryList, updateEntryListCards } from './views/entryList.js';
import {
  renderWelcomePane,
  renderStudioPane,
  destroyStudioEditor,
} from './views/studio.js';
import { openCommandPalette } from './views/commandPalette.js';
import { openSettingsModal, showConfirmDialog, showPromptDialog } from './views/modals.js';

const api = window.paperAPI;

const els = {
  workspaceShell: document.getElementById('workspaceShell'),
  sidebarPane: document.getElementById('sidebarPane'),
  listPane: document.getElementById('listPane'),
  detailPane: document.getElementById('detailPane'),
  paletteBackdrop: document.getElementById('paletteBackdrop'),
  modalBackdrop: document.getElementById('modalBackdrop'),
  dialogBackdrop: document.getElementById('dialogBackdrop'),
  toast: document.getElementById('toast'),
  hljsLightCss: document.getElementById('hljsLightCss'),
  hljsDarkCss: document.getElementById('hljsDarkCss'),
};

const state = {
  theme: 'light',
  sidebarCollapsed: false,
  focusMode: false,
  bootstrap: null,
  entries: [],
  allCachedEntries: [],
  selectedEntryId: null,
  currentDoc: null,
  revisionsOpen: false,
  revisions: [],
  saving: false,
  filter: {
    navKey: 'all',
    tag: null,
    search: '',
  },
};

let toastTimer = null;
let autosaveTimer = null;

function showToast(msg) {
  clearTimeout(toastTimer);
  els.toast.textContent = msg;
  els.toast.hidden = false;
  toastTimer = setTimeout(() => {
    els.toast.hidden = true;
  }, 2600);
}

function applyTheme(theme) {
  state.theme = theme === 'dark' ? 'dark' : 'light';
  if (state.theme === 'dark') {
    document.documentElement.setAttribute('data-theme', 'dark');
    els.hljsLightCss.disabled = true;
    els.hljsDarkCss.disabled = false;
  } else {
    document.documentElement.removeAttribute('data-theme');
    els.hljsLightCss.disabled = false;
    els.hljsDarkCss.disabled = true;
  }
  localStorage.setItem('paper_theme', state.theme);
}

function initTheme() {
  const saved = localStorage.getItem('paper_theme');
  const prefersDark =
    window.matchMedia && window.matchMedia('(prefers-color-scheme: dark)').matches;
  applyTheme(saved || (prefersDark ? 'dark' : 'light'));
}

function docFromEntry(entry) {
  if (!entry) return null;
  return {
    id: entry.id,
    title: entry.title || '',
    tagsText: (entry.tags || []).join(', '),
    content: entry.content || '',
    pinned: Boolean(entry.pinned),
    revisionCount: entry.revisionCount || 0,
    updatedAt: entry.updatedAt || null,
    dirty: false,
  };
}

function buildQueryFromFilter() {
  const f = state.filter;
  const query = {
    search: f.search,
    sort: 'updated',
    tag: f.tag,
    status: 'active',
  };

  if (f.tag) return query;
  if (f.navKey === 'pinned') query.pinnedOnly = true;
  return query;
}

async function fetchEntries({ preserveSearchFocus = false } = {}) {
  const res = await api.listEntries(buildQueryFromFilter());
  state.entries = res.entries;
  state.bootstrap.counts = res.counts;
  state.bootstrap.tags = res.tags;

  if (!state.filter.search && !state.filter.tag && state.filter.navKey === 'all') {
    state.allCachedEntries = res.entries;
  }

  if (state.selectedEntryId) {
    const match = state.entries.find((e) => e.id === state.selectedEntryId);
    if (match) {
      if (!state.currentDoc || state.currentDoc.id !== match.id) {
        const full = await api.getEntry(match.id).catch(() => match);
        state.currentDoc = docFromEntry(full);
      }
    } else if (!state.currentDoc?.dirty) {
      if (state.entries.length > 0 && !preserveSearchFocus) {
        state.selectedEntryId = state.entries[0].id;
        const full = await api.getEntry(state.selectedEntryId).catch(() => state.entries[0]);
        state.currentDoc = docFromEntry(full);
      } else {
        state.selectedEntryId = null;
        state.currentDoc = null;
      }
    }
  } else if (!state.currentDoc && state.entries.length > 0 && !preserveSearchFocus) {
    state.selectedEntryId = state.entries[0].id;
    const full = await api.getEntry(state.selectedEntryId).catch(() => state.entries[0]);
    state.currentDoc = docFromEntry(full);
  }

  if (preserveSearchFocus) {
    renderSidebar(els.sidebarPane, state, sidebarHandlers);
    updateEntryListCards(els.listPane, state, listHandlers);
  } else {
    renderWorkspace();
  }
}

function renderDetail() {
  if (state.currentDoc) {
    renderStudioPane(els.detailPane, state, state.currentDoc, studioHandlers);
    return;
  }
  renderWelcomePane(els.detailPane, state, {
    onToggleSidebar: toggleSidebar,
    onOpenPalette: handleOpenPalette,
    onNewEntry: startNewEntry,
  });
}

function renderWorkspace() {
  els.workspaceShell.classList.toggle('sidebar-collapsed', state.sidebarCollapsed);
  els.workspaceShell.classList.toggle('focus-mode', state.focusMode);

  renderSidebar(els.sidebarPane, state, sidebarHandlers);
  renderEntryList(els.listPane, state, listHandlers);
  renderDetail();
}

function toggleSidebar() {
  if (state.focusMode) {
    state.focusMode = false;
    state.sidebarCollapsed = false;
  } else {
    state.sidebarCollapsed = !state.sidebarCollapsed;
  }
  renderWorkspace();
}

function toggleFocusMode() {
  state.focusMode = !state.focusMode;
  renderWorkspace();
}

async function flushCurrentDocIfDirty({ commitRevision = false } = {}) {
  clearTimeout(autosaveTimer);
  if (state.currentDoc && state.currentDoc.dirty) {
    await saveCurrentDoc({ commitRevision, silent: true });
  }
}

async function selectEntry(id) {
  if (state.selectedEntryId === id && state.currentDoc?.id === id) return;
  await flushCurrentDocIfDirty({ commitRevision: true });

  state.revisionsOpen = false;
  state.revisions = [];
  state.selectedEntryId = id;
  const full = await api.getEntry(id);
  state.currentDoc = docFromEntry(full);
  renderWorkspace();
}

async function startNewEntry() {
  await flushCurrentDocIfDirty({ commitRevision: true });
  state.revisionsOpen = false;
  state.revisions = [];
  state.selectedEntryId = null;
  state.currentDoc = {
    id: null,
    title: '',
    tagsText: state.filter.tag || '',
    content: '',
    pinned: false,
    revisionCount: 0,
    updatedAt: null,
    dirty: false,
  };
  renderWorkspace();
}

function scheduleAutosave() {
  clearTimeout(autosaveTimer);
  if (!state.currentDoc) return;
  autosaveTimer = setTimeout(() => {
    if (state.currentDoc && state.currentDoc.dirty && !state.saving) {
      saveCurrentDoc({ commitRevision: false, silent: true }).catch(() => {});
    }
  }, 900);
}

async function saveCurrentDoc({ commitRevision = true, silent = false } = {}) {
  const doc = state.currentDoc;
  if (!doc || state.saving) return false;

  if (!doc.title.trim() && !doc.content.trim()) {
    if (!silent) showToast('Write something before saving.');
    return false;
  }

  state.saving = true;
  const payload = {
    type: 'note',
    pinned: doc.pinned,
    title: doc.title.trim(),
    content: doc.content,
    tags: doc.tagsText,
  };

  try {
    let savedEntry;
    const wasNew = !doc.id;
    if (doc.id) {
      const res = await api.updateEntry(doc.id, payload, commitRevision);
      savedEntry = res.entry;
      state.bootstrap.counts = res.counts;
      state.bootstrap.tags = res.tags;
    } else {
      const res = await api.createEntry(payload);
      savedEntry = res.entry;
      doc.id = savedEntry.id;
      state.selectedEntryId = savedEntry.id;
      state.bootstrap.counts = res.counts;
      state.bootstrap.tags = res.tags;
    }

    doc.dirty = false;
    doc.updatedAt = savedEntry.updatedAt;
    doc.revisionCount = savedEntry.revisionCount || 0;
    state.saving = false;

    const listRes = await api.listEntries(buildQueryFromFilter());
    state.entries = listRes.entries;
    if (!state.filter.search && !state.filter.tag && state.filter.navKey === 'all') {
      state.allCachedEntries = listRes.entries;
    }

    renderSidebar(els.sidebarPane, state, sidebarHandlers);
    updateEntryListCards(els.listPane, state, listHandlers);

    const saveInd = els.detailPane.querySelector('#studioSaveIndicator');
    if (saveInd) saveInd.textContent = 'Saved';
    const histBtn = els.detailPane.querySelector('#studioHistoryBtn');
    if (histBtn) histBtn.lastChild.textContent = ` ${doc.revisionCount}`;

    if (wasNew && !silent) {
      renderDetail();
    }

    if (!silent) {
      showToast(commitRevision ? 'Saved snapshot' : 'Saved');
    }
    return true;
  } catch (err) {
    state.saving = false;
    if (!silent) showToast(err.message);
    return false;
  }
}

function openSettings(tab = 'general') {
  openSettingsModal(els.modalBackdrop, state, tab, {
    onSaveProfile: async (profile) => {
      state.bootstrap.site = await api.updateSiteProfile(profile);
      renderSidebar(els.sidebarPane, state, sidebarHandlers);
      showToast('Settings saved');
    },
    onCreateBackup: async () => {
      const res = await api.createBackup();
      state.bootstrap.backups = res.backups;
      showToast('Local snapshot created');
    },
    onExportJson: async () => {
      const res = await api.exportJson();
      if (!res.canceled) showToast(`Exported ${res.count} notes to JSON`);
    },
    onExportMarkdown: async () => {
      const res = await api.exportMarkdown();
      if (!res.canceled) showToast(`Exported ${res.count} Markdown files`);
    },
    onImportJson: async () => {
      const res = await api.importJsonBackup();
      if (!res.canceled) {
        await fetchEntries();
        showToast(`Imported ${res.added} notes (${res.skipped} skipped)`);
      }
    },
  });
}

function handleOpenPalette() {
  openCommandPalette(els.paletteBackdrop, state, {
    onNewEntry: startNewEntry,
    onToggleTheme: () => {
      applyTheme(state.theme === 'dark' ? 'light' : 'dark');
      renderSidebar(els.sidebarPane, state, sidebarHandlers);
    },
    onToggleSidebar: toggleSidebar,
    onCreateBackup: async () => {
      const res = await api.createBackup();
      state.bootstrap.backups = res.backups;
      showToast('Local snapshot created');
    },
    onOpenSettings: openSettings,
    onSelectEntry: selectEntry,
  });
}

const sidebarHandlers = {
  onNewEntry: startNewEntry,
  onSelectNav: async (navKey) => {
    await flushCurrentDocIfDirty({ commitRevision: false });
    state.filter.navKey = navKey;
    state.filter.tag = null;
    await fetchEntries();
  },
  onSelectTag: async (tag) => {
    await flushCurrentDocIfDirty({ commitRevision: false });
    state.filter.tag = state.filter.tag === tag ? null : tag;
    await fetchEntries();
  },
  onOpenSettings: openSettings,
  onOpenPalette: handleOpenPalette,
  onToggleTheme: () => {
    applyTheme(state.theme === 'dark' ? 'light' : 'dark');
    renderSidebar(els.sidebarPane, state, sidebarHandlers);
  },
};

const listHandlers = {
  onToggleSidebar: toggleSidebar,
  onSearchChange: async (q) => {
    state.filter.search = q;
    await fetchEntries({ preserveSearchFocus: true });
  },
  onClearFilters: async () => {
    state.filter.search = '';
    state.filter.tag = null;
    state.filter.navKey = 'all';
    await fetchEntries();
  },
  onNewEntry: startNewEntry,
  onSelectEntry: selectEntry,
};

const studioHandlers = {
  onToggleFocus: toggleFocusMode,
  onTitleChange: (val) => {
    if (!state.currentDoc) return;
    state.currentDoc.title = val;
    state.currentDoc.dirty = true;
    scheduleAutosave();
  },
  onTagsChange: (val) => {
    if (!state.currentDoc) return;
    state.currentDoc.tagsText = val;
    state.currentDoc.dirty = true;
    scheduleAutosave();
  },
  onContentChange: (md) => {
    if (!state.currentDoc) return;
    state.currentDoc.content = md;
    state.currentDoc.dirty = true;
    scheduleAutosave();
  },
  onSaveNow: () => saveCurrentDoc({ commitRevision: true, silent: false }),
  onTogglePin: async () => {
    if (!state.currentDoc) return;
    state.currentDoc.pinned = !state.currentDoc.pinned;
    state.currentDoc.dirty = true;
    await saveCurrentDoc({ commitRevision: false, silent: true });
    renderDetail();
  },
  onToggleRevisions: async () => {
    if (!state.currentDoc?.id) return;
    state.revisionsOpen = !state.revisionsOpen;
    if (state.revisionsOpen) {
      state.revisions = await api.listRevisions(state.currentDoc.id);
    }
    renderDetail();
  },
  onCloseRevisions: () => {
    state.revisionsOpen = false;
    renderDetail();
  },
  onRestoreRevision: async (revisionId) => {
    if (!state.currentDoc?.id) return;
    const ok = await showConfirmDialog(els.dialogBackdrop, {
      title: 'Restore Previous Version?',
      message: 'The current version will be saved in history before restoring this snapshot.',
      confirmLabel: 'Restore',
    });
    if (!ok) return;
    const res = await api.restoreRevision(state.currentDoc.id, revisionId);
    state.currentDoc = docFromEntry(res.entry);
    state.revisions = await api.listRevisions(res.entry.id);
    await fetchEntries();
    showToast('Revision restored');
  },
  onDelete: async () => {
    if (!state.currentDoc?.id) return;
    const label = state.currentDoc.title ? `"${state.currentDoc.title}"` : 'this note';
    const ok = await showConfirmDialog(els.dialogBackdrop, {
      title: 'Delete Note?',
      message: `Delete ${label}? This cannot be undone.`,
      confirmLabel: 'Delete',
      danger: true,
    });
    if (!ok) return;
    await api.deleteEntryPermanent(state.currentDoc.id);
    destroyStudioEditor();
    state.selectedEntryId = null;
    state.currentDoc = null;
    state.revisionsOpen = false;
    await fetchEntries();
    showToast('Note deleted');
  },
  onPromptLink: (initialValue = '') =>
    showPromptDialog(els.dialogBackdrop, {
      title: 'Link URL',
      label: 'Enter URL (leave blank to remove link)',
      placeholder: 'https://...',
      initialValue,
      allowEmpty: true,
    }),
  onPickImage: async () => {
    try {
      const res = await api.pickAndSaveAttachment();
      if (res.canceled) return null;
      showToast('Image added');
      return res.attachment;
    } catch (err) {
      showToast(err.message);
      return null;
    }
  },
  onPasteImageBytes: async (bytes, filename, mimeType) => {
    try {
      const att = await api.saveAttachmentBytes(bytes, filename, mimeType);
      showToast('Image added');
      return att;
    } catch (err) {
      showToast(err.message);
      return null;
    }
  },
  onOpenExternal: (url) => api.openExternal(url),
};

window.addEventListener('keydown', (e) => {
  const mod = e.ctrlKey || e.metaKey;
  const key = e.key.toLowerCase();

  if (mod && key === 'k') {
    e.preventDefault();
    handleOpenPalette();
  } else if (mod && key === 'n') {
    e.preventDefault();
    startNewEntry();
  } else if (mod && key === 's' && state.currentDoc) {
    e.preventDefault();
    saveCurrentDoc({ commitRevision: true, silent: false });
  } else if (mod && key === 'f') {
    e.preventDefault();
    if (state.focusMode) {
      state.focusMode = false;
      renderWorkspace();
    }
    els.listPane.querySelector('#vaultSearchInput')?.focus();
  } else if (mod && key === '\\') {
    e.preventDefault();
    toggleSidebar();
  } else if (mod && e.shiftKey && key === 'd') {
    e.preventDefault();
    applyTheme(state.theme === 'dark' ? 'light' : 'dark');
    renderSidebar(els.sidebarPane, state, sidebarHandlers);
  } else if (mod && key === ',') {
    e.preventDefault();
    openSettings('general');
  } else if (e.key === 'Escape') {
    if (!els.dialogBackdrop.hidden) return;
    if (!els.paletteBackdrop.hidden) {
      els.paletteBackdrop.hidden = true;
      els.paletteBackdrop.innerHTML = '';
    } else if (!els.modalBackdrop.hidden) {
      els.modalBackdrop.hidden = true;
      els.modalBackdrop.innerHTML = '';
    } else if (state.focusMode) {
      state.focusMode = false;
      renderWorkspace();
    }
  }
});

api.onMenuCommand((cmd) => {
  if (cmd === 'new-entry') startNewEntry();
  else if (cmd === 'command-palette') handleOpenPalette();
  else if (cmd === 'toggle-sidebar') toggleSidebar();
  else if (cmd === 'toggle-theme') {
    applyTheme(state.theme === 'dark' ? 'light' : 'dark');
    renderSidebar(els.sidebarPane, state, sidebarHandlers);
  } else if (cmd === 'open-settings') openSettings('general');
});

async function boot() {
  initTheme();
  state.bootstrap = await api.bootstrap();
  await fetchEntries();
}

boot().catch((err) => {
  document.body.innerHTML = `<div style="padding:40px;font-family:sans-serif">Failed to start Paper: ${err.message}</div>`;
});
