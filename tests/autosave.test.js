'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const { pathToFileURL } = require('node:url');

async function loadDocState() {
  return import(pathToFileURL(path.resolve(__dirname, '../src/renderer/js/docState.mjs')).href);
}

test('createSaveCoordinator preserves dirty state when edits arrive mid-save, reschedules, and flushes before switch', async () => {
  const { markDocDirty, createSaveCoordinator } = await loadDocState();

  const currentRef = {
    doc: {
      id: null,
      title: 'Initial Title',
      content: 'First paragraph',
      tagsText: '',
      pinned: false,
      editVersion: 0,
      dirty: false,
      revisionCount: 0,
      updatedAt: null,
    },
  };

  let releaseFirstSave;
  const savedPayloads = [];
  let saveCalls = 0;
  let rescheduledCount = 0;

  const coordinator = createSaveCoordinator({
    isActiveDoc: (doc) => currentRef.doc === doc,
    onRescheduleSave: () => {
      rescheduledCount += 1;
    },
    performSave: async (doc, { forceSnapshot }) => {
      saveCalls += 1;
      savedPayloads.push({ title: doc.title, content: doc.content, forceSnapshot });
      if (saveCalls === 1) {
        await new Promise((resolve) => {
          releaseFirstSave = resolve;
        });
      }
      return {
        entry: {
          id: doc.id || 'entry-1',
          updatedAt: '2026-12-14T10:00:00.000Z',
          revisionCount: forceSnapshot ? 1 : 0,
        },
        snapshotCreated: forceSnapshot,
      };
    },
  });

  markDocDirty(currentRef.doc);
  const firstSavePromise = coordinator.save(currentRef.doc, {
    commitRevision: false,
    forceSnapshot: false,
    silent: true,
    waitIfBusy: false,
  });

  // Simulate typing mid-flight before IPC finishes
  currentRef.doc.content = 'First paragraph + edited while saving';
  markDocDirty(currentRef.doc);

  // User immediately switches note / closes window -> flush awaits first save then saves newer edit
  const flushPromise = coordinator.flush(() => currentRef.doc, { commitRevision: true });

  releaseFirstSave();
  await firstSavePromise;
  assert.equal(currentRef.doc.dirty, true);
  assert.equal(rescheduledCount, 1);

  const flushed = await flushPromise;
  assert.equal(flushed, true);
  assert.equal(currentRef.doc.id, 'entry-1');
  assert.equal(currentRef.doc.dirty, false);
  assert.equal(savedPayloads.length, 2);
  assert.equal(savedPayloads[1].content, 'First paragraph + edited while saving');
});

test('createSaveCoordinator flush clears empty new drafts cleanly without blocking switch', async () => {
  const { markDocDirty, createSaveCoordinator } = await loadDocState();
  let calls = 0;
  const doc = { id: null, title: '   ', content: '', dirty: false, editVersion: 0 };
  markDocDirty(doc);

  const coordinator = createSaveCoordinator({
    isActiveDoc: () => true,
    performSave: async () => {
      calls += 1;
      return { id: 'x', updatedAt: 'now', revisionCount: 0 };
    },
  });

  const flushed = await coordinator.flush(() => doc, { commitRevision: true });
  assert.equal(flushed, true);
  assert.equal(calls, 0);
  assert.equal(doc.dirty, false);
});
