import host from '@plugin-host';
import { EncryptedMessageCache } from '../storage.ts';

export const CHANNEL_NAME = 'aurion-session-bus';

const AURION_HOST_PROP = '__aurionSessionHost';
const AURION_HOST_METHODS = ['setMasterPass', 'getMasterPass', 'clearMasterPass'] as const;

let _isAurionSessionHost = false;
let _masterPass: string | undefined = undefined;
let _encryptedMessageCache: EncryptedMessageCache[] | undefined = undefined;

// Message cache are not written anymore on disk even encrypted
export async function saveMessageCache(cache: EncryptedMessageCache): Promise<void> {//OK à enelver pour aurion
  if (_isAurionSessionHost) {
    _encryptedMessageCache = _encryptedMessageCache || [];
    const existingIndex = _encryptedMessageCache.findIndex(item => item.id === cache.id);
    if (existingIndex !== -1) {
      _encryptedMessageCache[existingIndex] = cache;
    } else {
      _encryptedMessageCache.push(cache);
    }
    return;
  }
}


export async function getMessageCache(id: string): Promise<EncryptedMessageCache | undefined> {
  if (_isAurionSessionHost) {
    return _encryptedMessageCache?.find(item => item.id === id);
  }
}

export function getAllMessageCache(): EncryptedMessageCache[] {
  if (_isAurionSessionHost) {
    return _encryptedMessageCache || [];
  }else{
    return findAurionSessionHost()?.getAllMessageCache() || [];
  }
}

export async function getMessageCacheBatch(ids: string[]): Promise<Record<string, EncryptedMessageCache>> {
  if (_isAurionSessionHost) {
    const results: Record<string, EncryptedMessageCache> = {};
    ids.forEach(id => {
      const cacheItem = _encryptedMessageCache?.find(item => item.id === id);
      if (cacheItem) {
        results[id] = cacheItem;
      }
    });
    return results;
  } else {
    return {};
  }
}

export async function clearAllMessageCache(accountId?: string): Promise<void> {
  if (_isAurionSessionHost) {
    _encryptedMessageCache = undefined;
    return;
  } else {
    const sessionHost = findAurionSessionHost();
    if (sessionHost) {
      await sessionHost.clearAllMessageCache(accountId);
    }
  }
}

interface AurionSessionHost {
  setMasterPass(masterPass: string): void;
  getMasterPass(): string | undefined;
  clearMasterPass(): void;
  getAllMessageCache(): EncryptedMessageCache[];
  clearAllMessageCache(accountId?: string): Promise<void>;
}

type SessionMessage =
  | { type: 'LOGOUT_REQUEST'; requestId: string }
  | { type: 'RESPONSE_LOGOUT_REQUEST'; requestId: string };

function findAurionSessionHost(): AurionSessionHost | null {
  let frames: any;
  try {
    frames = (globalThis as any).parent?.frames;
  } catch {
    return null;
  }

  const count = Number(frames?.length) || 0;
  for (let i = 0; i < count; i++) {
    try {
      const candidate = frames[i]?.[AURION_HOST_PROP];
      if (candidate && AURION_HOST_METHODS.every((name) => typeof candidate[name] === 'function')) {
        return candidate as AurionSessionHost;
      }
    } catch {
    }
  }
  return null;
}

export function initAurionBackgroundSessionListener(): void {
  _isAurionSessionHost = true;

  const sessionHost: AurionSessionHost = Object.freeze({
    setMasterPass(masterPass: string) {
      _masterPass = masterPass;
    },
    getMasterPass(): string | undefined {
      return _masterPass;
    },
    clearMasterPass() {
      _masterPass = undefined;
    },
    getAllMessageCache(): EncryptedMessageCache[] {
      return _encryptedMessageCache || [];
    },
    async clearAllMessageCache(accountId?: string): Promise<void> {
      _encryptedMessageCache = undefined;
    }

  });

  Object.defineProperty(globalThis, AURION_HOST_PROP, {
    value: sessionHost,
    configurable: true,
  });

  const channel = new BroadcastChannel(CHANNEL_NAME);

  channel.onmessage = (event: MessageEvent<SessionMessage>) => {
    const msg = event.data;

    if (msg.type === 'LOGOUT_REQUEST') {
      console.log('logout request received');
      _masterPass = undefined;
      channel.postMessage({
        type: 'RESPONSE_LOGOUT_REQUEST',
        requestId: msg.requestId,
      });
      host.storage.set('logoutAsked', Date.now());
      host.storage.set('forceLogout', Date.now());
      host.user.logout();
    }
  };
}

export function broadcastInitializeMasterPass(masterPass: string): void {
  if (_isAurionSessionHost) {
    _masterPass = masterPass;
    return;
  }

  const sessionHost = findAurionSessionHost();
  if (!sessionHost) {
    console.warn('[Aurion] No background frame found in this tab: masterPass not stored.');
    return;
  }
  sessionHost.setMasterPass(masterPass);
}

export async function getMasterPass(): Promise<string | undefined> {
  if (_isAurionSessionHost) {
    return _masterPass;
  }
  return findAurionSessionHost()?.getMasterPass();
}