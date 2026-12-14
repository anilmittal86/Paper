'use strict';

const { contextBridge, ipcRenderer } = require('electron');

async function invoke(channel, payload) {
  const response = await ipcRenderer.invoke(channel, payload);
  if (!response || response.ok === false) {
    const err = new Error(response?.error || 'Operation failed.');
    err.statusCode = response?.statusCode || 500;
    throw err;
  }
  return response.data;
}

contextBridge.exposeInMainWorld('paperAPI', {
  bootstrap: () => invoke('app:bootstrap'),

  listEntries: (filter) => invoke('entries:list', filter),
  getEntry: (idOrSlug) => invoke('entries:get', idOrSlug),
  createEntry: (payload) => invoke('entries:create', payload),
  updateEntry: (id, patch, saveRevision = true, forceSnapshot = false) =>
    invoke('entries:update', { id, patch, saveRevision, forceSnapshot }),
  deleteEntryPermanent: (id) => invoke('entries:deletePermanent', id),
  listRevisions: (entryId) => invoke('entries:revisions', entryId),
  restoreRevision: (entryId, revisionId) =>
    invoke('entries:restoreRevision', { entryId, revisionId }),

  updateSiteProfile: (profile) => invoke('site:update', profile),

  pickAndSaveAttachment: () => invoke('attachments:pickAndSave'),
  saveAttachmentBytes: (bytes, filename, mimeType) =>
    invoke('attachments:saveBytes', { bytes, filename, mimeType }),

  createBackup: () => invoke('backup:create'),
  exportJson: () => invoke('export:json'),
  exportMarkdown: () => invoke('export:markdown'),
  importJsonBackup: () => invoke('import:json'),

  openExternal: (url) => invoke('system:openExternal', url),

  onFlushBeforeClose: (callback) => {
    const listener = () => callback();
    ipcRenderer.on('app:flush-before-close', listener);
    return () => ipcRenderer.removeListener('app:flush-before-close', listener);
  },
  notifyFlushComplete: () => ipcRenderer.send('app:flush-complete'),

  onMenuCommand: (callback) => {
    const listener = (_event, command) => callback(command);
    ipcRenderer.on('app:menu-command', listener);
    return () => ipcRenderer.removeListener('app:menu-command', listener);
  },
});
