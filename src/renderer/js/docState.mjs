export function markDocDirty(doc) {
  if (!doc) return;
  doc.editVersion = (doc.editVersion || 0) + 1;
  doc.dirty = true;
}

export function createSaveCoordinator({
  performSave,
  isActiveDoc,
  onAfterSave,
  onUiUpdate,
  onRescheduleSave,
  onError,
}) {
  let inFlightPromise = null;

  async function executeSave(
    doc,
    { commitRevision = true, forceSnapshot = false, silent = false } = {}
  ) {
    if (!doc) return false;
    const hasBody = Boolean(String(doc.title || '').trim() || String(doc.content || '').trim());
    if (!hasBody) {
      if (!doc.id) {
        doc.dirty = false;
      }
      if (!silent && onError) {
        onError(new Error('Write something before saving.'), silent);
      }
      return false;
    }

    const versionAtStart = doc.editVersion || 0;
    const wasNew = !doc.id;
    const result = await performSave(doc, { commitRevision, forceSnapshot, silent, wasNew });
    const savedEntry = result?.entry || result;
    if (!savedEntry) return false;

    const snapshotCreated = Boolean(result?.snapshotCreated);

    if (!doc.id && savedEntry.id) {
      doc.id = savedEntry.id;
    }
    doc.updatedAt = savedEntry.updatedAt;
    doc.revisionCount = savedEntry.revisionCount || 0;

    const stillClean = (doc.editVersion || 0) === versionAtStart;
    doc.dirty = !stillClean;

    if (onAfterSave) {
      await onAfterSave(doc, {
        wasNew,
        stillClean,
        savedEntry,
        commitRevision,
        forceSnapshot,
        snapshotCreated,
        silent,
      });
    }
    if (onUiUpdate && isActiveDoc(doc)) {
      onUiUpdate(doc, {
        wasNew,
        stillClean,
        savedEntry,
        commitRevision,
        forceSnapshot,
        snapshotCreated,
        silent,
      });
    }
    if (!stillClean && isActiveDoc(doc) && onRescheduleSave) {
      onRescheduleSave(doc);
    }
    return true;
  }

  async function save(
    doc,
    { commitRevision = true, forceSnapshot = false, silent = false, waitIfBusy = true } = {}
  ) {
    if (!doc) return false;

    if (inFlightPromise) {
      if (!waitIfBusy) return false;
      try {
        await inFlightPromise;
      } catch {
        // Ignore prior failure and continue with current state
      }
      if (!isActiveDoc(doc)) return false;
      if (!doc.dirty && !commitRevision && !forceSnapshot) return true;
    }

    const promise = executeSave(doc, { commitRevision, forceSnapshot, silent });
    inFlightPromise = promise;
    try {
      return await promise;
    } catch (err) {
      if (onError) onError(err, silent);
      return false;
    } finally {
      if (inFlightPromise === promise) {
        inFlightPromise = null;
      }
    }
  }

  async function flush(getDoc, { commitRevision = true } = {}) {
    let attempts = 0;
    while (attempts < 5) {
      attempts += 1;
      if (inFlightPromise) {
        try {
          await inFlightPromise;
        } catch {
          return false;
        }
      }
      const doc = getDoc();
      if (!doc || !doc.dirty) return true;
      if (!doc.id && !String(doc.title || '').trim() && !String(doc.content || '').trim()) {
        doc.dirty = false;
        return true;
      }
      const saved = await save(doc, {
        commitRevision,
        forceSnapshot: false,
        silent: true,
        waitIfBusy: false,
      });
      if (!saved) return false;
      if (!doc.dirty) return true;
    }
    return true;
  }

  return {
    save,
    flush,
    isSaving: () => Boolean(inFlightPromise),
  };
}
