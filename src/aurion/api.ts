import { KeyRecord, EncryptedMessageCache } from '../storage.ts';
import { bufferToBase64, base64ToBuffer, getCurrentAccountId } from '../util.ts';
import host from '@plugin-host';

export type AccountState = 'active' | 'held' | 'pending_password_reset';

export interface AuthUser {
  id: string;
  email: string;
  username?: string;
  state?: AccountState;
  created_at: string;
}

export interface LoginResponse {
  token: string;
  user: AuthUser;
}

export interface BridgeSecretCreated {
  id: string;
  expiresAt: string;
}

export interface BridgeSecretRetrieved {
  id: string;
  encryptedData: string;
}

export interface VaultTree {
  userId: string;
  encryptedPayload: string;
  createdAt: string;
  updatedAt: string;
}

export interface ProxyAccountInfo {
  id: string;
  username: string;
  state?: AccountState;
  created_at: string;
}

export interface ListProxiesResponse {
  proxy_for: ProxyAccountInfo[]; // Comptes sur lesquels l'utilisateur a procuration
  proxies: ProxyAccountInfo[];   // Comptes qui ont procuration sur l'utilisateur
}

export type ProxyTarget =
  | { proxyId: string; proxyUsername?: never }
  | { proxyUsername: string; proxyId?: never };

export type HoldTarget =
  | { targetUserId: string; targetUsername?: never }
  | { targetUsername: string; targetUserId?: never };

export interface UnlockCodeResponse {
  user_id: string;
  username: string;
  state: AccountState;
  unlock_code: string;
}

// ==========================================
// RECOVERY VAULT MODELS
// ==========================================

export type RecoveryKeyType = 'words' | 'pass' | 'user';

export interface KDFParams {
  m: number; // uint32 - Memory cost in KiB
  t: number; // uint32 - Time cost / iterations
  p: number; // uint8  - Parallelism degree
}

export interface EncryptedMasterKey {
  version: number;
  alg: string;
  iv: string;
  ciphertext: string;
  aad?: string;
}

export interface RecoveryKeyEntry {
  id?: string;
  type: RecoveryKeyType;
  alg: string;
  kdf?: string;
  kdf_params?: KDFParams;
  salt?: string;
  iv?: string;
  user_mail?: string;
  key_fingerprint?: string;
  ciphertext: string;
  hash?: string;
}

export interface AddRecoveryKeysRequest {
  format: string;
  keys: RecoveryKeyEntry[];
}

export interface AddRecoveryKeysResponse {
  status: string;
  recovery_keys: RecoveryKeyEntry[];
}

export interface ListRecoveryKeysResponse {
  recovery_keys: RecoveryKeyEntry[];
  updated_at?: string;
}

export interface UpsertMasterKeyRequest {
  format: string;
  version: number;
  encrypted_master_key: EncryptedMasterKey;
}

export interface UpsertMasterKeyResponse {
  status: string;
  version: number;
}

// Représentation réseau du Vault (où les ArrayBuffer/Uint8Array sont en string Base64)
export interface NetworkVaultPayload {
  format: string;
  version: number;
  createdAt: string;
  keys?: any[]; // KeyRecord avec des strings au lieu des ArrayBuffers
  messageCache?: any[]; // EncryptedMessageCache avec des strings
  pluginsData?: any[];
}

export type LogType =
  | 'password_changed'
  | 'recovery_requested_by_truster_user'
  | 'recovery_accessed_by_truster_user'
  | 'recovery_accessed_by_words'
  | 'account_placed_on_hold_by';

export interface UserLog {
  id: string;
  userId: string;
  createdAt: string;
  type: LogType | string;
  data: string;
}

export interface ListLogsParams {
  limit?: number;
  offset?: number;
  type?: LogType | string;
}

export interface ListLogsResponse {
  logs: UserLog[];
  limit: number;
  offset: number;
}

const base64ToUint8Array = (base64: string): Uint8Array => {
  const result = base64ToBuffer(base64);
  if (result) return new Uint8Array(result);
  return new Uint8Array();
};

export class AurionAPI {
  private baseUrl: string;
  public token: string | null = null;

