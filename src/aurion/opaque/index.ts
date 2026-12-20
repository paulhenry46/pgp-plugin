// used to auth and change password

import * as opaque from "@serenity-kit/opaque";
import { config } from "../../shared.ts";
import host from '@plugin-host';
import { initAurionAPI } from "../utils.ts";

/*
* Change password with SSO API
*/
export async function changePasswordAurionProcess(username :string, oldPassword :string, newPassword :string) {
  await opaque.ready;
  const SSOURL = await config('SSOURL'); 
  try {
    // =========================================================================
    // ÉTAPE 1 : Generate new RECORD 
    // =========================================================================
    
    const { clientRegistrationState, registrationRequest } = opaque.client.startRegistration({ 
      password: newPassword 
    });

    const resStart = await host.http.fetch(SSOURL + "/api/changePassword/init", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ username, registrationRequest }),
    });
    if (!resStart.ok) throw new Error("Échec de l'initialisation du nouveau mot de passe.");
    const { registrationResponse } = JSON.parse(resStart.bodyText);

    const { registrationRecord: newRecord } = opaque.client.finishRegistration({
      clientRegistrationState,
      registrationResponse,
      password: newPassword,
    });


    // =========================================================================
    // AUTH with OLD PASSWORD to get KE3 (proof) for server
    // =========================================================================

    const { clientLoginState, startLoginRequest } = opaque.client.startLogin({ 
      password: oldPassword 
    });

    const resInit = await host.http.fetch(SSOURL + "/api/changePassword/auth", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ username, startLoginRequest }),
    });
    if (!resInit.ok) throw new Error("Échec de l'initialisation de l'authentification.");
    const { sessionId: opaqueSessionId, loginResponse } = JSON.parse(resInit.bodyText);

    const loginResult = opaque.client.finishLogin({
      clientLoginState,
      loginResponse,
      password: oldPassword,
    });

    if (!loginResult) {
      throw new Error("L'ancien mot de passe est incorrect.");
    }
    const { finishLoginRequest: opaqueKe3 } = loginResult;


    // =========================================================================
    // SEND new RECORD + KE3 to server to change password
    // =========================================================================

    const resChange = await host.http.fetch(SSOURL + "/api/changePassword/change", {
      method: "POST",
      headers: { 
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        username,
        opaqueSessionId,
        opaqueKe3,
        newRecord,
        coreAPIToken: (await initAurionAPI()).token,
      }),
    });

    const finalResult = await JSON.parse(resChange.bodyText);

    if (!resChange.ok) {
      throw new Error(finalResult.error || "Erreur lors du changement de mot de passe.");
    }

    console.log("Password successfully changed");
    return finalResult; // { success: true }

  } catch (error) {
    console.error("Erreur lors du changement de mot de passe:", error);
    throw error;
  }
}

export async function changePasswordAurionProcessRecovery(username :string, newPassword :string, threeWordsHash :string) {
  await opaque.ready;
  const SSOURL = await config('SSOURL'); 
  try {
    // =========================================================================
    // ÉTAPE 1 : Generate new RECORD 
    // =========================================================================
    
    const { clientRegistrationState, registrationRequest } = opaque.client.startRegistration({ 
      password: newPassword 
    });

    const resStart = await host.http.fetch(SSOURL + "/api/changePassword/init", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ username, registrationRequest }),
    });
    if (!resStart.ok) throw new Error("Échec de l'initialisation du nouveau mot de passe.");
    const { registrationResponse } = JSON.parse(resStart.bodyText);

    const { registrationRecord: newRecord } = opaque.client.finishRegistration({
      clientRegistrationState,
      registrationResponse,
      password: newPassword,
    });



    // =========================================================================
    // SEND new RECORD + KE3 to server to change password
    // =========================================================================

    const resChange = await host.http.fetch(SSOURL + "/api/changePassword/change", {
      method: "POST",
      headers: { 
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        username,
        newRecord,
        threeWordsHash,
        coreAPIToken: (await initAurionAPI()).token,
      }),
    });

    const finalResult = await JSON.parse(resChange.bodyText);

    if (!resChange.ok) {
      throw new Error(finalResult.error || "Erreur lors du changement de mot de passe.");
    }

    console.log("Password successfully changed");
    return finalResult; // { success: true }

  } catch (error) {
    console.error("Erreur lors du changement de mot de passe:", error);
    throw error;
  }
}