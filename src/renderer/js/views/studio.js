import {
  Editor,
  StarterKit,
  Placeholder,
  Image,
  TaskList,
  TaskItem,
  Typography,
  Markdown,
} from '../../vendor/vendor.mjs';
import { escapeHtml, hydrateIcons, wordStats } from '../markdownRenderer.js';

let activeEditor = null;

const MAX_CLIENT_IMAGE_BYTES = 15 * 1024 * 1024;

export function destroyStudioEditor() {
  if (activeEditor) {
    activeEditor.destroy();
    activeEditor = null;
  }
}

export function getActiveEditorMarkdown() {
  if (!activeEditor) return '';
  return activeEditor.getMarkdown();
}

export function normalizeSafeLinkUrl(rawUrl) {
  const trimmed = String(rawUrl || '').trim();
  if (!trimmed) return '';
  const stripped = trimmed.replace(/[\u0000-\u0020]+/g, '');
  if (/^(#|\/(?!\/))/.test(stripped)) return trimmed;
  if (/^[a-zA-Z][a-zA-Z0-9+.-]*:/.test(stripped)) {
    try {
      const parsed = new URL(trimmed);
      if (parsed.protocol === 'http:' || parsed.protocol === 'https:' || parsed.protocol === 'mailto:') {
        return parsed.toString();
      }
    } catch {
      return null;
    }
    return null;
  }
  try {
    return new URL(`https://${trimmed}`).toString();
  } catch {
    return null;
  }
}

export function syncStudioRevisionsDrawer(container, state, handlers) {
  if (!container) return;
  const drawer = container.querySelector('#studioRevisionsDrawer');
  if (!drawer) return;

  drawer.hidden = !state.revisionsOpen;
  const histBtn = container.querySelector('#studioHistoryBtn');
  if (histBtn) {
    histBtn.classList.toggle('is-active', Boolean(state.revisionsOpen));
  }

  if (!state.revisionsOpen) {
    drawer.innerHTML = '';
    return;
  }

  drawer.innerHTML = `
    <div class="revisions-header">
      <strong style="font-size:0.86rem;">Revision History</strong>
      <button id="closeRevisionsBtn" class="btn btn-ghost btn-icon" type="button">
        <i data-lucide="x" style="width:14px;height:14px"></i>
      </button>
    </div>
    <div class="revisions-list">
      ${
        state.revisions.length > 0
          ? state.revisions
              .map(
                (rev) => `
            <div class="revision-item">
              <div class="revision-item-date">${escapeHtml(formatFullDate(rev.savedAt))}</div>
              <div style="font-size:0.82rem;font-weight:600;margin-bottom:4px;">${escapeHtml(
                rev.title || 'Untitled'
              )}</div>
              <div style="font-size:0.76rem;color:var(--ink-secondary);margin-bottom:8px;max-height:52px;overflow:hidden;">
                ${escapeHtml(rev.content.slice(0, 140))}
              </div>
              <button class="btn btn-sm" type="button" data-restore-rev="${rev.id}">
                Restore This Version
              </button>
            </div>`
              )
              .join('')
          : '<p style="font-size:0.81rem;color:var(--ink-muted);padding:12px;">No saved revisions yet. Press Ctrl+S or click Save to record a snapshot.</p>'
      }
    </div>
  `;
  hydrateIcons(drawer);
  drawer.querySelector('#closeRevisionsBtn')?.addEventListener('click', handlers.onCloseRevisions);
  drawer.querySelectorAll('[data-restore-rev]').forEach((btn) => {
    btn.addEventListener('click', () => handlers.onRestoreRevision(Number(btn.dataset.restoreRev)));
  });
}

export function syncStudioFocusButton(container, focusMode) {
  const focusBtn = container?.querySelector('#studioFocusBtn');
  if (!focusBtn) return;
  focusBtn.classList.toggle('is-active', Boolean(focusMode));
  focusBtn.innerHTML = `
    <i data-lucide="${focusMode ? 'minimize-2' : 'maximize-2'}" style="width:14px;height:14px"></i>
    <span class="studio-focus-label">${focusMode ? 'Exit Focus' : 'Focus'}</span>
  `;
  hydrateIcons(focusBtn);
}

export function syncStudioHeader(container, state, doc) {
  if (!container || !doc) return;
  const isPersisted = Boolean(doc.id);

  const pinBtn = container.querySelector('#studioPinBtn');
  if (pinBtn) {
    pinBtn.classList.toggle('is-active', Boolean(doc.pinned));
    const pinLabel = pinBtn.querySelector('.studio-pin-label');
    if (pinLabel) pinLabel.textContent = doc.pinned ? 'Pinned' : 'Pin';
  }

  const saveInd = container.querySelector('#studioSaveIndicator');
  if (saveInd) {
    saveInd.textContent = doc.dirty ? 'Unsaved...' : isPersisted ? 'Saved' : 'Draft';
  }

  const histBtn = container.querySelector('#studioHistoryBtn');
  if (histBtn) {
    histBtn.hidden = !isPersisted;
    histBtn.classList.toggle('is-active', Boolean(state.revisionsOpen));
    const countEl = histBtn.querySelector('#studioHistoryCount');
    if (countEl) countEl.textContent = String(doc.revisionCount || 0);
  }

  const delBtn = container.querySelector('#studioDeleteBtn');
  if (delBtn) {
    delBtn.hidden = !isPersisted;
  }
}

function formatFullDate(iso) {
  if (!iso) return 'New draft';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '';
  return d.toLocaleString(undefined, {
    year: 'numeric',
    month: 'short',
    day: 'numeric',
    hour: 'numeric',
    minute: '2-digit',
  });
}

export function renderWelcomePane(container, state, handlers) {
  destroyStudioEditor();
  const { counts = {} } = state.bootstrap;

  container.innerHTML = `
    <div class="detail-topbar">
      <div class="detail-topbar-left">
        ${
          state.focusMode || state.sidebarCollapsed
            ? `<button id="welcomeSidebarBtn" class="btn btn-ghost btn-sm" type="button">
                 <i data-lucide="panel-left" style="width:14px;height:14px"></i>
                 Show Navigation
               </button>`
            : ''
        }
      </div>
      <div class="detail-topbar-right">
        <button id="welcomePaletteBtn" class="btn btn-ghost btn-sm" type="button">
          <i data-lucide="command" style="width:13px;height:13px"></i>
          <kbd>Ctrl+K</kbd>
        </button>
      </div>
    </div>

    <div class="detail-scroll">
      <div class="welcome-panel">
        <img src="./assets/logo.svg" alt="" width="52" height="52" style="border-radius:12px;" />
        <h2>Paper</h2>
        <p>
          Minimalist Writing App. Your data is local and private.
        </p>

        <button id="welcomeNewBtn" class="btn btn-primary" type="button">
          <i data-lucide="plus" style="width:15px;height:15px"></i>
          New Note
        </button>

        <div class="shortcut-grid">
          <div class="shortcut-row"><span>New Note</span><kbd>Ctrl+N</kbd></div>
          <div class="shortcut-row"><span>Command Palette</span><kbd>Ctrl+K</kbd></div>
          <div class="shortcut-row"><span>Search Notes</span><kbd>Ctrl+F</kbd></div>
          <div class="shortcut-row"><span>Save Snapshot</span><kbd>Ctrl+S</kbd></div>
          <div class="shortcut-row"><span>Toggle Sidebar</span><kbd>Ctrl+\\</kbd></div>
          <div class="shortcut-row"><span>Light / Dark Paper</span><kbd>Ctrl+Shift+D</kbd></div>
        </div>

        <p style="margin-top:24px;font-family:var(--font-mono);font-size:0.75rem;color:var(--ink-muted);">
          ${counts.allActive || 0} ${counts.allActive === 1 ? 'Note' : 'Notes'} · Local &amp; Private
        </p>
      </div>
    </div>
  `;

  hydrateIcons(container);
  container.querySelector('#welcomeSidebarBtn')?.addEventListener('click', handlers.onToggleSidebar);
  container.querySelector('#welcomePaletteBtn')?.addEventListener('click', handlers.onOpenPalette);
  container.querySelector('#welcomeNewBtn')?.addEventListener('click', handlers.onNewEntry);
}

export function renderStudioPane(container, state, doc, handlers) {
  destroyStudioEditor();

  const isPersisted = Boolean(doc.id);

  container.innerHTML = `
    <div class="detail-topbar">
      <div class="detail-topbar-left">
        <button id="studioFocusBtn" class="btn btn-ghost btn-sm ${state.focusMode ? 'is-active' : ''}" type="button" title="Focus Mode">
          <i data-lucide="${state.focusMode ? 'minimize-2' : 'maximize-2'}" style="width:14px;height:14px"></i>
          <span class="studio-focus-label">${state.focusMode ? 'Exit Focus' : 'Focus'}</span>
        </button>

        <button id="studioPinBtn" class="btn btn-ghost btn-sm ${doc.pinned ? 'is-active' : ''}" type="button" title="Pin entry">
          <i data-lucide="pin" style="width:13px;height:13px"></i>
          <span class="studio-pin-label">${doc.pinned ? 'Pinned' : 'Pin'}</span>
        </button>
      </div>

      <div class="detail-topbar-right">
        <span id="studioSaveIndicator" class="studio-save-state">${
          doc.dirty ? 'Unsaved' : isPersisted ? 'Saved' : 'Draft'
        }</span>

        <button id="studioSaveBtn" class="btn btn-primary btn-sm" type="button" title="Save snapshot (Ctrl+S)">
          <i data-lucide="check" style="width:13px;height:13px"></i>
          Save
        </button>

        <button id="studioHistoryBtn" class="btn btn-ghost btn-sm ${state.revisionsOpen ? 'is-active' : ''}" type="button" title="Revision History" ${isPersisted ? '' : 'hidden'}>
          <i data-lucide="history" style="width:13px;height:13px"></i>
          <span id="studioHistoryCount">${doc.revisionCount || 0}</span>
        </button>
        <button id="studioDeleteBtn" class="btn btn-ghost btn-icon btn-danger" type="button" title="Delete Entry" ${isPersisted ? '' : 'hidden'}>
          <i data-lucide="trash-2" style="width:14px;height:14px"></i>
        </button>
      </div>
    </div>

    <div class="studio-format-bar" id="studioFormatBar">
      <div class="editor-tools-group">
        <button class="tool-btn" type="button" data-fmt="bold" title="Bold (Ctrl+B)"><b>B</b></button>
        <button class="tool-btn" type="button" data-fmt="italic" title="Italic (Ctrl+I)"><i>I</i></button>
        <button class="tool-btn" type="button" data-fmt="h1" title="Heading 1">H1</button>
        <button class="tool-btn" type="button" data-fmt="h2" title="Heading 2">H2</button>
        <button class="tool-btn" type="button" data-fmt="blockquote" title="Quote">“”</button>
        <button class="tool-btn" type="button" data-fmt="bulletList" title="Bullet List">• List</button>
        <button class="tool-btn" type="button" data-fmt="orderedList" title="Numbered List">1. List</button>
        <button class="tool-btn" type="button" data-fmt="taskList" title="Checklist">[ ]</button>
        <button class="tool-btn" type="button" data-fmt="codeBlock" title="Code Block">&lt;/&gt;</button>
        <button class="tool-btn" type="button" data-fmt="hr" title="Divider">—</button>
        <button class="tool-btn" type="button" data-fmt="link" title="Link">Link</button>
        <button class="tool-btn" type="button" data-fmt="image" title="Insert Image">
          <i data-lucide="image" style="width:13px;height:13px"></i> Image
        </button>
      </div>
      <span id="studioStats" style="font-family:var(--font-mono);font-size:0.72rem;color:var(--ink-muted);"></span>
    </div>

    <div style="display:flex;flex:1;min-height:0;overflow:hidden;">
      <div class="detail-scroll" id="studioPaperScroll">
        <div class="studio-paper">
          <div class="studio-meta-line">
            <span>${escapeHtml(formatFullDate(doc.updatedAt))}</span>
          </div>

          <input
            id="studioTitleInput"
            class="studio-title-input"
            type="text"
            maxlength="180"
            placeholder="Title (optional)..."
            value="${escapeHtml(doc.title || '')}"
          />

          <input
            id="studioTagsInput"
            class="studio-tags-input"
            type="text"
            placeholder="#tags, separated by commas (optional)..."
            value="${escapeHtml(doc.tagsText || '')}"
          />

          <div id="studioEditorMount" class="studio-editor-mount prose"></div>
        </div>
      </div>
      <aside id="studioRevisionsDrawer" class="revisions-drawer" ${state.revisionsOpen ? '' : 'hidden'}></aside>
    </div>
  `;

  hydrateIcons(container);
  syncStudioRevisionsDrawer(container, state, handlers);

  const titleEl = container.querySelector('#studioTitleInput');
  const tagsEl = container.querySelector('#studioTagsInput');
  const statsEl = container.querySelector('#studioStats');
  const saveIndicator = container.querySelector('#studioSaveIndicator');
  const formatBar = container.querySelector('#studioFormatBar');
  const mountEl = container.querySelector('#studioEditorMount');

  function updateStats(mdText) {
    const s = wordStats(mdText);
    statsEl.textContent = `${s.words} ${s.words === 1 ? 'word' : 'words'} · ${s.minutes} min read`;
  }

  function syncActiveFormatButtons() {
    if (!activeEditor) return;
    formatBar.querySelectorAll('[data-fmt]').forEach((btn) => {
      const cmd = btn.dataset.fmt;
      let active = false;
      if (cmd === 'bold') active = activeEditor.isActive('bold');
      else if (cmd === 'italic') active = activeEditor.isActive('italic');
      else if (cmd === 'h1') active = activeEditor.isActive('heading', { level: 1 });
      else if (cmd === 'h2') active = activeEditor.isActive('heading', { level: 2 });
      else if (cmd === 'blockquote') active = activeEditor.isActive('blockquote');
      else if (cmd === 'bulletList') active = activeEditor.isActive('bulletList');
      else if (cmd === 'orderedList') active = activeEditor.isActive('orderedList');
      else if (cmd === 'taskList') active = activeEditor.isActive('taskList');
      else if (cmd === 'codeBlock') active = activeEditor.isActive('codeBlock');
      else if (cmd === 'link') active = activeEditor.isActive('link');
      btn.classList.toggle('is-active', active);
    });
  }

  activeEditor = new Editor({
    element: mountEl,
    extensions: [
      StarterKit.configure({
        heading: { levels: [1, 2, 3, 4] },
        link: {
          openOnClick: false,
          autolink: true,
          protocols: ['http', 'https', 'mailto'],
          HTMLAttributes: {
            rel: 'noopener noreferrer',
          },
          isAllowedUri: (url, ctx) => {
            if (typeof ctx?.defaultValidate === 'function' && !ctx.defaultValidate(url)) {
              return false;
            }
            const stripped = String(url || '').replace(/[\u0000-\u0020]+/g, '');
            return /^(https?:|mailto:|#|\/(?!\/))/i.test(stripped);
          },
        },
      }),
      Placeholder.configure({
        placeholder: 'Start writing... (Markdown shortcuts like # Heading, > Quote, - List work live)',
      }),
      Image.configure({
        allowBase64: false,
      }),
      TaskList,
      TaskItem.configure({
        nested: true,
      }),
      Typography,
      Markdown,
    ],
    content: doc.content || '',
    contentType: 'markdown',
    onUpdate: ({ editor }) => {
      const md = editor.getMarkdown();
      updateStats(md);
      saveIndicator.textContent = 'Unsaved...';
      handlers.onContentChange(md);
      syncActiveFormatButtons();
    },
    onSelectionUpdate: () => {
      syncActiveFormatButtons();
    },
    editorProps: {
      attributes: {
        class: 'tiptap-surface',
      },
      handleClick: (_view, _pos, event) => {
        const linkEl = event.target?.closest?.('a');
        if (linkEl && (event.ctrlKey || event.metaKey)) {
          const href = linkEl.getAttribute('href');
          if (href) {
            event.preventDefault();
            handlers.onOpenExternal(href);
            return true;
          }
        }
        return false;
      },
      handlePaste: (_view, event) => {
        const items = Array.from(event.clipboardData?.items || []);
        const imgItem = items.find((i) => i.type.startsWith('image/'));
        if (!imgItem) return false;
        event.preventDefault();
        const file = imgItem.getAsFile();
        if (!file) return true;
        if (file.size > MAX_CLIENT_IMAGE_BYTES) {
          handlers.onInvalidLink?.('Image exceeds 15 MB limit.');
          return true;
        }
        const targetEditor = activeEditor;
        file
          .arrayBuffer()
          .then(async (arr) => {
            const att = await handlers.onPasteImageBytes(
              new Uint8Array(arr),
              file.name || 'pasted-image.png',
              file.type
            );
            if (att?.url && activeEditor === targetEditor && !targetEditor.isDestroyed) {
              targetEditor.chain().focus().setImage({ src: att.url, alt: att.filename }).run();
            }
          })
          .catch((err) => {
            handlers.onInvalidLink?.(err?.message || 'Failed to insert pasted image.');
          });
        return true;
      },
      handleDrop: (_view, event) => {
        const files = Array.from(event.dataTransfer?.files || []).filter((f) =>
          f.type.startsWith('image/')
        );
        if (!files.length) return false;
        event.preventDefault();
        const targetEditor = activeEditor;
        (async () => {
          for (const file of files) {
            if (file.size > MAX_CLIENT_IMAGE_BYTES) {
              handlers.onInvalidLink?.(`"${file.name}" exceeds 15 MB limit.`);
              continue;
            }
            try {
              const att = await handlers.onPasteImageBytes(
                new Uint8Array(await file.arrayBuffer()),
                file.name,
                file.type
              );
              if (att?.url && activeEditor === targetEditor && !targetEditor.isDestroyed) {
                targetEditor.chain().focus().setImage({ src: att.url, alt: att.filename }).run();
              }
            } catch (err) {
              handlers.onInvalidLink?.(err?.message || 'Failed to insert dropped image.');
            }
          }
        })();
        return true;
      },
    },
  });

  updateStats(doc.content || '');
  syncActiveFormatButtons();

  // Wire top controls
  container.querySelector('#studioFocusBtn').addEventListener('click', handlers.onToggleFocus);
  container.querySelector('#studioPinBtn').addEventListener('click', handlers.onTogglePin);
  container.querySelector('#studioSaveBtn').addEventListener('click', () => handlers.onSaveNow());
  container.querySelector('#studioHistoryBtn')?.addEventListener('click', handlers.onToggleRevisions);
  container.querySelector('#studioDeleteBtn')?.addEventListener('click', handlers.onDelete);

  titleEl.addEventListener('input', () => {
    saveIndicator.textContent = 'Unsaved...';
    handlers.onTitleChange(titleEl.value);
  });

  titleEl.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') {
      e.preventDefault();
      activeEditor?.commands.focus('start');
    }
  });

  tagsEl.addEventListener('input', () => {
    saveIndicator.textContent = 'Unsaved...';
    handlers.onTagsChange(tagsEl.value);
  });

  // Formatting bar actions
  formatBar.addEventListener('click', async (e) => {
    const btn = e.target.closest('[data-fmt]');
    if (!btn || !activeEditor) return;
    const fmt = btn.dataset.fmt;

    if (fmt === 'bold') activeEditor.chain().focus().toggleBold().run();
    else if (fmt === 'italic') activeEditor.chain().focus().toggleItalic().run();
    else if (fmt === 'h1') activeEditor.chain().focus().toggleHeading({ level: 1 }).run();
    else if (fmt === 'h2') activeEditor.chain().focus().toggleHeading({ level: 2 }).run();
    else if (fmt === 'blockquote') activeEditor.chain().focus().toggleBlockquote().run();
    else if (fmt === 'bulletList') activeEditor.chain().focus().toggleBulletList().run();
    else if (fmt === 'orderedList') activeEditor.chain().focus().toggleOrderedList().run();
    else if (fmt === 'taskList') activeEditor.chain().focus().toggleTaskList().run();
    else if (fmt === 'codeBlock') activeEditor.chain().focus().toggleCodeBlock().run();
    else if (fmt === 'hr') activeEditor.chain().focus().setHorizontalRule().run();
    else if (fmt === 'link') {
      const currentHref = activeEditor.getAttributes('link')?.href || '';
      const url = await handlers.onPromptLink(currentHref);
      if (url === null) return;
      if (url === '') {
        activeEditor.chain().focus().unsetLink().run();
      } else {
        const safeUrl = normalizeSafeLinkUrl(url);
        if (!safeUrl) {
          handlers.onInvalidLink?.('Blocked unsafe URL protocol. Use http://, https://, or mailto:.');
          return;
        }
        activeEditor.chain().focus().setLink({ href: safeUrl }).run();
      }
    } else if (fmt === 'image') {
      const att = await handlers.onPickImage();
      if (att?.url) {
        activeEditor.chain().focus().setImage({ src: att.url, alt: att.filename }).run();
      }
    }
    syncActiveFormatButtons();
  });

  if (!isPersisted) {
    setTimeout(() => titleEl.focus(), 10);
  }
}