  constructor(baseUrl: string) {
    this.baseUrl = baseUrl;
  }

  /**
   * Définit le token JWT à utiliser pour les requêtes authentifiées
   */
  public setToken(token: string) {
    this.token = token;
  }

  /**
   * Supprime le token JWT (Déconnexion)
   */
  public clearToken() {
    this.token = null;
  }

  public getToken(): string | null {
    return this.token;
  }

  /**
   * Fonction utilitaire interne pour faire les requêtes `fetch`
   */
  private async request<T>(endpoint: string, options: RequestInit = {}): Promise<T> {
    const method = (options.method || 'GET').toUpperCase();
    const fullUrl = `${this.baseUrl}${endpoint}`;
    host.log.info(`AurionAPI Request: ${method} ${fullUrl}`, options);

    // 1. Préparation des headers
    const headers: Record<string, string> = {
      'Content-Type': 'application/json',
      ...(options.headers as Record<string, string>),
    };

    if (this.token) {
      headers['Authorization'] = `Bearer ${this.token}`;
    }

    // 2. Execution via host.http.fetch (reçoit n'importe quel verbe HTTP : GET, POST, PUT...)
    const res = await host.http.fetch(fullUrl, {
      method,
      headers,
      body: typeof options.body === 'string' ? options.body : undefined,
    });

    // 3. Extraction et parsing du JSON
    let parsedData: any = null;
    if (res.bodyText) {
      try {
        parsedData = JSON.parse(res.bodyText);
      } catch {
        // Le corps n'est pas du JSON valide
      }
    }

    // 4. Traitement des erreurs HTTP
    if (!res.ok) {
      let errorMessage = `HTTP Error ${res.status}`;
      if (parsedData && parsedData.error) {
        errorMessage = parsedData.error;
      }
      if (res.status === 401 || parsedData?.action === 'logout') {
        this.clearToken();
        host.storage.set('logoutRequired', Date.now());
        host.user.logout();
      }
      throw new Error(errorMessage);
    }

    return parsedData as T;
  }

  // ==========================================
  // 1. AUTHENTICATION
  // ==========================================

  public async login(token: string): Promise<LoginResponse> {
    const data = await this.request<LoginResponse>('/api/auth/login', {
      method: 'POST',
      body: JSON.stringify({ token: token }),
    });

    // Auto-configuration du token après un login réussi
    this.setToken(data.token);
    return data;
  }

  public async getMe(): Promise<AuthUser> {
    return this.request<AuthUser>('/api/auth/me', {
      method: 'GET',
    });
  }

  // ==========================================
  // 2. PGP VAULT
  // ==========================================

  public async getVault(): Promise<{ keys: KeyRecord[]; messageCache: EncryptedMessageCache[], pluginsData: { id: string; data: any; accountId: string;}[] }> {
    const data = await this.request<NetworkVaultPayload>('/api/vault', {
      method: 'GET',
    });

    // Reconversion du JSON (Base64) vers les interfaces du plugin (ArrayBuffer/Uint8Array)
    const keys: KeyRecord[] = (data.keys || []).map((k: any) => ({
      ...k,
      encryptedPrivateKey: base64ToBuffer(k.encryptedPrivateKey),
      salt: base64ToBuffer(k.salt),
      iv: base64ToBuffer(k.iv),
      aesSalt: k.aesSalt ? base64ToBuffer(k.aesSalt) : undefined,
      webauthn: k.webauthn
        ? {
            credentialId: base64ToBuffer(k.webauthn.credentialId),
            encryptedPassphrase: base64ToBuffer(k.webauthn.encryptedPassphrase),
            iv: base64ToBuffer(k.webauthn.iv),
          }
        : undefined,
    }));

    const messageCache: EncryptedMessageCache[] = (data.messageCache || []).map((m: any) => ({
      ...m,
      encryptedPayload: base64ToUint8Array(m.encryptedPayload),
      iv: base64ToUint8Array(m.iv),
    }));

    const pluginsData: { id: string; data: any; accountId: string;}[] = (data.pluginsData || []).map((m: { id: string; data: any;}) => ({
      ...m,
      accountId: m.id.split('___')[1] || '',
    }));

    return { keys, messageCache, pluginsData };
  }

