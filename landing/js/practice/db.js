/*
 * IndexedDB: the practice log.
 *
 * Database "grill-practice", object store "sessions" (auto-increment id),
 * indexes on createdAt and repo. Every call returns a Promise; failures
 * reject with an Error whose message is safe to show to the user.
 */
(function (G) {
  'use strict';

  var DB_NAME = 'grill-practice';
  var DB_VERSION = 1;
  var STORE = 'sessions';
  var dbPromise = null;

  function friendly(err, action) {
    var name = err && err.name;
    if (name === 'QuotaExceededError') return new Error('The browser has no space left for the practice log. Delete old records or free up disk space, then try again.');
    if (name === 'VersionError') return new Error('The practice log was saved by a newer version of this page. Reload the page to update it.');
    if (name === 'InvalidStateError') return new Error('The practice log is not available in this window (private browsing can block it).');
    if (name === 'NotFoundError') return new Error('That record no longer exists. It may have been deleted in another tab.');
    if (name === 'DataError' || name === 'DataCloneError') return new Error('That record could not be saved because some of its data is invalid.');
    return new Error('Could not ' + action + ' the practice log' + (err && err.message ? ': ' + err.message : '.'));
  }

  function open() {
    if (dbPromise) return dbPromise;
    dbPromise = new Promise(function (resolve, reject) {
      if (!('indexedDB' in window) || !window.indexedDB) {
        reject(new Error('This browser does not support IndexedDB, so the practice log cannot be saved.'));
        return;
      }
      var req;
      try {
        req = indexedDB.open(DB_NAME, DB_VERSION);
      } catch (err) {
        reject(friendly(err, 'open')); return;
      }
      req.onupgradeneeded = function () {
        var db = req.result;
        if (!db.objectStoreNames.contains(STORE)) {
          var store = db.createObjectStore(STORE, { keyPath: 'id', autoIncrement: true });
          store.createIndex('createdAt', 'createdAt');
          store.createIndex('repo', 'repo');
        }
      };
      req.onblocked = function () {
        reject(new Error('Another Grill tab is holding an old version of the practice log open. Close other Grill tabs and reload.'));
      };
      req.onsuccess = function () {
        var db = req.result;
        // If another tab upgrades the database, let go so it is not blocked.
        db.onversionchange = function () { db.close(); dbPromise = null; };
        resolve(db);
      };
      req.onerror = function () { reject(friendly(req.error, 'open')); };
    });
    // Allow a retry after a failure.
    dbPromise.catch(function () { dbPromise = null; });
    return dbPromise;
  }

  // Runs fn(store) in a transaction and resolves with the value fn's request
  // produced, once the transaction has committed.
  function run(mode, action, fn) {
    return open().then(function (db) {
      return new Promise(function (resolve, reject) {
        var tx, result;
        try {
          tx = db.transaction(STORE, mode);
          var req = fn(tx.objectStore(STORE));
          if (req) req.onsuccess = function () { result = req.result; };
        } catch (err) {
          reject(friendly(err, action)); return;
        }
        tx.oncomplete = function () { resolve(result); };
        tx.onerror = function () { reject(friendly(tx.error, action)); };
        tx.onabort = function () { reject(friendly(tx.error, action)); };
      });
    });
  }

  function now() { return new Date().toISOString(); }

  G.db = {
    open: open,

    add: function (record) {
      var rec = Object.assign({}, record, { createdAt: record.createdAt || now(), updatedAt: now() });
      delete rec.id;
      return run('readwrite', 'save to', function (s) { return s.add(rec); })
        .then(function (id) { rec.id = id; return rec; });
    },

    get: function (id) {
      return run('readonly', 'read', function (s) { return s.get(id); });
    },

    // Newest first, using the createdAt index.
    getAll: function () {
      return open().then(function (db) {
        return new Promise(function (resolve, reject) {
          var out = [];
          var tx;
          try { tx = db.transaction(STORE, 'readonly'); } catch (err) { reject(friendly(err, 'read')); return; }
          var cursorReq = tx.objectStore(STORE).index('createdAt').openCursor(null, 'prev');
          cursorReq.onsuccess = function () {
            var c = cursorReq.result;
            if (c) { out.push(c.value); c.continue(); }
          };
          tx.oncomplete = function () { resolve(out); };
          tx.onerror = function () { reject(friendly(tx.error, 'read')); };
        });
      });
    },

    // Read-modify-write in one transaction so two tabs cannot lose each other's edits.
    update: function (id, patch) {
      var updated;
      return run('readwrite', 'update', function (s) {
        var getReq = s.get(id);
        getReq.onsuccess = function () {
          if (!getReq.result) { getReq.transaction.abort(); return; } // deleted elsewhere
          updated = Object.assign({}, getReq.result, patch, { id: id, updatedAt: now() });
          s.put(updated);
        };
        return null;
      }).then(function () { return updated; }, function (err) {
        if (!updated) throw friendly({ name: 'NotFoundError' }, 'update');
        throw err;
      });
    },

    remove: function (id) {
      return run('readwrite', 'delete from', function (s) { return s.delete(id); });
    },

    count: function () {
      return run('readonly', 'read', function (s) { return s.count(); });
    },

    clear: function () {
      return run('readwrite', 'clear', function (s) { return s.clear(); });
    },

    // Settings > Diagnostics: passing an explicit key to a store that uses
    // inline keys makes the browser throw a real DataError, which run() turns
    // into a friendly message. Nothing is written.
    simulateBadWrite: function () {
      return run('readwrite', 'save to', function (s) { return s.put({ repo: 'bad' }, 'not-allowed-with-inline-keys'); });
    }
  };
})(window.Grill = window.Grill || {});
