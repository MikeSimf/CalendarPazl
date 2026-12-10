#!/usr/bin/env python3
"""Calendar Pazl API.

Small dependency-free JSON API on top of SQLite. Serves the rating, player
identity (device binding), hints accounting and the leaderboard. Static files
and TLS are handled by nginx.
"""

from __future__ import annotations

import base64
import hashlib
import hmac
import json
import os
import re
import secrets
import sqlite3
import threading
from contextlib import contextmanager
from datetime import date, datetime
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from urllib.parse import parse_qs, urlparse
from zoneinfo import ZoneInfo

DB_PATH = os.environ.get("PAZL_DB", "/var/lib/pazl/pazl.sqlite")
PORT = int(os.environ.get("PAZL_PORT", "8095"))
HOST = os.environ.get("PAZL_HOST", "127.0.0.1")
TZ = ZoneInfo("Europe/Moscow")
MAX_BODY = 32 * 1024
MAX_HINTS = 20
VERSION_FILE = os.environ.get("PAZL_VERSION", os.path.join(os.path.dirname(os.path.abspath(__file__)), "version.json"))
BASE_SCORE = 1000
HINT_COST = 100

_write_lock = threading.Lock()


class ApiError(Exception):
    def __init__(self, status: int, code: str, message: str):
        super().__init__(message)
        self.status = status
        self.code = code
        self.message = message


def now_msk() -> datetime:
    return datetime.now(TZ)


def iso_now() -> str:
    return now_msk().isoformat(timespec="seconds")


def month_key(dt: datetime | None = None) -> str:
    dt = dt or now_msk()
    return f"{dt.year:04d}-{dt.month:02d}"


def connect() -> sqlite3.Connection:
    conn = sqlite3.connect(DB_PATH, timeout=15)
    conn.row_factory = sqlite3.Row
    conn.execute("PRAGMA journal_mode=WAL")
    conn.execute("PRAGMA busy_timeout=10000")
    conn.execute("PRAGMA foreign_keys=ON")
    return conn


@contextmanager
def db():
    conn = connect()
    try:
        yield conn
    finally:
        conn.close()


def init_db() -> None:
    os.makedirs(os.path.dirname(DB_PATH), exist_ok=True)
    with db() as conn:
        conn.executescript(
            """
            CREATE TABLE IF NOT EXISTS players (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                code TEXT NOT NULL UNIQUE,
                device_id TEXT NOT NULL UNIQUE,
                token TEXT NOT NULL UNIQUE,
                password_hash TEXT,
                display_name TEXT,
                platform TEXT,
                created_at TEXT NOT NULL,
                last_seen TEXT NOT NULL
            );
            CREATE TABLE IF NOT EXISTS days (
                player_id INTEGER NOT NULL,
                date TEXT NOT NULL,
                hints INTEGER NOT NULL DEFAULT 0,
                score INTEGER,
                seconds INTEGER,
                solved_at TEXT,
                PRIMARY KEY (player_id, date),
                FOREIGN KEY (player_id) REFERENCES players(id) ON DELETE CASCADE
            );
            CREATE INDEX IF NOT EXISTS idx_days_date ON days(date);
            CREATE INDEX IF NOT EXISTS idx_days_player ON days(player_id);
            CREATE TABLE IF NOT EXISTS sessions (
                token TEXT PRIMARY KEY,
                player_id INTEGER NOT NULL,
                device_id TEXT,
                created_at TEXT NOT NULL,
                last_seen TEXT NOT NULL,
                FOREIGN KEY (player_id) REFERENCES players(id) ON DELETE CASCADE
            );
            CREATE INDEX IF NOT EXISTS idx_sessions_player ON sessions(player_id);
            CREATE TABLE IF NOT EXISTS client_logs (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                created_at TEXT NOT NULL,
                device_id TEXT,
                version TEXT,
                version_code INTEGER,
                platform TEXT,
                kind TEXT,
                message TEXT,
                stack TEXT,
                ip TEXT
            );
            """
        )
        cols = {r["name"] for r in conn.execute("PRAGMA table_info(players)").fetchall()}
        if "password_hash" not in cols:
            conn.execute("ALTER TABLE players ADD COLUMN password_hash TEXT")
        conn.execute(
            "INSERT OR IGNORE INTO sessions(token, player_id, device_id, created_at, last_seen) "
            "SELECT token, id, device_id, created_at, last_seen FROM players"
        )
        conn.commit()


