#!/bin/sh
set -eu
cd "$(dirname "$0")/.."
rm -rf web/site/play
mkdir -p web/site/play/css web/site/play/js
cp web/app/index.html web/site/play/index.html
cp web/app/css/app.css web/app/css/fonts.css web/site/play/css/
cp web/app/js/*.js web/site/play/js/
# шрифты уже лежат в /fonts сайта, не дублируем
sed -i 's#\.\./fonts/#/fonts/#g' web/site/play/css/fonts.css
cp web/site/play-extra/mobile.css web/site/play/
cp web/site/play-extra/manifest.webmanifest web/site/play/
node web/site/play-extra/inject.js