  public async getTree(): Promise<VaultTree> {
    return this.request<VaultTree>('/api/vault/tree', {
      method: 'GET',
    });
  }

  public async deleteTree(): Promise<{ status: string }> {
    return this.request<{ status: string }>('/api/vault/tree', {
      method: 'DELETE',
    });
  }

  public async addMessage(messageCache: EncryptedMessageCache): Promise<{ status: string }> {
    const networkCache = [
      {
        ...messageCache,
        encryptedPayload: bufferToBase64(messageCache.encryptedPayload),
        iv: bufferToBase64(messageCache.iv),
      },
    ];

    const payload: NetworkVaultPayload = {
      format: 'openpgp-plugin-backup',
      version: 7,
      createdAt: new Date().toISOString(),
      messageCache: networkCache,
    };

    return this.request<{ status: string }>('/api/vault', {
      method: 'POST',
      body: JSON.stringify(payload),
    });
  }

  public async addMessages(messageCaches: EncryptedMessageCache[]): Promise<{ status: string }> {
    const networkCache = messageCaches.map((messageCache) => ({
      ...messageCache,
      encryptedPayload: bufferToBase64(messageCache.encryptedPayload),
      iv: bufferToBase64(messageCache.iv),
    }));

    const payload: NetworkVaultPayload = {
      format: 'openpgp-plugin-backup',
      version: 7,
      createdAt: new Date().toISOString(),
      messageCache: networkCache,
    };

    return this.request<{ status: string }>('/api/vault', {
      method: 'POST',
      body: JSON.stringify(payload),
    });
  }

  public async deleteCachedMessages(messageIds: string[]): Promise<{ status: string; deleted: number }> {
    return this.request<{ status: string; deleted: number }>('/api/vault/cache/messages', {
      method: 'DELETE',
      body: JSON.stringify({ message_ids: messageIds }),
    });
  }

  public async clearMessageCache(): Promise<{ status: string; deleted: number }> {
    return this.request<{ status: string; deleted: number }>('/api/vault/cache', {
      method: 'DELETE',
    });
  }

  public async updateKeys(keys: KeyRecord[], pluginsData : {id: string; data: any; accountId: string; }[]): Promise<{ status: string }> {
    const networkKeys = keys?.map((k) => ({
      ...k,
      encryptedPrivateKey: bufferToBase64(k.encryptedPrivateKey),
      salt: bufferToBase64(k.salt),
      iv: bufferToBase64(k.iv),
      aesSalt: k.aesSalt ? bufferToBase64(k.aesSalt) : undefined,
      webauthn: k.webauthn
        ? {
            credentialId: bufferToBase64(k.webauthn.credentialId),
            encryptedPassphrase: bufferToBase64(k.webauthn.encryptedPassphrase),
            iv: bufferToBase64(k.webauthn.iv),
          }
        : undefined,
    }));

    const payload: NetworkVaultPayload = {
      format: 'openpgp-plugin-backup',
      version: 7,
      createdAt: new Date().toISOString(),
      keys: networkKeys,
      pluginsData
    };

    return this.request<{ status: string }>('/api/vault', {
      method: 'POST',
      body: JSON.stringify(payload),
    });
  }

  // ==========================================
  // 3. EPHEMERAL BRIDGE (RAM Store)
  // ==========================================

  public async createBridgeSecret(encryptedData: string, ttlSeconds: number = 300): Promise<BridgeSecretCreated> {
    return this.request<BridgeSecretCreated>('/api/bridge/secret', {
      method: 'POST',
      body: JSON.stringify({ encryptedData, ttlSeconds }),
    });
  }

  public async getBridgeSecret(id: string): Promise<BridgeSecretRetrieved> {
    // Note: Burn After Reading - une fois récupéré, le secret n'existe plus sur le serveur.
    return this.request<BridgeSecretRetrieved>(`/api/bridge/secret/${id}`, {
      method: 'GET',
    });
  }