def player_json(row: sqlite3.Row) -> dict:
    return {
        "code": row["code"],
        "name": row["display_name"] or row["code"],
        "display_name": row["display_name"],
        "registered": bool(row["password_hash"]) if "password_hash" in row.keys() else False,
        "created_at": row["created_at"],
    }


def month_rating(conn: sqlite3.Connection, player_id: int, month: str) -> dict:
    rows = conn.execute(
        "SELECT date, hints, score, seconds, solved_at FROM days "
        "WHERE player_id = ? AND date LIKE ? ORDER BY date",
        (player_id, month + "-%"),
    ).fetchall()
    days = []
    total = 0
    for r in rows:
        days.append(
            {
                "date": r["date"],
                "hints": r["hints"],
                "score": r["score"],
                "seconds": r["seconds"],
                "solved": r["solved_at"] is not None,
                "solved_at": r["solved_at"],
            }
        )
        if r["solved_at"] and r["score"] is not None:
            total += r["score"]
    solved = sum(1 for d in days if d["solved"])
    return {"rating": total, "days": days, "solved_days": solved}


def all_days(conn: sqlite3.Connection, player_id: int) -> list:
    rows = conn.execute(
        "SELECT date, hints, score, seconds, solved_at FROM days WHERE player_id = ? ORDER BY date",
        (player_id,),
    ).fetchall()
    result = []
    for r in rows:
        result.append(
            {
                "date": r["date"],
                "hints": r["hints"],
                "score": r["score"],
                "seconds": r["seconds"],
                "solved": r["solved_at"] is not None,
                "solved_at": r["solved_at"],
            }
        )
    return result


def clean_name(raw) -> str | None:
    if raw is None:
        return None
    if not isinstance(raw, str):
        raise ApiError(400, "bad_name", "Имя должно быть строкой")
    name = re.sub(r"[\x00-\x1f\x7f]", "", raw).strip()
    name = re.sub(r"\s+", " ", name)
    if not name:
        return None
    if len(name) < 2:
        raise ApiError(400, "bad_name", "Имя должно быть не короче 2 символов")
    if len(name) > 24:
        raise ApiError(400, "bad_name", "Имя должно быть не длиннее 24 символов")
    if not re.fullmatch(r"[\w \-.]+", name, re.UNICODE):
        raise ApiError(400, "bad_name", "В имени допустимы буквы, цифры, пробел, точка, дефис и подчёркивание")
    return name


def clean_login(raw, forbid_generated: bool = False) -> str:
    if not isinstance(raw, str):
        raise ApiError(400, "bad_login", "Логин должен быть строкой")
    login = raw.strip()
    if not (2 <= len(login) <= 32):
        raise ApiError(400, "bad_login", "Логин должен быть от 2 до 32 символов")
    if not re.fullmatch(r"[A-Za-z0-9_.-]+", login):
        raise ApiError(400, "bad_login", "В логине допустимы латинские буквы, цифры, точка, дефис и подчёркивание")
    if forbid_generated and re.fullmatch(r"player\d+", login, re.IGNORECASE):
        raise ApiError(400, "bad_login", "Логин не должен выглядеть как player и число")
    return login


def check_password(raw) -> str:
    if not isinstance(raw, str) or len(raw) < 1 or len(raw) > 128:
        raise ApiError(400, "bad_password", "Пароль должен быть от 1 до 128 символов")
    return raw


def hash_password(password: str) -> str:
    salt = secrets.token_bytes(16)
    iterations = 120000
    digest = hashlib.pbkdf2_hmac("sha256", password.encode("utf-8"), salt, iterations)
    return "pbkdf2$%d$%s$%s" % (
        iterations,
        base64.b64encode(salt).decode("ascii"),
        base64.b64encode(digest).decode("ascii"),
    )


