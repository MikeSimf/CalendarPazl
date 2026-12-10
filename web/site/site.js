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

  var dayState = { month: '', selected: '', counts: {} };

  function pad2(n) { return n < 10 ? '0' + n : String(n); }

  function mskDayParts() {
    var d = new Date(Date.now() + 3 * 3600 * 1000);
    return { y: d.getUTCFullYear(), m: d.getUTCMonth() + 1, d: d.getUTCDate() };
  }

  function renderDayCalendar() {
    var cal = $('dayCalendar');
    if (!cal || !dayState.month) return;
    var parts = dayState.month.split('-');
    var y = parseInt(parts[0], 10), m = parseInt(parts[1], 10);
    var first = new Date(y, m - 1, 1);
    var offset = (first.getDay() + 6) % 7;
    var dim = new Date(y, m, 0).getDate();
    var html = '<span class="day-week">Пн</span><span class="day-week">Вт</span><span class="day-week">Ср</span><span class="day-week">Чт</span><span class="day-week">Пт</span><span class="day-week">Сб</span><span class="day-week">Вс</span>';
    for (var i = 0; i < offset; i++) html += '<span class="day-cell blank"></span>';
    var today = mskDayParts();
    var todayIso = today.y + '-' + pad2(today.m) + '-' + pad2(today.d);
    for (var d = 1; d <= dim; d++) {
      var iso = dayState.month + '-' + pad2(d);
      var count = dayState.counts[iso] || 0;
      var cls = 'day-cell' + (count ? ' has' : '') + (iso === todayIso ? ' today' : '') + (iso === dayState.selected ? ' selected' : '');
      html += '<button type="button" class="' + cls + '" data-day="' + iso + '"><span>' + d + '</span>' +
        (count ? '<i class="dc">' + count + '</i>' : '') + '</button>';
    }
    cal.innerHTML = html;
    cal.onclick = function (e) {
      var btn = e.target.closest('[data-day]');
      if (!btn) return;
      selectDay(btn.getAttribute('data-day'));
    };
  }

  function selectDay(iso) {
    dayState.selected = iso;
    renderDayCalendar();
    loadDayMini(iso);
  }

  function loadDayMini(iso) {
    var body = $('dayMiniBody');
    var title = $('dayMiniTitle');
    var count = $('dayMiniCount');
    if (!body) return;
    body.innerHTML = '<div class="day-mini-empty">Загружаю…</div>';
    if (title) {
      var p = iso.split('-');
      title.textContent = parseInt(p[2], 10) + ' ' + MONTHS_GEN[parseInt(p[1], 10) - 1];
    }
    if (count) count.textContent = '';
    get('/api/leaderboard?date=' + encodeURIComponent(iso)).then(function (data) {
      var rows = data.players || [];
      if (!rows.length) {
        body.innerHTML = '<div class="day-mini-empty">В этот день пока никто не собрал пазл.</div>';
      } else {
        var html = '';
        for (var i = 0; i < rows.length; i++) {
          var row = rows[i];
          html += '<div class="day-mini-row"><span class="day-mini-rank">' + row.rank + '</span>' +
            '<span class="day-mini-name">' + esc(row.name) + '</span>' +
            '<span class="day-mini-score">' + Number(row.rating).toLocaleString('ru-RU') + '</span></div>';
        }
        body.innerHTML = html;
      }
      if (count) count.textContent = (data.total_players || rows.length) + ' ' + plural(data.total_players || rows.length, 'игрок', 'игрока', 'игроков');
    }).catch(function () {
      body.innerHTML = '<div class="day-mini-empty">Рейтинг дня временно недоступен.</div>';
    });
  }

  function loadDayRating(month) {
    var section = $('dayRating');
    if (!section) return;
    if (month !== currentMonth()) {
      section.hidden = true;
      return;
    }
    section.hidden = false;
    dayState.month = month;
    if ($('dayMonth')) $('dayMonth').textContent = monthLabel(month);
    var today = mskDayParts();
    var defaultDay = month + '-' + pad2(today.d);
    if (!dayState.selected || dayState.selected.slice(0, 7) !== month) dayState.selected = defaultDay;
    renderDayCalendar();
    get('/api/day-counts?month=' + month).then(function (data) {
      dayState.counts = data.counts || {};
      renderDayCalendar();
    }).catch(function () {});
    loadDayMini(dayState.selected);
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
    loadDayRating(month);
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
