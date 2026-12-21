import { argon2id } from 'hash-wasm';
import type { KDFParams, RecoveryKeyEntry } from '../api.ts';
import { base64ToBufferBytes } from '../utils.ts';
import { base64ToBuffer, bufferToBase64 } from '../../util.ts';

export const DEFAULT_ARGON2_PARAMS: KDFParams = {
  m: 65536, // 64 MiB
  t: 3,
  p: 1,
};

export async function deriveAesGcmKey(
  password: string,
  salt: Uint8Array,
  params: KDFParams,
  usages: KeyUsage[],
): Promise<CryptoKey> {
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
    usages,
  );
}

export async function hashAuthPassword(
  username: string,
  password: string,
): Promise<string> {
  const salt = new TextEncoder().encode(`auth_salt_${username}`);
  return argon2id({
    password,
    salt,
    parallelism: 1,
    iterations: 3,
    memorySize: 65536,
    hashLength: 32,
    outputType: 'hex',
  });
}

export async function encryptAesGcm(
  key: CryptoKey,
  plaintext: BufferSource,
  aad?: string,
): Promise<{ iv: Uint8Array; ciphertext: ArrayBuffer }> {
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const algorithm: AesGcmParams = {
    name: 'AES-GCM',
    iv: iv as BufferSource,
    ...(aad ? { additionalData: new TextEncoder().encode(aad) } : {}),
  };

  const ciphertext = await crypto.subtle.encrypt(algorithm, key, plaintext);
  return { iv, ciphertext };
}

export async function deriveWrappingKey(
  password: string,
  entry: RecoveryKeyEntry,
  usages: KeyUsage[] = ['decrypt'],
): Promise<CryptoKey> {
  if (!entry.salt) {
    throw new Error('Missing salt on recovery key entry');
  }

  const kdf = (entry.kdf || 'argon2id').toLowerCase();
  if (kdf !== 'argon2id') {
    throw new Error(`Unsupported KDF: ${entry.kdf}`);
  }

  const salt = base64ToBufferBytes(entry.salt);
  const params = entry.kdf_params ?? DEFAULT_ARGON2_PARAMS;
  return deriveAesGcmKey(password, salt, params, usages);
}

export async function unwrapRecoveryKey(
  entry: RecoveryKeyEntry,
  password: string,
): Promise<Uint8Array> {
  if (!entry.iv || !entry.ciphertext) {
    throw new Error('Recovery key entry is missing iv or ciphertext');
  }

  const wrappingKey = await deriveWrappingKey(password, entry, ['decrypt']);
  const iv = base64ToBuffer(entry.iv);
  const ciphertext = base64ToBuffer(entry.ciphertext);

  const plainBuffer = await crypto.subtle.decrypt(
    { name: 'AES-GCM', iv: iv as unknown as BufferSource },
    wrappingKey,
    ciphertext as unknown as BufferSource,
  );

  return new Uint8Array(plainBuffer);
}

export async function wrapRecoveryKeyEntry(
  recoveryKeyBytes: Uint8Array,
  newPassword: string,
): Promise<RecoveryKeyEntry> {
  const salt = crypto.getRandomValues(new Uint8Array(16));
  const params = { ...DEFAULT_ARGON2_PARAMS };
  const aesKey = await deriveAesGcmKey(newPassword, salt, params, ['encrypt']);
  const { iv, ciphertext } = await encryptAesGcm(
    aesKey,
    recoveryKeyBytes as unknown as BufferSource,
  );

  return {
    id: 'rec-pass-1',
    type: 'pass',
    alg: 'AES-256-GCM',
    kdf: 'argon2id',
    kdf_params: params,
    salt: bufferToBase64(salt),
    iv: bufferToBase64(iv),
    ciphertext: bufferToBase64(new Uint8Array(ciphertext))||"",
    hash: undefined,
  };
}