def verify_password(password: str, stored: str | None) -> bool:
    if not stored:
        return False
    try:
        scheme, iterations, salt_b64, digest_b64 = stored.split("$", 3)
        if scheme != "pbkdf2":
            return False
        salt = base64.b64decode(salt_b64)
        expected = base64.b64decode(digest_b64)
        actual = hashlib.pbkdf2_hmac("sha256", password.encode("utf-8"), salt, int(iterations))
        return hmac.compare_digest(actual, expected)
    except (ValueError, TypeError):
        return False


def day_leaderboard(conn: sqlite3.Connection, day: str, me_id: int | None) -> dict:
    rows = conn.execute(
        """
        SELECT p.id, p.code, p.display_name, d.score, d.hints, d.seconds, d.solved_at
        FROM days d JOIN players p ON p.id = d.player_id
        WHERE d.date = ? AND d.solved_at IS NOT NULL
        ORDER BY d.score DESC, d.solved_at ASC, p.id ASC
        """,
        (day,),
    ).fetchall()
    players = []
    me = None
    for index, r in enumerate(rows, start=1):
        item = {
            "rank": index,
            "code": r["code"],
            "name": r["display_name"] or r["code"],
            "rating": r["score"] or 0,
            "hints": r["hints"],
            "seconds": r["seconds"],
        }
        if r["id"] == me_id:
            me = item
        if index <= 100:
            players.append(item)
    return {"date": day, "players": players, "me": me, "total_players": len(rows)}


def validate_month_date(value) -> str:
    if not isinstance(value, str) or not re.fullmatch(r"\d{4}-\d{2}-\d{2}", value):
        raise ApiError(400, "bad_date", "Дата должна быть в формате ГГГГ-ММ-ДД")
    try:
        parsed = date.fromisoformat(value)
    except ValueError:
        raise ApiError(400, "bad_date", "Такой даты не существует")
    current = now_msk()
    if parsed.year != current.year or parsed.month != current.month:
        raise ApiError(400, "date_not_in_month", "Рейтинг считается только за даты текущего месяца")
    return value


def score_for_hints(hints: int) -> int:
    return max(0, BASE_SCORE - HINT_COST * max(0, min(MAX_HINTS, hints)))


def auth_player(handler) -> sqlite3.Row:
    header = handler.headers.get("Authorization", "")
    if not header.startswith("Bearer "):
        raise ApiError(401, "unauthorized", "Нужен токен игрока")
    token = header[7:].strip()
    if not token or len(token) > 200:
        raise ApiError(401, "unauthorized", "Некорректный токен")
    with db() as conn:
        row = conn.execute(
            "SELECT p.* FROM sessions s JOIN players p ON p.id = s.player_id WHERE s.token = ?",
            (token,),
        ).fetchone()
        if row is None:
            row = conn.execute("SELECT * FROM players WHERE token = ?", (token,)).fetchone()
            if row is not None:
                now = iso_now()
                conn.execute(
                    "INSERT OR IGNORE INTO sessions(token, player_id, device_id, created_at, last_seen) "
                    "VALUES (?, ?, ?, ?, ?)",
                    (token, row["id"], row["device_id"], row["created_at"], now),
                )
                conn.commit()
    if row is None:
        raise ApiError(401, "unauthorized", "Игрок не найден")
    return row


def leaderboard(conn: sqlite3.Connection, month: str, me_id: int | None) -> dict:
    rows = conn.execute(
        """
        SELECT p.id, p.code, p.display_name,
               COALESCE(SUM(CASE WHEN d.solved_at IS NOT NULL THEN d.score END), 0) AS rating,
               COUNT(CASE WHEN d.solved_at IS NOT NULL THEN 1 END) AS days,
               MIN(CASE WHEN d.solved_at IS NOT NULL THEN d.solved_at END) AS first_at
        FROM players p
        LEFT JOIN days d ON d.player_id = p.id AND d.date LIKE ?
        GROUP BY p.id
        HAVING days > 0
        ORDER BY rating DESC, days DESC, first_at ASC
        """,
        (month + "-%",),
    ).fetchall()

    players = []
    me = None
    for index, r in enumerate(rows, start=1):
        item = {
            "rank": index,
            "code": r["code"],
            "name": r["display_name"] or r["code"],
            "rating": r["rating"],
            "days": r["days"],
        }
        if r["id"] == me_id:
            me = item
        if index <= 100:
            players.append(item)
    return {"month": month, "players": players, "me": me, "total_players": len(rows)}


