import host from '@plugin-host';
import * as openpgp from 'openpgp'; 


import { buildMimeMessage, wrapAsClearMessage, wrapAsPgpMimeEncrypted, wrapAsPgpMimeSigned } from '../mime/builder.ts';
import { planDeliveries } from '../pgp/send-plan.ts';
import { pgpSignDetached } from '../pgp/pgp-sign.ts';
import { pgpEncrypt } from '../pgp/encrypt.ts';
import { clearArmoredPrivateKeyToPrivateKey, unlockedDecryptMaps } from '../util.ts';
import { getDefaultKeyRecord, KeyRecord, listKeyRecords } from '../storage.ts';

import {emailsOf, bytesArrayBuffer} from '../util.ts';
import { config, INTENT_KEY, settings} from '../shared.ts';
import { isCapable } from '../index.tsx';
import { checkIsKeyUnlocked, fetchKeyFromBackground } from '../pgp/session-broadcast.ts';
import { keyRecordEmails, recipientKeysFor } from '../pgp/key-utils.ts';
import { pgpDecrypt } from '../pgp/decrypt.ts';


export interface ComposeAttachment {
  name: string;
  type: string;
  size: number;
  blobId: string;
  cid?: string;
}

export interface ComposeRequest {
  to: string[];
  cc: string[];
  bcc: string[];
  subject: string;
  htmlBody: string;
  textBody: string;
  identityId: string;
  identity?: string; 
  fromEmail: any;
  fromName: any;
  from?: any;     
  inReplyTo?: string;
  references?: string[];
  delayedUntil?: string | null;
  attachments: ComposeAttachment[];
  messageId?: string;
  text?: string;      
  html?: string;      
}

export async function signingKeyRecordForEmail(fromEmail: string | undefined): Promise<KeyRecord | undefined> {
  if (!fromEmail) return undefined;

  const recs = await listKeyRecords();
  const lower = fromEmail.toLowerCase();

  // A key with several User IDs signs for each of them, not only its first.
  const boundRecords: KeyRecord[] = [];
  for (const r of recs) {
    if ((await keyRecordEmails(r)).includes(lower)) boundRecords.push(r);
  }

  const eligibleRecords = boundRecords.filter((r) => r.capabilities?.canSign !== false);

  if (eligibleRecords.length === 0) {
    return boundRecords[0];
  }

  return eligibleRecords.find((r) => r.main === true) || eligibleRecords[0];
}
  
async function blobToBytes(blob: Blob): Promise<Uint8Array> {
  return new Uint8Array(await blob.arrayBuffer());
}

export async function resolveIntent(req:any) {
  const pick = (...vals:any[]) => {
    for (const v of vals) if (typeof v === 'boolean') return v;
    return undefined;
  };
  let sign = pick(req.sign, req.smimeSign, req.intent && req.intent.sign, req.smime && req.smime.sign);
  let encrypt = pick(req.encrypt, req.smimeEncrypt, req.intent && req.intent.encrypt, req.smime && req.smime.encrypt);

  if (sign === undefined && encrypt === undefined) {
    const stored = (await host.storage.get(INTENT_KEY)) || {};
    sign = typeof stored.sign === 'boolean' ? stored.sign : settings().defaultSign;
    encrypt = typeof stored.encrypt === 'boolean' ? stored.encrypt : settings().defaultEncrypt;
  }
  if ((sign || encrypt) && (await listKeyRecords()).length === 0) {
    // No key at all: the user never set OpenPGP up. The toolbar only asks
    // them to import a key, so the sign/encrypt defaults can't be turned
    // off there; send plain mail. Admin policies that require a key
    // (forceEncryption, blockUntilDefaultKeyIsAvailable) are checked apart.
    return { sign: false, encrypt: false };
  }
  return { sign: !!sign, encrypt: !!encrypt };
}

async function fetchAttachments(req: ComposeRequest) {
  const list = req.attachments || [];
  const out = [];
  for (const att of list) {
    if (!att || !att.blobId) continue;
    try {
      const bytes = await host.jmap.fetchBlob(att.blobId, { name: att.name, type: att.type });
      out.push({
        filename: att.name || 'attachment',
        contentType: att.type || 'application/octet-stream',
        content: bytes,
      });
    } catch (err) {
      host.log.warn('attachment fetch failed', att.name, err);
      throw new Error(`${host.i18n.t('error.attachment_read_failed_prefix')}${att.name || ''}${host.i18n.t('error.attachment_read_failed_suffix')}`);
    }
  }
  return out;
}
    
