import { renderSidebar } from './views/sidebar.js';
import { renderEntryList, updateEntryListCards } from './views/entryList.js';
import {
  renderWelcomePane,
  renderStudioPane,
  syncStudioFocusButton,
  syncStudioHeader,
  syncStudioRevisionsDrawer,
  destroyStudioEditor,
} from './views/studio.js';
import { markDocDirty, createSaveCoordinator } from './docState.mjs';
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
  filter: {
    navKey: 'all',
    tag: null,
    search: '',
  },
};

let toastTimer = null;
let autosaveTimer = null;
let listRequestSeq = 0;
let selectRequestSeq = 0;
let mountedDetailDoc = undefined;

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
  } else {
    document.documentElement.removeAttribute('data-theme');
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
    editVersion: 0,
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
    limit: 5000,
  };

  if (f.tag) return query;
  if (f.navKey === 'pinned') query.pinnedOnly = true;
  return query;
}

function upsertCachedEntry(entry) {
  if (!entry || entry.status !== 'active') return;
  const idx = state.allCachedEntries.findIndex((e) => e.id === entry.id);
  if (idx >= 0) {
    state.allCachedEntries[idx] = { ...state.allCachedEntries[idx], ...entry };
  } else {
    state.allCachedEntries.unshift(entry);
  }
}

async function fetchEntries({ preserveSearchFocus = false, forceDetail = false } = {}) {
  const reqSeq = ++listRequestSeq;
  const res = await api.listEntries(buildQueryFromFilter());
  if (reqSeq !== listRequestSeq) return;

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
        if (reqSeq !== listRequestSeq) return;
        state.currentDoc = docFromEntry(full);
      }
    } else if (!preserveSearchFocus && !state.currentDoc?.dirty) {
      if (state.entries.length > 0) {
        state.selectedEntryId = state.entries[0].id;
        const full = await api.getEntry(state.selectedEntryId).catch(() => state.entries[0]);
        if (reqSeq !== listRequestSeq) return;
        state.currentDoc = docFromEntry(full);
      } else {
        state.selectedEntryId = null;
        state.currentDoc = null;
      }
    }
  } else if (!state.currentDoc && state.entries.length > 0 && !preserveSearchFocus) {
    state.selectedEntryId = state.entries[0].id;
    const full = await api.getEntry(state.selectedEntryId).catch(() => state.entries[0]);
    if (reqSeq !== listRequestSeq) return;
    state.currentDoc = docFromEntry(full);
  }

  if (preserveSearchFocus) {
    renderSidebar(els.sidebarPane, state, sidebarHandlers);
    updateEntryListCards(els.listPane, state, listHandlers);
  } else {
    renderWorkspace({ forceDetail });
  }
}

