import { argon2id } from 'hash-wasm';
import host from '@plugin-host';
import {
  type EncryptedMasterKey,
  type KDFParams,
  type RecoveryKeyEntry,
} from './api.ts';
import { base64ToBuffer, bufferToBase64 } from '../util.ts';
import { initAurionAPI, syncKeysToAurion } from './utils.ts';
import { hexToBuffer } from './secrets/common.ts';
import { getAllMessageCache, getDefaultKeyRecord, listKeyRecords } from '../storage.ts';
import { unlockPrivateKeyFromHKDFKey } from '../pgp/import.ts';
import { broadcastUnlockKey } from '../pgp/session-broadcast.ts';
import { fetchCryptDriveSecret } from './cryptpad/utils.ts';
import { processSecret, sendToBridgeIframe } from './secrets/sender.ts';
import { config } from '../shared.ts';
import { changePasswordAurionProcessRecovery } from './opaque/index.ts';
import { changePasswordRecovery } from '../pgp/change-passphrase.ts';

const MASTER_KEY_AAD = 'aurionmail-recovery-data:v1:master-key';

function base64ToBytes(b64: string): Uint8Array {
  const buf = base64ToBuffer(b64);
  if (!buf) {
    throw new Error('Invalid base64 data');
  }
  return new Uint8Array(buf);
}

async function deriveWrappingKey(
  password: string,
  entry: RecoveryKeyEntry,
): Promise<CryptoKey> {
  if (!entry.salt) {
    throw new Error('Missing salt on recovery key entry');
  }
  const salt = base64ToBytes(entry.salt);
  const kdf = (entry.kdf || 'argon2id').toLowerCase();

  if (kdf === 'argon2id') {
    const params: KDFParams = entry.kdf_params ?? { m: 65536, t: 3, p: 1 };
    const rawKey = await argon2id({
      password,
      salt,
      parallelism: params.p,
      iterations: params.t,
      memorySize: params.m,
      hashLength: 32,
      outputType: 'binary',
    });

    return crypto.subtle.importKey(
      'raw',
      rawKey as unknown as BufferSource,
      { name: 'AES-GCM', length: 256 },
      false,
      ['decrypt'],
    );
  }

  if (kdf === 'pbkdf2-sha256' || kdf === 'pbkdf2') {
    const iterations = entry.kdf_params?.t ?? 210_000;
    const enc = new TextEncoder();
    const baseKey = await crypto.subtle.importKey(
      'raw',
      enc.encode(password),
      'PBKDF2',
      false,
      ['deriveKey'],
    );

    return crypto.subtle.deriveKey(
      {
        name: 'PBKDF2',
        salt: salt as unknown as BufferSource,
        iterations,
        hash: 'SHA-256',
      },
      baseKey,
      { name: 'AES-GCM', length: 256 },
      false,
      ['decrypt'],
    );
  }

  throw new Error(`Unsupported KDF: ${entry.kdf}`);
}

async function unwrapRecoveryKey(
  entry: RecoveryKeyEntry,
  password: string,
): Promise<Uint8Array> {
  if (!entry.iv || !entry.ciphertext) {
    throw new Error('Recovery key entry is missing iv or ciphertext');
  }

  const wrappingKey = await deriveWrappingKey(password, entry);
  const iv = base64ToBytes(entry.iv);
  const ciphertext = base64ToBytes(entry.ciphertext);

  const plainBuffer = await crypto.subtle.decrypt(
    { name: 'AES-GCM', iv: iv as unknown as BufferSource },
    wrappingKey,
    ciphertext as unknown as BufferSource,
  );

  return new Uint8Array(plainBuffer);
}

async function exportMasterKeyBytes(masterKey: CryptoKey): Promise<Uint8Array> {
  if (!masterKey.extractable) {
    throw new Error('Master CryptoKey is not extractable; cannot back up raw key material');
  }

  // Cas nominal : clé symétrique / HKDF exportable en raw
  try {
    const raw = await crypto.subtle.exportKey('raw', masterKey);
    return new Uint8Array(raw);
  } catch {
    // Fallback si l'implémentation n'autorise exportKey('raw') que sur certains usages
    const jwk = await crypto.subtle.exportKey('jwk', masterKey);
    const encoded = new TextEncoder().encode(JSON.stringify(jwk));
    return new Uint8Array(encoded);
  }
}