class Handler(BaseHTTPRequestHandler):
    server_version = "CalendarPazl/1.0"
    protocol_version = "HTTP/1.1"

    def log_message(self, fmt, *args):
        print("%s - %s" % (self.address_string(), fmt % args), flush=True)

    def _cors(self):
        self.send_header("Access-Control-Allow-Origin", "*")
        self.send_header("Access-Control-Allow-Methods", "GET, POST, OPTIONS")
        self.send_header("Access-Control-Allow-Headers", "Authorization, Content-Type")
        self.send_header("Access-Control-Max-Age", "86400")
        self.send_header("Vary", "Origin")

    def _json(self, status: int, payload: dict):
        raw = json.dumps(payload, ensure_ascii=False, separators=(",", ":")).encode("utf-8")
        self.send_response(status)
        self._cors()
        self.send_header("Content-Type", "application/json; charset=utf-8")
        self.send_header("Content-Length", str(len(raw)))
        self.send_header("Cache-Control", "no-store")
        self.end_headers()
        self.wfile.write(raw)

    def _error(self, err: ApiError):
        self._json(err.status, {"ok": False, "error": err.code, "message": err.message})

    def _body(self) -> dict:
        try:
            length = int(self.headers.get("Content-Length") or 0)
        except ValueError:
            raise ApiError(400, "bad_body", "Некорректная длина тела")
        if length > MAX_BODY:
            raise ApiError(413, "too_large", "Слишком большой запрос")
        raw = self.rfile.read(length) if length else b""
        if not raw:
            return {}
        try:
            data = json.loads(raw.decode("utf-8"))
        except (ValueError, UnicodeDecodeError):
            raise ApiError(400, "bad_json", "Ожидается JSON")
        if not isinstance(data, dict):
            raise ApiError(400, "bad_json", "Ожидается JSON-объект")
        return data

    def _dispatch(self, method: str):
        parsed = urlparse(self.path)
        path = parsed.path.rstrip("/") or "/"
        query = parse_qs(parsed.query)
        try:
            if method == "GET":
                self._get(path, query)
            elif method == "POST":
                self._post(path)
            else:
                raise ApiError(405, "method", "Метод не поддерживается")
        except ApiError as err:
            self._error(err)
        except Exception as exc:  # pragma: no cover - defensive
            print("ERROR", type(exc).__name__, exc, flush=True)
            self._error(ApiError(500, "server_error", "Внутренняя ошибка сервера"))

    def do_OPTIONS(self):
        self.send_response(204)
        self._cors()
        self.send_header("Content-Length", "0")
        self.end_headers()

    def do_GET(self):
        self._dispatch("GET")

    def do_POST(self):
        self._dispatch("POST")

    # ---- routes -------------------------------------------------------
    def _get(self, path: str, query: dict):
        if path == "/api/health":
            with db() as conn:
                conn.execute("SELECT 1").fetchone()
            self._json(200, {"ok": True, "time": iso_now(), "month": month_key()})
            return

        if path == "/api/me":
            player = auth_player(self)
            month = month_key()
            with db() as conn:
                rating = month_rating(conn, player["id"], month)
                board = leaderboard(conn, month, player["id"])
                days = all_days(conn, player["id"])
            self._json(
                200,
                {
                    "ok": True,
                    "player": player_json(player),
                    "month": month,
                    "today": now_msk().date().isoformat(),
                    "rating": rating["rating"],
                    "solved_days": rating["solved_days"],
                    "days": days,
                    "rank": (board["me"] or {}).get("rank"),
                    "max_hints": MAX_HINTS,
                },
            )
            return

        if path == "/api/leaderboard":
            day = (query.get("date") or [""])[0]
            if day:
                day = validate_month_date(day)
                me_id = None
                try:
                    me_id = auth_player(self)["id"]
                except ApiError:
                    pass
                with db() as conn:
                    data = day_leaderboard(conn, day, me_id)
                self._json(200, {"ok": True, **data})
                return
            month = (query.get("month") or [month_key()])[0]
            if not re.fullmatch(r"\d{4}-\d{2}", month):
                raise ApiError(400, "bad_month", "Месяц в формате ГГГГ-ММ")
            me_id = None
            try:
                me_id = auth_player(self)["id"]
            except ApiError:
                pass
            with db() as conn:
                data = leaderboard(conn, month, me_id)
            self._json(200, {"ok": True, **data})
            return

        if path == "/api/day-counts":
            month = (query.get("month") or [month_key()])[0]
            if not re.fullmatch(r"\d{4}-\d{2}", month):
                raise ApiError(400, "bad_month", "Месяц в формате ГГГГ-ММ")
            with db() as conn:
                rows = conn.execute(
                    "SELECT date, COUNT(*) AS n FROM days WHERE date LIKE ? AND solved_at IS NOT NULL GROUP BY date",
                    (month + "-%",),
                ).fetchall()
            counts = {r["date"]: r["n"] for r in rows}
            self._json(200, {"ok": True, "month": month, "counts": counts})
            return

        if path == "/api/version":
            data = {
                "version": "1.0.0",
                "versionCode": 1,
                "size": 0,
                "url": "https://pazl.imikea.ru/pazl.apk",
                "updated": "",
                "notes": "",
            }
            try:
                with open(VERSION_FILE, "r", encoding="utf-8") as fh:
                    loaded = json.load(fh)
                if isinstance(loaded, dict):
                    data.update(loaded)
            except (OSError, ValueError):
                pass
            self._json(200, {"ok": True, **data})
            return

        if path == "/api/stats":
            month = month_key()
            with db() as conn:
                players = conn.execute("SELECT COUNT(*) FROM players").fetchone()[0]
                solved = conn.execute(
                    "SELECT COUNT(*) FROM days WHERE solved_at IS NOT NULL AND date LIKE ?",
                    (month + "-%",),
                ).fetchone()[0]
            self._json(200, {"ok": True, "players": players, "solved": solved, "month": month})
            return

        raise ApiError(404, "not_found", "Неизвестный адрес")

    def _post(self, path: str):
        payload = self._body()

        if path == "/api/register":
            self._register(payload)
            return
        if path == "/api/account/register":
            self._account_register(payload)
            return
        if path == "/api/login":
            self._login(payload)
            return
        if path == "/api/clientlog":
            self._clientlog(payload)
            return
        if path == "/api/profile":
            self._profile(payload)
            return
        if path == "/api/hint":
            self._hint(payload)
            return
        if path == "/api/solve":
            self._solve(payload)
            return
        raise ApiError(404, "not_found", "Неизвестный адрес")

    def _register(self, payload: dict):
        device = payload.get("device_id")
        if not isinstance(device, str) or not re.fullmatch(r"[A-Za-z0-9._:-]{8,128}", device):
            raise ApiError(400, "bad_device", "Некорректный идентификатор устройства")
        platform = payload.get("platform")
        platform = platform[:32] if isinstance(platform, str) else "unknown"
        stamp = iso_now()

        with _write_lock, db() as conn:
            row = conn.execute("SELECT * FROM players WHERE device_id = ?", (device,)).fetchone()
            if row is not None:
                conn.execute("UPDATE players SET last_seen = ?, platform = ? WHERE id = ?", (stamp, platform, row["id"]))
                conn.execute(
                    "INSERT OR IGNORE INTO sessions(token, player_id, device_id, created_at, last_seen) "
                    "VALUES (?, ?, ?, ?, ?)",
                    (row["token"], row["id"], row["device_id"], row["created_at"], stamp),
                )
                conn.commit()
                self._json(200, {"ok": True, "token": row["token"], "player": player_json(row), "new": False})
                return

            for attempt in range(6):
                seq = conn.execute("SELECT COUNT(*) FROM players").fetchone()[0] + 1 + attempt
                code = "player%03d" % seq
                if conn.execute("SELECT 1 FROM players WHERE code = ?", (code,)).fetchone() is None:
                    break
            else:
                raise ApiError(500, "register_failed", "Не удалось выдать имя игрока")

            token = secrets.token_urlsafe(32)
            cur = conn.execute(
                "INSERT INTO players (code, device_id, token, display_name, platform, created_at, last_seen) "
                "VALUES (?, ?, ?, NULL, ?, ?, ?)",
                (code, device, token, platform, stamp, stamp),
            )
            conn.execute(
                "INSERT INTO sessions(token, player_id, device_id, created_at, last_seen) VALUES (?, ?, ?, ?, ?)",
                (token, cur.lastrowid, device, stamp, stamp),
            )
            conn.commit()
            row = conn.execute("SELECT * FROM players WHERE id = ?", (cur.lastrowid,)).fetchone()
        self._json(201, {"ok": True, "token": token, "player": player_json(row), "new": True})

    def _clientlog(self, payload: dict):
        def clean(value, limit):
            if not isinstance(value, str):
                return ""
            value = value[:limit]
            return value

        device = clean(payload.get("device_id"), 160)
        kind = clean(payload.get("kind"), 32) or "app"
        message = clean(payload.get("message"), 2000)
        stack = clean(payload.get("stack"), 16000)
        version = clean(payload.get("version"), 32)
        platform = clean(payload.get("platform"), 32)
        try:
            version_code = int(payload.get("version_code") or 0)
        except (TypeError, ValueError):
            version_code = 0
        ip = self.client_address[0] if self.client_address else ""

        with _write_lock, db() as conn:
            conn.execute(
                "INSERT INTO client_logs (created_at, device_id, version, version_code, platform, kind, message, stack, ip) "
                "VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)",
                (iso_now(), device, version, version_code, platform, kind, message, stack, ip),
            )
            conn.execute("DELETE FROM client_logs WHERE id < (SELECT MAX(id) - 5000 FROM client_logs)")
            conn.commit()
        self._json(200, {"ok": True})

    def _profile(self, payload: dict):
        player = auth_player(self)
        name = clean_name(payload.get("display_name"))
        with _write_lock, db() as conn:
            conn.execute("UPDATE players SET display_name = ?, last_seen = ? WHERE id = ?", (name, iso_now(), player["id"]))
            conn.commit()
            row = conn.execute("SELECT * FROM players WHERE id = ?", (player["id"],)).fetchone()
        self._json(200, {"ok": True, "player": player_json(row)})

    def _account_register(self, payload: dict):
        player = auth_player(self)
        login = clean_login(payload.get("login"), forbid_generated=True)
        password = check_password(payload.get("password"))
        name = clean_name(payload.get("display_name"))
        if not name:
            raise ApiError(400, "bad_name", "Укажите отображаемое имя")
        with _write_lock, db() as conn:
            current = conn.execute("SELECT * FROM players WHERE id = ?", (player["id"],)).fetchone()
            if current is None:
                raise ApiError(401, "unauthorized", "Игрок не найден")
            if current["password_hash"]:
                raise ApiError(409, "already_registered", "Аккаунт уже зарегистрирован")
            conflict = conn.execute(
                "SELECT id FROM players WHERE LOWER(code) = LOWER(?) AND id <> ?",
                (login, player["id"]),
            ).fetchone()
            if conflict is not None:
                raise ApiError(409, "login_taken", "Этот логин уже занят")
            conn.execute(
                "UPDATE players SET code = ?, password_hash = ?, display_name = ?, last_seen = ? WHERE id = ?",
                (login, hash_password(password), name, iso_now(), player["id"]),
            )
            conn.commit()
            row = conn.execute("SELECT * FROM players WHERE id = ?", (player["id"],)).fetchone()
        self._json(200, {"ok": True, "token": player["token"], "player": player_json(row)})

    def _login(self, payload: dict):
        login = clean_login(payload.get("login"))
        password = check_password(payload.get("password"))
        device = payload.get("device_id")
        if not isinstance(device, str) or not re.fullmatch(r"[A-Za-z0-9._:-]{8,128}", device):
            device = None
        with _write_lock, db() as conn:
            row = conn.execute(
                "SELECT * FROM players WHERE LOWER(code) = LOWER(?)",
                (login,),
            ).fetchone()
            if row is None or not verify_password(password, row["password_hash"]):
                raise ApiError(401, "bad_credentials", "Неверный логин или пароль")
            token = secrets.token_urlsafe(32)
            conn.execute(
                "INSERT INTO sessions(token, player_id, device_id, created_at, last_seen) VALUES (?, ?, ?, ?, ?)",
                (token, row["id"], device or row["device_id"], iso_now(), iso_now()),
            )
            conn.execute("UPDATE players SET last_seen = ? WHERE id = ?", (iso_now(), row["id"]))
            conn.commit()
        self._json(200, {"ok": True, "token": token, "player": player_json(row)})

    def _hint(self, payload: dict):
        player = auth_player(self)
        day = validate_month_date(payload.get("date"))
        with _write_lock, db() as conn:
            row = conn.execute("SELECT * FROM days WHERE player_id = ? AND date = ?", (player["id"], day)).fetchone()
            if row is not None and row["solved_at"]:
                raise ApiError(409, "already_solved", "Этот день уже собран — подсказки не нужны")
            hints = min(MAX_HINTS, (row["hints"] if row else 0) + 1)
            conn.execute(
                "INSERT INTO days (player_id, date, hints) VALUES (?, ?, ?) "
                "ON CONFLICT(player_id, date) DO UPDATE SET hints = excluded.hints",
                (player["id"], day, hints),
            )
            conn.commit()
        self._json(200, {"ok": True, "hints": hints, "potential_score": score_for_hints(hints)})

    def _solve(self, payload: dict):
        player = auth_player(self)
        day = validate_month_date(payload.get("date"))
        try:
            client_hints = int(payload.get("hints") or 0)
        except (TypeError, ValueError):
            client_hints = 0
        client_hints = max(0, min(MAX_HINTS, client_hints))
        try:
            seconds = max(0, min(86400, int(payload.get("seconds") or 0)))
        except (TypeError, ValueError):
            seconds = 0

        with _write_lock, db() as conn:
            row = conn.execute("SELECT * FROM days WHERE player_id = ? AND date = ?", (player["id"], day)).fetchone()
            if row is not None and row["solved_at"]:
                raise ApiError(409, "already_solved", "Этот день уже собран: повторно рейтинг не начисляется")
            hints = max(client_hints, row["hints"] if row else 0)
            score = score_for_hints(hints)
            conn.execute(
                "INSERT INTO days (player_id, date, hints, score, seconds, solved_at) VALUES (?, ?, ?, ?, ?, ?) "
                "ON CONFLICT(player_id, date) DO UPDATE SET hints = excluded.hints, score = excluded.score, "
                "seconds = excluded.seconds, solved_at = excluded.solved_at",
                (player["id"], day, hints, score, seconds, iso_now()),
            )
            conn.commit()
            rating = month_rating(conn, player["id"], month_key())
            board = leaderboard(conn, month_key(), player["id"])
        self._json(
            200,
            {
                "ok": True,
                "score": score,
                "hints": hints,
                "rating": rating["rating"],
                "solved_days": rating["solved_days"],
                "rank": (board["me"] or {}).get("rank"),
            },
        )


def main():
    init_db()
    httpd = ThreadingHTTPServer((HOST, PORT), Handler)
    print(f"Calendar Pazl API on http://{HOST}:{PORT}, db={DB_PATH}", flush=True)
    httpd.serve_forever()


if __name__ == "__main__":
    main()