function renderDetail({ force = false } = {}) {
  if (!force && mountedDetailDoc === state.currentDoc) {
    if (state.currentDoc) {
      syncStudioFocusButton(els.detailPane, state.focusMode);
      syncStudioHeader(els.detailPane, state, state.currentDoc);
      return;
    }
  }
  mountedDetailDoc = state.currentDoc;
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

function applyShellLayoutClasses() {
  els.workspaceShell.classList.toggle('sidebar-collapsed', state.sidebarCollapsed);
  els.workspaceShell.classList.toggle('focus-mode', state.focusMode);
}

function renderWorkspace({ forceDetail = false } = {}) {
  applyShellLayoutClasses();
  renderSidebar(els.sidebarPane, state, sidebarHandlers);
  renderEntryList(els.listPane, state, listHandlers);
  renderDetail({ force: forceDetail });
}

function toggleSidebar() {
  if (state.focusMode) {
    state.focusMode = false;
    state.sidebarCollapsed = false;
  } else {
    state.sidebarCollapsed = !state.sidebarCollapsed;
  }
  applyShellLayoutClasses();
  if (state.currentDoc) {
    syncStudioFocusButton(els.detailPane, state.focusMode);
  } else {
    renderDetail({ force: true });
  }
}

function toggleFocusMode() {
  state.focusMode = !state.focusMode;
  applyShellLayoutClasses();
  if (state.currentDoc) {
    syncStudioFocusButton(els.detailPane, state.focusMode);
  } else {
    renderDetail({ force: true });
  }
}

async function flushCurrentDocIfDirty({ commitRevision = true } = {}) {
  clearTimeout(autosaveTimer);
  await saveCoordinator.flush(() => state.currentDoc, { commitRevision });
}

async function selectEntry(id) {
  if (state.selectedEntryId === id && state.currentDoc?.id === id) return;
  const reqSeq = ++selectRequestSeq;
  try {
    await flushCurrentDocIfDirty({ commitRevision: true });
    if (reqSeq !== selectRequestSeq) return;

    state.revisionsOpen = false;
    state.revisions = [];
    state.selectedEntryId = id;
    const full = await api.getEntry(id);
    if (reqSeq !== selectRequestSeq) return;
    state.currentDoc = docFromEntry(full);
    renderWorkspace({ forceDetail: true });
  } catch (err) {
    if (reqSeq === selectRequestSeq) {
      showToast(err?.message || 'Failed to open note.');
    }
  }
}

async function startNewEntry() {
  const reqSeq = ++selectRequestSeq;
  try {
    await flushCurrentDocIfDirty({ commitRevision: true });
    if (reqSeq !== selectRequestSeq) return;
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
      editVersion: 0,
      dirty: false,
    };
    renderWorkspace({ forceDetail: true });
  } catch (err) {
    showToast(err?.message || 'Failed to create draft.');
  }
}

function scheduleAutosave() {
  clearTimeout(autosaveTimer);
  const doc = state.currentDoc;
  if (!doc) return;
  autosaveTimer = setTimeout(() => {
    if (state.currentDoc === doc && doc.dirty) {
      saveCoordinator
        .save(doc, { commitRevision: false, forceSnapshot: false, silent: true, waitIfBusy: true })
        .catch(() => {});
    }
  }, 900);
}

const saveCoordinator = createSaveCoordinator({
  isActiveDoc: (doc) => state.currentDoc === doc,
  performSave: async (doc, { commitRevision, forceSnapshot }) => {
    const payload = {
      type: 'note',
      pinned: doc.pinned,
      title: String(doc.title || '').trim(),
      content: String(doc.content || ''),
      tags: doc.tagsText,
    };

    if (doc.id) {
      const res = await api.updateEntry(doc.id, payload, commitRevision, forceSnapshot);
      state.bootstrap.counts = res.counts;
      state.bootstrap.tags = res.tags;
      return { entry: res.entry, snapshotCreated: Boolean(res.snapshotCreated) };
    }

    const res = await api.createEntry(payload);
    if (state.currentDoc === doc) {
      state.selectedEntryId = res.entry.id;
    }
    state.bootstrap.counts = res.counts;
    state.bootstrap.tags = res.tags;
    return { entry: res.entry, snapshotCreated: false };
  },
  onAfterSave: async (doc, { savedEntry }) => {
    upsertCachedEntry(savedEntry);
    const reqSeq = ++listRequestSeq;
    const listRes = await api.listEntries(buildQueryFromFilter());
    if (reqSeq !== listRequestSeq) return;
    state.entries = listRes.entries;
    if (!state.filter.search && !state.filter.tag && state.filter.navKey === 'all') {
      state.allCachedEntries = listRes.entries;
    }
    renderSidebar(els.sidebarPane, state, sidebarHandlers);
    updateEntryListCards(els.listPane, state, listHandlers);
  },
  onUiUpdate: (doc, { wasNew, forceSnapshot, snapshotCreated, commitRevision, silent }) => {
    syncStudioHeader(els.detailPane, state, doc);
    if (!silent) {
      if (wasNew) {
        showToast('Saved');
      } else if (forceSnapshot) {
        showToast(snapshotCreated ? 'Saved snapshot' : 'Already up to date');
      } else {
        showToast(commitRevision ? 'Saved snapshot' : 'Saved');
      }
    }
  },
  onRescheduleSave: () => {
    scheduleAutosave();
  },
  onError: (err, silent) => {
    if (!silent) showToast(err?.message || 'Save failed.');
  },
});