export async function backupMasterKey(
  masterKey: CryptoKey,
  currentPassword: string,
  newPassword: string
) {
  const version =  1;
  const format =  'aurionmail-recovery-data';
  const aadText =  MASTER_KEY_AAD;
  const aurionApi = await initAurionAPI();
  const { recovery_keys } = await aurionApi.getRecoveryKeys();
  const passEntry = recovery_keys.find(
    (k) =>
      k.type === 'pass',
  );

  if (!passEntry) {
    throw new Error('No password recovery key found in recovery vault');
  }

  // 2. unlock R key with password
  const recoveryKeyBytes = await unwrapRecoveryKey(passEntry, currentPassword);
  // TODO if currentPassword != newPassord, we should re-wrap the recovery key with the new password and update it in the vault. This is not implemented yet.
  if (currentPassword !== newPassword) {
    // Re-wrap the recovery key with the new password
  }

  // 3. export master key bytes
  const masterKeyBytes = await exportMasterKeyBytes(masterKey);

  // 4. encrypt master key with R (AES-256-GCM + AAD)
  const aesKeyR = await crypto.subtle.importKey(
    'raw',
    recoveryKeyBytes as unknown as BufferSource,
    { name: 'AES-GCM', length: 256 },
    false,
    ['encrypt'],
  );

  const iv = new Uint8Array(12);
  crypto.getRandomValues(iv);
  const aadBytes = new TextEncoder().encode(aadText);

  const cipherBuffer = await crypto.subtle.encrypt(
    {
      name: 'AES-GCM',
      iv: iv as unknown as BufferSource,
      additionalData: aadBytes as unknown as BufferSource,
    },
    aesKeyR,
    masterKeyBytes as unknown as BufferSource,
  );

  const encryptedMasterKey: EncryptedMasterKey = {
    version,
    alg: 'AES-256-GCM',
    iv: bufferToBase64(iv.buffer) || "",
    ciphertext: bufferToBase64(cipherBuffer) || "",
    aad: aadText,
  };

  // 5. uplod to /api/recovery-vault/master-key
  return aurionApi.upsertRecoveryMasterKey(encryptedMasterKey, version, format);
}



/// When it is time to recover 
export async function recoverAccount(masterKeyBytesHex: string, newPassword: string, threeWordsHash: string){
  const masterKeyBytes = hexToBuffer(masterKeyBytesHex);
  // get default key
  const rec = await getDefaultKeyRecord()
  if(!rec){
    throw new Error("No default key found for this account.");
  }

  //1. Unlock key

  // This naturally calls `getIndex` inside unlockPrivateKey and loads RAM
    const { unlockedPrivateKey, signingKey, decryptionKey, aesKey, hmacKey } = await unlockPrivateKeyFromHKDFKey(rec, masterKeyBytes);
  
            broadcastUnlockKey({ 
          id: rec.id, 
          unlockedPrivateKey, 
          signingKey, 
          decryptionKey ,
          aesKey: aesKey,
          hmacKey: hmacKey
        });
  
      

  //2. Change password for key.

        // 1. We get old cryptpad secret
        const oldSecret = await fetchCryptDriveSecret();
        if(!oldSecret){
          host.toast.error(host.i18n.t('settings.error.generic_failure', { message: "Unable to fetch old secret" }));
          return;
        }
        await changePasswordRecovery(rec.id, masterKeyBytes, newPassword);
        // TODO : when changin password, we must deconnect all others client to avoid them to upload legacy keys.
        // 2. We get new cryptpad secret
        // normally, the background RAM store was updated with new key, so we can fetch it again to get the new secret
        const newSecret = await fetchCryptDriveSecret();
        if(!newSecret){
          host.toast.error(host.i18n.t('settings.error.generic_failure', { message: "Unable to fetch new secret" }));
          return;
        }
        // at this point, all changes are local.
        const oldSecretEncryptedData = await processSecret(oldSecret);
        const newSecretEncryptedData = await processSecret(newSecret);
        const api = await initAurionAPI();
        const { id: oldId } = await api.createBridgeSecret(oldSecretEncryptedData.ciphertextHex);
        const { id: authId } = await api.createBridgeSecret(oldSecretEncryptedData.ciphertextHex);
        const { id: newId } = await api.createBridgeSecret(newSecretEncryptedData.ciphertextHex);
        const cryptpadDomain = await config('CryptpadURL');
        await sendToBridgeIframe(cryptpadDomain + '/bridge-minimal.html', cryptpadDomain, {
          type: 'CHANGE_SECRET',
          authSecret: { id: authId, seed: oldSecretEncryptedData.seedHex, iv: oldSecretEncryptedData.ivHex },
          oldSecret: { id: oldId, seed: oldSecretEncryptedData.seedHex, iv: oldSecretEncryptedData.ivHex },
          newSecret: { id: newId, seed: newSecretEncryptedData.seedHex, iv: newSecretEncryptedData.ivHex }
        });
        await syncKeysToAurion(api);
        await api.clearMessageCache();
        await api.deleteTree();
        await api.addMessages(await getAllMessageCache());
        // derivate auth password from secrets to update
        const username = rec.email.split('@')[0];
        const salt = new TextEncoder().encode(`auth_salt_${username}`);
        const newHash = await argon2id({
            password: newPassword,
            salt: salt,
            parallelism: 1,
            iterations: 3,
            memorySize: 65536,
            hashLength: 32,
            outputType: 'hex',
          });
  
        await changePasswordAurionProcessRecovery(username, newHash, threeWordsHash);
  
        host.toast.success("Your passphrase has been successfully changed!");
  
        await host.ui.confirm({
          title: host.i18n.t('settings.cryptpad.popup_title'),
          message: host.i18n.t('settings.cryptpad.popup_message'),
          confirmLabel: host.i18n.t('settings.cryptpad.ok'),
        });
        host.ui.openExternalUrl(cryptpadDomain + '/login?from=aurion');
        host.toast.success(host.i18n.t('settings.success.key_unlocked', { identity: rec.email || host.i18n.t('settings.label.generic_key') }));
}