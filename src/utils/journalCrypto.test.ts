import assert from 'node:assert/strict';
import { describe, test } from 'vitest';
import {
  buildEncryptedJournalBackup,
  decryptBackupEntriesWithPassphrase,
  decryptBytesWithKey,
  decryptJournalEntry,
  encryptBytesWithKey,
  encryptJournalEntry,
  formatJournalPlainTextExport,
  isEncryptedJournalEntry,
  JOURNAL_E2EE_PBKDF2_ITERATIONS,
  normalizeRecoveryCodeInput,
  rewrapJournalPassphrase,
  setupJournalEncryptionEnvelope,
  unlockJournalWithPassphrase,
  unlockJournalWithRecoveryCode,
  validateEncryptedJournalBackup,
} from './journalCrypto.ts';
import { createBlankDreamEntry } from './journalHelpers.ts';

async function runTests() {
  // 1. Setup envelope produces 600k+ iterations, 24+ char recovery code, and non-extractable runtime key
  const { metadata, recoveryCode, dataKey } = await setupJournalEncryptionEnvelope(
    'correct horse battery staple'
  );
  assert.equal(metadata.version, 1);
  assert.equal(metadata.enabled, true);
  assert.ok(metadata.kdfIterations >= JOURNAL_E2EE_PBKDF2_ITERATIONS);
  assert.ok(JOURNAL_E2EE_PBKDF2_ITERATIONS >= 600_000);
  assert.ok(normalizeRecoveryCodeInput(recoveryCode).length >= 24);
  assert.equal(dataKey.extractable, false);

  // Never stores passphrase or recovery code in metadata
  const serializedMeta = JSON.stringify(metadata);
  assert.equal(serializedMeta.includes('correct horse battery staple'), false);
  assert.equal(serializedMeta.includes(recoveryCode), false);
  assert.equal(serializedMeta.includes(normalizeRecoveryCodeInput(recoveryCode)), false);

  // 2. Wrong passphrase and wrong recovery code fail before touching any entry
  assert.equal(await unlockJournalWithPassphrase('wrong-passphrase-123', metadata), null);
  assert.equal(await unlockJournalWithRecoveryCode('AAAA-BBBB-CCCC-DDDD-EEEE-FFFF', metadata), null);

  // 3. Correct passphrase and recovery code (with or without hyphens/case) unlock non-extractable keys
  const unlockedPass = await unlockJournalWithPassphrase(
    'correct horse battery staple',
    metadata
  );
  assert.ok(unlockedPass);
  assert.equal(unlockedPass.extractable, false);

  const unlockedRec = await unlockJournalWithRecoveryCode(
    recoveryCode.toLowerCase().replaceAll('-', ''),
    metadata
  );
  assert.ok(unlockedRec);
  assert.equal(unlockedRec.extractable, false);

  // 4. Encrypt & decrypt journal entry scrubs plaintext and leaves only id, type, and createdAt readable
  const dream = createBlankDreamEntry({
    id: 'journal-e2ee-test-1',
    date: '2026-12-08',
    time: '07:15',
    title: 'Glass Harbor',
    body: 'Quiet waves beside a stone tower.',
    tags: ['water', 'calm'],
  });
  dream.links = ['note-abc'];
  dream.data.people = ['Elena'];
  dream.data.places = ['Harbor'];
  dream.data.emotions = [{ id: 'emo-1', name: 'Awe', strength: 4 }];
  dream.data.dreamType = 'lucid';
  dream.data.wakingLifeNote = 'Read maritime essays yesterday';
  dream.data.sketches = ['file://sketch-123'];

  const cipherEntry = await encryptJournalEntry(dream, unlockedPass);
  assert.equal(isEncryptedJournalEntry(cipherEntry), true);
  assert.equal(cipherEntry.id, 'journal-e2ee-test-1');
  assert.equal(cipherEntry.type, 'journal_entry');
  assert.equal(cipherEntry.createdAt, dream.createdAt);
  assert.equal(cipherEntry.title, '');
  assert.equal(cipherEntry.body, '');
  assert.deepEqual(cipherEntry.tags, []);
  assert.deepEqual(cipherEntry.links, []);

  const cipherJson = JSON.stringify(cipherEntry);
  for (const secretText of [
    'Glass Harbor',
    'Quiet waves',
    'Elena',
    'Harbor',
    'maritime',
    'sketch-123',
    'note-abc',
    '2026-12-08',
  ]) {
    assert.equal(cipherJson.includes(secretText), false);
  }

  // Decrypt via recovery key verifies both wrappers unwrap the exact same DEK
  const decrypted = await decryptJournalEntry(cipherEntry, unlockedRec);
  assert.equal(decrypted.title, 'Glass Harbor');
  assert.equal(decrypted.body, 'Quiet waves beside a stone tower.');
  assert.deepEqual(decrypted.tags, ['water', 'calm']);
  assert.deepEqual(decrypted.links, ['note-abc']);
  assert.deepEqual(decrypted.data.people, ['Elena']);
  assert.deepEqual(decrypted.data.places, ['Harbor']);
  assert.equal(decrypted.data.dreamType, 'lucid');
  assert.deepEqual(decrypted.data.sketches, ['file://sketch-123']);

  // Decrypting with a foreign key fails
  const otherEnvelope = await setupJournalEncryptionEnvelope('another-strong-passphrase');
  await assert.rejects(() => decryptJournalEntry(cipherEntry, otherEnvelope.dataKey));

  // 5. Binary encryption round-trip (used for sketches)
  const sampleBytes = new Uint8Array([10, 20, 30, 40, 255, 0, 128]);
  const encBytes = await encryptBytesWithKey(sampleBytes, unlockedPass);
  const decBytes = await decryptBytesWithKey(
    encBytes.ivBase64,
    encBytes.ciphertextBase64,
    unlockedRec
  );
  assert.deepEqual(Array.from(decBytes), Array.from(sampleBytes));

  // 6. Change passphrase re-wraps only the passphrase copy; old fails, new & recovery work on existing entry
  const rewrappedMeta = await rewrapJournalPassphrase({
    currentSecret: 'correct horse battery staple',
    secretType: 'passphrase',
    newPassphrase: 'new stronger passphrase 99',
    metadata,
  });
  assert.equal(
    rewrappedMeta.wrappedKeyByRecoveryBase64,
    metadata.wrappedKeyByRecoveryBase64
  );
  assert.equal(
    await unlockJournalWithPassphrase('correct horse battery staple', rewrappedMeta),
    null
  );
  const unlockedNew = await unlockJournalWithPassphrase(
    'new stronger passphrase 99',
    rewrappedMeta
  );
  assert.ok(unlockedNew);
  const decryptedAfterRewrap = await decryptJournalEntry(cipherEntry, unlockedNew);
  assert.equal(decryptedAfterRewrap.title, 'Glass Harbor');

  // 7. Plain-text and encrypted backup export/restore
  const plainText = formatJournalPlainTextExport([decrypted]);
  assert.ok(plainText.includes('Glass Harbor'));
  assert.ok(plainText.includes('Quiet waves beside a stone tower.'));

  const backup = await buildEncryptedJournalBackup({
    metadata: rewrappedMeta,
    rawItems: [cipherEntry],
    files: [],
    dek: unlockedNew,
  });
  const backupJson = JSON.stringify(backup);
  assert.equal(backupJson.includes('Glass Harbor'), false);
  const validated = validateEncryptedJournalBackup(JSON.parse(backupJson));
  assert.equal(validated.valid, true);
  if (validated.valid) {
    await assert.rejects(() =>
      decryptBackupEntriesWithPassphrase(validated.payload, 'wrong-passphrase')
    );
    const restored = await decryptBackupEntriesWithPassphrase(
      validated.payload,
      'new stronger passphrase 99'
    );
    assert.equal(restored.entries.length, 1);
    assert.equal(restored.entries[0].title, 'Glass Harbor');
  }

}

describe('journalCrypto', () => {
  test('envelope encryption, passphrase/recovery unlock, rewrapping, and encrypted backups', async () => {
    await runTests();
  }, 30_000);
});