async function saveCurrentDoc({ commitRevision = true, forceSnapshot = false, silent = false } = {}) {
  return saveCoordinator.save(state.currentDoc, {
    commitRevision,
    forceSnapshot,
    silent,
    waitIfBusy: true,
  });
}

function openSettings(tab = 'general') {
  openSettingsModal(els.modalBackdrop, state, tab, {
    onSaveProfile: async (profile) => {
      state.bootstrap.site = await api.updateSiteProfile(profile);
      renderSidebar(els.sidebarPane, state, sidebarHandlers);
      showToast('Settings saved');
    },
    onCreateBackup: async () => {
      try {
        const res = await api.createBackup();
        state.bootstrap.backups = res.backups;
        showToast('Local snapshot created');
      } catch (err) {
        showToast(err?.message || 'Backup failed.');
      }
    },
    onExportJson: async () => {
      try {
        const res = await api.exportJson();
        if (!res.canceled) showToast(`Exported ${res.count} notes to JSON`);
      } catch (err) {
        showToast(err?.message || 'JSON export failed.');
      }
    },
    onExportMarkdown: async () => {
      try {
        const res = await api.exportMarkdown();
        if (!res.canceled) showToast(`Exported ${res.count} Markdown files`);
      } catch (err) {
        showToast(err?.message || 'Markdown export failed.');
      }
    },
    onImportJson: async () => {
      try {
        const res = await api.importJsonBackup();
        if (!res.canceled) {
          await fetchEntries({ forceDetail: true });
          showToast(`Imported ${res.added} notes (${res.skipped} skipped)`);
        }
      } catch (err) {
        showToast(err?.message || 'Import failed.');
      }
    },
  });
}

async function handleOpenPalette() {
  try {
    const res = await api.listEntries({ status: 'active', limit: 5000 });
    state.allCachedEntries = res.entries;
  } catch {
    // Keep existing cache if refresh fails
  }
  openCommandPalette(els.paletteBackdrop, state, {
    onNewEntry: startNewEntry,
    onToggleTheme: () => {
      applyTheme(state.theme === 'dark' ? 'light' : 'dark');
      renderSidebar(els.sidebarPane, state, sidebarHandlers);
    },
    onToggleSidebar: toggleSidebar,
    onCreateBackup: async () => {
      try {
        const res = await api.createBackup();
        state.bootstrap.backups = res.backups;
        showToast('Local snapshot created');
      } catch (err) {
        showToast(err?.message || 'Backup failed.');
      }
    },
    onOpenSettings: openSettings,
    onSelectEntry: selectEntry,
  });
}

