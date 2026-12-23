/* Small in-memory IndexedDB stand-in for jsdom (which has none). Covers what the Ace pages use:
 * open/upgrade, createObjectStore (optional keyPath/autoIncrement), transactions, put/add/get/getAll/getAllKeys/
 * delete/clear/count, onsuccess/onerror/oncomplete and addEventListener. Values are kept by reference.
 * Pass the same `dbs` Map to several windows to share data between pages loaded in sequence.
 */
'use strict';
let report = e => { setTimeout(() => { throw e; }); };
function makeTarget(o) {
  const ls = {};
  o.addEventListener = (t, f) => { (ls[t] = ls[t] || []).push(f); };
  o.removeEventListener = (t, f) => { ls[t] = (ls[t] || []).filter(x => x !== f); };
  o._fire = (t, ev) => {
    ev = Object.assign({ type: t, target: o, currentTarget: o, preventDefault() {}, stopPropagation() {} }, ev || {});
    try { if (typeof o['on' + t] === 'function') o['on' + t](ev); } catch (e) { report(e); }
    (ls[t] || []).slice().forEach(f => { try { f(ev); } catch (e) { report(e); } });
  };
  return o;
}
function domErr(name, msg) { const e = new Error(msg || name); e.name = name; return e; }

// opts.onError(e): called when a page callback (onsuccess, oncomplete...) throws, instead of crashing the test process.
function createFakeIndexedDB(dbs, opts) {
  dbs = dbs || new Map();
  if (opts && opts.onError) report = opts.onError;

  function makeDB(name, rec) {
    const db = makeTarget({
      name, get version() { return rec.version; },
      objectStoreNames: { contains: n => rec.stores.has(n), get length() { return rec.stores.size; }, item: i => [...rec.stores.keys()][i] },
      createObjectStore(n, opts) {
        if (rec.stores.has(n)) throw domErr('ConstraintError', 'store exists: ' + n);
        rec.stores.set(n, { data: new Map(), keyPath: opts && opts.keyPath, auto: !!(opts && opts.autoIncrement), next: 1 });
        return storeApi(n, null);
      },
      deleteObjectStore(n) { rec.stores.delete(n); },
      transaction(names, mode) {
        names = [].concat(names);
        names.forEach(n => { if (!rec.stores.has(n)) throw domErr('NotFoundError', 'no object store: ' + n); });
        const tx = makeTarget({ mode: mode || 'readonly', db, error: null, objectStore: n => storeApi(n, tx), abort() { tx._aborted = true; }, commit() {} });
        tx._pending = 0;
        setTimeout(function finish() {
          if (tx._pending > 0) return setTimeout(finish, 0);
          if (tx._aborted) tx._fire('abort'); else tx._fire('complete');
        }, 0);
        return tx;
      },
      close() {}
    });
    function storeApi(n, tx) {
      const st = rec.stores.get(n);
      if (!st) throw domErr('NotFoundError', 'no object store: ' + n);
      const op = fn => {
        const r = makeTarget({ result: undefined, error: null, readyState: 'pending', source: api, transaction: tx });
        if (tx) tx._pending++;
        queueMicrotask(() => {
          try { r.result = fn(); r.readyState = 'done'; r._fire('success'); }
          catch (e) { r.error = e; r.readyState = 'done'; r._fire('error'); if (tx) { tx.error = e; tx._fire('error'); } }
          if (tx) tx._pending--;
        });
        return r;
      };
      const keyOf = (v, k) => {
        if (k !== undefined) return k;
        if (st.keyPath) { if (v[st.keyPath] === undefined && st.auto) v[st.keyPath] = st.next++; return v[st.keyPath]; }
        if (st.auto) return st.next++;
        throw domErr('DataError', 'no key');
      };
      const api = {
        name: n, keyPath: st.keyPath || null, autoIncrement: st.auto,
        put: (v, k) => op(() => { const key = keyOf(v, k); st.data.set(key, v); return key; }),
        add: (v, k) => op(() => { const key = keyOf(v, k); if (st.data.has(key)) throw domErr('ConstraintError', 'key exists'); st.data.set(key, v); return key; }),
        get: k => op(() => st.data.get(k)),
        getAll: () => op(() => [...st.data.values()]),
        getAllKeys: () => op(() => [...st.data.keys()]),
        count: () => op(() => st.data.size),
        delete: k => op(() => { st.data.delete(k); return undefined; }),
        clear: () => op(() => { st.data.clear(); return undefined; }),
        createIndex() { return {}; }, index() { throw domErr('NotFoundError', 'indexes are not supported by the test stub'); }
      };
      return api;
    }
    return db;
  }

  return {
    open(name, version) {
      const r = makeTarget({ result: null, error: null, readyState: 'pending' });
      setTimeout(() => {
        let rec = dbs.get(name); const old = rec ? rec.version : 0; const want = version || old || 1;
        if (want < old) { r.error = domErr('VersionError'); r._fire('error'); return; }
        if (!rec) { rec = { version: 0, stores: new Map() }; dbs.set(name, rec); }
        const db = makeDB(name, rec); r.result = db;
        if (want > old) {
          rec.version = want;
          r.transaction = makeTarget({ mode: 'versionchange', db, objectStore: n => db.transaction(n, 'readwrite').objectStore(n) });
          r._fire('upgradeneeded', { oldVersion: old, newVersion: want });
        }
        r.readyState = 'done'; r.transaction = null; r._fire('success');
      }, 0);
      return r;
    },
    deleteDatabase(name) { const r = makeTarget({}); setTimeout(() => { dbs.delete(name); r._fire('success'); }, 0); return r; },
    databases: () => Promise.resolve([...dbs.entries()].map(([name, rec]) => ({ name, version: rec.version }))),
    cmp: (a, b) => (a < b ? -1 : a > b ? 1 : 0)
  };
}
module.exports = { createFakeIndexedDB };
