import type { EncryptedMasterKey } from '../api.ts';
import { initAurionAPI } from '../utils.ts';
import { bufferToBase64 } from '../../util.ts';
import {
  encryptAesGcm,
  unwrapRecoveryKey,
  wrapRecoveryKeyEntry,
} from './crypto.ts';

const MASTER_KEY_VERSION = 1;
const MASTER_KEY_FORMAT = 'aurionmail-recovery-data';
const MASTER_KEY_AAD = 'aurionmail-recovery-data:v1:master-key';

export async function backupMasterKey(
  masterKeyBytes: Uint8Array<ArrayBufferLike>,
  currentPassword: string,
  newPassword: string,
) {
  const aurionApi = await initAurionAPI();
  const { recovery_keys } = await aurionApi.getRecoveryKeys();
  const passEntry = recovery_keys.find((k) => k.type === 'pass');

  if (!passEntry) {
    throw new Error('No password recovery key found in recovery vault');
  }

  const recoveryKeyBytes = await unwrapRecoveryKey(passEntry, currentPassword);

  if (currentPassword !== newPassword) {
    const newEntry = await wrapRecoveryKeyEntry(recoveryKeyBytes, newPassword);
    await aurionApi.addOrReplaceRecoveryKeys([newEntry]);
  }

  const aesKeyR = await crypto.subtle.importKey(
    'raw',
    recoveryKeyBytes as unknown as BufferSource,
    { name: 'AES-GCM', length: 256 },
    false,
    ['encrypt'],
  );

  const { iv, ciphertext } = await encryptAesGcm(
    aesKeyR,
    masterKeyBytes as unknown as BufferSource,
    MASTER_KEY_AAD,
  );

  const encryptedMasterKey: EncryptedMasterKey = {
    version: MASTER_KEY_VERSION,
    alg: 'AES-256-GCM',
    iv: bufferToBase64(iv)||"",
    ciphertext: bufferToBase64(ciphertext)||"",
    aad: MASTER_KEY_AAD,
  };

  return aurionApi.upsertRecoveryMasterKey(
    encryptedMasterKey,
    MASTER_KEY_VERSION,
    MASTER_KEY_FORMAT,
  );
}