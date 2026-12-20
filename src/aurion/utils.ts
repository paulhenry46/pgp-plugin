import { AurionAPI } from './api.ts';
import { readSecret, getToken, setToken, removeSecret, clearDangerousStorage, loadDangerousPassphrases, getKeyRecord, persistPassphraseToDangerousStorage, readTempToken, deleteAllKeyRecords, getPluginsDataForAccount, getPluginsData, savePluginData, deleteAllPluginsData, KeyRecord, readRecovery } from '../storage.ts';
import  host  from '@plugin-host';
import { 
  listKeyRecords, 
  saveKeyRecord, 
  deleteKeyRecord, 
  clearAllMessageCache, 
  saveMessageCache, 
} from '../storage.ts';
import { EncryptionAtRestConfig, generateUUID, PublicKeyInput } from '../util.ts';
import { consumeSecret } from './secrets/client.ts';
import { config, settings } from '../shared.ts';
import * as openpgp from 'openpgp';
import { broadcastUnlockKey } from '../pgp/session-broadcast.ts';
import { importOpenPgpPrivateKey, unlockPrivateKey } from '../pgp/import.ts';
import {CHANNEL_NAME} from '../pgp/session-broadcast.ts';
import { broadcastInitializeMasterPass, getMasterPass, initAurionBackgroundSessionListener } from './session-broadcast.ts';
import { sendToBridgeIframe } from './secrets/sender.ts';
import { recoverAccount } from './recovery.ts';

export async function initAurionAPI(): Promise<AurionAPI> {
  const baseUrl: string =  await config('AurionURL');
  host.log.info(`Initializing AurionAPI with base URL: ${baseUrl}`);
  const api = new AurionAPI(baseUrl);

        const token = await getToken();
        if(token){
            api.setToken(token);
        }else{
            console.log("No token found for Aurion API. Did you run activateAurionAPI() first?");
        }
    
    return api;
}

export async function activateAurionAPI(): Promise<boolean> {
  initAurionBackgroundSessionListener();
  const baseUrl: string =  await config('AurionURL');
  host.log.info(`Initializing AurionAPI with base URL: ${baseUrl}`);
  const api = new AurionAPI(baseUrl);
  let locked = true;
  
    const secret = await readSecret();
    const tempToken = await readTempToken();
    let masterPass: string | undefined = undefined;
    if (secret && tempToken) {
      if(await config('ExternalSSO') !== true){// in case of external sso, we don't have password from auth step, user need to put its aurion password.
        masterPass = await consumeSecret(secret.id);
      }
        
        const data = await api.login(tempToken);
        await setToken(data.token);
        await removeSecret();
        
    }else{
        // if no secret look for jwt token
        const token = await getToken();
        if(token){
            api.setToken(token);
        }else{
            console.log("No token found for Aurion API. State", secret, tempToken);
        }
    }

      await syncfromAurion(api);
      await GiveSSOTokenToSSO(api);
      if(await readRecovery()){
        console.log("Recovery mode detected");
        // in the case of recovery, the master string is a JSON string containing the hkdf bytes and the new password to set.
        const {secret: hkdf, newPassword: newPass, threeWordsHash} = JSON.parse(masterPass || '{}')
        console.log("raw data", masterPass);
        console.log("Recovery data:", hkdf, newPass, threeWordsHash);
        void recoverAccount(hkdf, newPass, threeWordsHash);
        return false;
      }
      if(masterPass){
        await restoreKeys(masterPass);
        locked = false;
      }
    return locked;
}

async function restoreKeys(masterPass: string): Promise<void> {

  try {
    broadcastInitializeMasterPass(masterPass);
    console.log("Broadcasted masterPass to background session listener.");
    const keys = await listKeyRecords()
    // we assume all keys have the same master password, so we use the provided masterPass to unlock them. 
    // Indeed, in Aurion context, the master password is used to generate keys.
    
    if (keys.length > 0) {
      for (const rec of keys) {
        if(rec.recovery === true) continue; // Skip recovery keys
          // This naturally calls `getIndex` inside unlockPrivateKey and loads RAM
          const { unlockedPrivateKey, signingKey, decryptionKey, aesKey, hmacKey } = await unlockPrivateKey(rec, masterPass, true);

          broadcastUnlockKey({ 
        id: rec.id, 
        unlockedPrivateKey, 
        signingKey, 
        decryptionKey ,
        aesKey: aesKey,
        hmacKey: hmacKey
      });

      if (settings().StoreDangerous && await config('allowPersistentKeys') === true) {
        await persistPassphraseToDangerousStorage(rec.id, masterPass).catch(console.error);
      }
      
      }
      // Broadcast unlock status to other listeners
      const channel = new BroadcastChannel(CHANNEL_NAME);
      channel.postMessage({ type: 'KEY_UPDATED', isUnlocked: true });
      channel.close();
    }
  } catch (err) {
    host.log.error('Failed to auto-unlock keys from dangerous storage:', err);
  }
}


