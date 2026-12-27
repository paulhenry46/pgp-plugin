import host from '@plugin-host';
import { pgpEncrypt } from '../pgp/encrypt.ts';

import {
   getDefaultPublicKeyForEncryption
} from '../storage.ts';
import {config, settings} from '../shared.ts';
 
 
export async function onBeforeBlobUpload(fileId: string) {
  if(settings().encryptDrafts !== true && await config('forceDraftAndAttachmentsEncryption') !== true) return fileId;
  const file = await host.upfiles.get(fileId);
  if (!file) return;
  const encryptedFile = await encryptFile(file);
  return await host.upfiles.save(fileId, encryptedFile);
}

export async function encryptFile(file: File, accountId?: string): Promise<File> {
  // Get the pub key
  const key = await getDefaultPublicKeyForEncryption();
  if (!key) {
    host.toast.error(host.i18n.t('error.no_default_public_key_attachment'));  
    throw new Error('No default public key for encryption');
  }
  const fileBytes = await file.bytes();
  const encryptedBlob: Blob = await pgpEncrypt(
      fileBytes, 
      [], 
      key
    );
  const encryptedFile = new File([encryptedBlob], `encrypted.pgp`, {
      type: 'application/octet-stream'
    });
  return encryptedFile;
}