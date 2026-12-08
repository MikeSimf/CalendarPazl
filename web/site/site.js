/* Сайт «Календаря-пазла»: игра в рамке, рейтинг, статистика и данные об APK. */
(function () {
  'use strict';

  var $ = function (id) { return document.getElementById(id); };
  var isTouch = (window.matchMedia && matchMedia('(pointer:coarse)').matches) || (navigator.maxTouchPoints || 0) > 0;
  if (isTouch) document.documentElement.classList.add('touch-device');

  var MONTHS = ['январь', 'февраль', 'март', 'апрель', 'май', 'июнь', 'июль', 'август', 'сентябрь', 'октябрь', 'ноябрь', 'декабрь'];
  var MONTHS_GEN = ['января', 'февраля', 'марта', 'апреля', 'мая', 'июня', 'июля', 'августа', 'сентября', 'октября', 'ноября', 'декабря'];

  function esc(s) {
    return String(s == null ? '' : s)
      .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;');
  }

  function get(path) {
    return fetch(path, { cache: 'no-store' }).then(function (r) {
      if (!r.ok) throw new Error('HTTP ' + r.status);
      return r.json();
    });
  }

  function currentMonth() {
    var d = new Date(Date.now() + 3 * 3600 * 1000);
    return d.getUTCFullYear() + '-' + (d.getUTCMonth() < 9 ? '0' : '') + (d.getUTCMonth() + 1);
  }

  function mskMonth() {
    return new Date(Date.now() + 3 * 3600 * 1000).getUTCMonth();
  }

  function monthLabel(ym) {
    var p = String(ym).split('-');
    var m = parseInt(p[1], 10) - 1;
    return (MONTHS[m] || '') + ' ' + p[0];
  }

  function formatSize(bytes) {
    if (!bytes) return '—';
    if (bytes < 1024 * 1024) return Math.round(bytes / 1024) + ' КБ';
    return (bytes / (1024 * 1024)).toFixed(1).replace('.', ',') + ' МБ';
  }

  function plural(n, one, few, many) {
    var m = Math.abs(n) % 100;
    var d = m % 10;
    if (m >= 11 && m <= 14) return many;
    if (d === 1) return one;
    if (d >= 2 && d <= 4) return few;
    return many;
  }

  function formatDate(iso) {
    if (!iso) return '—';
    var d = new Date(iso);
    if (isNaN(d.getTime())) return '—';
    return d.getDate() + ' ' + MONTHS[d.getMonth()] + ' ' + d.getFullYear();
  }

  function rowsHtml(players, limit) {
    if (!players || !players.length) {
      return '<tr><td colspan="4" class="empty">Пока никто не собрал ни одного дня в этом месяце. Станьте первым.</td></tr>';
    }
    var out = '';
    var n = Math.min(players.length, limit || players.length);
    for (var i = 0; i < n; i++) {
      var p = players[i];
      out += '<tr>' +
        '<td class="rank">' + p.rank + '</td>' +
        '<td class="name">' + esc(p.name) + '</td>' +
        '<td class="days">' + p.days + '</td>' +
        '<td class="score">' + Number(p.rating).toLocaleString('ru-RU') + '</td>' +
        '</tr>';
    }
    return out;
  }

  function loadStats() {
    if ($('ratingMonthWord')) $('ratingMonthWord').textContent = MONTHS[mskMonth()];
    get('/api/stats').then(function (s) {
      if ($('statPlayers')) $('statPlayers').textContent = s.players;
      if ($('statSolved')) $('statSolved').textContent = s.solved;
      if ($('statPlayersLabel')) $('statPlayersLabel').textContent = plural(s.players, 'игрок', 'игрока', 'игроков');
      if ($('statSolvedLabel')) $('statSolvedLabel').textContent = plural(s.solved, 'день', 'дня', 'дней') + ' собрано в ' + MONTHS_GEN[mskMonth()];
    }).catch(function () {});
  }

  function loadVersion() {
    get('/api/version').then(function (v) {
      if ($('apkSize')) $('apkSize').textContent = formatSize(v.size);
      if ($('dlSize')) $('dlSize').textContent = formatSize(v.size);
      if ($('dlVersion')) $('dlVersion').textContent = v.version || '1.0.4';
      if ($('dlDate')) $('dlDate').textContent = formatDate(v.updated);
    }).catch(function () {});
  }

  function loadLandingRating() {
    var body = $('ratingBody');
    if (!body || $('monthLabel')) return;
    var month = currentMonth();
    if ($('ratingMonth')) $('ratingMonth').textContent = monthLabel(month);
    get('/api/leaderboard?month=' + month).then(function (data) {
      body.innerHTML = rowsHtml(data.players, 8);
    }).catch(function () {
      body.innerHTML = '<tr><td colspan="4" class="empty">Рейтинг временно недоступен.</td></tr>';
    });
  }

  function loadRatingPage() {
    var body = $('ratingBody');
    if (!body || !$('monthLabel')) return;
    var params = new URLSearchParams(location.search);
    var month = params.get('month') || currentMonth();
    if (!/^\d{4}-\d{2}$/.test(month)) month = currentMonth();

    $('monthLabel').textContent = monthLabel(month);
    if ($('monthBadge')) $('monthBadge').textContent = monthLabel(month);
    if ($('ratingTitle')) $('ratingTitle').textContent = 'Рейтинг · ' + monthLabel(month);

    var now = new Date();
    var cur = currentMonth();
    var prev = shiftMonth(month, -1);
    var next = shiftMonth(month, 1);
    if ($('prevMonth')) $('prevMonth').href = '/rating?month=' + prev;
    if ($('nextMonth')) {
      if (next > cur) {
        $('nextMonth').style.opacity = '.35';
        $('nextMonth').removeAttribute('href');
        $('nextMonth').style.pointerEvents = 'none';
      } else {
        $('nextMonth').href = '/rating?month=' + next;
      }
    }

    get('/api/leaderboard?month=' + encodeURIComponent(month)).then(function (data) {
      body.innerHTML = rowsHtml(data.players, 100);
    }).catch(function () {
      body.innerHTML = '<tr><td colspan="4" class="empty">Рейтинг временно недоступен.</td></tr>';
    });
  }

  function shiftMonth(ym, delta) {
    var p = ym.split('-');
    var d = new Date(parseInt(p[0], 10), parseInt(p[1], 10) - 1 + delta, 1);
    return d.getFullYear() + '-' + (d.getMonth() < 9 ? '0' : '') + (d.getMonth() + 1);
  }

  loadStats();
  loadVersion();
  loadLandingRating();
  loadRatingPage();
})();
