import { initAurionAPI } from "../utils.ts";
import * as openpgp from 'openpgp';
import { unwrapRecoveryKey } from "./crypto.ts";
import { lookup } from '../../pgp/server.ts';
import { RecoveryKeyEntry } from "../api.ts";

export async function addUserKeytoRkey(currentPassword : string, email: string){
    const aurionApi = await initAurionAPI();
    const { recovery_keys } = await aurionApi.getRecoveryKeys();
    const passEntry = recovery_keys.find((k) => k.type === 'pass');

  if (!passEntry) {
    throw new Error('No password recovery key found in recovery vault');
  }
    const recoveryKeyBytes = await unwrapRecoveryKey(passEntry, currentPassword);

    // 3. Preparation of binary payload
      const message = await openpgp.createMessage({ binary: recoveryKeyBytes });
    
      // 4. Configuration of symmetric algorithm (Session Key)
      const algorithm = openpgp.enums.symmetric.aes256;
      const keyArmored = (await lookup(email)).armored;
      if(!keyArmored){
        throw new Error(`No public key found for ${email}`);
      }

      const encryptionKeys: openpgp.PublicKey[] = [];
     const parsedKey = await openpgp.readKey({ armoredKey: keyArmored });
    encryptionKeys.push(parsedKey);
    
      // 5. Dynamic configuration of options object for openpgp.encrypt
      const encryptOptions: any = {
        message,
        encryptionKeys,
        config: { 
          preferredSymmetricAlgorithm: algorithm 
        }
      };
      // 6. End-to-end encryption
      const encryptedArmored = await openpgp.encrypt(encryptOptions);
      const hash = await sha256Hex(crypto.randomUUID());

  const entry:RecoveryKeyEntry = {
    id: 'user-'+email,
    type: "user",
    alg: "PGP",
    user_mail: email,
    ciphertext: encryptedArmored,
    hash,
  }
  return await aurionApi.addOrReplaceRecoveryKeys([entry]);
}

 async function sha256Hex(input: string): Promise<string> {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(input))
  return Array.from(new Uint8Array(digest))
    .map((b) => b.toString(16).padStart(2, "0"))
    .join("")
}