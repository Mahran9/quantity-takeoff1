/**
 * The small part of IndexedDB the project store uses (open, one key/value store, get/put/delete/getAllKeys
 * in transactions), kept in memory so storage and migration can be tested under Node.
 * Install it before importing src/utils/projectStorage. The audit log sees no IndexedDB index support
 * here; tests that need it use its in-memory fallback by leaving `indexedDB` unset there.
 */
type Store = Map<string, unknown>;
const dbs = new Map<string, Map<string, Store>>();

const later = (fn: () => void) => setTimeout(fn, 0);
const clone = <T,>(v: T): T => (v === undefined ? v : structuredClone(v));

class FakeRequest<T = unknown> {
  result!: T;
  error: Error | null = null;
  onsuccess: (() => void) | null = null;
  onerror: (() => void) | null = null;
  onupgradeneeded: (() => void) | null = null;
}

class FakeTransaction {
  oncomplete: (() => void) | null = null;
  onerror: (() => void) | null = null;
  onabort: (() => void) | null = null;
  error: Error | null = null;
  private pending = 0;
  private ops: (() => void)[] = [];
  constructor(private stores: Map<string, Store>, private names: string[], readonly mode: string) {
    later(() => this.flush());
  }
  private flush() {
    // Run queued requests (and any they enqueue), then complete.
    while (this.ops.length) this.ops.shift()!();
    if (this.pending === 0) this.oncomplete?.();
  }
  objectStore(name: string) {
    if (!this.names.includes(name)) throw new Error(`store ${name} not in transaction`);
    const data = this.stores.get(name)!;
    const tx = this;
    const req = <T,>(run: () => T) => {
      const r = new FakeRequest<T>();
      tx.ops.push(() => { r.result = run(); r.onsuccess?.(); });
      return r;
    };
    const write = () => { if (tx.mode !== "readwrite") throw new Error("read-only transaction"); };
    return {
      get: (k: string) => req(() => clone(data.get(k))),
      put: (v: unknown, k: string) => { write(); return req(() => { data.set(k, clone(v)); return k; }); },
      delete: (k: string) => { write(); return req(() => { data.delete(k); return undefined; }); },
      getAllKeys: () => req(() => [...data.keys()]),
    };
  }
}

class FakeDb {
  constructor(private stores: Map<string, Store>) {}
  objectStoreNames = { contains: (n: string) => this.stores.has(n) };
  createObjectStore(n: string) { this.stores.set(n, new Map()); }
  transaction(names: string | string[], mode = "readonly") {
    return new FakeTransaction(this.stores, Array.isArray(names) ? names : [names], mode);
  }
  close() {}
}

export const fakeIndexedDB = {
  open(name: string) {
    const r = new FakeRequest<FakeDb>();
    later(() => {
      const fresh = !dbs.has(name);
      if (fresh) dbs.set(name, new Map());
      r.result = new FakeDb(dbs.get(name)!);
      if (fresh) r.onupgradeneeded?.();
      r.onsuccess?.();
    });
    return r;
  },
};

/** Raw keys of one database's store, for assertions. */
export function fakeKeys(db = "qto_takeoff_db", store = "kv_store"): string[] {
  return [...(dbs.get(db)?.get(store)?.keys() ?? [])].sort();
}

export function installFakeBrowserStorage(): Map<string, string> {
  const ls = new Map<string, string>();
  (globalThis as any).indexedDB = fakeIndexedDB;
  (globalThis as any).localStorage = {
    getItem: (k: string) => (ls.has(k) ? ls.get(k)! : null),
    setItem: (k: string, v: string) => void ls.set(k, String(v)),
    removeItem: (k: string) => void ls.delete(k),
  };
  return ls;
}