export async function onComposeSend(req: ComposeRequest): Promise<boolean | undefined> {
  if (!req || typeof req !== 'object') return undefined;

  if(await config('forceEncryption') === true && !(await getDefaultKeyRecord())){
    host.toast.error(host.i18n.t('prompt.no_default_key.message_sending'));
    return false;
  }
  if(await config('blockUntilDefaultKeyIsAvailable') === true && !(await checkIsKeyUnlocked())){
    host.toast.error(host.i18n.t('prompt.block_until_default_key_is_available.message_sending'));
    return false;
  }
  let justDecryptedAttachments = false;

  const { sign, encrypt } = await resolveIntent(req);
  // if neither signing nor encrypting is requested, and if drafts were not encrypted, we can just let the email go through without any PGP processing.
  // if drafts are encrypted, we still need to process the email to ensure that the attachments are decrypted before sending.
  if (!sign && !encrypt){
    if(!settings().encryptDrafts && !await config('forceDraftAndAttachmentsEncryption')){
      return undefined;
    }else{
      justDecryptedAttachments = true;
    }
  }
  if (!(await isCapable())) {
    host.toast.error(host.i18n.t('error.not_privileged_tier'));
    return false;
  }

  try {
    const identityId = req.identityId || req.identity || '';

    if (!identityId) throw new Error(host.i18n.t('error.no_identity'));

    const from = { addr: req.fromEmail, name: req.fromName };

    if (!from.addr) throw new Error(host.i18n.t('error.no_sender_address'));

    const allRecipientEmails = [...new Set([...emailsOf(req.to), ...emailsOf(req.cc), ...emailsOf(req.bcc)])];
    if (allRecipientEmails.length === 0) {
      throw new Error(host.i18n.t('error.no_recipients'));
    }

    // Single unified Message-ID for the triptych (network + sent)
    const domain = from.addr.split('@')[1] || 'localhost';
    const messageId = `<${crypto.randomUUID()}@${domain}>`;

    let keyRecord: KeyRecord | undefined = undefined;
    if (sign || encrypt) {
      keyRecord = await signingKeyRecordForEmail(from.addr);
    }

    if ((sign || encrypt) && !keyRecord) {
      host.toast.error(`${host.i18n.t('error.no_key_for_email_prefix')}${from.addr}${host.i18n.t('error.no_key_for_email_suffix')}`);
      return false;
    }

    const currentKeyRecord = keyRecord as KeyRecord;

    // 1. Public key detection for recipients (To, Cc, and Bcc combined)
    let pgpRecipients: string[] = [];
    let nonPgpRecipients: string[] = [];
    let foundKeys: Record<string, string> = {};

    if (encrypt) {
      const { found, missing } = await recipientKeysFor(allRecipientEmails);
      foundKeys = found;
      pgpRecipients = Object.keys(found);
      nonPgpRecipients = missing;
    } else {
      nonPgpRecipients = [...allRecipientEmails];
    }

    // Retrieve the signing private key if required
    let signingKeyForPgp: openpgp.PrivateKey | undefined = undefined;
    let session = undefined;

    if (sign) {
      session = await fetchKeyFromBackground(currentKeyRecord.id);
      if (!session || !session.signingKey) {
        host.toast.error(host.i18n.t('error.key_locked'));
        return false;
      }
      signingKeyForPgp = await clearArmoredPrivateKeyToPrivateKey(session.signingKey);
    }

    // 2. Build base clear MIME message
    const attachments = await fetchAttachments(req);
    if (settings().encryptDrafts == true || await config('forceDraftAndAttachmentsEncryption') == true) {
      const { keyRecords, unlockedKeys } = await unlockedDecryptMaps();
      const decryptedAttachments = await Promise.all(
        attachments.map(async (attachment) => {
          const { mimeBytes } = await pgpDecrypt({
            cmsBytes: attachment.content,
            keyRecords,
            unlockedKeys,
          });

          return {
            ...attachment,
            content: mimeBytes
          };
        })
      );

      attachments.splice(0, attachments.length, ...decryptedAttachments);
    }

    if (settings().alwaysSendPubKey && currentKeyRecord?.publicKey && !justDecryptedAttachments) {
      attachments.push({
        filename: `${from.addr}_publickey.asc`,
        contentType: 'application/pgp-keys',
        content: new TextEncoder().encode(currentKeyRecord.publicKey),
      });
    }

    // Note: Do NOT pass req.bcc to buildMimeMessage to prevent the Bcc header from being exposed in the MIME body
    const clearMimeBytes = buildMimeMessage({
      from,
      to: req.to,
      cc: req.cc,
      subject: req.subject || '',
      textBody: req.textBody || req.text || '',
      htmlBody: req.htmlBody || req.html || '',
      inReplyTo: req.inReplyTo,
      references: req.references,
      attachments,
    });
    // Build a version of the clear MIME message without headers for signing without encrypting purposes
     const clearMimeBytesWithoutHeaders = buildMimeMessage({
      from,
      to: req.to,
      cc: req.cc,
      subject: req.subject || '',
      textBody: req.textBody || req.text || '',
      htmlBody: req.htmlBody || req.html || '',
      inReplyTo: req.inReplyTo,
      references: req.references,
      attachments,
    }, false);

    const plan = planDeliveries({ to: req.to, cc: req.cc, bcc: req.bcc, encrypt, foundKeys });
    const hasEncryptedCopy = !!plan.visiblePgp || plan.bcc.some((copy) => copy.key);

    const baseHeaders = { from, subject: req.subject || '', inReplyTo: req.inReplyTo };
    const encryptedHeaders = { ...baseHeaders, references: req.references, messageId };
    const clearHeaders = hasEncryptedCopy
      ? { ...baseHeaders, references: [...(req.references || []), messageId], messageId: messageId.replace('@', '-clear@') }
      : encryptedHeaders;

    let signatureBlob: Blob | undefined;
    const clearCopy = async (to: any[], cc: any[]): Promise<Blob> => {
      if (sign && signingKeyForPgp) {
        signatureBlob ??= await pgpSignDetached(clearMimeBytesWithoutHeaders, signingKeyForPgp);
        return wrapAsPgpMimeSigned(clearMimeBytesWithoutHeaders, signatureBlob, { ...clearHeaders, to, cc });
      }
      return wrapAsClearMessage(clearMimeBytesWithoutHeaders, { ...clearHeaders, to, cc });
    };
    const encryptedCopy = async (keys: string[], to: any[], cc: any[]): Promise<Blob> => {
      const encryptedBlob = await pgpEncrypt(clearMimeBytes, keys, currentKeyRecord.publicKey, signingKeyForPgp);
      return wrapAsPgpMimeEncrypted(encryptedBlob, { ...encryptedHeaders, to, cc });
    };

    const deliveries: Array<{ blob: Blob; envelopeRecipients: string[] }> = [];
    if (plan.visiblePgp) {
      const { keys, to, cc, envelope } = plan.visiblePgp;
      deliveries.push({ blob: await encryptedCopy(keys, to, cc), envelopeRecipients: envelope });
    }
    if (plan.visibleClear) {
      const { to, cc, envelope } = plan.visibleClear;
      deliveries.push({ blob: await clearCopy(to, cc), envelopeRecipients: envelope });
    }
    for (const copy of plan.bcc) {
      const blob = copy.key ? await encryptedCopy([copy.key], req.to, req.cc) : await clearCopy(req.to, req.cc);
      deliveries.push({ blob, envelopeRecipients: [copy.email] });
    }

    if (deliveries.length === 1 && plan.visiblePgp) {
      const rawBytes = await blobToBytes(deliveries[0].blob);
      await host.jmap.sendRaw(bytesArrayBuffer(rawBytes), identityId, { envelopeRecipients: deliveries[0].envelopeRecipients });
    } else {
      for (const delivery of deliveries) {
        const bytes = await blobToBytes(delivery.blob);
        await host.jmap.submitRaw(bytesArrayBuffer(bytes), identityId, { envelopeRecipients: delivery.envelopeRecipients });
      }

      const sentHeaders = { ...encryptedHeaders, to: req.to, cc: req.cc, bcc: req.bcc };
      const sentEnvelopeBlob = justDecryptedAttachments
        ? wrapAsClearMessage(clearMimeBytesWithoutHeaders, sentHeaders)
        : wrapAsPgpMimeEncrypted(
            await pgpEncrypt(clearMimeBytes, [], currentKeyRecord.publicKey, signingKeyForPgp),
            sentHeaders,
          );
      const sentBytes = await blobToBytes(sentEnvelopeBlob);
      await host.jmap.importRaw(bytesArrayBuffer(sentBytes), ['sent']);
    }

    // Confirmation toasts: report what was sent, not what was asked for.
    // Encryption only reaches recipients with a public key: all of them in
    // scenario A, some in B, none in C (clear or only signed on the wire).
    if (encrypt && nonPgpRecipients.length === 0) {
      host.toast.success(sign ? host.i18n.t('success.sent_signed_encrypted') : host.i18n.t('success.sent_encrypted'));
    } else if (encrypt && pgpRecipients.length > 0) {
      host.toast.warning(host.i18n.t('warn.sent_partially_encrypted'));
    } else if (encrypt) {
      host.toast.warning(sign ? host.i18n.t('warn.sent_signed_not_encrypted') : host.i18n.t('warn.sent_not_encrypted'));
    } else if(justDecryptedAttachments) {
      host.toast.success(host.i18n.t('success.sent_clear'));
    } else {
      host.toast.success(host.i18n.t('success.sent_signed'));
    }

    await host.storage.set(INTENT_KEY, {});
    return false;
  } catch (err: any) {
    host.log.error('onComposeSend failed', err);
    const errMsg = err && err.message ? err.message : String(err);
    host.toast.error(`${host.i18n.t('error.send_failed_prefix')}${errMsg}`);
    return false;
  }
}