import { escapeHtml, hydrateIcons } from '../markdownRenderer.js';

export function showConfirmDialog(
  backdrop,
  { title = 'Confirm', message = 'Are you sure?', confirmLabel = 'Confirm', danger = false }
) {
  return new Promise((resolve) => {
    backdrop.hidden = false;
    backdrop.innerHTML = `
      <div class="modal-card" role="dialog" aria-modal="true" style="max-width:410px;">
        <div class="modal-header">
          <h2 class="modal-title">${escapeHtml(title)}</h2>
          <button id="dlgCloseBtn" class="btn btn-ghost btn-icon" type="button">
            <i data-lucide="x" style="width:15px;height:15px"></i>
          </button>
        </div>
        <div class="modal-body">
          <p class="muted-text" style="font-size:0.89rem;color:var(--ink);">${escapeHtml(message)}</p>
        </div>
        <div class="modal-footer">
          <button id="dlgCancelBtn" class="btn" type="button">Cancel</button>
          <button id="dlgOkBtn" class="btn ${danger ? 'btn-danger' : 'btn-primary'}" type="button">${escapeHtml(
            confirmLabel
          )}</button>
        </div>
      </div>
    `;
    hydrateIcons(backdrop);

    const finish = (val) => {
      document.removeEventListener('keydown', onKeyDown, true);
      backdrop.hidden = true;
      backdrop.innerHTML = '';
      resolve(val);
    };

    const onKeyDown = (e) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        e.stopPropagation();
        finish(false);
      }
    };
    document.addEventListener('keydown', onKeyDown, true);

    const cancelBtn = backdrop.querySelector('#dlgCancelBtn');
    const okBtn = backdrop.querySelector('#dlgOkBtn');
    backdrop.querySelector('#dlgCloseBtn').addEventListener('click', () => finish(false));
    cancelBtn.addEventListener('click', () => finish(false));
    okBtn.addEventListener('click', () => finish(true));
    backdrop.onclick = (e) => {
      if (e.target === backdrop) finish(false);
    };
    setTimeout(() => (danger ? cancelBtn : okBtn).focus(), 10);
  });
}

export function showPromptDialog(
  backdrop,
  { title = 'Enter Value', label = 'Value', placeholder = '', initialValue = '', allowEmpty = false }
) {
  return new Promise((resolve) => {
    backdrop.hidden = false;
    backdrop.innerHTML = `
      <div class="modal-card" role="dialog" aria-modal="true" style="max-width:430px;">
        <div class="modal-header">
          <h2 class="modal-title">${escapeHtml(title)}</h2>
          <button id="prmCloseBtn" class="btn btn-ghost btn-icon" type="button">
            <i data-lucide="x" style="width:15px;height:15px"></i>
          </button>
        </div>
        <form id="prmForm">
          <div class="modal-body">
            <div class="field" style="margin-bottom:0">
              <label for="prmInput">${escapeHtml(label)}</label>
              <input id="prmInput" class="input" type="text" placeholder="${escapeHtml(
                placeholder
              )}" value="${escapeHtml(initialValue)}" ${allowEmpty ? '' : 'required'} />
            </div>
          </div>
          <div class="modal-footer">
            <button id="prmCancelBtn" class="btn" type="button">Cancel</button>
            <button class="btn btn-primary" type="submit">Apply</button>
          </div>
        </form>
      </div>
    `;
    hydrateIcons(backdrop);

    const input = backdrop.querySelector('#prmInput');
    const finish = (val) => {
      document.removeEventListener('keydown', onKeyDown, true);
      backdrop.hidden = true;
      backdrop.innerHTML = '';
      resolve(val);
    };

    const onKeyDown = (e) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        e.stopPropagation();
        finish(null);
      }
    };
    document.addEventListener('keydown', onKeyDown, true);

    backdrop.querySelector('#prmCloseBtn').addEventListener('click', () => finish(null));
    backdrop.querySelector('#prmCancelBtn').addEventListener('click', () => finish(null));
    backdrop.querySelector('#prmForm').addEventListener('submit', (e) => {
      e.preventDefault();
      const val = input.value.trim();
      finish(allowEmpty ? val : val || null);
    });
    backdrop.onclick = (e) => {
      if (e.target === backdrop) finish(null);
    };
    setTimeout(() => input.focus(), 10);
  });
}

