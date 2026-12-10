import assert from 'node:assert/strict';
import { describe, test } from 'vitest';
import type { ItemVersion, WorkspaceItem } from '../types/workspace.ts';
import {
  classifyFirestoreSaveError,
  createOnlyVersionsWithAdapter,
  estimateSerializedByteSize,
  executeChunkedWritesWithFallback,
  formatCloudStorageErrorReason,
  ITEM_MAX_SERIALIZED_BYTES,
  selectCreateOnlyVersions,
} from './firestoreSync.ts';

function makeSampleItem(id: string, body = 'hello'): WorkspaceItem {
  return {
    id,
    type: 'note',
    title: `Item ${id}`,
    body,
    tags: [],
    links: [],
    createdAt: 1_700_000_000_000,
    updatedAt: 1_700_000_000_000,
    archivedAt: null,
    data: { kind: 'note' },
  };
}

function makeSampleVersion(
  id: string,
  itemId: string,
  summary = 'Snapshot'
): ItemVersion {
  return {
    id,
    itemId,
    timestamp: 1_700_000_000_000,
    summary,
    kind: 'manual',
    snapshot: makeSampleItem(itemId),
  };
}

describe('firestoreSync reliability and create-only versions', () => {
  test('create-only version writes skip existing version IDs and never update', async () => {
    const vExisting = makeSampleVersion('ver-1', 'note-1', 'Existing snapshot');
    const vNewA = makeSampleVersion('ver-2', 'note-1', 'New snapshot A');
    const vNewDup = makeSampleVersion('ver-2', 'note-1', 'Duplicate in same batch');
    const vNewB = makeSampleVersion('ver-3', 'note-2', 'New snapshot B');

    const pureFiltered = selectCreateOnlyVersions(
      [vExisting, vNewA, vNewDup, vNewB],
      new Set(['note-1:ver-1'])
    );
    assert.deepEqual(
      pureFiltered.map((v) => `${v.itemId}:${v.id}`),
      ['note-1:ver-2', 'note-2:ver-3']
    );

    const writtenBatches: ItemVersion[][] = [];
    const existingSet = new Set(['note-1:ver-1']);
    const result = await createOnlyVersionsWithAdapter(
      [vExisting, vNewA, vNewDup, vNewB],
      {
        exists: async (itemId, versionId) =>
          existingSet.has(`${itemId}:${versionId}`),
        createBatch: async (batch) => {
          writtenBatches.push(batch);
        },
      }
    );

    assert.equal(result.skippedExisting.length, 1);
    assert.equal(result.skippedExisting[0].id, 'ver-1');
    assert.equal(result.created.length, 2);
    assert.deepEqual(
      result.created.map((v) => v.id),
      ['ver-2', 'ver-3']
    );
    assert.equal(writtenBatches.length, 1);
    assert.equal(writtenBatches[0].length, 2);
  });

  test('serialized size estimate detects items larger than 900 KB limit', () => {
    const smallItem = makeSampleItem('small-1', 'Short note');
    assert.ok(estimateSerializedByteSize(smallItem) < ITEM_MAX_SERIALIZED_BYTES);

    const hugeBody = 'a'.repeat(910_000);
    const largeItem = makeSampleItem('large-1', hugeBody);
    assert.ok(estimateSerializedByteSize(largeItem) > ITEM_MAX_SERIALIZED_BYTES);
  });

  test('batch write failure falls back to per-item writes and isolates bad items', async () => {
    type TestOp = { id: string; outcome: 'ok' | 'rules' | 'oversized' | 'offline' };
    const ops: TestOp[] = [
      { id: 'item-ok-1', outcome: 'ok' },
      { id: 'item-bad-rules', outcome: 'rules' },
      { id: 'item-bad-size', outcome: 'oversized' },
      { id: 'item-offline', outcome: 'offline' },
      { id: 'item-ok-2', outcome: 'ok' },
    ];

    let recordedWrites = 0;
    const outcome = await executeChunkedWritesWithFallback(ops, {
      commitBatch: async () => {
        throw Object.assign(new Error('Simulated batch failure'), {
          code: 'invalid-argument',
        });
      },
      commitSingle: async (op) => {
        if (op.outcome === 'rules') {
          throw Object.assign(new Error('Missing or insufficient permissions'), {
            code: 'permission-denied',
          });
        }
        if (op.outcome === 'oversized') {
          throw Object.assign(
            new Error('Property body exceeds the maximum allowed size of 1,048,576 bytes'),
            { code: 'invalid-argument' }
          );
        }
        if (op.outcome === 'offline') {
          throw Object.assign(new Error('The client is offline'), {
            code: 'unavailable',
          });
        }
      },
      onRecordedWrites: (count) => {
        recordedWrites += count;
      },
    });

    assert.deepEqual(
      outcome.succeededOps.map((o) => o.id),
      ['item-ok-1', 'item-ok-2']
    );
    assert.equal(recordedWrites, 2);

    assert.equal(outcome.permanentFailures.length, 2);
    assert.equal(outcome.permanentFailures[0].op.id, 'item-bad-rules');
    assert.equal(
      outcome.permanentFailures[0].reason,
      'Security rules rejected this write'
    );
    assert.equal(outcome.permanentFailures[1].op.id, 'item-bad-size');
    assert.equal(
      outcome.permanentFailures[1].reason,
      'Too large to save. Split it into smaller items.'
    );

    assert.equal(outcome.retryableFailures.length, 1);
    assert.equal(outcome.retryableFailures[0].op.id, 'item-offline');
  });

  test('error classifiers distinguish retryable vs permanent failures with plain text', () => {
    const denied = classifyFirestoreSaveError({
      code: 'permission-denied',
      message: 'Missing or insufficient permissions',
    });
    assert.equal(denied.retryable, false);
    assert.equal(
      formatCloudStorageErrorReason({ code: 'permission-denied' }),
      'Security rules rejected this write'
    );

    const notFound = classifyFirestoreSaveError({
      code: 'not-found',
      message: 'Database does not exist',
    });
    assert.equal(notFound.retryable, false);
    assert.equal(
      formatCloudStorageErrorReason({ code: 'not-found' }),
      'Database not found'
    );

    const offline = classifyFirestoreSaveError({
      code: 'unavailable',
      message: 'Failed to get document because the client is offline.',
    });
    assert.equal(offline.retryable, true);
    assert.equal(
      formatCloudStorageErrorReason({ code: 'unavailable' }),
      'Offline'
    );

    const unauth = classifyFirestoreSaveError({
      code: 'unauthenticated',
      message: 'User is unauthenticated',
    });
    assert.equal(unauth.retryable, true);
    assert.equal(
      formatCloudStorageErrorReason({ code: 'unauthenticated' }),
      'Not signed in'
    );
  });
});
