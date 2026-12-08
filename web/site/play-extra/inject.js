const fs = require('fs');
const file = 'web/site/play/index.html';
let h = fs.readFileSync(file, 'utf8');
h = h.replace('</head>', '<link rel="manifest" href="manifest.webmanifest">\n<link rel="stylesheet" href="mobile.css">\n</head>');
if (!h.includes('id="rotateGate"')) {
  h = h.replace(/<body([^>]*)>/, '<body$1>\n<div id="rotateGate"><div class="rg-card"><div class="rg-icon">↻</div><b>Поверните телефон</b><span>Игра рассчитана на альбомную ориентацию. Поверните телефон горизонтально. Для полного экрана на iPhone: «Поделиться» → «На экран Домой».</span></div></div>');
}
fs.writeFileSync(file, h);