function formatBytes(bytes) {
  if (!bytes || bytes < 1024) return `${bytes || 0} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

export function openSettingsModal(backdrop, state, initialTab = 'general', handlers) {
  let activeTab = initialTab === 'export' ? 'export' : 'general';

  function close() {
    backdrop.hidden = true;
    backdrop.innerHTML = '';
  }

  function render() {
    const { site, backups = [], appVersion } = state.bootstrap;

    const tabs = [
      { id: 'general', label: 'General' },
      { id: 'export', label: 'Backup & Export' },
    ];

    let bodyHtml = '';
    if (activeTab === 'general') {
      bodyHtml = `
        <form id="siteProfileForm">
          <div class="field">
            <label for="cfgTitle">Workspace Name</label>
            <input id="cfgTitle" class="input" type="text" maxlength="80" required value="${escapeHtml(site.title)}" />
          </div>
          <div class="field">
            <label for="cfgSubtitle">Tagline</label>
            <input id="cfgSubtitle" class="input" type="text" maxlength="200" value="${escapeHtml(site.subtitle)}" />
          </div>
          <p id="generalErr" class="form-error" hidden></p>
          <div style="display:flex;align-items:center;justify-content:space-between;gap:12px;">
            <span style="font-family:var(--font-mono);font-size:0.74rem;color:var(--ink-muted);">
              Paper v${escapeHtml(appVersion || '3.0.0')} · Local &amp; Private
            </span>
            <button class="btn btn-primary" type="submit">Save</button>
          </div>
        </form>
      `;
    } else if (activeTab === 'export') {
      bodyHtml = `
        <div class="card-box">
          <div style="display:flex;align-items:center;justify-content:space-between;gap:8px;">
            <div>
              <h4>Local Database Snapshots</h4>
              <p class="muted-text">Automatic local SQLite snapshots keep your notes safe on this machine.</p>
            </div>
            <button id="btnCreateBackupNow" class="btn btn-primary btn-sm" type="button">Snapshot Now</button>
          </div>
          <div class="backup-list">
            ${
              backups.length > 0
                ? backups
                    .slice(0, 6)
                    .map(
                      (b) => `
                  <div class="backup-row">
                    <span>${escapeHtml(b.name)}</span>
                    <span style="color:var(--ink-muted)">${escapeHtml(formatBytes(b.sizeBytes))}</span>
                  </div>`
                    )
                    .join('')
                : '<p class="muted-text" style="padding:8px 0;">No snapshots yet.</p>'
            }
          </div>
        </div>

        <div class="card-box">
          <h4>Export Plain Markdown Folder</h4>
          <p class="muted-text">Writes clean <code>.md</code> files and copied image attachments — zero vendor lock-in.</p>
          <div style="margin-top:10px;">
            <button id="btnExportMd" class="btn btn-sm" type="button">Export Markdown Folder…</button>
          </div>
        </div>

        <div class="card-box">
          <h4>Export / Import JSON Backup</h4>
          <p class="muted-text">Save or restore a complete portable JSON archive of your notes.</p>
          <div style="margin-top:10px;display:flex;gap:8px;flex-wrap:wrap;">
            <button id="btnExportJson" class="btn btn-sm" type="button">Export JSON…</button>
            <button id="btnImportJson" class="btn btn-sm" type="button">Import JSON…</button>
          </div>
        </div>
      `;
    }

    backdrop.hidden = false;
    backdrop.innerHTML = `
      <div class="modal-card modal-lg" role="dialog" aria-modal="true" aria-label="Settings">
        <div class="modal-header">
          <h2 class="modal-title">Settings</h2>
          <button id="settingsCloseBtn" class="btn btn-ghost btn-icon" type="button">
            <i data-lucide="x" style="width:16px;height:16px"></i>
          </button>
        </div>

        <div class="settings-tabs">
          ${tabs
            .map(
              (t) =>
                `<button class="settings-tab ${activeTab === t.id ? 'is-active' : ''}" type="button" data-stab="${
                  t.id
                }">${t.label}</button>`
            )
            .join('')}
        </div>

        <div class="modal-body">${bodyHtml}</div>
      </div>
    `;
    hydrateIcons(backdrop);

    backdrop.querySelector('#settingsCloseBtn').addEventListener('click', close);
    backdrop.onclick = (e) => {
      if (e.target === backdrop) close();
    };
    backdrop.querySelectorAll('[data-stab]').forEach((btn) => {
      btn.addEventListener('click', () => {
        activeTab = btn.dataset.stab;
        render();
      });
    });

    backdrop.querySelector('#siteProfileForm')?.addEventListener('submit', async (e) => {
      e.preventDefault();
      const errEl = backdrop.querySelector('#generalErr');
      errEl.hidden = true;
      try {
        await handlers.onSaveProfile({
          title: backdrop.querySelector('#cfgTitle').value,
          subtitle: backdrop.querySelector('#cfgSubtitle').value,
        });
      } catch (err) {
        errEl.textContent = err.message;
        errEl.hidden = false;
      }
    });

    backdrop.querySelector('#btnCreateBackupNow')?.addEventListener('click', async () => {
      await handlers.onCreateBackup();
      render();
    });

    backdrop.querySelector('#btnExportJson')?.addEventListener('click', handlers.onExportJson);
    backdrop.querySelector('#btnExportMd')?.addEventListener('click', handlers.onExportMarkdown);
    backdrop.querySelector('#btnImportJson')?.addEventListener('click', async () => {
      await handlers.onImportJson();
      render();
    });
  }

  render();
}
