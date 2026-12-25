import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { StorageOperations } from '../node_modules/@mtkruto/browser/esm/client/0_storage_operations.js';
import {
  SerializableStorage,
  deserializeStorageMap,
  serializeStorageMap,
} from '../src/services/telegram.ts';
import { decryptSecret, encryptSecret, generateBase64Key } from '../src/services/crypto.ts';
import { getTempState, setTempState } from '../src/services/db.ts';

function createTempStateMockD1() {
  const rows = new Map<string, { value: string; expires_at: number }>();
  function makeStmt(sql: string, bindings: unknown[] = []) {
    const norm = sql.replace(/\s+/g, ' ').trim();
    return {
      bind(...args: unknown[]) {
        return makeStmt(sql, args);
      },
      async first<T = unknown>(): Promise<T | null> {
        if (norm.startsWith('SELECT value, expires_at FROM mtproto_temp_state WHERE key = ?')) {
          const [key] = bindings as [string];
          const row = rows.get(key);
          return row ? ({ value: row.value, expires_at: row.expires_at } as T) : null;
        }
        return null;
      },
      async run() {
        if (norm.startsWith('INSERT INTO mtproto_temp_state')) {
          const [key, value, expiresAt] = bindings as [string, string, number];
          rows.set(key, { value, expires_at: expiresAt });
          return { success: true, meta: { changes: 1 } };
        }
        if (norm.startsWith('DELETE FROM mtproto_temp_state WHERE key = ?')) {
          const [key] = bindings as [string];
          rows.delete(key);
          return { success: true, meta: { changes: 1 } };
        }
        return { success: true, meta: { changes: 0 } };
      },
    };
  }
  return {
    rows,
    db: { prepare: (sql: string) => makeStmt(sql) } as unknown as D1Database,
  };
}

