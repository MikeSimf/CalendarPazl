/* Клиент API «Календаря-пазла»: игрок, подсказки, рейтинг и офлайн-очередь. */
(function (global) {
  'use strict';

  var NATIVE = !!global.PazlNative;
  var API_BASE = (NATIVE || (global.location && global.location.protocol === 'file:'))
    ? 'https://pazl.imikea.ru/api'
    : '/api';

  var KEY_SESSION = 'pazl.session.v2';
  var KEY_DEVICE = 'pazl.device.v2';
  var KEY_OUTBOX = 'pazl.outbox.v1';
  var KEY_ME = 'pazl.me.v1';

  var API = {
    base: API_BASE,
    isNative: NATIVE,
    token: null,
    player: null,
    me: null,
    online: false,
    appVersion: '',
    flushing: false,
    _syncStarted: false,
    onSync: null,
    onSolveSynced: null,
    onSolveRejected: null,
    onSolveDuplicate: null
  };

  var earlyMe = null;
  try { earlyMe = JSON.parse(global.localStorage.getItem(KEY_ME) || 'null'); } catch (e) {}
  if (earlyMe) API.me = earlyMe;

  function read(key, fallback) {
    try {
      var raw = global.localStorage.getItem(key);
      return raw ? JSON.parse(raw) : fallback;
    } catch (e) { return fallback; }
  }

  function write(key, value) {
    try { global.localStorage.setItem(key, JSON.stringify(value)); } catch (e) {}
  }

  function uuid() {
    if (global.crypto && global.crypto.randomUUID) return global.crypto.randomUUID();
    return 'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, function (c) {
      var r = Math.random() * 16 | 0;
      var v = c === 'x' ? r : (r & 3 | 8);
      return v.toString(16);
    });
  }

  function deviceId() {
    if (NATIVE) {
      try { return String(global.PazlNative.deviceId()); } catch (e) {}
    }
    var id = null;
    try { id = global.localStorage.getItem(KEY_DEVICE); } catch (e) {}
    if (!id || id.length < 8) {
      id = uuid();
      try { global.localStorage.setItem(KEY_DEVICE, id); } catch (e) {}
    }
    return id;
  }

  function saveSession() {
    write(KEY_SESSION, { token: API.token, player: API.player });
  }

  function saveMe(me) {
    API.me = me;
    write(KEY_ME, me);
  }

  function clearSession() {
    API.token = null;
    API.player = null;
    API.me = null;
    try { global.localStorage.removeItem(KEY_SESSION); } catch (e) {}
    try { global.localStorage.removeItem(KEY_ME); } catch (e) {}
  }

  var bridgeSeq = 0;
  var bridgePending = {};

  function bridgeRequest(path, opts) {
    return new Promise(function (resolve, reject) {
      var id = 'b' + (++bridgeSeq);
      var timer = setTimeout(function () {
        if (!bridgePending[id]) return;
        delete bridgePending[id];
        API.online = false;
        reject(new Error('Сервер не ответил'));
      }, 20000);
      bridgePending[id] = { resolve: resolve, reject: reject, timer: timer };
      try {
        global.PazlNative.apiRequest(
          opts.method || 'GET',
          path,
          opts.body !== undefined ? JSON.stringify(opts.body) : '',
          opts.token || '',
          id
        );
      } catch (e) {
        clearTimeout(timer);
        delete bridgePending[id];
        reject(new Error('Мост API недоступен'));
      }
    });
  }

  global.PazlApi = {
    onResult: function (id, status, text) {
      var pending = bridgePending[id];
      if (!pending) return;
      delete bridgePending[id];
      clearTimeout(pending.timer);
      var data = {};
      try { data = text ? JSON.parse(text) : {}; } catch (e) {}
      if (status >= 200 && status < 300) {
        API.online = true;
        pending.resolve(data);
      } else {
        if (!status) API.online = false;
        var err = new Error(data.message || (status ? ('Ошибка ' + status) : 'Нет связи с сервером'));
        err.status = status;
        err.code = data.error;
        pending.reject(err);
      }
    }
  };

  function request(path, opts) {
    opts = opts || {};
    if (NATIVE && global.PazlNative && global.PazlNative.apiRequest) {
      return bridgeRequest(path, opts);
    }
    return xhrRequest(path, opts);
  }

  function xhrRequest(path, opts) {
    opts = opts || {};
    return new Promise(function (resolve, reject) {
      var xhr = new XMLHttpRequest();
      xhr.open(opts.method || 'GET', API_BASE + path, true);
      xhr.timeout = opts.timeout || 9000;
      xhr.setRequestHeader('Accept', 'application/json');
      if (opts.body !== undefined) xhr.setRequestHeader('Content-Type', 'application/json');
      if (opts.token) xhr.setRequestHeader('Authorization', 'Bearer ' + opts.token);
      xhr.onload = function () {
        var data = {};
        try { data = xhr.responseText ? JSON.parse(xhr.responseText) : {}; } catch (e) {}
        if (xhr.status >= 200 && xhr.status < 300) {
          API.online = true;
          resolve(data);
        } else {
          var err = new Error(data.message || ('Ошибка ' + xhr.status));
          err.status = xhr.status;
          err.code = data.error;
          reject(err);
        }
      };
      xhr.onerror = function () { API.online = false; reject(new Error('Нет связи с сервером')); };
      xhr.ontimeout = function () { API.online = false; reject(new Error('Сервер не ответил')); };
      xhr.send(opts.body !== undefined ? JSON.stringify(opts.body) : null);
    });
  }

  function register() {
    return request('/register', {
      method: 'POST',
      body: { device_id: deviceId(), platform: NATIVE ? 'android' : 'web' }
    }).then(function (res) {
      API.token = res.token;
      API.player = res.player;
      saveSession();
      return res;
    });
  }

  function refresh() {
    return request('/me', { token: API.token }).then(function (me) {
      saveMe(me);
      API.player = me.player;
      saveSession();
      return me;
    });
  }

  function pendingCount() {
    var box = read(KEY_OUTBOX, []);
    return box.length;
  }

  function removeQueued(date) {
    var box = read(KEY_OUTBOX, []).filter(function (x) { return x.date !== date; });
    write(KEY_OUTBOX, box);
  }

  function queueSolve(entry) {
    var box = read(KEY_OUTBOX, []);
    box = box.filter(function (x) { return x.date !== entry.date; });
    box.push(entry);
    write(KEY_OUTBOX, box.slice(-40));
  }

  function emitSync(me) {
    try { if (API.onSync) API.onSync(me || API.me); } catch (e) {}
  }

  API.init = function () {
    if (NATIVE) {
      try { API.appVersion = String(global.PazlNative.version()); } catch (e) {}
    }
    var session = read(KEY_SESSION, null);
    if (session && session.token) {
      API.token = session.token;
      API.player = session.player;
    }
    var cached = read(KEY_ME, null);
    if (cached) API.me = cached;

    var boot = API.token ? refresh().catch(function (err) {
      if (err.status === 401) {
        clearSession();
        return register().then(refresh);
      }
      throw err;
    }) : register().then(refresh);

    API.startSync();
    return boot.then(function (me) {
      API.online = true;
      API.flushOutbox();
      return me;
    }).catch(function (err) {
      API.online = false;
      return Promise.reject(err);
    });
  };

  API.refresh = refresh;
  API.pendingCount = pendingCount;
  API.queueSolve = queueSolve;
  API.removeQueued = removeQueued;

  API.registerAccount = function (login, password, displayName) {
    return request('/account/register', {
      method: 'POST',
      token: API.token,
      body: { login: login, password: password, display_name: displayName }
    }).then(function (res) {
      API.player = res.player;
      if (API.me) {
        API.me.player = res.player;
        saveMe(API.me);
      }
      saveSession();
      return res.player;
    });
  };

  API.login = function (login, password) {
    return request('/login', {
      method: 'POST',
      body: { login: login, password: password, device_id: deviceId(), platform: NATIVE ? 'android' : 'web' }
    }).then(function (res) {
      if (!res || !res.token) throw new Error('Сервер не вернул авторизацию');
      clearSession();
      API.token = res.token;
      API.player = res.player;
      API.me = null;
      saveSession();
      return res.player;
    });
  };

  API.saveName = function (name) {
    return request('/profile', {
      method: 'POST',
      token: API.token,
      body: { display_name: name }
    }).then(function (res) {
      API.player = res.player;
      if (API.me) {
        API.me.player = res.player;
        saveMe(API.me);
      }
      saveSession();
      return res.player;
    });
  };

  API.hint = function (date) {
    return request('/hint', {
      method: 'POST',
      token: API.token,
      body: { date: date }
    });
  };

  API.solve = function (date, hints, seconds) {
    var entry = { date: date, hints: hints, seconds: seconds, at: Date.now() };
    queueSolve(entry);
    return request('/solve', {
      method: 'POST',
      token: API.token,
      body: entry
    }).then(function (res) {
      removeQueued(date);
      return res;
    }).catch(function (err) {
      if (err.status === 409) {
        removeQueued(date);
        return { duplicate: true };
      }
      if (err.status === 400) {
        removeQueued(date);
        throw err;
      }
      if (!err.status || err.status >= 500) return { queued: true };
      removeQueued(date);
      throw err;
    });
  };

  API.flushOutbox = function () {
    if (API.flushing || !API.token) return Promise.resolve();
    var box = read(KEY_OUTBOX, []);
    if (!box.length) return Promise.resolve();
    API.flushing = true;
    var index = 0;

    function finish() {
      API.flushing = false;
      return refresh().then(function (me) {
        emitSync(me);
        return me;
      }).catch(function () {
        emitSync(API.me);
        return API.me;
      });
    }

    function step() {
      if (index >= box.length) return finish();
      var entry = box[index];
      return request('/solve', {
        method: 'POST',
        token: API.token,
        body: entry
      }).then(function (res) {
        removeQueued(entry.date);
        try { if (API.onSolveSynced) API.onSolveSynced(entry, res); } catch (e) {}
        index++;
        return step();
      }).catch(function (err) {
        if (err.status === 409) {
          removeQueued(entry.date);
          try { if (API.onSolveDuplicate) API.onSolveDuplicate(entry, err); } catch (e) {}
          index++;
          return step();
        }
        if (err.status === 400) {
          removeQueued(entry.date);
          try { if (API.onSolveRejected) API.onSolveRejected(entry, err); } catch (e) {}
          index++;
          return step();
        }
        API.flushing = false;
        return null;
      });
    }

    return step();
  };

  API.startSync = function () {
    if (API._syncStarted) return;
    API._syncStarted = true;
    try {
      global.addEventListener('online', function () { API.flushOutbox(); });
    } catch (e) {}
    setInterval(function () {
      if (API.token && API.pendingCount()) API.flushOutbox();
    }, 25000);
  };

  API.version = function () {
    return request('/version');
  };

  API.leaderboard = function (month) {
    return request('/leaderboard' + (month ? '?month=' + encodeURIComponent(month) : ''));
  };

  API.logout = clearSession;
  API.deviceId = deviceId;
  global.PazlAPI = API;
})(typeof window !== 'undefined' ? window : globalThis);
