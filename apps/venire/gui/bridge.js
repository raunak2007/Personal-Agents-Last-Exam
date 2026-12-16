// The only way the pages reach Venire: the public Web Host's Agent connection.
// Reads and writes go through POST /api/call; the Host forwards only tools the
// current policy lists. Nothing here stores business data between page loads.
let csrf = '';
let version = null;
let queue = Promise.resolve();
let pending = null;
let connecting = null;

const SUCCESS = new Set(['ok', 'committed', 'ready']);

export class Refusal extends Error {
  constructor(result) {
    super(result.message || result.status);
    this.status = result.status;
    this.result = result;
  }
}

async function request(url, method = 'GET', value) {
  const response = await fetch(url, {
    method,
    headers: method === 'POST' ? { 'Content-Type': 'application/json', 'X-Pale-CSRF': csrf } : {},
    ...(value === undefined ? {} : { body: JSON.stringify(value) }),
  });
  const result = await response.json();
  if (!response.ok) throw new Error(result.error || 'Venire is not reachable.');
  return result;
}

async function call(name, args) {
  const result = await request('/api/call', 'POST', { name, arguments: args });
  if (result.version) version = result.version;
  if (!SUCCESS.has(result.status)) throw new Refusal(result);
  return result;
}

export function connect() {
  if (!connecting) {
    connecting = (async () => {
      const token = new URLSearchParams(location.hash.slice(1)).get('access');
      if (token) {
        history.replaceState(history.state, '', location.pathname + location.search);
        csrf = String((await request('/session', 'POST', { token })).csrf);
      } else {
        csrf = String((await request('/session')).csrf);
      }
    })().catch(error => { connecting = null; throw error; });
  }
  return connecting;
}

// Reads run in order behind any write in flight, so a page never shows data older
// than a write it just made.
export function read(name, args = {}) {
  const task = queue.then(async () => {
    if (pending) {
      // A write whose answer was lost is sent again with the same request ID; Core
      // returns the stored result instead of applying it twice.
      try { await call(pending.name, pending.payload); pending = null; }
      catch (error) { if (error instanceof Refusal) pending = null; else throw error; }
    }
    return call(name, args);
  });
  queue = task.catch(() => undefined);
  return task;
}

export function write(name, args) {
  const task = queue.then(async () => {
    const signature = JSON.stringify({ name, args });
    if (pending && pending.signature !== signature) {
      throw new Error('The previous change was not confirmed. Refresh the page before making another change.');
    }
    if (!pending) {
      // The version is the one this page last read. If something else changed Venire
      // since (an agent over MCP, a court event), Core refuses with stale_version and
      // the page reloads what is current instead of overwriting it.
      if (!version) await call('venire.summons.list', {});
      pending = { name, signature, payload: { ...args, expected_version: version, request_id: 'venire-web-' + crypto.randomUUID() } };
    }
    try {
      const result = await call(name, pending.payload);
      pending = null;
      return result;
    } catch (error) {
      if (error instanceof Refusal) { pending = null; throw error; }
      // Transport failure: retry the identical request once.
      const result = await call(name, pending.payload);
      pending = null;
      return result;
    }
  });
  queue = task.catch(() => undefined);
  return task;
}

export const currentVersion = () => version;
