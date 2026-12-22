import host from '@plugin-host';
import { initAurionAPI, syncKeysToAurion } from '../utils.ts';
import { hexToBuffer } from '../secrets/common.ts';
import { getAllMessageCache, getDefaultKeyRecord } from '../../storage.ts';
import { unlockPrivateKeyFromHKDFKey } from '../../pgp/import.ts';
import { broadcastUnlockKey } from '../../pgp/session-broadcast.ts';
import { fetchCryptDriveSecret, sendDATAtoCryptpad } from '../cryptpad/utils.ts';
import { processSecret, sendToBridgeIframe } from '../secrets/sender.ts';
import { config } from '../../shared.ts';
import { changePasswordAurionProcessRecovery } from '../opaque/index.ts';
import { changePasswordRecovery } from '../../pgp/change-passphrase.ts';
import { hashAuthPassword } from './crypto.ts';
import { AurionAPI } from '../api.ts';


async function fetchSecretOrToast(label: 'old' | 'new'): Promise<string | null> {
  const secret = await fetchCryptDriveSecret();
  if (!secret) {
    host.toast.error(
      host.i18n.t('settings.error.generic_failure', {
        message: `Unable to fetch ${label} secret`,
      }),
    );
    return null;
  }
  return secret;
}

async function rotateCryptpadSecret(
  api: AurionAPI,
  oldSecret: string,
  newSecret: string,
): Promise<string> {
  const [oldData, newData] = await Promise.all([
    processSecret(oldSecret),
    processSecret(newSecret),
  ]);

  const [{ id: oldId }, { id: authId }, { id: newId }] = await Promise.all([
    api.createBridgeSecret(oldData.ciphertextHex),
    api.createBridgeSecret(oldData.ciphertextHex),
    api.createBridgeSecret(newData.ciphertextHex),
  ]);

  const cryptpadDomain = await config('CryptpadURL');
  await sendDATAtoCryptpad(cryptpadDomain);// to avoid logout because tree sync doens't have a valid key.
  await sendToBridgeIframe(`${cryptpadDomain}/bridge-minimal.html`, cryptpadDomain, {
    type: 'CHANGE_SECRET',
    authSecret: { id: authId, seed: oldData.seedHex, iv: oldData.ivHex },
    oldSecret: { id: oldId, seed: oldData.seedHex, iv: oldData.ivHex },
    newSecret: { id: newId, seed: newData.seedHex, iv: newData.ivHex },
  });

  return cryptpadDomain;
}

export async function recoverAccount(
  masterKeyBytesHex: string,
  newPassword: string,
  threeWordsHash: string,
) {
  const masterKeyBytes = hexToBuffer(masterKeyBytesHex);
  const rec = await getDefaultKeyRecord();
  if (!rec) {
    throw new Error('No default key found for this account.');
  }

  const unlocked = await unlockPrivateKeyFromHKDFKey(rec, masterKeyBytes);
  broadcastUnlockKey({ id: rec.id, ...unlocked });

  const oldSecret = await fetchSecretOrToast('old');
  if (!oldSecret) return;

  await changePasswordRecovery(rec.id, masterKeyBytes, newPassword);

  const newSecret = await fetchSecretOrToast('new');
  if (!newSecret) return;

  const api = await initAurionAPI();
  const cryptpadDomain = await rotateCryptpadSecret(api, oldSecret, newSecret);

  await syncKeysToAurion(api);
  await api.clearMessageCache();
  await api.deleteTree();
  await api.addMessages(await getAllMessageCache());

  const username = rec.email.split('@')[0];
  const newHash = await hashAuthPassword(username, newPassword);
  await changePasswordAurionProcessRecovery(username, newHash, threeWordsHash);

  host.toast.success('Your passphrase has been successfully changed!');
  await host.ui.confirm({
    title: host.i18n.t('settings.cryptpad.popup_title'),
    message: host.i18n.t('settings.cryptpad.popup_message'),
    confirmLabel: host.i18n.t('settings.cryptpad.ok'),
  });
  host.ui.openExternalUrl(`${cryptpadDomain}/login?from=aurion`);
  host.toast.success(
    host.i18n.t('settings.success.key_unlocked', {
      identity: rec.email || host.i18n.t('settings.label.generic_key'),
    }),
  );
}