const sidebarHandlers = {
  onNewEntry: startNewEntry,
  onSelectNav: async (navKey) => {
    await flushCurrentDocIfDirty({ commitRevision: true });
    state.filter.navKey = navKey;
    state.filter.tag = null;
    await fetchEntries();
  },
  onSelectTag: async (tag) => {
    await flushCurrentDocIfDirty({ commitRevision: true });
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
    markDocDirty(state.currentDoc);
    scheduleAutosave();
  },
  onTagsChange: (val) => {
    if (!state.currentDoc) return;
    state.currentDoc.tagsText = val;
    markDocDirty(state.currentDoc);
    scheduleAutosave();
  },
  onContentChange: (md) => {
    if (!state.currentDoc) return;
    state.currentDoc.content = md;
    markDocDirty(state.currentDoc);
    scheduleAutosave();
  },
  onSaveNow: () => saveCurrentDoc({ commitRevision: true, forceSnapshot: true, silent: false }),
  onTogglePin: async () => {
    if (!state.currentDoc) return;
    state.currentDoc.pinned = !state.currentDoc.pinned;
    markDocDirty(state.currentDoc);
    syncStudioHeader(els.detailPane, state, state.currentDoc);
    await saveCurrentDoc({ commitRevision: false, forceSnapshot: false, silent: true });
    syncStudioHeader(els.detailPane, state, state.currentDoc);
  },
  onToggleRevisions: async () => {
    if (!state.currentDoc?.id) return;
    const nextOpen = !state.revisionsOpen;
    if (nextOpen) {
      try {
        state.revisions = await api.listRevisions(state.currentDoc.id);
      } catch (err) {
        showToast(err?.message || 'Failed to load revisions.');
        return;
      }
    }
    state.revisionsOpen = nextOpen;
    syncStudioRevisionsDrawer(els.detailPane, state, studioHandlers);
  },
  onCloseRevisions: () => {
    state.revisionsOpen = false;
    syncStudioRevisionsDrawer(els.detailPane, state, studioHandlers);
  },
  onRestoreRevision: async (revisionId) => {
    if (!state.currentDoc?.id) return;
    const ok = await showConfirmDialog(els.dialogBackdrop, {
      title: 'Restore Previous Version?',
      message: 'The current version will be saved in history before restoring this snapshot.',
      confirmLabel: 'Restore',
    });
    if (!ok) return;
    try {
      const res = await api.restoreRevision(state.currentDoc.id, revisionId);
      state.currentDoc = docFromEntry(res.entry);
      state.revisions = await api.listRevisions(res.entry.id);
      upsertCachedEntry(res.entry);
      await fetchEntries({ forceDetail: true });
      showToast('Revision restored');
    } catch (err) {
      showToast(err?.message || 'Failed to restore revision.');
    }
  },
  onDelete: async () => {
    if (!state.currentDoc?.id) return;
    const deletedId = state.currentDoc.id;
    const label = state.currentDoc.title ? `"${state.currentDoc.title}"` : 'this note';
    const ok = await showConfirmDialog(els.dialogBackdrop, {
      title: 'Delete Note?',
      message: `Delete ${label}? This cannot be undone.`,
      confirmLabel: 'Delete',
      danger: true,
    });
    if (!ok) return;
    try {
      clearTimeout(autosaveTimer);
      await api.deleteEntryPermanent(deletedId);
      destroyStudioEditor();
      mountedDetailDoc = undefined;
      state.allCachedEntries = state.allCachedEntries.filter((e) => e.id !== deletedId);
      state.selectedEntryId = null;
      state.currentDoc = null;
      state.revisionsOpen = false;
      await fetchEntries({ forceDetail: true });
      showToast('Note deleted');
    } catch (err) {
      showToast(err?.message || 'Failed to delete note.');
    }
  },
  onPromptLink: (initialValue = '') =>
    showPromptDialog(els.dialogBackdrop, {
      title: 'Link URL',
      label: 'Enter URL (leave blank to remove link)',
      placeholder: 'https://...',
      initialValue,
      allowEmpty: true,
    }),
  onInvalidLink: (message) => showToast(message),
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
  onOpenExternal: async (url) => {
    try {
      await api.openExternal(url);
    } catch (err) {
      showToast(err?.message || 'Unable to open link.');
    }
  },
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
    saveCurrentDoc({ commitRevision: true, forceSnapshot: true, silent: false });
  } else if (mod && key === 'f') {
    e.preventDefault();
    if (state.focusMode) {
      state.focusMode = false;
      applyShellLayoutClasses();
      syncStudioFocusButton(els.detailPane, state.focusMode);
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
      applyShellLayoutClasses();
      syncStudioFocusButton(els.detailPane, state.focusMode);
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

api.onFlushBeforeClose(async () => {
  try {
    await flushCurrentDocIfDirty({ commitRevision: true });
  } finally {
    api.notifyFlushComplete();
  }
});

async function boot() {
  initTheme();
  state.bootstrap = await api.bootstrap();
  await fetchEntries({ forceDetail: true });
}

boot().catch((err) => {
  const wrap = document.createElement('div');
  wrap.style.cssText = 'padding:40px;font-family:sans-serif';
  wrap.textContent = `Failed to start Paper: ${err?.message || 'Unknown error'}`;
  document.body.replaceChildren(wrap);
});
