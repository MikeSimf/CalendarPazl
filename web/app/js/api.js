/* Клиент API «Календаря-пазла»: игрок, подсказки, рейтинг. */
(function (global) {
  'use strict';

  var NATIVE = !!global.PazlNative;
  var API_BASE = (NATIVE || (global.location && global.location.protocol === 'file:'))
    ? 'https://pazl.imikea.ru/api'
    : '/api';

  var KEY_SESSION = 'pazl.session.v2';
  var KEY_DEVICE = 'pazl.device.v2';
  var KEY_OUTBOX = 'pazl.outbox.v1';

  var API = {
    base: API_BASE,
    isNative: NATIVE,
    token: null,
    player: null,
    me: null,
    online: false,
    appVersion: ''
  };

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

  function clearSession() {
    API.token = null;
    API.player = null;
    API.me = null;
    try { global.localStorage.removeItem(KEY_SESSION); } catch (e) {}
  }

  function request(path, opts) {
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
      body: {
        device_id: deviceId(),
        platform: NATIVE ? 'android' : 'web'
      }
    }).then(function (res) {
      API.token = res.token;
      API.player = res.player;
      saveSession();
      return res;
    });
  }

  function refresh() {
    return request('/me', { token: API.token }).then(function (me) {
      API.me = me;
      API.player = me.player;
      saveSession();
      return me;
    });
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
    var boot = API.token ? refresh().catch(function (err) {
      if (err.status === 401) {
        clearSession();
        return register().then(refresh);
      }
      throw err;
    }) : register().then(refresh);

    return boot.then(function (me) {
      API.online = true;
      API.flushOutbox();
      return me;
    }).catch(function (err) {
      API.online = false;
      throw err;
    });
  };

  API.refresh = refresh;

  API.saveName = function (name) {
    return request('/profile', {
      method: 'POST',
      token: API.token,
      body: { display_name: name }
    }).then(function (res) {
      API.player = res.player;
      if (API.me) API.me.player = res.player;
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
    return request('/solve', {
      method: 'POST',
      token: API.token,
      body: entry
    }).catch(function (err) {
      if (err.status === 409) throw err;
      if (!err.status || err.status >= 500) {
        API.queueSolve(entry);
        return { queued: true };
      }
      throw err;
    });
  };

  API.version = function () {
    return request('/version');
  };

  API.leaderboard = function (month) {
    return request('/leaderboard' + (month ? '?month=' + encodeURIComponent(month) : ''));
  };

  API.queueSolve = function (entry) {
    var box = read(KEY_OUTBOX, []);
    box = box.filter(function (x) { return x.date !== entry.date; });
    box.push(entry);
    write(KEY_OUTBOX, box.slice(-30));
  };

  API.flushOutbox = function () {
    if (!API.token) return;
    var box = read(KEY_OUTBOX, []);
    if (!box.length) return;
    var rest = box.slice();
    function next() {
      if (!rest.length) { write(KEY_OUTBOX, []); return; }
      var entry = rest[0];
      request('/solve', {
        method: 'POST',
        token: API.token,
        body: entry
      }).then(function () {
        rest.shift();
        write(KEY_OUTBOX, rest);
        if (API.me) refresh().catch(function () {});
        next();
      }).catch(function (err) {
        if (err.status === 409) {
          rest.shift();
          write(KEY_OUTBOX, rest);
          next();
        } else {
          write(KEY_OUTBOX, rest);
        }
      });
    }
    next();
  };

  API.logout = clearSession;
  API.deviceId = deviceId;
  global.PazlAPI = API;
})(typeof window !== 'undefined' ? window : globalThis);
