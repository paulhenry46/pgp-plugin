// Stand-in for the Bulwark host API in unit tests. State lives on globalThis
// so a test and the bundle under test (which inlines its own copy of this
// module) see the same contacts, settings, storage and dialog answers.
const state = (globalThis.__pluginHostStub ??= {
  contacts: [], settings: {}, blobs: {}, storage: {}, confirms: [], confirmAnswer: true, toasts: [],
});

const host = {
  log: { info() {}, warn() {}, error() {}, debug() {} },
  plugin: { get settings() { return state.settings; } },
  jmap: { async fetchBlob(id) { return state.blobs[id]; } },
  user: { async getAccounts() { return [{ id: 'test-account', isActive: true }]; } },
  admin: { async getConfig() { return false; } },
  toast: {
    error(message) { state.toasts.push({ type: 'error', message }); },
    success(message) { state.toasts.push({ type: 'success', message }); },
  },
  i18n: { t: (key, params) => (params ? `${key} ${JSON.stringify(params)}` : key) },
  storage: {
    async get(key) { return state.storage[key]; },
    async set(key, value) { state.storage[key] = value; },
  },
  ui: {
    async prompt() { return state.promptAnswer; },
    // Records each question and answers it with state.confirmAnswer.
    async confirm(options) { state.confirms.push(options); return state.confirmAnswer; },
  },
};
export default host;

export const contacts = {
  async search(query) {
    const q = String(query).toLowerCase();
    return state.contacts.filter((c) =>
      Object.values(c.emails || {}).some((e) => e.address.toLowerCase().includes(q)));
  },
  async update(id, patch) {
    Object.assign(state.contacts.find((c) => c.id === id), patch);
  },
  async create(card) {
    state.contacts.push({ id: `c${state.contacts.length + 1}`, ...card });
  },
};
