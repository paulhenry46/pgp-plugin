import { requestCustomSecret } from "../../pgp/session-broadcast.ts";
import { getCurrentAccountId } from "../../util.ts";
import host from '@plugin-host';
import { initAurionAPI } from '../utils.ts';
import { processSecret } from '../secrets/sender.ts';
import { config, settings } from '../../shared.ts';
import { sendToBridgeIframe } from '../secrets/sender.ts';

export async function fetchCryptDriveSecret(): Promise<string | null> {
  const {secret} = await requestCustomSecret('cryptpad-plugin', await getCurrentAccountId() || '')
  return secret;
}

export async function fetchCryptDriveTreeSecret(): Promise<string | null> {
  const {secret} = await requestCustomSecret('cryptpad-tree', await getCurrentAccountId() || '')
  return secret;
}


export async function openCryptpad(logOutAll: boolean = false){
          const cryptpadDomain = await config('CryptpadURL');
          await sendDATAtoCryptpad(cryptpadDomain, logOutAll);
    
          host.ui.openExternalUrl(`${cryptpadDomain}/login?from=aurion`);
          if(logOutAll){
            await host.storage.set('logoutAsked', Date.now());
            await host.storage.set('forceLogout', Date.now());
            host.user.logout()
          }
}

export async function sendDATAtoCryptpad(cryptpadDomain: string, logOutAll: boolean = false){
          const secret = await fetchCryptDriveSecret();
          if (!secret) {
            host.toast.error("Unable to retrieve secret. Please ensure your default key is unlocked and try again.");
            return;
          }
    
          const { ciphertextHex, ivHex, seedHex } = await processSecret(secret);
    
          const treeSecret = await fetchCryptDriveTreeSecret();
          if (!treeSecret) {
            host.toast.error("Unable to retrieve tree secret. Please ensure your default key is unlocked and try again.");
            return;
          }
          const api = await initAurionAPI();
          const { ciphertextHex: treeCiphertextHex, ivHex: treeIvHex, seedHex: treeSeedHex } = await processSecret(treeSecret);
          const {id: treeId} = await api.createBridgeSecret(treeCiphertextHex);
    
          const accounts = await host.user.getAccounts();
          const defaultAccount = accounts.find((acc: any) => acc.isConnected && acc.isDefault);
    
          if (!defaultAccount) {
            host.toast.error("No default connected account found.");
            return;
          }
    
          const { avatarColor, email, serverUrl } = defaultAccount;
          const { id } = await api.createBridgeSecret(ciphertextHex);
    
          await sendToBridgeIframe(cryptpadDomain + '/bridge-minimal.html', cryptpadDomain, {
            type: 'WRITE_SECRET',
            secret: { id, seed: seedHex, iv: ivHex },
            mail: email,
            server: serverUrl,
            color: avatarColor,
            dangerousTreeSecretStorage : settings().StoreDangerous && await config('allowPersistentKeys') === true,
            treeSecret: { id: treeId, seed: treeSeedHex, iv: treeIvHex },
            aurionToken: api.getToken(),
            logoutAll: logOutAll ? Date.now() : false,
          });
}