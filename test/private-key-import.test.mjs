import assert from 'node:assert/strict';
import { beforeEach, test } from 'node:test';
import { build } from 'esbuild';
import { mkdir } from 'node:fs/promises';
import { pathToFileURL } from 'node:url';
import * as openpgp from 'openpgp';
import { argon2id } from 'hash-wasm';
import { installIndexedDb } from './stubs/indexed-db.mjs';

const outDir = 'node_modules/.cache/pgp-plugin-tests';
await mkdir(outDir, { recursive: true });
async function load(entryPoint, name) {
  const outfile = `${outDir}/private-key-${name}.mjs`;
  await build({
    entryPoints: [entryPoint],
    bundle: true,
    outfile,
    format: 'esm',
    platform: 'node',
    logLevel: 'silent',
    external: ['openpgp', 'hash-wasm'],
    alias: {
      '@plugin-host': './test/stubs/plugin-host.mjs',
      react: './test/stubs/react-hooks.mjs',
    },
  });
  return import(pathToFileURL(outfile).href);
}
const { importOpenPgpPrivateKey, unlockPrivateKey } = await load('src/pgp/import.ts', 'import');
const { changePassword } = await load('src/pgp/change-passphrase.ts', 'change');
const { saveKeyRecord, getKeyRecord, listKeyRecords, loadDangerousPassphrases, persistPassphraseToDangerousStorage } = await load('src/storage.ts', 'storage');
const { useSettingsLogic } = await load('src/ui/components/settings/useSettingsLogic.ts', 'settings');
const stub = globalThis.__pluginHostStub;
const currentPass = 'original key passphrase';
const storagePass = 'separate storage passphrase';

beforeEach(() => {
  stub.contacts = [];
  stub.settings = {};
  stub.storage = {};
  stub.toasts = [];
  stub.promptAnswer = undefined;
  installIndexedDb();
});

async function privateKey(dummyPrimary = false) {
  const { privateKey } = await openpgp.generateKey({
    type: 'ecc',
    curve: 'curve25519Legacy',
    userIDs: [{ email: 'alice@example.org' }],
    format: 'object',
  });
  if (!dummyPrimary) return privateKey;
  const withSigningSubkey = await privateKey.addSubkey({ sign: true });
  withSigningSubkey.keyPacket.makeDummy();
  return withSigningSubkey;
}

// Inspect the stored OpenPGP packets independently of unlockPrivateKey, so an
// unprotected inner key cannot silently satisfy the unlock/sign assertions.
async function storedPrivateKey(record, passphrase) {
  const params = record.argon2Params;
  if (!params) {
    const material = await crypto.subtle.importKey('raw', new TextEncoder().encode(passphrase), 'PBKDF2', false, ['deriveKey']);
    const wrapping = await crypto.subtle.deriveKey({
      name: 'PBKDF2', salt: record.salt, iterations: record.kdfIterations, hash: 'SHA-256',
    }, material, { name: 'AES-GCM', length: 256 }, false, ['decrypt']);
    const bytes = await crypto.subtle.decrypt({ name: 'AES-GCM', iv: record.iv }, wrapping, record.encryptedPrivateKey);
    return openpgp.readPrivateKey({ armoredKey: new TextDecoder().decode(bytes) });
  }
  const raw = await argon2id({
    password: passphrase,
    salt: new Uint8Array(record.salt),
    parallelism: params.parallelism,
    iterations: params.timeCost,
    memorySize: params.memoryCost,
    hashLength: 32,
    outputType: 'binary',
  });
  const master = await crypto.subtle.importKey('raw', raw, 'HKDF', false, ['deriveKey']);
  const wrapping = await crypto.subtle.deriveKey({
    name: 'HKDF', hash: 'SHA-256', salt: new Uint8Array(0),
    info: new TextEncoder().encode('pgp-wrapping-key'),
  }, master, { name: 'AES-GCM', length: 256 }, false, ['decrypt']);
  const bytes = await crypto.subtle.decrypt({ name: 'AES-GCM', iv: record.iv }, wrapping, record.encryptedPrivateKey);
  return openpgp.readPrivateKey({ armoredKey: new TextDecoder().decode(bytes) });
}

async function assertSigns(session, publicKey) {
  const signingKey = await openpgp.readPrivateKey({ armoredKey: session.signingKey });
  const signature = await openpgp.sign({
    message: await openpgp.createMessage({ text: 'imported key signs' }),
    signingKeys: signingKey,
    detached: true,
  });
  const verified = await openpgp.verify({
    message: await openpgp.createMessage({ text: 'imported key signs' }),
    signature: await openpgp.readSignature({ armoredSignature: signature }),
    verificationKeys: publicKey,
  });
  await verified.signatures[0].verified;
}

async function assertSeparatePassphrase(dummyPrimary) {
  const key = await privateKey(dummyPrimary);
  const protectedKey = await openpgp.encryptKey({ privateKey: key, passphrase: currentPass });
  const { keyRecord } = await importOpenPgpPrivateKey(protectedKey.armor(), storagePass, currentPass);
  const session = await unlockPrivateKey(keyRecord, storagePass);
  await assertSigns(session, key.toPublic());
  await assert.rejects(unlockPrivateKey(keyRecord, currentPass), /Incorrect passphrase/);
  const inner = await storedPrivateKey(keyRecord, storagePass);
  assert.equal(inner.isDecrypted(), false);
  assert.equal(inner.keyPacket.isDummy(), dummyPrimary);
  await assert.rejects(openpgp.decryptKey({ privateKey: inner, passphrase: currentPass }), /Incorrect key passphrase/);
}

test('a different storage passphrase unlocks an imported key that can sign and rejects the original passphrase', async () => {
  await assertSeparatePassphrase(false);
});

