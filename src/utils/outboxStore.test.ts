import assert from 'node:assert/strict';
import { describe, test } from 'vitest';
import type { WorkspaceItem } from '../types/workspace.ts';
import { classifyFirestoreSaveError } from './firestoreSync.ts';
import {
  createMemoryOutboxStorage,
  deriveSyncBannerState,
  deriveTopBarSyncStatus,
  flushOutboxBatch,
  makeOutboxKey,
  mergeRemoteWithOutbox,
  type OutboxRecord,
} from './outboxStore.ts';

function makeIdea(id: string, title: string): WorkspaceItem {
  return {
    id,
    type: 'idea',
    title,
    body: '',
    tags: [],
    links: [],
    createdAt: 1_700_000_000_000,
    updatedAt: 1_700_000_000_000,
    archivedAt: null,
    data: {},
  };
}

function makeOutboxUpsert(
  uid: string,
  item: WorkspaceItem,
  revision = 1
): OutboxRecord {
  return {
    key: makeOutboxKey(uid, item.id),
    uid,
    id: item.id,
    kind: 'upsert',
    item,
    queuedAt: 1_700_000_000_000,
    revision,
    lastError: null,
  };
}

describe('outboxStore reliability and honest save confirmation', () => {
  test('(a) newly created idea stays visible after an immediate simulated reload before server confirms', async () => {
    const uid = 'user-123';
    const storage = createMemoryOutboxStorage();
    const newIdea = makeIdea('idea-fast-reload', 'Midnight rooftop scene');

    // Synchronously enqueued into local outbox right when created
    const record = makeOutboxUpsert(uid, newIdea, 1);
    await storage.putMany([record]);

    // Simulate reload <1s later before Firestore snapshot returns the item
    const reloadedOutbox = await storage.loadAll(uid);
    const merged = mergeRemoteWithOutbox({
      remoteItems: [],
      remoteBoardMeta: null,
      outboxRecords: reloadedOutbox,
    });

    assert.equal(merged.items.length, 1);
    assert.equal(merged.items[0].id, 'idea-fast-reload');
    assert.equal(merged.items[0].title, 'Midnight rooftop scene');
    assert.ok(merged.unsyncedItemIds.has('idea-fast-reload'));
    assert.equal(merged.hasPendingChanges, true);

    const status = deriveTopBarSyncStatus({
      isOnline: true,
      startupCheckError: null,
      couldNotSaveItems: [],
      lastWriteErrorReason: null,
      isSaving: true,
      hasUnconfirmedOutbox: true,
    });
    assert.equal(status.label, 'Saving');
  });

  test('(b) permission-denied failure keeps item visible after reload and renders persistent banner', async () => {
    const uid = 'user-123';
    const storage = createMemoryOutboxStorage();
    const deniedIdea = makeIdea('idea-denied', 'Idea rejected by rules');
    const record = makeOutboxUpsert(uid, deniedIdea, 1);
    await storage.putMany([record]);

    const flushResult = await flushOutboxBatch({
      uid,
      records: [record],
      storage,
      classifyError: classifyFirestoreSaveError,
      transport: {
        commitBatchAndItemFallback: async () => ({
          succeededItemIds: [],
          succeededDeleteIds: [],
          boardMetaSucceeded: false,
          permanentItemFailures: [
            {
              item: deniedIdea,
              code: 'permission-denied',
              reason: 'Security rules rejected this write',
              path: `users/${uid}/items/${deniedIdea.id}`,
              failedAt: 1_700_000_005_000,
            },
          ],
          retryableItemFailures: [],
          retryableDeleteFailures: [],
        }),
        waitForServer: async () => {},
      },
    });

    assert.equal(flushResult.confirmedKeys.length, 0);
    assert.equal(flushResult.permanentFailures.length, 1);

    // Simulated reload reads persisted outbox error back from IndexedDB
    const reloadedOutbox = await storage.loadAll(uid);
    assert.equal(reloadedOutbox.length, 1);
    assert.equal(
      reloadedOutbox[0].lastError?.reason,
      'Security rules rejected this write'
    );
    assert.equal(reloadedOutbox[0].lastError?.retryable, false);

    const merged = mergeRemoteWithOutbox({
      remoteItems: [],
      remoteBoardMeta: null,
      outboxRecords: reloadedOutbox,
    });
    assert.equal(merged.items.length, 1);
    assert.equal(merged.items[0].id, 'idea-denied');
    assert.equal(merged.failedRecords.length, 1);
    assert.ok(merged.unsyncedItemIds.has('idea-denied'));

    const couldNotSaveItems = merged.failedRecords.map((rec) => ({
      item: rec.item!,
      reason: rec.lastError!.reason,
    }));

    const banner = deriveSyncBannerState({
      isOnline: true,
      startupCheckError: null,
      couldNotSaveItems,
      lastWriteErrorReason: 'Security rules rejected this write',
      outboxRecords: reloadedOutbox,
      showWaitingBanner: true,
    });
    assert.ok(banner !== null);
    assert.equal(banner.kind, 'error');
    assert.match(banner.message, /Security rules rejected this write/);
    assert.equal(banner.unsavedItems.length, 1);
    assert.equal(banner.unsavedItems[0].id, 'idea-denied');

    const topBar = deriveTopBarSyncStatus({
      isOnline: true,
      startupCheckError: null,
      couldNotSaveItems,
      lastWriteErrorReason: 'Security rules rejected this write',
      isSaving: false,
      hasUnconfirmedOutbox: false,
    });
    assert.equal(
      topBar.label,
      'Not saved: Security rules rejected this write'
    );
  });

  test('(c) outbox entries remain until waitForServer confirms, and superseded edits stay in outbox', async () => {
    const uid = 'user-123';
    const storage = createMemoryOutboxStorage();
    const idea = makeIdea('idea-wait', 'Wait for server');
    const rev1 = makeOutboxUpsert(uid, idea, 1);
    await storage.putMany([rev1]);

    // 1. Offline / server wait rejects -> outbox stays intact
    const offlineAttempt = await flushOutboxBatch({
      uid,
      records: [rev1],
      storage,
      classifyError: classifyFirestoreSaveError,
      transport: {
        commitBatchAndItemFallback: async () => ({
          succeededItemIds: [idea.id],
          succeededDeleteIds: [],
          boardMetaSucceeded: false,
          permanentItemFailures: [],
          retryableItemFailures: [],
          retryableDeleteFailures: [],
        }),
        waitForServer: async () => {
          throw Object.assign(new Error('Offline'), { code: 'unavailable' });
        },
        isOnline: () => true,
      },
    });

    assert.equal(offlineAttempt.confirmedKeys.length, 0);
    assert.equal(offlineAttempt.waitError?.reason, 'Offline');
    assert.equal((await storage.loadAll(uid)).length, 1);

    // 2. While rev 1 is flushing, user edits again -> rev 2 exists -> rev 1 confirmation must NOT remove rev 2
    let latestRevision = 2;
    const staleRevAttempt = await flushOutboxBatch({
      uid,
      records: [rev1],
      storage,
      classifyError: classifyFirestoreSaveError,
      getLatestRevision: () => latestRevision,
      transport: {
        commitBatchAndItemFallback: async () => ({
          succeededItemIds: [idea.id],
          succeededDeleteIds: [],
          boardMetaSucceeded: false,
          permanentItemFailures: [],
          retryableItemFailures: [],
          retryableDeleteFailures: [],
        }),
        waitForServer: async () => {},
        isOnline: () => true,
      },
    });
    assert.equal(staleRevAttempt.confirmedKeys.length, 0);
    assert.equal((await storage.loadAll(uid)).length, 1);

    // 3. Flushing rev 2 when server confirms deletes the outbox entry
    const rev2 = makeOutboxUpsert(uid, { ...idea, title: 'Updated' }, 2);
    await storage.putMany([rev2]);
    latestRevision = 2;
    const confirmedAttempt = await flushOutboxBatch({
      uid,
      records: [rev2],
      storage,
      classifyError: classifyFirestoreSaveError,
      getLatestRevision: () => latestRevision,
      transport: {
        commitBatchAndItemFallback: async () => ({
          succeededItemIds: [idea.id],
          succeededDeleteIds: [],
          boardMetaSucceeded: false,
          permanentItemFailures: [],
          retryableItemFailures: [],
          retryableDeleteFailures: [],
        }),
        waitForServer: async () => {},
        isOnline: () => true,
      },
    });

    assert.deepEqual(confirmedAttempt.confirmedItemIds, [idea.id]);
    assert.equal((await storage.loadAll(uid)).length, 0);
  });

  test('(d) one failing item in a batch does not prevent sibling items from saving and clearing outbox', async () => {
    const uid = 'user-123';
    const storage = createMemoryOutboxStorage();
    const ok1 = makeIdea('idea-ok-1', 'Good idea 1');
    const bad = makeIdea('idea-bad', 'Too large or denied');
    const ok2 = makeIdea('idea-ok-2', 'Good idea 2');

    const records = [
      makeOutboxUpsert(uid, ok1, 1),
      makeOutboxUpsert(uid, bad, 1),
      makeOutboxUpsert(uid, ok2, 1),
    ];
    await storage.putMany(records);

    const res = await flushOutboxBatch({
      uid,
      records,
      storage,
      classifyError: classifyFirestoreSaveError,
      transport: {
        commitBatchAndItemFallback: async () => ({
          succeededItemIds: [ok1.id, ok2.id],
          succeededDeleteIds: [],
          boardMetaSucceeded: false,
          permanentItemFailures: [
            {
              item: bad,
              code: 'permission-denied',
              reason: 'Security rules rejected this write',
              path: `users/${uid}/items/${bad.id}`,
              failedAt: 1_700_000_010_000,
            },
          ],
          retryableItemFailures: [],
          retryableDeleteFailures: [],
        }),
        waitForServer: async () => {},
        isOnline: () => true,
      },
    });

    assert.deepEqual(res.confirmedItemIds, ['idea-ok-1', 'idea-ok-2']);
    assert.equal(res.permanentFailures.length, 1);

    const remaining = await storage.loadAll(uid);
    assert.equal(remaining.length, 1);
    assert.equal(remaining[0].id, 'idea-bad');
    assert.equal(
      remaining[0].lastError?.reason,
      'Security rules rejected this write'
    );
  });
});
