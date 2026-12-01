// An already-created, in-memory IndexedDB boundary for storage API tests.
// Request callbacks stay asynchronous and values are cloned like browser IDB.
export function installIndexedDb() {
  const stores = new Map();
  function request(operation, clone = true) {
    const req = {};
    queueMicrotask(() => {
      try {
        const result = operation();
        req.result = clone ? structuredClone(result) : result;
        req.onsuccess?.();
      } catch (error) {
        req.error = error;
        req.onerror?.();
      }
    });
    return req;
  }
  globalThis.indexedDB = {
    open() {
      return request(() => ({
        transaction(name) {
          if (!stores.has(name)) stores.set(name, new Map());
          const records = stores.get(name);
          return {
            objectStore() {
              return {
                get: (key) => request(() => records.get(key)),
                getAll: () => request(() => [...records.values()]),
                getAllKeys: () => request(() => [...records.keys()]),
                put: (value, key = value.id) => request(() => {
                  records.set(key, structuredClone(value));
                  return key;
                }),
                clear: () => request(() => records.clear()),
                delete: (key) => request(() => { records.delete(key); }),
              };
            },
          };
        },
      }), false);
    },
  };
}
