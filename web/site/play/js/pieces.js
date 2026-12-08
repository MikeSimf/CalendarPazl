/* Данные игры «Календарь-пазл»: поле, фигуры, подписи. */
(function (global) {
  'use strict';

  var BOARD = [
    ['ЯНВ', 'ФЕВ', 'МАР', 'АПР', '1', '2', '3', '4', 'ПН', 'ВТ'],
    ['МАЙ', 'ИЮН', '5', '6', '7', '8', '9', '10', '11', 'СР'],
    ['12', '13', '14', '15', '16', '17', '18', '19', '20', 'ЧТ'],
    ['ИЮЛ', 'АВГ', '21', '22', '23', '24', '25', '26', '27', 'ПТ'],
    ['СЕН', 'ОКТ', 'НОЯ', 'ДЕК', '28', '29', '30', '31', 'ВС', 'СБ']
  ];

  var MONTHS = ['ЯНВ', 'ФЕВ', 'МАР', 'АПР', 'МАЙ', 'ИЮН', 'ИЮЛ', 'АВГ', 'СЕН', 'ОКТ', 'НОЯ', 'ДЕК'];
  var MONTHS_GEN = ['января', 'февраля', 'марта', 'апреля', 'мая', 'июня', 'июля', 'августа', 'сентября', 'октября', 'ноября', 'декабря'];
  var MONTHS_NOM = ['Январь', 'Февраль', 'Март', 'Апрель', 'Май', 'Июнь', 'Июль', 'Август', 'Сентябрь', 'Октябрь', 'Ноябрь', 'Декабрь'];
  var WEEKDAYS = ['ПН', 'ВТ', 'СР', 'ЧТ', 'ПТ', 'СБ', 'ВС'];
  var WEEKDAYS_FULL = ['понедельник', 'вторник', 'среда', 'четверг', 'пятница', 'суббота', 'воскресенье'];
  var WEEKDAYS_SHORT = ['Пн', 'Вт', 'Ср', 'Чт', 'Пт', 'Сб', 'Вс'];

  var PIECE_DEFS = [
    {
      id: 'purple', name: 'Сиреневая', color: '#8b6fe0', dark: '#6146bb',
      cells: [[0, 0], [1, 0], [2, 0], [3, 0], [4, 0], [3, 1]]
    },
    {
      id: 'red', name: 'Красная', color: '#e2584c', dark: '#b53a31',
      cells: [[0, 0], [1, 0], [1, 1], [2, 0], [2, 1], [2, 2]]
    },
    {
      id: 'orange', name: 'Оранжевая', color: '#ef8b3c', dark: '#c4641f',
      cells: [[0, 0], [0, 1], [0, 3], [1, 1], [1, 2], [1, 3]]
    },
    {
      id: 'yellow', name: 'Жёлтая', color: '#f0c24a', dark: '#c99a22',
      cells: [[0, 0], [0, 1], [0, 2], [1, 0], [1, 1]]
    },
    {
      id: 'teal', name: 'Бирюзовая', color: '#22a99a', dark: '#0f7f74',
      cells: [[0, 0], [0, 1], [1, 1], [2, 0], [2, 1], [3, 1]]
    },
    {
      id: 'blue', name: 'Синяя', color: '#3f7fdc', dark: '#245ab0',
      cells: [[0, 2], [0, 3], [1, 0], [1, 1], [1, 2], [1, 3]]
    },
    {
      id: 'green', name: 'Зелёная', color: '#46a96b', dark: '#2c7d4b',
      cells: [[0, 4], [1, 0], [1, 1], [1, 2], [1, 3], [1, 4]]
    },
    {
      id: 'pink', name: 'Розовая', color: '#e05a8f', dark: '#b53a69',
      cells: [[0, 0], [0, 1], [0, 2], [1, 1], [2, 1], [2, 2]]
    }
  ];

  function findLabel(label) {
    for (var r = 0; r < BOARD.length; r++) {
      for (var c = 0; c < BOARD[r].length; c++) {
        if (BOARD[r][c] === label) return [r, c];
      }
    }
    return null;
  }

  function cellType(label) {
    if (MONTHS.indexOf(label) !== -1) return 'month';
    if (WEEKDAYS.indexOf(label) !== -1) return 'weekday';
    return 'date';
  }

  function byId(id) {
    for (var i = 0; i < PIECE_DEFS.length; i++) if (PIECE_DEFS[i].id === id) return PIECE_DEFS[i];
    return null;
  }

  global.PazlData = {
    ROWS: 5, COLS: 10,
    BOARD: BOARD,
    MONTHS: MONTHS, MONTHS_GEN: MONTHS_GEN, MONTHS_NOM: MONTHS_NOM,
    WEEKDAYS: WEEKDAYS, WEEKDAYS_FULL: WEEKDAYS_FULL, WEEKDAYS_SHORT: WEEKDAYS_SHORT,
    PIECE_DEFS: PIECE_DEFS,
    findLabel: findLabel, cellType: cellType, byId: byId
  };
})(typeof window !== 'undefined' ? window : globalThis);
if (typeof module !== 'undefined' && module.exports) module.exports = global.PazlData;
