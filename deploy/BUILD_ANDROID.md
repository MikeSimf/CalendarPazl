# Сборка и выпуск Android

## Требования

- JDK 17
- Android SDK с `platforms;android-34` и `build-tools;34.0.0`
- Gradle wrapper из `android/`

## Сборка

```bash
cd android
echo sdk.dir=/opt/android-sdk > local.properties
export JAVA_HOME=/usr/lib/jvm/java-17-openjdk-amd64
export ANDROID_HOME=/opt/android-sdk
./gradlew --no-daemon assembleRelease
```

Задача `copyWebAssets` копирует `../web/app` в `app/src/main/assets/www` перед
сборкой, поэтому отдельно копировать игру не нужно.

Проверка:

```bash
/opt/android-sdk/build-tools/34.0.0/apksigner verify --print-certs \
  app/build/outputs/apk/release/app-release.apk
/opt/android-sdk/build-tools/34.0.0/aapt dump badging \
  app/build/outputs/apk/release/app-release.apk | head
```

## Выпуск

1. Поднять `versionCode`/`versionName` в `android/app/build.gradle`.
2. Собрать APK.
3. Положить в `/opt/pazl/www/pazl.apk`, выставить `chmod 644`.
4. Обновить `server/version.json`:

```json
{
  "version": "1.0.4",
  "versionCode": 5,
  "size": 0,
  "sha256": "...",
  "url": "https://pazl.imikea.ru/pazl.apk",
  "updated": "2026-12-09",
  "notes": "Что изменилось"
}
```

5. Скопировать `version.json` в `/opt/pazl/version.json`.
6. Проверить:

```bash
curl -s https://pazl.imikea.ru/api/version
curl -sI https://pazl.imikea.ru/pazl.apk
```

Ключ подписи — `android/keystore/pazl.p12` (alias `pazl`). Он должен оставаться
неизменным, иначе Android не установит обновление поверх старой версии.
