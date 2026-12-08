# Календарь-пазл

Головоломка «Вечный календарь»: поле 5×10 с числами, месяцами и днями недели,
восемь полиомино. Нужно закрыть все 47 клеток, кроме трёх клеток выбранной даты.

- Сайт: https://pazl.imikea.ru
- APK: https://pazl.imikea.ru/pazl.apk
- Правила: https://pazl.imikea.ru/rules
- Рейтинг: https://pazl.imikea.ru/rating
- Репозиторий: https://github.com/MikeSimf/CalendarPazl

## Что где лежит

- `web/app` — сама игра: HTML/CSS/JS, шрифты, клиент API. Используется внутри APK.
- `web/site` — статический сайт: лендинг, правила, рейтинг, скачивание APK.
  **Игры на сайте нет** — только таблица и правила.
- `web/assets` — иллюстрация для лендинга и QR-код.
- `android` — нативная оболочка: WebView, ассеты из `web/app`, альбомная
  ориентация, мост `PazlNative`, проверка обновлений, отправка ошибок.
- `server` — API на Python 3 (stdlib) + SQLite.
- `deploy` — nginx, systemd, шаблон GitHub Actions.

## Как играет приложение

- Дата выбирается в календаре месяца или в режиме «Любая комбинация».
- Детали перетаскиваются одним пальцем; второй рукой можно нажимать
  «−90°», «+90°», «флип ↔», «флип ↕» — деталь при этом не отпускается.
- Новая деталь рисуется поверх старых; конфликты подсвечиваются красным.
- Далеко выброшенная за поле деталь возвращается в лоток.
- Одиночное касание иконки выбирает деталь, двойное — возвращает в лоток.
- Подсказка: кнопка «совет» → окно «Выбери фигуру» → деталь встаёт на место
  и закрепляется. Закреплённую деталь нельзя сдвинуть, вернуть двойным
  касанием или убрать сбросом. Каждая деталь — не более одной подсказки.
- Уже собранный день открывается готовым полем; повторно он не засчитывается.

## Рейтинг

За каждый собранный день месяца: `max(0, 1000 − 100 × подсказок)`. Один день
засчитывается один раз, сумма — за календарный месяц. Игрок получает код
`playerNNN` при первом запуске (привязка к `ANDROID_ID`/устройству), имя можно
изменить в профиле.

## Сборка APK

Нужны JDK 17 и Android SDK 34. `web/app` копируется в ассеты автоматически
задачей `copyWebAssets`.

```bash
cd android
echo sdk.dir=/opt/android-sdk > local.properties
JAVA_HOME=/usr/lib/jvm/java-17-openjdk-amd64 ./gradlew assembleRelease
```

Готовый файл: `android/app/build/outputs/apk/release/app-release.apk`.
Подпись — `android/keystore/pazl.p12` (PKCS12, alias `pazl`), чтобы обновления
ставились поверх предыдущей версии. Перед выпуском поднимите `versionCode` и
`versionName` в `android/app/build.gradle`.

Публикация:

1. Скопировать APK в `/opt/pazl/www/pazl.apk`.
2. Обновить `server/version.json` (version, versionCode, size, sha256, notes) и
   положить его в `/opt/pazl/version.json`.
3. Приложение само предложит обновление по `/api/version` (сравнение
   `versionCode`).

Шаблон GitHub Actions лежит в `deploy/github-workflow-android.yml`. Он не
включён: у текущего GitHub-токена нет scope `workflow`. Сборка выполняется
вручную по инструкции выше.

## Сервер

```bash
systemctl status pazl
systemctl restart pazl
nginx -t && systemctl reload nginx
```

- systemd: `deploy/pazl.service`, приложение слушает `127.0.0.1:8095`.
- nginx: `deploy/nginx-pazl.conf`, TLS для `pazl.imikea.ru`, отдаёт статику из
  `/opt/pazl/www`, API проксирует на Python, APK — с типом
  `application/vnd.android.package-archive`.
- База: `/var/lib/pazl/pazl.sqlite` (игроки, дни, подсказки, логи ошибок).
- Часовой пояс сервера — Europe/Moscow, рейтинг считается по текущему месяцу.

### API

- `POST /api/register` — устройство → игрок и токен.
- `GET /api/me` — профиль, дни месяца, рейтинг.
- `POST /api/profile` — сменить отображаемое имя.
- `POST /api/hint` — зафиксировать подсказку за день.
- `POST /api/solve` — сохранить собранный день.
- `GET /api/leaderboard` — таблица месяца.
- `GET /api/stats` — цифры для лендинга.
- `GET /api/version` — версия APK.
- `POST /api/clientlog` — логи ошибок приложения.

## Локальная разработка

Игра — статический `web/app`; её можно открыть как файл или отдать любым
статическим сервером. На сайте `web/site` игра намеренно не подключена.
Для отладки в игре есть `?debug=1` (объект `PazlGame`).