test('a gnu-dummy primary with a signing subkey unlocks and signs with a different storage passphrase', async () => {
  await assertSeparatePassphrase(true);
});

test('importing with the same passphrase still unlocks and signs', async () => {
  const key = await privateKey();
  const protectedKey = await openpgp.encryptKey({ privateKey: key, passphrase: currentPass });
  const { keyRecord } = await importOpenPgpPrivateKey(protectedKey.armor(), currentPass, currentPass);
  await assertSigns(await unlockPrivateKey(keyRecord, currentPass), key.toPublic());
});

test('a wrong current passphrase rejects the import without returning a record', async () => {
  const key = await privateKey();
  const protectedKey = await openpgp.encryptKey({ privateKey: key, passphrase: currentPass });
  await assert.rejects(importOpenPgpPrivateKey(protectedKey.armor(), storagePass, 'wrong'), /OpenPGP key validation failed/);
  assert.deepEqual(stub.contacts, []);
});

test('an unprotected input key is protected inside storage and still unlocks and signs', async () => {
  const key = await privateKey();
  const { keyRecord } = await importOpenPgpPrivateKey(key.armor(), storagePass, '');
  const inner = await storedPrivateKey(keyRecord, storagePass);
  assert.equal(inner.isDecrypted(), false);
  await openpgp.decryptKey({ privateKey: inner, passphrase: storagePass });
  await assertSigns(await unlockPrivateKey(keyRecord, storagePass), key.toPublic());
});

test('an empty storage passphrase preserves an unprotected input key', async () => {
  const key = await privateKey();
  const { keyRecord } = await importOpenPgpPrivateKey(key.armor(), '', '');
  assert.equal((await storedPrivateKey(keyRecord, '')).armor(), key.armor());
  await assertSigns(await unlockPrivateKey(keyRecord, ''), key.toPublic());
});

async function savedPrivateKey() {
  const key = await privateKey();
  const protectedKey = await openpgp.encryptKey({ privateKey: key, passphrase: currentPass });
  const { keyRecord } = await importOpenPgpPrivateKey(protectedKey.armor(), currentPass, currentPass);
  await saveKeyRecord(keyRecord);
  return keyRecord;
}

test('changing a passphrase with a wrong old passphrase rejects and preserves the usable key', async () => {
  const keyRecord = await savedPrivateKey();
  await assert.rejects(changePassword(keyRecord.id, 'wrong', storagePass), /Incorrect passphrase/);
  const saved = await getKeyRecord(keyRecord.id);
  assert.deepEqual(saved, keyRecord);
  await unlockPrivateKey(saved, currentPass);
});

test('a failed settings passphrase change keeps auto-unlock working and shows one error without success', async () => {
  const keyRecord = await savedPrivateKey();
  await persistPassphraseToDangerousStorage(keyRecord.id, currentPass);
  stub.promptAnswer = { oldPassphrase: 'wrong', newPassphrase: storagePass };
  await useSettingsLogic().changePass(keyRecord);
  assert.equal((await loadDangerousPassphrases())[keyRecord.id], currentPass);
  assert.deepEqual(stub.toasts.map((toast) => toast.type), ['error']);
});

test('a successful settings passphrase change updates auto-unlock to the usable new passphrase', async () => {
  const keyRecord = await savedPrivateKey();
  await persistPassphraseToDangerousStorage(keyRecord.id, currentPass);
  stub.promptAnswer = { oldPassphrase: currentPass, newPassphrase: storagePass };
  await useSettingsLogic().changePass(keyRecord);
  assert.equal((await loadDangerousPassphrases())[keyRecord.id], storagePass);
  const saved = await getKeyRecord(keyRecord.id);
  await unlockPrivateKey(saved, storagePass);
  await assert.rejects(unlockPrivateKey(saved, currentPass), /Incorrect passphrase/);
  assert.deepEqual(stub.toasts.map((toast) => toast.type), [ 'success', 'success' ]);
});

test('a missing key during settings passphrase change preserves its stored passphrase and shows one error', async () => {
  await persistPassphraseToDangerousStorage('missing', currentPass);
  stub.promptAnswer = { oldPassphrase: currentPass, newPassphrase: storagePass };
  await useSettingsLogic().changePass({ id: 'missing', email: 'alice@example.org' });
  assert.equal((await loadDangerousPassphrases()).missing, currentPass);
  assert.deepEqual(stub.toasts.map((toast) => toast.type), ['error']);
  assert.match(stub.toasts[0].message, /settings.error.key_not_found/);
});

test('a failed unlock during file import leaves no saved key or success message', async (t) => {
  const key = await privateKey();
  const protectedKey = await openpgp.encryptKey({ privateKey: key, passphrase: currentPass });
  const logic = useSettingsLogic();
  logic.fileRef.current = { files: [new File([protectedKey.armor()], 'private.asc')], value: 'private.asc' };
  stub.promptAnswer = { currentPassphrase: currentPass, storagePassphrase: storagePass };
  // Fail the browser's at-rest unwrap, after import validation has succeeded.
  const decrypt = crypto.subtle.decrypt.bind(crypto.subtle);
  t.mock.method(crypto.subtle, 'decrypt', (algorithm, ...args) => {
    if (algorithm.name === 'AES-GCM') return Promise.reject(new Error('Unwrap failed'));
    return decrypt(algorithm, ...args);
  });
  await logic.handleFileChange();
  assert.deepEqual(await listKeyRecords(), []);
  assert.deepEqual(stub.toasts.map((toast) => toast.type), ['error']);
  assert.match(stub.toasts[0].message, /settings.error.import_failed/);
  assert.equal(logic.fileRef.current.value, '');
});
