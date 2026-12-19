import { argon2id } from 'hash-wasm';
import {
  type EncryptedMasterKey,
  type KDFParams,
  type RecoveryKeyEntry,
} from './api.ts';
import { base64ToBuffer, bufferToBase64 } from '../util.ts';
import { initAurionAPI } from './utils.ts';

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
  password: string,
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
  const recoveryKeyBytes = await unwrapRecoveryKey(passEntry, password);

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