  // ==========================================
  // 4. ACCOUNT PROXIES & EMERGENCY HOLD
  // ==========================================

  public async getProxies(): Promise<ListProxiesResponse> {
    return this.request<ListProxiesResponse>('/api/proxies', {
      method: 'GET',
    });
  }

  public async addProxy(target: ProxyTarget): Promise<{ message: string; proxy_id: string }> {
    const body =
      'proxyId' in target && target.proxyId
        ? { proxy_id: target.proxyId }
        : { proxy_username: target.proxyUsername };

    return this.request<{ message: string; proxy_id: string }>('/api/proxies', {
      method: 'POST',
      body: JSON.stringify(body),
    });
  }

  public async removeProxy(target: ProxyTarget): Promise<{ message: string }> {
    const body =
      'proxyId' in target && target.proxyId
        ? { proxy_id: target.proxyId }
        : { proxy_username: target.proxyUsername };

    return this.request<{ message: string }>('/api/proxies', {
      method: 'DELETE',
      body: JSON.stringify(body),
    });
  }

  public async holdAccount(target: HoldTarget): Promise<UnlockCodeResponse> {
    const body =
      'targetUserId' in target && target.targetUserId
        ? { target_user_id: target.targetUserId }
        : { target_username: target.targetUsername };

    return this.request<UnlockCodeResponse>('/api/proxies/hold', {
      method: 'POST',
      body: JSON.stringify(body),
    });
  }

  public async regenerateUnlockCode(target: HoldTarget): Promise<UnlockCodeResponse> {
    const body =
      'targetUserId' in target && target.targetUserId
        ? { target_user_id: target.targetUserId }
        : { target_username: target.targetUsername };

    return this.request<UnlockCodeResponse>('/api/proxies/regenerate-code', {
      method: 'POST',
      body: JSON.stringify(body),
    });
  }

  // ==========================================
  // 5. RECOVERY VAULT (USER ENDPOINTS)
  // ==========================================

  public async addOrReplaceRecoveryKeys(
    keys: RecoveryKeyEntry[],
    format: string = 'aurionmail-recovery-data',
  ): Promise<AddRecoveryKeysResponse> {
    if (!Array.isArray(keys) || keys.length === 0) {
      throw new Error('Recovery keys array must not be empty');
    }

    const payload: AddRecoveryKeysRequest = {
      format,
      keys,
    };

    return this.request<AddRecoveryKeysResponse>('/api/recovery-vault/keys', {
      method: 'POST',
      body: JSON.stringify(payload),
    });
  }

  public async getRecoveryKeys(): Promise<ListRecoveryKeysResponse> {
    return this.request<ListRecoveryKeysResponse>('/api/recovery-vault/keys', {
      method: 'GET',
    });
  }

  public async upsertRecoveryMasterKey(
    encryptedMasterKey: EncryptedMasterKey,
    version: number = 1,
    format: string = 'aurionmail-recovery-data',
  ): Promise<UpsertMasterKeyResponse> {
    const payload: UpsertMasterKeyRequest = {
      format,
      version,
      encrypted_master_key: encryptedMasterKey,
    };

    return this.request<UpsertMasterKeyResponse>('/api/recovery-vault/master-key', {
      method: 'PUT',
      body: JSON.stringify(payload),
    });
  }

  public async getLogs(params: ListLogsParams = {}): Promise<ListLogsResponse> {
    const search = new URLSearchParams();
    if (params.limit !== undefined) search.set('limit', String(params.limit));
    if (params.offset !== undefined) search.set('offset', String(params.offset));
    if (params.type) search.set('type', params.type);

    const query = search.toString();
    const endpoint = query ? `/api/logs?${query}` : '/api/logs';

    return this.request<ListLogsResponse>(endpoint, {
      method: 'GET',
    });
  }

  public async cancelRecoveryRequestLog(logId: string): Promise<UserLog> {
    if (!logId.trim()) {
      throw new Error('logId is required');
    }

    return this.request<UserLog>(
      `/api/logs/${encodeURIComponent(logId.trim())}/cancel-recovery`,
      {
        method: 'POST',
      },
    );
  }
}