async function syncfromAurion(api: AurionAPI): Promise<void> {
  // 1. Récupération des données du coffre-fort distant
  const vaultData = await api.getVault();
  console.log("Vault data from Aurion:", vaultData);

  const remoteKeys = vaultData.keys || [];
  const remoteMessageCache = vaultData.messageCache || [];

  // ==========================================
  // 2. cache  sync
  // ==========================================
  await clearAllMessageCache();
  for (const item of remoteMessageCache) {
    await saveMessageCache(item);
  }

  // ==========================================
  // 3. Private keys sync
  // ==========================================

  await deleteAllKeyRecords();
  for (const remoteKey of remoteKeys) {
    await saveKeyRecord(remoteKey, false);
  }

  await deleteAllPluginsData();
  for (const pluginData of vaultData.pluginsData) {
    // remove part after ___ of the id if it exists, to avoid duplicates
    const cleanId = pluginData.id.split('___')[0];
    pluginData.id = cleanId;
    await savePluginData(pluginData.id, pluginData.data, pluginData.accountId);
  }

}

export async function syncKeysToAurion(api: AurionAPI): Promise<{status: string;}> {
  return await api.updateKeys(await listKeyRecords(), await getPluginsData());
}

export async function syncPluginDataToAurion(api: AurionAPI): Promise<{status: string;}> {
  return await api.updateKeys([], await getPluginsData());
}

async function GiveSSOTokenToSSO(api: AurionAPI): Promise<boolean> {
  try {
    const token = api.getToken();

    if (!token) {
      host.toast.error("Unable to retrieve token. Please ensure your default key is unlocked and try again.");
      return false;
    }

    const ssoDomain = await config('SSOURL');

    await sendToBridgeIframe(
      `${ssoDomain}/sso_bridge.html`,
      ssoDomain,
      { type: 'WRITE_SSO_TOKEN', token }
    );

    return true;
  } catch (error) {
    host.toast.error(`An error occurred while transfering the SSO TOKEN: ${error}`);
    return false;
  }
}


export async function generateKeyOnActivate() {
    try {
      const account = (await host.user.getAccounts())[0]
      const data = {pass: '', email: account.email, name: account.username}
          if(!data.pass || data.pass.trim() === ""){
            const masterPass = await getMasterPass();
            if(masterPass){
            //AURION there is no pass, so we get from ram the MasterPass
            data.pass = masterPass;
            }
          }
          if(!data.pass || data.pass.trim() === ""){
            host.toast.error('error when gnerating key, no passphrase provided');
            return;
          }
      let privateKey: string;

      if (settings().generateKey == 'ed25519Legacy') {
        ({ privateKey } = await openpgp.generateKey({
          type: 'ecc',
          curve: 'ed25519Legacy',
          userIDs: [{ name: data.name, email: data.email }],
          subkeys: [
            {
              type: 'ecc',
              curve: 'curve25519Legacy',
              sign: false
            }
          ],
          format: 'armored'
        }));
      } else if (settings().generateKey == 'curve25519') {
        ({ privateKey } = await openpgp.generateKey({
          type: 'curve25519',
          userIDs: [{ name: data.name, email: data.email }],
          subkeys: [{ type: 'curve25519', sign: false }],
          format: 'armored'
        }));
      } else {
        ({ privateKey } = await openpgp.generateKey({
          type: 'rsa',
          rsaBits: 4096,
          userIDs: [{ name: data.name, email: data.email }],
          format: 'armored'
        }));
      }
      //if there is not default key, set this one as default
      // Check for an existing default key
      let keyRecord = (await importOpenPgpPrivateKey(String(privateKey), data.pass, data.pass, data.pass )).keyRecord;

        await handleSetServerSideEncryption(keyRecord);

      // Save the key record with the appropriate flags
      keyRecord = {...keyRecord,
        default: true,
        main: true,
        recoverable: false,
        serverSide: true
      };

    await saveKeyRecord(keyRecord);

    const unlockedSession = await unlockPrivateKey(keyRecord, data.pass);

    broadcastUnlockKey({ 
      id: keyRecord.id, 
      unlockedPrivateKey: unlockedSession.unlockedPrivateKey, 
      signingKey: unlockedSession.signingKey, 
      decryptionKey: unlockedSession.decryptionKey,
      aesKey: unlockedSession.aesKey,
      hmacKey: unlockedSession.hmacKey
    });

      
      host.toast.success(host.i18n.t('settings.success.key_generated'));
    } catch (err: any) {
      host.toast.error(host.i18n.t('settings.error.generic_failure', { message: err.message }));
    }
}


async function handleSetServerSideEncryption(k: KeyRecord) {
    try {
        const pkey = k.publicKey;
        const inputPayload: PublicKeyInput ={
          description: "Key imported by PGP True E2E Bulwark Plugin",
          key: pkey,
        }
        const pkeyId = await host.crypto.createPublicKey(inputPayload);
        const configInput: EncryptionAtRestConfig = {  
          type: "Aes256",
          publicKeyId: pkeyId,
        }
        await host.crypto.setEncryptionAtRest(configInput);

    } catch (err) {
      const error = err as Error;
      host.toast.error(host.i18n.t('settings.error.generic', { message: error?.message ? error.message : String(err) }));
    }
}

export function base64ToBufferBytes(base64: string): Uint8Array  {
  const binaryString = atob(base64);
  const len = binaryString.length;
  const bytes = new Uint8Array(len);
  for (let i = 0; i < len; i++) {
    bytes[i] = binaryString.charCodeAt(i);
  }
  return bytes;
}