describe('SerializableStorage for stateless MTKruto login', () => {
  it('reports isMemory === false on root and branched storage so MTKruto actually commits auth', async () => {
    const storage = new SerializableStorage();
    assert.equal(storage.isMemory, false);
    assert.equal(storage.branch('sub').isMemory, false);

    // Real MTKruto StorageOperations must persist auth into the backing map on commit(true)
    const ops = new StorageOperations(storage);
    await ops.initialize();

    const authKey = new Uint8Array(256);
    for (let i = 0; i < 256; i++) authKey[i] = (i * 37 + 13) & 0xff;

    await ops.auth.update((v: { dc: string | null; authKey: Uint8Array | null; apiId: number; userId: number; isBot: boolean }) => {
      v.dc = '4';
      v.authKey = authKey;
      v.apiId = 123456;
      v.userId = 0;
      v.isBot = false;
    });
    await ops.setServerSalt(-9876543210123456789n);
    await ops.commit(true);

    // Round-trip through JSON serialization (exactly as persisted in D1)
    const dump = serializeStorageMap(storage);
    const restored = deserializeStorageMap(dump);
    assert.equal(restored.isMemory, false);

    const restoredOps = new StorageOperations(restored);
    await restoredOps.initialize();
    const restoredAuth = restoredOps.auth.mustGet();

    assert.equal(restoredAuth.dc, '4');
    assert.equal(restoredAuth.apiId, 123456);
    assert.equal(restoredAuth.isBot, false);
    assert.equal(restoredAuth.userId, 0);
    assert.ok(restoredAuth.authKey instanceof Uint8Array);
    assert.equal(restoredAuth.authKey.byteLength, 256);
    assert.deepEqual(Array.from(restoredAuth.authKey), Array.from(authKey));
    assert.equal(await restoredOps.getServerSalt(), -9876543210123456789n);
  });

  it('losslessly round-trips Uint8Array, BigInt, Date, Map, arrays, booleans, numbers, and strings', () => {
    const storage = new SerializableStorage();
    const bytes = new Uint8Array([0, 1, 127, 128, 255]);
    const big = 9007199254740993123456789n;
    const when = new Date('2026-12-25T19:00:00.000Z');
    const nestedMap = new Map<unknown, unknown>([
      ['k', big],
      ['b', bytes],
    ]);

    storage.set(['complex'], {
      bytes,
      big,
      when,
      nestedMap,
      arr: [true, false, 42, 'hello', big, bytes],
      flag: true,
      num: 3.14159,
      str: 'teleanchor',
    });

    const restored = deserializeStorageMap(serializeStorageMap(storage));
    const val = restored.get<Record<string, unknown>>(['complex']);
    assert.ok(val);
    assert.ok(val.bytes instanceof Uint8Array);
    assert.deepEqual(Array.from(val.bytes as Uint8Array), [0, 1, 127, 128, 255]);
    assert.equal(val.big, big);
    assert.ok(val.when instanceof Date);
    assert.equal((val.when as Date).toISOString(), '2026-12-25T19:00:00.000Z');
    assert.ok(val.nestedMap instanceof Map);
    assert.equal((val.nestedMap as Map<unknown, unknown>).get('k'), big);
    assert.deepEqual(Array.from((val.nestedMap as Map<unknown, unknown>).get('b') as Uint8Array), [0, 1, 127, 128, 255]);
    assert.equal(val.flag, true);
    assert.equal(val.num, 3.14159);
    assert.equal(val.str, 'teleanchor');
  });

  it('preserves encrypted temp login state across 2FA/retry and purges on expiry', async () => {
    const mock = createTempStateMockD1();
    const encKey = generateBase64Key();

    const storage = new SerializableStorage();
    const ops = new StorageOperations(storage);
    await ops.initialize();
    const authKey = new Uint8Array(256).fill(0xab);
    await ops.auth.update((v: { dc: string | null; authKey: Uint8Array | null; apiId: number; userId: number; isBot: boolean }) => {
      v.dc = '2';
      v.authKey = authKey;
      v.apiId = 99999;
      v.userId = 0;
      v.isBot = false;
    });
    await ops.commit(true);

    // Step 1: store awaiting_code
    const step1Payload = {
      stage: 'awaiting_code',
      phone: '+14155552671',
      phoneCodeHash: 'hash123',
      storageDump: serializeStorageMap(storage),
    };
    await setTempState(
      mock.db,
      'acct_login:flow1',
      await encryptSecret(JSON.stringify(step1Payload), encKey),
      60_000
    );

    // Retry after invalid code: state must still exist and preserve authKey/dc
    const retryRaw = await getTempState(mock.db, 'acct_login:flow1');
    assert.ok(retryRaw);
    const retryState = JSON.parse(await decryptSecret(retryRaw, encKey)) as typeof step1Payload;
    assert.equal(retryState.phoneCodeHash, 'hash123');
    const retryStorage = deserializeStorageMap(retryState.storageDump);
    const retryAuth = retryStorage.get<{ dc: string; authKey: Uint8Array }>(['auth']);
    assert.equal(retryAuth?.dc, '2');
    assert.equal(retryAuth?.authKey.byteLength, 256);

    // Step 2 (2FA required): overwrite stage while preserving authKey/dc
    const step2Payload = { ...retryState, stage: 'awaiting_2fa' };
    await setTempState(
      mock.db,
      'acct_login:flow1',
      await encryptSecret(JSON.stringify(step2Payload), encKey),
      60_000
    );
    const twoFaRaw = await getTempState(mock.db, 'acct_login:flow1');
    assert.ok(twoFaRaw);
    const twoFaState = JSON.parse(await decryptSecret(twoFaRaw, encKey)) as typeof step2Payload;
    assert.equal(twoFaState.stage, 'awaiting_2fa');
    const twoFaAuth = deserializeStorageMap(twoFaState.storageDump).get<{ dc: string; authKey: Uint8Array }>(['auth']);
    assert.equal(twoFaAuth?.dc, '2');
    assert.deepEqual(Array.from(twoFaAuth!.authKey), Array.from(authKey));

    // TTL expiry auto-purges row
    await setTempState(mock.db, 'acct_login:expired', 'stale', -1000);
    assert.equal(await getTempState(mock.db, 'acct_login:expired'), null);
    assert.equal(mock.rows.has('acct_login:expired'), false);
  });
});
