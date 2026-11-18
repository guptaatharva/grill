/*
 * Local Storage + Session Storage wrappers.
 *
 * Both stores are probed once. If the browser blocks them (privacy mode,
 * disabled cookies, sandboxed iframe) or a write fails (quota full), the
 * wrapper keeps working from memory and reports the problem through
 * Grill.onStorageError, so the page never crashes on a storage call.
 */
(function (G) {
  'use strict';

  function probe(kind) {
    try {
      var s = window[kind];
      var k = '__grill_probe__';
      s.setItem(k, '1');
      s.removeItem(k);
      return { store: s, error: null };
    } catch (err) {
      return { store: null, error: err };
    }
  }

  function isQuotaError(err) {
    return !!err && (err.name === 'QuotaExceededError' || err.name === 'NS_ERROR_DOM_QUOTA_REACHED' || err.code === 22 || err.code === 1014);
  }

  function SafeStore(kind, prefix) {
    var p = probe(kind);
    this.kind = kind;
    this.prefix = prefix;
    this.backend = p.store;
    this.available = !!p.store;
    this.initError = p.error;
    this.memory = new Map();
  }

  SafeStore.prototype.get = function (key, fallback) {
    var raw = null;
    try {
      raw = this.backend ? this.backend.getItem(this.prefix + key) : (this.memory.has(key) ? this.memory.get(key) : null);
    } catch (err) {
      G.onStorageError(this.kind, 'read', err);
    }
    if (raw == null) return fallback;
    try {
      return JSON.parse(raw);
    } catch (err) {
      // Corrupt value (edited by hand, or written by an older version): drop it.
      G.onStorageError(this.kind, 'parse', err, key);
      this.remove(key);
      return fallback;
    }
  };

  SafeStore.prototype.set = function (key, value) {
    var raw = JSON.stringify(value);
    if (!this.backend) { this.memory.set(key, raw); return false; }
    try {
      this.backend.setItem(this.prefix + key, raw);
      return true;
    } catch (err) {
      this.memory.set(key, raw); // keep the value for this page view at least
      G.onStorageError(this.kind, isQuotaError(err) ? 'quota' : 'write', err, key);
      return false;
    }
  };

  SafeStore.prototype.remove = function (key) {
    this.memory.delete(key);
    try { if (this.backend) this.backend.removeItem(this.prefix + key); } catch (err) { /* ignore */ }
  };

  // Clears only this app's keys, not other pages on the same origin.
  SafeStore.prototype.clear = function () {
    this.memory.clear();
    if (!this.backend) return;
    try {
      var keys = [];
      for (var i = 0; i < this.backend.length; i++) {
        var k = this.backend.key(i);
        if (k && k.indexOf(this.prefix) === 0) keys.push(k);
      }
      keys.forEach(function (k) { this.backend.removeItem(k); }, this);
    } catch (err) { /* ignore */ }
  };

  SafeStore.prototype.usageBytes = function () {
    if (!this.backend) return 0;
    var bytes = 0;
    try {
      for (var i = 0; i < this.backend.length; i++) {
        var k = this.backend.key(i);
        if (k && k.indexOf(this.prefix) === 0) bytes += (k.length + (this.backend.getItem(k) || '').length) * 2;
      }
    } catch (err) { /* ignore */ }
    return bytes;
  };

  G.onStorageError = G.onStorageError || function () {};
  G.isQuotaError = isQuotaError;

  /* ---------- Local storage: survives closing the browser ---------- */
  G.local = new SafeStore('localStorage', 'grill.');

  G.PREF_DEFAULTS = {
    name: '',
    theme: 'system',          // system | light | dark
    secondsPerQuestion: 0,    // 0 = no time limit (default); otherwise a soft limit
    extraTime: false,         // approved 1.5x time accommodation
    questionsPerSession: 5,
    vivaSlot: '',             // datetime-local string, e.g. 2026-11-24T10:30
    sampleFiles: 2000,
    manualCentre: '',         // centre id picked by hand when location is denied
    tagLocation: true         // add the nearest centre to saved practice records
  };

  G.TIME_LIMITS = [0, 120, 300, 600]; // seconds; must match the <select> options

  G.prefs = {
    get: function () {
      var saved = G.local.get('prefs', {});
      var out = {};
      for (var k in G.PREF_DEFAULTS) out[k] = (saved && k in saved) ? saved[k] : G.PREF_DEFAULTS[k];
      // Older versions saved 60/90/180 s limits; anything not offered now means "no limit".
      if (G.TIME_LIMITS.indexOf(Number(out.secondsPerQuestion)) < 0) out.secondsPerQuestion = 0;
      return out;
    },
    save: function (patch) {
      var next = Object.assign(G.prefs.get(), patch);
      G.local.set('prefs', next);
      return next;
    },
    secondsPerQuestion: function (p) {
      p = p || G.prefs.get();
      var base = Number(p.secondsPerQuestion) || 0;
      return base ? Math.round(base * (p.extraTime ? 1.5 : 1)) : 0;
    }
  };

  /* ---------- Session storage: this tab only, gone when the tab closes ---------- */
  G.session = new SafeStore('sessionStorage', 'grill.');

  G.tab = (function () {
    var t = G.session.get('tab', null);
    var isNew = !t;
    if (!t) {
      var id = Math.random().toString(36).slice(2, 6).toUpperCase();
      t = { id: id, openedAt: Date.now() };
      G.session.set('tab', t);
    }
    t.isNew = isNew;
    return t;
  })();

  G.activity = {
    list: function () { return G.session.get('activity', []); },
    add: function (text) {
      var items = G.activity.list();
      items.unshift({ text: text, at: Date.now() });
      G.session.set('activity', items.slice(0, 25));
      document.dispatchEvent(new CustomEvent('grill:activity'));
    }
  };
})(window.Grill = window.Grill || {});
