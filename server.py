#!/usr/bin/env python3
"""TU LOCAL - clasificados por localidades y locales de venta.

Solo usa la libreria estandar de Python (sin instalar nada). Base de datos: SQLite.

Uso:
    python3 server.py                  # arranca el sitio (puerto 8080)
    python3 server.py demo             # carga datos de ejemplo
Variables de entorno opcionales:
    PORT, HOST, ADMIN_PASSWORD (solo primera vez), HTTPS=1 (cookie segura),
    TRUST_PROXY=1 (si va detras de nginx/caddy), TULOCAL_DATA (carpeta de datos)
"""
import calendar
import gzip
import datetime as dt
import hashlib
import hmac
import json
import mimetypes
import os
import re
import secrets
import sqlite3
import sys
import threading
import time
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from urllib.parse import parse_qs, unquote, urlparse

try:
    from zoneinfo import ZoneInfo
    TZ = ZoneInfo("America/Havana")
except Exception:  # sin base de zonas horarias
    TZ = dt.timezone(dt.timedelta(hours=-5))

ROOT = os.path.dirname(os.path.abspath(__file__))
DATA = os.environ.get("TULOCAL_DATA", os.path.join(ROOT, "data"))
UPLOADS = os.path.join(DATA, "uploads")
STATIC = os.path.join(ROOT, "static")
DB_PATH = os.path.join(DATA, "tulocal.db")

try:
    import turso.sync
except ImportError:
    turso = None

try:
    import cloudinary
    import cloudinary.uploader
except ImportError:
    cloudinary = None

_TURSO_URL = os.environ.get("TURSO_DATABASE_URL")
_TURSO_TOKEN = os.environ.get("TURSO_AUTH_TOKEN")
_CLOUD_NAME = os.environ.get("CLOUDINARY_CLOUD_NAME")

if _CLOUD_NAME and cloudinary:
    cloudinary.config(
        cloud_name=_CLOUD_NAME,
        api_key=os.environ.get("CLOUDINARY_API_KEY", ""),
        api_secret=os.environ.get("CLOUDINARY_API_SECRET", ""),
        secure=True,
    )

CURRENCIES = ["CUP", "USD", "MLC", "EUR"]
UNITS = ["LB", "KG", "OZ", "G", "U", "C/U"]  # unidad de venta, solo en la categoría Agromercado
UNIT_CAT = "Agromercado"
LOCALITIES = ["BARACOA", "SANTA FE", "JAIMANITAS", "RPTO SIBONEY", "FLORES", "EL NAUTICO", "ROMERILLO"]
CATEGORIES = [
    ("Vehículos", "🚗"), ("Inmuebles", "🏠"), ("Electrodomésticos", "🔌"),
    ("Celulares y Electrónica", "📱"), ("Computación", "💻"), ("Ropa y Calzado", "👕"),
    ("Hogar y Muebles", "🛋️"), ("Alimentos y Bebidas", "🍞"), ("Servicios", "🛠️"),
    ("Belleza y Salud", "💇"), ("Materiales de Construcción", "🧱"), ("Empleos", "💼"),
    ("Ventas de Garaje", "🏷️"), ("Agromercado", "🌾"), ("Otros", "📦"),
]
PRICE_RE = re.compile(r"^\d{1,9}(\.\d{1,2})?$")
USER_RE = re.compile(r"^[A-Za-z0-9_.-]{3,30}$")
IMG_RE = re.compile(r"^[a-f0-9]{32}\.(jpg|png|webp)$")
DATE_RE = re.compile(r"^\d{4}-\d{2}-\d{2}$")
PAGE = 24
COMPRESSIBLE = {"text/html", "text/css", "application/javascript", "text/javascript", "application/json", "image/svg+xml", "text/plain"}
STATIC_CACHE = {}  # ruta -> (mtime, bytes, bytes_gzip, etag)
JOB_KINDS = ("oferta", "busqueda")
JOB_DAYS = 15            # los empleos se muestran 15 dias
JOB_MAX = 2              # maximo de empleos por numero de WhatsApp cada JOB_DAYS dias
JOB_IP_DAY = 20          # tope amplio por conexion al dia (solo contra inundaciones)


# ---------------------------------------------------------------- utilidades
def today():
    return dt.datetime.now(TZ).date()


def add_months(d, n):
    y = d.year + (d.month - 1 + n) // 12
    m = (d.month - 1 + n) % 12 + 1
    return dt.date(y, m, min(d.day, calendar.monthrange(y, m)[1]))


def is_active(enabled, expires):
    return bool(enabled) and bool(expires) and expires >= today().isoformat()


def now_iso():
    return dt.datetime.now(TZ).strftime("%Y-%m-%d %H:%M:%S")


def hash_pw(pw, salt):
    return hashlib.pbkdf2_hmac("sha256", pw.encode(), bytes.fromhex(salt), 200_000).hex()


def sha(s):
    return hashlib.sha256(s.encode()).hexdigest()


class ApiError(Exception):
    def __init__(self, code, msg):
        self.code, self.msg = code, msg


_local = threading.local()


class _TursoConnWrapper:
    def __init__(self, conn):
        self._conn = conn

    def execute(self, *a, **kw):
        return self._conn.execute(*a, **kw)

    def executemany(self, *a, **kw):
        return self._conn.executemany(*a, **kw)

    def executescript(self, *a, **kw):
        return self._conn.executescript(*a, **kw)

    def commit(self):
        self._conn.commit()
        if _TURSO_URL:
            self._conn.push()

    def rollback(self):
        self._conn.rollback()

    def close(self):
        self._conn.close()


def db():
    """Abre una conexion; se cierra (con rollback) al terminar la peticion, pase lo que pase."""
    os.makedirs(DATA, exist_ok=True)
    if _TURSO_URL and _TURSO_TOKEN and turso:
        raw = turso.sync.connect(DB_PATH, remote_url=_TURSO_URL, auth_token=_TURSO_TOKEN)
        raw.pull()
        raw.row_factory = turso.Row
        c = _TursoConnWrapper(raw)
    else:
        c = sqlite3.connect(DB_PATH, timeout=15)
        c.row_factory = sqlite3.Row
    c.execute("PRAGMA foreign_keys=ON")
    if not hasattr(_local, "conns"):
        _local.conns = []
    _local.conns.append(c)
    return c

def close_conns():
    for c in getattr(_local, "conns", []):
        try:
            c.rollback()
            c.close()
        except sqlite3.Error:
            pass
    _local.conns = []


SCHEMA = """
CREATE TABLE IF NOT EXISTS localities(id INTEGER PRIMARY KEY, name TEXT UNIQUE NOT NULL);
CREATE TABLE IF NOT EXISTS categories(id INTEGER PRIMARY KEY, name TEXT UNIQUE NOT NULL, icon TEXT DEFAULT '', parent_id INTEGER REFERENCES categories(id));
CREATE TABLE IF NOT EXISTS settings(key TEXT PRIMARY KEY, value TEXT NOT NULL DEFAULT '');
CREATE TABLE IF NOT EXISTS users(
  id INTEGER PRIMARY KEY,
  username TEXT UNIQUE NOT NULL COLLATE NOCASE,
  pw_hash TEXT NOT NULL, salt TEXT NOT NULL,
  role TEXT NOT NULL DEFAULT 'seller',
  business_name TEXT NOT NULL DEFAULT '',
  locality_id INTEGER REFERENCES localities(id),
  whatsapp TEXT NOT NULL DEFAULT '', address TEXT NOT NULL DEFAULT '', description TEXT NOT NULL DEFAULT '',
  enabled INTEGER NOT NULL DEFAULT 1,
  expires_at TEXT,
  created_at TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS sessions(token TEXT PRIMARY KEY, user_id INTEGER NOT NULL REFERENCES users(id), expires INTEGER NOT NULL);
CREATE TABLE IF NOT EXISTS tags(id INTEGER PRIMARY KEY, user_id INTEGER NOT NULL REFERENCES users(id), name TEXT NOT NULL, UNIQUE(user_id, name));
CREATE TABLE IF NOT EXISTS ads(
  id INTEGER PRIMARY KEY,
  user_id INTEGER NOT NULL REFERENCES users(id),
  category_id INTEGER NOT NULL REFERENCES categories(id),
  tag_id INTEGER REFERENCES tags(id) ON DELETE SET NULL,
  title TEXT NOT NULL, description TEXT NOT NULL DEFAULT '',
  price REAL NOT NULL, currency TEXT NOT NULL, unit TEXT NOT NULL DEFAULT '',
  images TEXT NOT NULL DEFAULT '[]',
  visible INTEGER NOT NULL DEFAULT 1,
  created_at TEXT NOT NULL, updated_at TEXT NOT NULL);
CREATE INDEX IF NOT EXISTS ix_ads_user ON ads(user_id);
CREATE INDEX IF NOT EXISTS ix_ads_cat ON ads(category_id);
CREATE TABLE IF NOT EXISTS jobs(
  id INTEGER PRIMARY KEY,
  kind TEXT NOT NULL,
  title TEXT NOT NULL, whatsapp TEXT NOT NULL, description TEXT NOT NULL DEFAULT '',
  value REAL, currency TEXT,
  del_hash TEXT NOT NULL, ip_hash TEXT NOT NULL,
  deleted INTEGER NOT NULL DEFAULT 0,
  approved_at TEXT,
  dev_a TEXT NOT NULL DEFAULT '', dev_b TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS device_blocks(id INTEGER PRIMARY KEY, note TEXT NOT NULL DEFAULT '', job_title TEXT NOT NULL DEFAULT '', whatsapp TEXT NOT NULL DEFAULT '', created_at TEXT NOT NULL, unblocked_at TEXT);
CREATE TABLE IF NOT EXISTS device_block_hashes(hash TEXT NOT NULL, block_id INTEGER NOT NULL REFERENCES device_blocks(id), PRIMARY KEY(hash, block_id));
CREATE TABLE IF NOT EXISTS blocked_numbers(number TEXT PRIMARY KEY, note TEXT NOT NULL DEFAULT '', created_at TEXT NOT NULL);
CREATE INDEX IF NOT EXISTS ix_jobs_kind ON jobs(kind, id);
"""


def init_db():
    os.makedirs(UPLOADS, exist_ok=True)
    c = db()
    if not _TURSO_URL: c.execute("PRAGMA journal_mode=WAL")
    c.executescript(SCHEMA)
    if "deleted" not in [r[1] for r in c.execute("PRAGMA table_info(jobs)")]:  # bases creadas antes de esta version
        c.execute("ALTER TABLE jobs ADD COLUMN deleted INTEGER NOT NULL DEFAULT 0")
    if "approved_at" not in [r[1] for r in c.execute("PRAGMA table_info(jobs)")]:  # los empleos que ya estaban publicados quedan aprobados
        c.execute("ALTER TABLE jobs ADD COLUMN approved_at TEXT")
        c.execute("UPDATE jobs SET approved_at=created_at")
    for col in ("dev_a", "dev_b"):  # huella invisible del dispositivo (bases anteriores)
        if col not in [r[1] for r in c.execute("PRAGMA table_info(jobs)")]:
            c.execute(f"ALTER TABLE jobs ADD COLUMN {col} TEXT NOT NULL DEFAULT ''")
    if not c.execute("SELECT 1 FROM localities LIMIT 1").fetchone():
        c.executemany("INSERT INTO localities(name) VALUES(?)", [(n,) for n in LOCALITIES])
    if not c.execute("SELECT 1 FROM categories LIMIT 1").fetchone():
        c.executemany("INSERT INTO categories(name, icon) VALUES(?,?)", CATEGORIES)
    if "parent_id" not in [r[1] for r in c.execute("PRAGMA table_info(categories)")]:  # subcategorías (bases anteriores)
        c.execute("ALTER TABLE categories ADD COLUMN parent_id INTEGER REFERENCES categories(id)")
    if not c.execute("SELECT 1 FROM settings WHERE key='cats_garaje_agro'").fetchone():  # bases anteriores: añade las 2 categorías nuevas una sola vez
        for n, i in (("Ventas de Garaje", "🏷️"), ("Agromercado", "🌾")):
            if not c.execute("SELECT 1 FROM categories WHERE name=?", (n,)).fetchone():
                c.execute("INSERT INTO categories(name, icon) VALUES(?,?)", (n, i))
        c.execute("INSERT INTO settings(key,value) VALUES('cats_garaje_agro','1')")
    if not c.execute("SELECT 1 FROM settings WHERE key='agro_rename'").fetchone():  # "Agro" pasa a llamarse "Agromercado" (una sola vez)
        c.execute("UPDATE categories SET name=? WHERE name='Agro' AND NOT EXISTS (SELECT 1 FROM categories WHERE name=?)", (UNIT_CAT, UNIT_CAT))
        c.execute("INSERT INTO settings(key,value) VALUES('agro_rename','1')")
    if not c.execute("SELECT 1 FROM settings WHERE key='subcats_vehiculos'").fetchone():  # subcategorías de Vehículos (una sola vez)
        v = c.execute("SELECT id FROM categories WHERE name='Vehículos'").fetchone()
        if v:
            def sub(name, icon, parent):
                row = c.execute("SELECT id FROM categories WHERE name=?", (name,)).fetchone()
                if row:
                    return row["id"]
                return c.execute("INSERT INTO categories(name,icon,parent_id) VALUES(?,?,?)", (name, icon, parent)).lastrowid
            sub("Autos", "🚙", v["id"])
            motos = sub("Motos", "🏍️", v["id"])
            sub("Triciclos", "🛺", v["id"])
            sub("Bicicletas", "🚲", v["id"])
            for n, i in (("Motos eléctricas", "⚡"), ("Motos de combustión", "⛽"), ("Bicimotos eléctricas", "🔋"), ("Patinetes y similares", "🛴")):
                sub(n, i, motos)
        c.execute("INSERT INTO settings(key,value) VALUES('subcats_vehiculos','1')")
    for t_ in ("users", "ads"):  # destacados: fecha hasta la que está destacado ('' = no destacado)
        if "featured_until" not in [r[1] for r in c.execute(f"PRAGMA table_info({t_})")]:
            c.execute(f"ALTER TABLE {t_} ADD COLUMN featured_until TEXT NOT NULL DEFAULT ''")
    if "unit" not in [r[1] for r in c.execute("PRAGMA table_info(ads)")]:
        c.execute("ALTER TABLE ads ADD COLUMN unit TEXT NOT NULL DEFAULT ''")
    c.execute("INSERT OR IGNORE INTO settings(key,value) VALUES('admin_whatsapp','')")
    if not c.execute("SELECT 1 FROM users WHERE role='admin'").fetchone():
        pw = os.environ.get("ADMIN_PASSWORD") or secrets.token_urlsafe(9)
        create_user(c, "admin", pw, role="admin", business_name="Administrador")
        print("=" * 60)
        print(" Cuenta de administrador creada")
        print("   usuario: admin")
        print("   clave:   " + pw)
        print(" Guárdala. Para cambiarla: python3 server.py clave-admin NUEVA")
        print("=" * 60)
    c.commit()
    close_conns()


def create_user(c, username, password, role="seller", business_name="", locality_id=None,
                whatsapp="", expires_at=None, enabled=1):
    salt = secrets.token_hex(16)
    cur = c.execute(
        "INSERT INTO users(username,pw_hash,salt,role,business_name,locality_id,whatsapp,enabled,expires_at,created_at)"
        " VALUES(?,?,?,?,?,?,?,?,?,?)",
        (username, hash_pw(password, salt), salt, role, business_name, locality_id, whatsapp,
         enabled, expires_at, now_iso()))
    return cur.lastrowid


# ---------------------------------------------------------------- validacion
def clean_text(v, field, mn, mx, required=True):
    v = (v or "").strip() if isinstance(v, str) else ""
    if not v and not required:
        return ""
    if len(v) < mn or len(v) > mx:
        raise ApiError(400, f"{field}: entre {mn} y {mx} caracteres")
    return v


def clean_price(v):
    s = str(v).strip() if v is not None else ""
    if not PRICE_RE.match(s):
        raise ApiError(400, "El precio solo puede llevar números (ejemplo: 1500 o 25.50)")
    p = float(s)
    if p <= 0:
        raise ApiError(400, "El precio debe ser mayor que cero")
    return p


def clean_currency(v):
    if v not in CURRENCIES:
        raise ApiError(400, "Moneda inválida: usa CUP, USD, MLC o EUR")
    return v


def clean_phone(v, required=False):
    d = re.sub(r"\D", "", str(v or ""))
    if not d:
        if required:
            raise ApiError(400, "Falta el número de WhatsApp")
        return ""
    if len(d) == 8 and d[0] == "5":
        d = "53" + d
    if not 8 <= len(d) <= 15:
        raise ApiError(400, "Número de WhatsApp inválido")
    return d


def clean_date(v):
    if not isinstance(v, str) or not DATE_RE.match(v):
        raise ApiError(400, "Fecha inválida (AAAA-MM-DD)")
    try:
        dt.date.fromisoformat(v)
    except ValueError:
        raise ApiError(400, "Fecha inválida")
    return v


def clean_password(v):
    if not isinstance(v, str) or not 6 <= len(v) <= 100:
        raise ApiError(400, "La clave debe tener entre 6 y 100 caracteres")
    return v


# ---------------------------------------------------------------- serializacion
USER_SELECT = "SELECT u.*, l.name AS locality FROM users u LEFT JOIN localities l ON l.id=u.locality_id"


FOREVER = "9999-12-31"


def is_featured(until):
    return bool(until) and until >= today().isoformat()


def user_json(r, full=False, sees_all=False):
    act = is_active(r["enabled"], r["expires_at"])
    d = {
        "id": r["id"], "business_name": r["business_name"], "locality_id": r["locality_id"],
        "locality": r["locality"], "address": r["address"], "description": r["description"],
        "active": act, "role": r["role"], "featured": is_featured(r["featured_until"]),
        "whatsapp": r["whatsapp"] if (act or sees_all or full) else "",
    }
    if full:
        d.update(username=r["username"], enabled=bool(r["enabled"]), expires_at=r["expires_at"], featured_until=r["featured_until"])
        if r["expires_at"]:
            d["days_left"] = (dt.date.fromisoformat(r["expires_at"]) - today()).days
    return d


AD_SELECT = """SELECT a.*, u.business_name, u.enabled AS u_enabled, u.expires_at AS u_exp, u.whatsapp AS u_wa,
 u.featured_until AS u_feat, u.locality_id AS locality_id, l.name AS locality, c.name AS category, c.icon AS cat_icon, t.name AS tag
 FROM ads a JOIN users u ON u.id=a.user_id LEFT JOIN localities l ON l.id=u.locality_id
 JOIN categories c ON c.id=a.category_id LEFT JOIN tags t ON t.id=a.tag_id"""


def ad_json(r, sees_all=False, detail=False):
    act = is_active(r["u_enabled"], r["u_exp"])
    imgs = json.loads(r["images"])
    d = {
        "id": r["id"], "title": r["title"], "category_id": r["category_id"], "category": r["category"],
        "cat_icon": r["cat_icon"], "tag_id": r["tag_id"], "tag": r["tag"], "user_id": r["user_id"],
        "business_name": r["business_name"], "locality": r["locality"], "locality_id": r["locality_id"],
        "images": imgs, "visible": bool(r["visible"]), "created_at": r["created_at"],
        "available": act or sees_all, "featured": is_featured(r["featured_until"]), "seller_featured": is_featured(r["u_feat"]),
    }
    if act or sees_all:
        d.update(price=r["price"], currency=r["currency"], unit=r["unit"])
        if detail:
            d.update(description=r["description"], whatsapp=r["u_wa"])
    return d


# ---------------------------------------------------------------- rutas
ROUTES = []
FAILS = {}


def route(method, pattern):
    def deco(f):
        ROUTES.append((method, re.compile("^" + pattern + "$"), f))
        return f
    return deco


def need_user(h):
    u = h.user()
    if not u:
        raise ApiError(401, "Debes iniciar sesión")
    return u


def need_admin(h):
    u = need_user(h)
    if u["role"] != "admin":
        raise ApiError(403, "Solo el administrador puede hacer esto")
    return u


def target_uid(h, u, requested):
    """El vendedor solo edita lo suyo; el admin puede editar cualquier local."""
    if u["role"] == "admin" and requested:
        return int(requested)
    return u["id"]


@route("GET", r"/api/bootstrap")
def bootstrap(h):
    c = db()
    loc = [dict(r) for r in c.execute(
        """SELECT l.id, l.name, (SELECT COUNT(*) FROM users u WHERE u.locality_id=l.id AND u.role='seller'
           AND u.enabled=1 AND u.expires_at>=?) AS locals FROM localities l ORDER BY l.name""", (today().isoformat(),))]
    cat = [dict(r) for r in c.execute("SELECT id,name,icon,parent_id FROM categories ORDER BY id")]
    wa = c.execute("SELECT value FROM settings WHERE key='admin_whatsapp'").fetchone()["value"]
    me = h.user()
    return {"localities": loc, "categories": cat, "currencies": CURRENCIES, "units": UNITS, "unit_cat": UNIT_CAT, "admin_whatsapp": wa,
            "me": user_json(dict_row(c, me["id"]), full=True) if me else None}


def dict_row(c, uid):
    return c.execute(USER_SELECT + " WHERE u.id=?", (uid,)).fetchone()


@route("POST", r"/api/login")
def login(h):
    b = h.json()
    username, pw = str(b.get("username", "")).strip(), str(b.get("password", ""))
    key = (h.ip(), username.lower())
    fails = [t for t in FAILS.get(key, []) if t > time.time() - 600]
    if len(fails) >= 8:
        raise ApiError(429, "Demasiados intentos. Espera 10 minutos.")
    c = db()
    r = c.execute("SELECT * FROM users WHERE username=?", (username,)).fetchone()
    ok = r and hmac.compare_digest(hash_pw(pw, r["salt"]), r["pw_hash"])
    if not ok:
        FAILS[key] = fails + [time.time()]
        raise ApiError(401, "Usuario o clave incorrectos")
    FAILS.pop(key, None)
    if r["role"] == "seller" and not is_active(r["enabled"], r["expires_at"]):
        raise ApiError(403, "Tu cuenta está vencida o deshabilitada. Contacta al administrador por WhatsApp para reactivarla. "
                            "Tus datos están guardados.")
    token = secrets.token_urlsafe(32)
    c.execute("DELETE FROM sessions WHERE expires<?", (int(time.time()),))
    c.execute("INSERT INTO sessions VALUES(?,?,?)", (sha(token), r["id"], int(time.time()) + 30 * 86400))
    c.commit()
    h.set_cookie = token
    return {"ok": True, "me": user_json(dict_row(c, r["id"]), full=True)}


@route("POST", r"/api/logout")
def logout(h):
    t = h.cookie_token()
    if t:
        c = db()
        c.execute("DELETE FROM sessions WHERE token=?", (sha(t),))
        c.commit()
    h.set_cookie = ""
    return {"ok": True}


@route("POST", r"/api/me/password")
def change_pw(h):
    u = need_user(h)
    b = h.json()
    if not hmac.compare_digest(hash_pw(str(b.get("current", "")), u["salt"]), u["pw_hash"]):
        raise ApiError(400, "La clave actual no es correcta")
    new = clean_password(b.get("new"))
    salt = secrets.token_hex(16)
    c = db()
    c.execute("UPDATE users SET pw_hash=?, salt=? WHERE id=?", (hash_pw(new, salt), salt, u["id"]))
    c.commit()
    return {"ok": True}


# ---- publico: anuncios y locales
@route("GET", r"/api/ads")
def ads_list(h):
    q = h.q
    u = h.user()
    admin = bool(u and u["role"] == "admin")
    where, args = [], []
    seller = int(q["seller"]) if q.get("seller", "").isdigit() else None
    if q.get("locality", "").isdigit():
        where.append("u.locality_id=?"); args.append(int(q["locality"]))
    if q.get("category", "").isdigit():
        ids = [x[0] for x in db().execute("WITH RECURSIVE t(id) AS (SELECT ? UNION ALL SELECT c.id FROM categories c JOIN t ON c.parent_id=t.id) SELECT id FROM t", (int(q["category"]),))]
        where.append("a.category_id IN (%s)" % ",".join("?" * len(ids))); args.extend(ids)
    if q.get("tag", "").isdigit():
        where.append("a.tag_id=?"); args.append(int(q["tag"]))
    if q.get("featured") == "1":
        where.append("a.featured_until>=?"); args.append(today().isoformat())
    if seller:
        where.append("a.user_id=?"); args.append(seller)
    if q.get("tagq"):
        where.append("t.name LIKE ? ESCAPE '\\'")
        args.append("%" + q["tagq"][:30].replace("\\", "\\\\").replace("%", "\\%").replace("_", "\\_") + "%")
    if q.get("q"):
        s = "%" + q["q"][:60].replace("\\", "\\\\").replace("%", "\\%").replace("_", "\\_") + "%"
        where.append("(a.title LIKE ? ESCAPE '\\' OR a.description LIKE ? ESCAPE '\\')"); args += [s, s]
    if not (admin or (u and seller == u["id"])):
        where.append("a.visible=1")
    if not admin:  # cuenta vencida/deshabilitada = invisible para todos (menos el administrador)
        where.append("(u.enabled=1 AND u.expires_at>=?)"); args.append(today().isoformat())
    sql = AD_SELECT + (" WHERE " + " AND ".join(where) if where else "")
    page = int(q["page"]) if q.get("page", "").isdigit() else 0
    c = db()
    total = c.execute("SELECT COUNT(*) FROM (" + sql + ")", args).fetchone()[0]
    rows = c.execute(
        sql + " ORDER BY (u.enabled=1 AND u.expires_at>=?) DESC, " + ("RANDOM()" if q.get("featured") == "1" else "a.id DESC") + " LIMIT ? OFFSET ?",
        args + [today().isoformat(), PAGE, page * PAGE]).fetchall()
    sees = lambda r: admin or bool(u and u["id"] == r["user_id"])
    return {"total": total, "page": page, "per_page": PAGE, "ads": [ad_json(r, sees(r)) for r in rows]}


@route("GET", r"/api/ads/(\d+)")
def ad_get(h, aid):
    c = db()
    r = c.execute(AD_SELECT + " WHERE a.id=?", (int(aid),)).fetchone()
    u = h.user()
    owner_or_admin = bool(u and (u["role"] == "admin" or u["id"] == (r["user_id"] if r else 0)))
    admin = bool(u and u["role"] == "admin")
    if not r or (not r["visible"] and not owner_or_admin) or (not admin and not is_active(r["u_enabled"], r["u_exp"])):
        raise ApiError(404, "Anuncio no encontrado")
    return ad_json(r, owner_or_admin, detail=True)


@route("GET", r"/api/sellers")
def sellers_list(h):
    q = h.q
    where, args = ["u.role='seller'"], []
    me = h.user()
    if not (me and me["role"] == "admin"):
        where.append("(u.enabled=1 AND u.expires_at>=?)"); args.append(today().isoformat())
    if q.get("locality", "").isdigit():
        where.append("u.locality_id=?"); args.append(int(q["locality"]))
    if q.get("featured") == "1":
        where.append("u.featured_until>=?"); args.append(today().isoformat())
    if q.get("q"):
        where.append("u.business_name LIKE ? ESCAPE '\\'")
        args.append("%" + q["q"][:60].replace("\\", "\\\\").replace("%", "\\%").replace("_", "\\_") + "%")
    c = db()
    rows = c.execute(
        USER_SELECT.replace("SELECT u.*,", "SELECT u.*, (SELECT COUNT(*) FROM ads a WHERE a.user_id=u.id AND a.visible=1) AS ad_count,")
        + " WHERE " + " AND ".join(where) +
        " ORDER BY (u.enabled=1 AND u.expires_at>=?) DESC, " + ("RANDOM()" if q.get("featured") == "1" else "u.business_name COLLATE NOCASE"), args + [today().isoformat()]).fetchall()
    out = []
    for r in rows:
        d = user_json(r)
        d["ad_count"] = r["ad_count"]
        out.append(d)
    return {"sellers": out}


@route("GET", r"/api/sellers/(\d+)")
def seller_get(h, sid):
    c = db()
    r = c.execute(USER_SELECT + " WHERE u.id=? AND u.role='seller'", (int(sid),)).fetchone()
    if not r:
        raise ApiError(404, "Local no encontrado")
    u = h.user()
    mine = bool(u and (u["role"] == "admin" or u["id"] == r["id"]))
    if not mine and not is_active(r["enabled"], r["expires_at"]):
        raise ApiError(404, "Local no encontrado")
    d = user_json(r, full=mine, sees_all=mine)
    vis = "" if mine else " AND a.visible=1"
    d["tags"] = [dict(t) for t in c.execute(
        "SELECT t.id, t.name, (SELECT COUNT(*) FROM ads a WHERE a.tag_id=t.id" + vis + ") AS n FROM tags t WHERE t.user_id=? ORDER BY t.name COLLATE NOCASE",
        (r["id"],))]
    d["categories"] = [dict(x) for x in c.execute(
        "SELECT c.id, c.name, c.icon, COUNT(*) AS n FROM ads a JOIN categories c ON c.id=a.category_id WHERE a.user_id=?"
        + vis + " GROUP BY c.id ORDER BY c.id", (r["id"],))]
    return d


@route("PUT", r"/api/sellers/(\d+)")
def seller_update(h, sid):
    u = need_user(h)
    sid = int(sid)
    if u["role"] != "admin" and u["id"] != sid:
        raise ApiError(403, "No puedes editar este local")
    b = h.json()
    c = db()
    if not c.execute("SELECT 1 FROM users WHERE id=? AND role='seller'", (sid,)).fetchone():
        raise ApiError(404, "Local no encontrado")
    name = clean_text(b.get("business_name"), "Nombre del local", 2, 60)
    loc = b.get("locality_id")
    if not c.execute("SELECT 1 FROM localities WHERE id=?", (loc,)).fetchone():
        raise ApiError(400, "Elige una localidad válida")
    c.execute("UPDATE users SET business_name=?, locality_id=?, whatsapp=?, address=?, description=? WHERE id=?",
              (name, loc, clean_phone(b.get("whatsapp")), clean_text(b.get("address"), "Dirección", 0, 120, False),
               clean_text(b.get("description"), "Descripción", 0, 600, False), sid))
    c.commit()
    return {"ok": True}


# ---- etiquetas
@route("POST", r"/api/tags")
def tag_create(h):
    u = need_user(h)
    b = h.json()
    uid = target_uid(h, u, b.get("user_id"))
    name = clean_text(b.get("name"), "Etiqueta", 1, 30)
    c = db()
    try:
        cur = c.execute("INSERT INTO tags(user_id,name) VALUES(?,?)", (uid, name))
    except sqlite3.IntegrityError:
        raise ApiError(400, "Ya tienes una etiqueta con ese nombre")
    c.commit()
    return {"id": cur.lastrowid, "name": name}


def own_tag(h, tid):
    u = need_user(h)
    c = db()
    t = c.execute("SELECT * FROM tags WHERE id=?", (int(tid),)).fetchone()
    if not t or (u["role"] != "admin" and t["user_id"] != u["id"]):
        raise ApiError(404, "Etiqueta no encontrada")
    return c, t


@route("PUT", r"/api/tags/(\d+)")
def tag_rename(h, tid):
    c, t = own_tag(h, tid)
    name = clean_text(h.json().get("name"), "Etiqueta", 1, 30)
    try:
        c.execute("UPDATE tags SET name=? WHERE id=?", (name, t["id"]))
    except sqlite3.IntegrityError:
        raise ApiError(400, "Ya tienes una etiqueta con ese nombre")
    c.commit()
    return {"ok": True}


@route("DELETE", r"/api/tags/(\d+)")
def tag_delete(h, tid):
    c, t = own_tag(h, tid)
    c.execute("DELETE FROM tags WHERE id=?", (t["id"],))  # los anuncios quedan sin etiqueta
    c.commit()
    return {"ok": True}


# ---- anuncios (crear/editar)
def ad_fields(c, b, owner_id):
    cat = b.get("category_id")
    if not c.execute("SELECT 1 FROM categories WHERE id=?", (cat,)).fetchone():
        raise ApiError(400, "Elige una categoría")
    tag = b.get("tag_id") or None
    if tag and not c.execute("SELECT 1 FROM tags WHERE id=? AND user_id=?", (tag, owner_id)).fetchone():
        raise ApiError(400, "Etiqueta inválida")
    imgs = b.get("images") or []
    if not isinstance(imgs, list) or len(imgs) > 4 or not all(isinstance(i, str) and IMG_RE.match(i) for i in imgs):
        raise ApiError(400, "Máximo 4 imágenes")
    #for i in imgs:
     #   if not os.path.isfile(os.path.join(UPLOADS, i)):
      #      raise ApiError(400, "Imagen no encontrada, vuelve a subirla")
    cname = c.execute("SELECT name FROM categories WHERE id=?", (cat,)).fetchone()["name"]
    unit = ""
    if cname == UNIT_CAT:
        unit = b.get("unit")
        if unit not in UNITS:
            raise ApiError(400, "Elige la unidad: " + ", ".join(UNITS))
    return (cat, tag, clean_text(b.get("title"), "Título", 3, 40),
            clean_text(b.get("description"), "Descripción", 0, 2000, False),
            clean_price(b.get("price")), clean_currency(b.get("currency")), unit, json.dumps(imgs),
            1 if b.get("visible", True) else 0)


@route("POST", r"/api/ads")
def ad_create(h):
    u = need_user(h)
    b = h.json()
    uid = target_uid(h, u, b.get("user_id"))
    c = db()
    if not c.execute("SELECT 1 FROM users WHERE id=? AND role='seller'", (uid,)).fetchone():
        raise ApiError(400, "Solo los vendedores publican anuncios")
    f = ad_fields(c, b, uid)
    n = now_iso()
    cur = c.execute("INSERT INTO ads(user_id,category_id,tag_id,title,description,price,currency,unit,images,visible,created_at,updated_at)"
                    " VALUES(?,?,?,?,?,?,?,?,?,?,?,?)", (uid,) + f + (n, n))
    c.commit()
    return {"id": cur.lastrowid}


def own_ad(h, aid):
    u = need_user(h)
    c = db()
    a = c.execute("SELECT * FROM ads WHERE id=?", (int(aid),)).fetchone()
    if not a or (u["role"] != "admin" and a["user_id"] != u["id"]):
        raise ApiError(404, "Anuncio no encontrado")
    return c, a


IMG_NAME_RE = re.compile(r"^[0-9a-f]{32}\.(jpg|png|webp)$")


def drop_images(c, names):
    """Borra de Cloudinary o uploads las fotos que ya no usa ningún anuncio."""
    for n in set(names):
        if not isinstance(n, str) or not IMG_NAME_RE.match(n):
            continue
        if c.execute("SELECT 1 FROM ads WHERE images LIKE ? LIMIT 1", ('%"' + n + '"%',)).fetchone():
            continue
        if _CLOUD_NAME and cloudinary:
            try:
                cloudinary.uploader.destroy("tulocal/" + n.rsplit(".", 1)[0])
            except Exception:
                pass
        else:
            try:
                os.remove(os.path.join(UPLOADS, n))
            except OSError:
                pass


@route("PUT", r"/api/ads/(\d+)")
def ad_update(h, aid):
    c, a = own_ad(h, aid)
    f = ad_fields(c, h.json(), a["user_id"])
    c.execute("UPDATE ads SET category_id=?,tag_id=?,title=?,description=?,price=?,currency=?,unit=?,images=?,visible=?,updated_at=? WHERE id=?",
              f + (now_iso(), a["id"]))
    c.commit()
    drop_images(c, [n for n in json.loads(a["images"]) if n not in json.loads(f[7])])
    return {"ok": True}


@route("DELETE", r"/api/ads/(\d+)")
def ad_delete(h, aid):
    c, a = own_ad(h, aid)
    c.execute("DELETE FROM ads WHERE id=?", (a["id"],))
    c.commit()
    drop_images(c, json.loads(a["images"]))
    return {"ok": True}


@route("POST", r"/api/upload")
def upload(h):
    need_user(h)
    d = h.body
    if not d or len(d) > 3 * 1024 * 1024:
        raise ApiError(413, "La imagen debe pesar menos de 3 MB")
    if d[:3] == b"\xff\xd8\xff":
        ext = "jpg"
    elif d[:8] == b"\x89PNG\r\n\x1a\n":
        ext = "png"
    elif d[:4] == b"RIFF" and d[8:12] == b"WEBP":
        ext = "webp"
    else:
        raise ApiError(400, "Formato no permitido (usa JPG, PNG o WEBP)")
    hex_id = secrets.token_hex(16)
    name = hex_id + "." + ext
    if _CLOUD_NAME and cloudinary:
        cloudinary.uploader.upload(bytearray(d), public_id=hex_id, folder="tulocal", format=ext)
    else:
        with open(os.path.join(UPLOADS, name), "wb") as f:
            f.write(d)
    return {"name": name}


# ---- empleos (cualquiera puede publicar, sin cuenta)
DEV_RE = re.compile(r"^[A-Za-z0-9-]{16,64}$")


def dev_hash(v):
    return sha("dev:" + v) if isinstance(v, str) and DEV_RE.match(v) else ""


def device_incidents(c, hashes):
    """(n_incidencias, bloqueada_ahora) para una huella (hashes del dispositivo)."""
    hs = [x for x in hashes if x]
    if not hs:
        return 0, False
    rows = c.execute("SELECT DISTINCT b.id, b.unblocked_at FROM device_block_hashes k JOIN device_blocks b ON b.id=k.block_id WHERE k.hash IN (%s)" % ",".join("?" * len(hs)), hs).fetchall()
    return len(rows), any(r["unblocked_at"] is None for r in rows)


def job_cutoff(days=JOB_DAYS):
    return (dt.datetime.now(TZ) - dt.timedelta(days=days)).strftime("%Y-%m-%d %H:%M:%S")


def job_json(r, admin=False, blocked=()):
    d = {"id": r["id"], "kind": r["kind"], "title": r["title"], "whatsapp": r["whatsapp"],
         "description": r["description"], "value": r["value"], "currency": r["currency"], "created_at": r["created_at"]}
    if admin:
        d["approved"] = r["approved_at"] is not None
        d["expired"] = r["approved_at"] is not None and r["approved_at"] < job_cutoff()
        d["blocked"] = r["whatsapp"] in blocked
    return d


@route("GET", r"/api/jobs")
def jobs_list(h):
    kind = h.q.get("kind")
    page = int(h.q["page"]) if h.q.get("page", "").isdigit() else 0
    c = db()
    cut = job_cutoff()
    counts = {k: c.execute("SELECT COUNT(*) FROM jobs WHERE kind=? AND deleted=0 AND approved_at>=?", (k, cut)).fetchone()[0] for k in JOB_KINDS}
    where, args = ["deleted=0", "approved_at>=?"], [cut]
    if kind in JOB_KINDS:
        where.append("kind=?"); args.append(kind)
    rows = c.execute("SELECT * FROM jobs WHERE " + " AND ".join(where) + " ORDER BY id DESC LIMIT ? OFFSET ?", args + [PAGE, page * PAGE]).fetchall()
    total = counts.get(kind, sum(counts.values()))
    return {"jobs": [job_json(r) for r in rows], "counts": counts, "total": total, "page": page, "per_page": PAGE}


@route("POST", r"/api/jobs")
def job_create(h):
    b = h.json()
    kind = b.get("kind")
    if kind not in JOB_KINDS:
        raise ApiError(400, "Elige si es Oferta o Búsqueda de empleo")
    title = clean_text(b.get("title"), "Título", 5, 40)
    wa = clean_phone(b.get("whatsapp"), required=True)
    desc = clean_text(b.get("description"), "Descripción", 10, 500)
    # solo en Empleos: sin numeros en titulo ni descripcion (para que no pongan ahi su WhatsApp)
    if any(ch.isdigit() for ch in title):
        raise ApiError(400, "El título no puede llevar números.")
    if any(ch.isdigit() for ch in desc):
        raise ApiError(400, "La descripción no puede llevar números.")
    value = currency = None
    if b.get("value") not in (None, ""):
        try:
            value = clean_price(b.get("value"))
        except ApiError:
            raise ApiError(400, "El valor solo puede llevar números (ejemplo: 1500 o 25.50)")
        if sum(ch.isdigit() for ch in str(b.get("value"))) > 5:
            raise ApiError(400, "El valor puede tener máximo 5 dígitos.")
        currency = clean_currency(b.get("currency"))
    c = db()
    if c.execute("SELECT 1 FROM blocked_numbers WHERE number=?", (wa,)).fetchone():
        raise ApiError(403, "Este número de WhatsApp no puede publicar en Empleos. Contacta al administrador.")
    dev_ck, dev_ls = h.did_hash(), dev_hash(b.get("dev"))
    hs = [x for x in (dev_ck, dev_ls) if x]
    row = c.execute("SELECT DISTINCT b.id FROM device_block_hashes k JOIN device_blocks b ON b.id=k.block_id WHERE b.unblocked_at IS NULL AND k.hash IN (%s)" % ",".join("?" * len(hs)), hs).fetchone()
    if row:
        for x in hs:  # si cambio una de las dos marcas, se vincula la nueva al mismo bloqueo
            c.execute("INSERT OR IGNORE INTO device_block_hashes VALUES(?,?)", (x, row[0]))
        c.commit()
        raise ApiError(403, "No puedes publicar empleos desde este dispositivo. Contacta al administrador.")
    # limite por numero: JOB_MAX empleos cada JOB_DAYS dias (los borrados tambien cuentan, para que no se burle borrando)
    recent = [r["created_at"] for r in c.execute("SELECT created_at FROM jobs WHERE whatsapp=? AND created_at>=? ORDER BY created_at", (wa, job_cutoff()))]
    if len(recent) >= JOB_MAX:
        free_at = dt.datetime.strptime(recent[len(recent) - JOB_MAX], "%Y-%m-%d %H:%M:%S") + dt.timedelta(days=JOB_DAYS)
        left = max(1, -(-int((free_at - dt.datetime.now(TZ).replace(tzinfo=None)).total_seconds()) // 86400))
        raise ApiError(429, f"Superaste el límite de publicaciones en Empleos (máximo {JOB_MAX} cada {JOB_DAYS} días). "
                            f"Debes esperar {left} día{'' if left == 1 else 's'} más para publicar de nuevo.")
    iph = sha("ip:" + h.ip())
    if c.execute("SELECT COUNT(*) FROM jobs WHERE ip_hash=? AND created_at>=?", (iph, job_cutoff(1))).fetchone()[0] >= JOB_IP_DAY:
        raise ApiError(429, "Demasiadas publicaciones desde esta conexión hoy. Inténtalo mañana.")
    code = secrets.token_hex(4)
    me = h.user()  # con cuenta activa (vendedor/admin) se publica directo; sin cuenta queda en espera de aprobacion
    cur = c.execute("INSERT INTO jobs(kind,title,whatsapp,description,value,currency,del_hash,ip_hash,approved_at,dev_a,dev_b,created_at) VALUES(?,?,?,?,?,?,?,?,?,?,?,?)",
                    (kind, title, wa, desc, value, currency, sha(code), iph, now_iso() if me else None, dev_ck, dev_ls, now_iso()))
    c.commit()
    return {"id": cur.lastrowid, "code": code, "pending": not me}


@route("DELETE", r"/api/jobs/(\d+)")
def job_delete(h, jid):
    c = db()
    r = c.execute("SELECT * FROM jobs WHERE id=? AND deleted=0", (int(jid),)).fetchone()
    if not r:
        raise ApiError(404, "Anuncio no encontrado")
    u = h.user()
    code = str(h.json().get("code", ""))
    if not (u and u["role"] == "admin") and not hmac.compare_digest(sha(code.strip().lower()), r["del_hash"]):
        raise ApiError(403, "Código incorrecto")
    c.execute("UPDATE jobs SET deleted=1 WHERE id=?", (r["id"],))  # no se borra de verdad: sigue contando para el limite
    c.commit()
    return {"ok": True}


@route("GET", r"/api/admin/jobs")
def admin_jobs(h):
    need_admin(h)
    c = db()
    blocked = {r["number"] for r in c.execute("SELECT number FROM blocked_numbers")}
    rows = c.execute("SELECT * FROM jobs WHERE deleted=0 ORDER BY id DESC LIMIT 300").fetchall()
    jobs = []
    for r in rows:
        d = job_json(r, True, blocked)
        d["has_device"] = bool(r["dev_a"] or r["dev_b"])
        d["incidents"], d["device_blocked"] = device_incidents(c, (r["dev_a"], r["dev_b"]))
        hs = [v for v in (r["dev_a"], r["dev_b"]) if v]
        bid = c.execute("SELECT b.id FROM device_block_hashes k JOIN device_blocks b ON b.id=k.block_id WHERE b.unblocked_at IS NULL AND k.hash IN (%s) LIMIT 1" % ",".join("?" * len(hs)), hs).fetchone() if hs else None
        d["device_block_id"] = bid["id"] if bid else None
        jobs.append(d)
    devices = [dict(x, active=x["unblocked_at"] is None) for x in c.execute("SELECT id, note, job_title, whatsapp, created_at, unblocked_at FROM device_blocks ORDER BY id DESC")]
    return {"jobs": jobs, "devices": devices,
            "blocked": [dict(r) for r in c.execute("SELECT number, note, created_at FROM blocked_numbers ORDER BY created_at DESC")]}


@route("PUT", r"/api/admin/jobs/(\d+)")
def admin_edit_job(h, jid):
    need_admin(h)
    b = h.json()
    c = db()
    if not c.execute("SELECT 1 FROM jobs WHERE id=? AND deleted=0", (int(jid),)).fetchone():
        raise ApiError(404, "Anuncio no encontrado")
    kind = b.get("kind")
    if kind not in JOB_KINDS:
        raise ApiError(400, "Elige si es Oferta o Búsqueda de empleo")
    title = clean_text(b.get("title"), "Título", 5, 60)
    wa = clean_phone(b.get("whatsapp"), required=True)
    desc = clean_text(b.get("description"), "Descripción", 10, 500)
    value = currency = None
    if b.get("value") not in (None, ""):
        try:
            value = clean_price(b.get("value"))
        except ApiError:
            raise ApiError(400, "El valor solo puede llevar números (ejemplo: 1500 o 25.50)")
        currency = clean_currency(b.get("currency"))
    # el administrador puede editar sin las restricciones de numeros del formulario publico
    c.execute("UPDATE jobs SET kind=?, title=?, whatsapp=?, description=?, value=?, currency=? WHERE id=?",
              (kind, title, wa, desc, value, currency, int(jid)))
    c.commit()
    return {"ok": True}


@route("POST", r"/api/admin/jobs/(\d+)/approve")
def admin_approve(h, jid):
    need_admin(h)
    c = db()
    if not c.execute("SELECT 1 FROM jobs WHERE id=? AND deleted=0", (int(jid),)).fetchone():
        raise ApiError(404, "Anuncio no encontrado")
    c.execute("UPDATE jobs SET approved_at=? WHERE id=? AND approved_at IS NULL", (now_iso(), int(jid)))  # los 15 dias cuentan desde que se aprueba
    c.commit()
    return {"ok": True}


@route("POST", r"/api/admin/jobs/(\d+)/block-device")
def admin_block_device(h, jid):
    need_admin(h)
    c = db()
    r = c.execute("SELECT * FROM jobs WHERE id=? AND deleted=0", (int(jid),)).fetchone()
    if not r:
        raise ApiError(404, "Anuncio no encontrado")
    hs = [x for x in (r["dev_a"], r["dev_b"]) if x]
    if not hs:
        raise ApiError(400, "Este empleo no tiene huella (se publicó antes de esta función).")
    if device_incidents(c, hs)[1]:
        return {"ok": True}
    cur = c.execute("INSERT INTO device_blocks(note,job_title,whatsapp,created_at) VALUES(?,?,?,?)",
                    (clean_text(h.json().get("note"), "Nota", 0, 100, False), r["title"][:60], r["whatsapp"], now_iso()))
    for x in hs:
        c.execute("INSERT OR IGNORE INTO device_block_hashes VALUES(?,?)", (x, cur.lastrowid))
    c.commit()
    return {"ok": True, "id": cur.lastrowid}


@route("POST", r"/api/admin/devices/(\d+)/block")
def admin_reblock_device(h, bid):
    need_admin(h)
    c = db()
    c.execute("UPDATE device_blocks SET unblocked_at=NULL WHERE id=?", (int(bid),))
    c.commit()
    return {"ok": True}


@route("DELETE", r"/api/admin/devices/(\d+)")
def admin_unblock_device(h, bid):
    need_admin(h)
    c = db()
    c.execute("UPDATE device_blocks SET unblocked_at=? WHERE id=? AND unblocked_at IS NULL", (now_iso(), int(bid)))  # queda en el historial
    c.commit()
    return {"ok": True}


@route("POST", r"/api/admin/devices/(\d+)/forget")
def admin_forget_device(h, bid):
    need_admin(h)
    c = db()
    r = c.execute("SELECT unblocked_at FROM device_blocks WHERE id=?", (int(bid),)).fetchone()
    if not r:
        raise ApiError(404, "No existe")
    if r["unblocked_at"] is None:
        raise ApiError(400, "Primero desbloquea la huella")
    c.execute("DELETE FROM device_block_hashes WHERE block_id=?", (int(bid),))
    c.execute("DELETE FROM device_blocks WHERE id=?", (int(bid),))
    c.commit()
    return {"ok": True}


@route("POST", r"/api/admin/blocked")
def admin_block(h):
    need_admin(h)
    b = h.json()
    num = clean_phone(b.get("number"), required=True)
    c = db()
    c.execute("INSERT OR REPLACE INTO blocked_numbers(number,note,created_at) VALUES(?,?,?)",
              (num, clean_text(b.get("note"), "Nota", 0, 100, False), now_iso()))
    c.commit()
    return {"ok": True, "number": num}


@route("DELETE", r"/api/admin/blocked/(\d+)")
def admin_unblock(h, number):
    need_admin(h)
    c = db()
    c.execute("DELETE FROM blocked_numbers WHERE number=?", (number,))
    c.commit()
    return {"ok": True}


# ---- administrador
def admin_user_json(r, c):
    d = user_json(r, full=True)
    d["ad_count"] = c.execute("SELECT COUNT(*) FROM ads WHERE user_id=?", (r["id"],)).fetchone()[0]
    return d


@route("GET", r"/api/admin/users")
def admin_users(h):
    need_admin(h)
    c = db()
    rows = c.execute(USER_SELECT + " WHERE u.role='seller' ORDER BY u.id DESC").fetchall()
    return {"users": [admin_user_json(r, c) for r in rows]}


@route("POST", r"/api/admin/users")
def admin_create(h):
    need_admin(h)
    b = h.json()
    username = str(b.get("username", "")).strip()
    if not USER_RE.match(username):
        raise ApiError(400, "Usuario: 3 a 30 letras, números, punto, guion o guion bajo")
    pw = clean_password(b.get("password"))
    c = db()
    loc = b.get("locality_id")
    if not c.execute("SELECT 1 FROM localities WHERE id=?", (loc,)).fetchone():
        raise ApiError(400, "Elige una localidad")
    if b.get("expires_at"):
        exp = clean_date(b["expires_at"])
    else:
        months = int(b.get("months") or 1)
        if not 1 <= months <= 60:
            raise ApiError(400, "Meses: de 1 a 60")
        exp = add_months(today(), months).isoformat()
    try:
        uid = create_user(c, username, pw, business_name=clean_text(b.get("business_name"), "Nombre del local", 2, 60),
                          locality_id=loc, whatsapp=clean_phone(b.get("whatsapp")), expires_at=exp)
    except sqlite3.IntegrityError:
        raise ApiError(400, "Ese usuario ya existe")
    c.commit()
    return {"id": uid, "expires_at": exp}


def clean_feature(b):
    if b.get("clear"):
        return ""
    if b.get("forever"):
        return FOREVER
    d = clean_date(b.get("until"))
    if d < today().isoformat():
        raise ApiError(400, "La fecha ya pasó")
    return d


@route("POST", r"/api/admin/users/(\d+)/feature")
def admin_feature_user(h, uid):
    need_admin(h)
    until = clean_feature(h.json())
    c = db()
    if not c.execute("SELECT 1 FROM users WHERE id=? AND role='seller'", (int(uid),)).fetchone():
        raise ApiError(404, "Local no encontrado")
    c.execute("UPDATE users SET featured_until=? WHERE id=?", (until, int(uid)))
    c.commit()
    return {"ok": True, "featured_until": until}


@route("POST", r"/api/admin/ads/(\d+)/feature")
def admin_feature_ad(h, aid):
    need_admin(h)
    until = clean_feature(h.json())
    c = db()
    if not c.execute("SELECT 1 FROM ads WHERE id=?", (int(aid),)).fetchone():
        raise ApiError(404, "Anuncio no encontrado")
    c.execute("UPDATE ads SET featured_until=? WHERE id=?", (until, int(aid)))
    c.commit()
    return {"ok": True, "featured_until": until}


@route("GET", r"/api/admin/featured")
def admin_featured(h):
    need_admin(h)
    c = db()
    sellers = [dict(user_json(r, full=True), featured_until=r["featured_until"]) for r in
               c.execute(USER_SELECT + " WHERE u.role='seller' AND u.featured_until!='' ORDER BY u.featured_until DESC")]
    ads = [dict(ad_json(r, True), featured_until=r["featured_until"]) for r in
           c.execute(AD_SELECT + " WHERE a.featured_until!='' ORDER BY a.featured_until DESC")]
    return {"sellers": sellers, "ads": ads, "today": today().isoformat()}


@route("PUT", r"/api/admin/users/(\d+)")
def admin_update(h, uid):
    need_admin(h)
    b = h.json()
    c = db()
    r = c.execute("SELECT * FROM users WHERE id=? AND role='seller'", (int(uid),)).fetchone()
    if not r:
        raise ApiError(404, "Usuario no encontrado")
    enabled, exp = r["enabled"], r["expires_at"]
    if "expires_at" in b and b["expires_at"]:
        exp = clean_date(b["expires_at"])
    if "extend_months" in b:  # suma meses desde hoy o desde el vencimiento (lo que sea mayor)
        n = int(b["extend_months"])
        if not 1 <= n <= 60:
            raise ApiError(400, "Meses: de 1 a 60")
        base = max(today(), dt.date.fromisoformat(exp)) if exp else today()
        exp = add_months(base, n).isoformat()
        enabled = 1
    if "enabled" in b:
        enabled = 1 if b["enabled"] else 0
        if enabled and not is_active(1, exp):  # habilitar sin fecha valida -> 1 mes desde hoy
            exp = add_months(today(), 1).isoformat()
    c.execute("UPDATE users SET enabled=?, expires_at=? WHERE id=?", (enabled, exp, r["id"]))
    if b.get("password"):
        salt = secrets.token_hex(16)
        c.execute("UPDATE users SET pw_hash=?, salt=? WHERE id=?", (hash_pw(clean_password(b["password"]), salt), salt, r["id"]))
        c.execute("DELETE FROM sessions WHERE user_id=?", (r["id"],))
    if not enabled or not is_active(enabled, exp):
        c.execute("DELETE FROM sessions WHERE user_id=?", (r["id"],))  # pierde el acceso al instante
    c.commit()
    return admin_user_json(dict_row(c, r["id"]), c)


@route("POST", r"/api/admin/(localities|categories)")
def admin_add(h, kind):
    need_admin(h)
    b = h.json()
    name = clean_text(b.get("name"), "Nombre", 2, 40)
    c = db()
    try:
        if kind == "localities":
            name = name.upper()
            cur = c.execute("INSERT INTO localities(name) VALUES(?)", (name,))
        else:
            parent = b.get("parent_id") or None
            if parent is not None:
                depth, p = 1, c.execute("SELECT id, parent_id FROM categories WHERE id=?", (parent,)).fetchone()
                if not p:
                    raise ApiError(400, "Categoría principal inválida")
                while p["parent_id"] and depth < 6:
                    depth += 1
                    p = c.execute("SELECT id, parent_id FROM categories WHERE id=?", (p["parent_id"],)).fetchone()
                if depth >= 5:
                    raise ApiError(400, "Demasiados niveles de subcategorías")
            cur = c.execute("INSERT INTO categories(name,icon,parent_id) VALUES(?,?,?)", (name, clean_text(b.get("icon"), "Icono", 0, 4, False) or "📦", parent))
    except sqlite3.IntegrityError:
        raise ApiError(400, "Ya existe")
    c.commit()
    return {"id": cur.lastrowid}


@route("PUT", r"/api/admin/(localities|categories)/(\d+)")
def admin_rename(h, kind, rid):
    need_admin(h)
    name = clean_text(h.json().get("name"), "Nombre", 2, 40)
    if kind == "localities":
        name = name.upper()
    c = db()
    try:
        c.execute(f"UPDATE {kind} SET name=? WHERE id=?", (name, int(rid)))
    except sqlite3.IntegrityError:
        raise ApiError(400, "Ya existe")
    c.commit()
    return {"ok": True}


@route("DELETE", r"/api/admin/(localities|categories)/(\d+)")
def admin_remove(h, kind, rid):
    need_admin(h)
    c = db()
    used = c.execute("SELECT COUNT(*) FROM " + ("users WHERE locality_id=?" if kind == "localities" else "ads WHERE category_id=?"), (int(rid),)).fetchone()[0]
    if used:
        raise ApiError(400, "No se puede borrar: está en uso")
    if kind == "categories" and c.execute("SELECT 1 FROM categories WHERE parent_id=?", (int(rid),)).fetchone():
        raise ApiError(400, "No se puede borrar: tiene subcategorías. Bórralas primero")
    c.execute(f"DELETE FROM {kind} WHERE id=?", (int(rid),))
    c.commit()
    return {"ok": True}


@route("PUT", r"/api/admin/settings")
def admin_settings(h):
    need_admin(h)
    wa = clean_phone(h.json().get("admin_whatsapp"))
    c = db()
    c.execute("UPDATE settings SET value=? WHERE key='admin_whatsapp'", (wa,))
    c.commit()
    return {"ok": True}


# ---------------------------------------------------------------- servidor HTTP
class Handler(BaseHTTPRequestHandler):
    protocol_version = "HTTP/1.1"
    server_version = "TuLocal"
    set_cookie = None

    def log_message(self, fmt, *a):
        if os.environ.get("TULOCAL_LOG"):
            sys.stderr.write("%s %s\n" % (self.address_string(), fmt % a))

    def ip(self):
        if os.environ.get("TRUST_PROXY"):
            return self.headers.get("X-Forwarded-For", "").split(",")[0].strip() or self.client_address[0]
        return self.client_address[0]

    def cookie(self, name):
        for part in self.headers.get("Cookie", "").split(";"):
            k, _, v = part.strip().partition("=")
            if k == name:
                return v
        return None

    def cookie_token(self):
        return self.cookie("sid")

    def did_hash(self):
        return sha("did:" + self.did)

    def user(self):
        """Usuario con sesión valida. Un vendedor vencido/deshabilitado NO tiene acceso."""
        if hasattr(self, "_user"):
            return self._user
        self._user = None
        t = self.cookie_token()
        if t:
            c = db()
            r = c.execute("SELECT u.* FROM sessions s JOIN users u ON u.id=s.user_id WHERE s.token=? AND s.expires>?",
                          (sha(t), int(time.time()))).fetchone()
            c.close()
            if r and (r["role"] == "admin" or is_active(r["enabled"], r["expires_at"])):
                self._user = r
        return self._user

    def json(self):
        try:
            d = json.loads(self.body or b"{}")
            if not isinstance(d, dict):
                raise ValueError
            return d
        except ValueError:
            raise ApiError(400, "Datos inválidos")

    def send(self, code, body=b"", ctype="application/json; charset=utf-8", extra=None):
        extra = dict(extra or {})
        if (len(body) > 600 and "Content-Encoding" not in extra and ctype.split(";")[0] in COMPRESSIBLE
                and "gzip" in (self.headers.get("Accept-Encoding") or "")):
            body = gzip.compress(body, 5)
            extra["Content-Encoding"] = "gzip"
        if ctype.split(";")[0] in COMPRESSIBLE:
            extra["Vary"] = "Accept-Encoding"
        self.send_response(code)
        self.send_header("Content-Type", ctype)
        self.send_header("Content-Length", str(len(body)))
        self.send_header("X-Content-Type-Options", "nosniff")
        self.send_header("X-Frame-Options", "DENY")
        self.send_header("Referrer-Policy", "same-origin")
        self.send_header("Content-Security-Policy",
                 "default-src 'self'; img-src 'self' data: https://res.""cloudinary.com; style-src 'self' 'unsafe-inline'; script-src 'self'; frame-ancestors 'none'")

        for k, v in extra.items():
            self.send_header(k, v)
        if getattr(self, "new_did", None):
            dc = f"did={self.new_did}; Path=/; HttpOnly; SameSite=Lax; Max-Age={2*365*86400}"
            if os.environ.get("HTTPS"):
                dc += "; Secure"
            self.send_header("Set-Cookie", dc)
        if self.set_cookie is not None:
            if self.set_cookie:
                ck = f"sid={self.set_cookie}; Path=/; HttpOnly; SameSite=Lax; Max-Age={30*86400}"
            else:
                ck = "sid=; Path=/; HttpOnly; SameSite=Lax; Max-Age=0"
            if os.environ.get("HTTPS"):
                ck += "; Secure"
            self.send_header("Set-Cookie", ck)
        self.end_headers()
        if self.command != "HEAD":
            self.wfile.write(body)

    def api_reply(self, code, obj):
        self.send(code, json.dumps(obj, ensure_ascii=False).encode(), extra={"Cache-Control": "no-store"})

    def handle_any(self):
        # Con keep-alive la MISMA instancia atiende varias peticiones: nada de estado entre ellas.
        self.__dict__.pop("_user", None)
        self.set_cookie = None
        # huella invisible del dispositivo: id aleatorio en una cookie (no se usa para nada mas)
        ck = self.cookie("did")
        self.new_did = None
        if not (ck and re.fullmatch(r"[a-f0-9]{32}", ck)):
            ck = self.new_did = secrets.token_hex(16)
        self.did = ck
        self.body = b""
        parsed = urlparse(self.path)
        path = unquote(parsed.path)
        self.q = {k: v[0] for k, v in parse_qs(parsed.query).items()}
        try:
            n = int(self.headers.get("Content-Length") or 0)
            if n > 3 * 1024 * 1024 + 1024:
                self.close_connection = True
                raise ApiError(413, "Archivo demasiado grande")
            if n:
                self.body = self.rfile.read(n)
            if path.startswith("/api/"):
                method = "GET" if self.command == "HEAD" else self.command
                if method != "GET" and self.headers.get("X-TL") != "1":
                    raise ApiError(403, "Petición no permitida")
                if self.command != "GET" and len(self.body) > 65536 and path != "/api/upload":
                    raise ApiError(413, "Datos demasiado grandes")
                for m, rx, fn in ROUTES:
                    mt = rx.match(path)
                    if m == method and mt:
                        return self.api_reply(200, fn(self, *mt.groups()))
                raise ApiError(404, "No encontrado")
            if self.command not in ("GET", "HEAD"):
                raise ApiError(405, "Método no permitido")
            return self.static(path)
        except ApiError as e:
            self.api_reply(e.code, {"error": e.msg})
        except Exception as e:  # nunca filtrar detalles internos
            sys.stderr.write("ERROR %s: %r\n" % (path, e))
            self.api_reply(500, {"error": "Error del servidor"})
        finally:
            close_conns()

    do_GET = do_POST = do_PUT = do_DELETE = do_HEAD = handle_any
    
    def static(self, path):
        if path.startswith("/uploads/"):
            if _CLOUD_NAME:
                fname = path[9:]
                return self.send(302, b"", "text/plain", {
                    "Location": "https://res."f"cloudinary.com/{_CLOUD_NAME}/image/upload/tulocal/{fname}",
                    "Cache-Control": "public, max-age=31536000"
                })
            base, rel, cache = UPLOADS, path[9:], "public, max-age=31536000, immutable"
        else:
            base, rel, cache = STATIC, path.lstrip("/") or "index.html", "no-cache"
        full = os.path.realpath(os.path.join(base, rel))
        if not full.startswith(os.path.realpath(base) + os.sep) or not os.path.isfile(full):
            if base == STATIC and "." not in os.path.basename(rel):
                full, cache = os.path.join(STATIC, "index.html"), "no-cache"
            else:
                return self.send(404, b"No encontrado", "text/plain; charset=utf-8")
        ctype = mimetypes.guess_type(full)[0] or "application/octet-stream"
        if ctype.startswith("text/") or ctype in ("application/javascript", "application/json"):
            ctype += "; charset=utf-8"
        if base == UPLOADS:
            with open(full, "rb") as f:
                return self.send(200, f.read(), ctype, {"Cache-Control": cache})
        mt = os.path.getmtime(full)
        ent = STATIC_CACHE.get(full)
        if not ent or ent[0] != mt:  # se lee y comprime una sola vez (y otra vez solo si el archivo cambia)
            with open(full, "rb") as f:
                raw = f.read()
            ent = (mt, raw, gzip.compress(raw, 9), '"' + hashlib.sha1(raw).hexdigest()[:16] + '"')
            STATIC_CACHE[full] = ent
        hd = {"Cache-Control": cache, "ETag": ent[3]}
        if self.headers.get("If-None-Match") == ent[3]:
            return self.send(304, b"", ctype, hd)  # el navegador ya tiene la versión actual: no se vuelve a descargar
        if "gzip" in (self.headers.get("Accept-Encoding") or "") and ctype.split(";")[0] in COMPRESSIBLE:
            hd["Content-Encoding"] = "gzip"
            return self.send(200, ent[2], ctype, hd)
        self.send(200, ent[1], ctype, hd)


# ---------------------------------------------------------------- datos de ejemplo
def demo():
    init_db()
    c = db()
    if c.execute("SELECT 1 FROM users WHERE username='demo1'").fetchone():
        print("Los datos de ejemplo ya existen.")
        return
    loc = {r["name"]: r["id"] for r in c.execute("SELECT id,name FROM localities")}
    cat = {r["name"]: r["id"] for r in c.execute("SELECT id,name FROM categories")}
    t = today()
    people = [
        ("demo1", "Bodega La Esquina", "BARACOA", "53555501", add_months(t, 1), [
            ("Alimentos y Bebidas", "Combos de aseo", "Combo con jabon, champu y pasta dental.", 3500, "CUP"),
            ("Alimentos y Bebidas", "Aceite 1 litro", "Aceite de cocina, sellado.", 6, "USD")]),
        ("demo2", "Tecno Flores", "FLORES", "53555502", add_months(t, 2), [
            ("Celulares y Electrónica", "Cargador rapido", "Cargador USB-C 25W con cable.", 12, "USD"),
            ("Computación", "Memoria USB 64GB", "Nueva, con garantia.", 10, "MLC")]),
        ("demo3", "Taller El Nautico", "EL NAUTICO", "53555503", t - dt.timedelta(days=3), [
            ("Servicios", "Reparacion de neveras", "Visita a domicilio en la zona.", 2000, "CUP")]),
    ]
    for u, name, lo, wa, exp, ads in people:
        uid = create_user(c, u, "demo123", business_name=name, locality_id=loc[lo], whatsapp=wa, expires_at=exp.isoformat())
        c.execute("INSERT INTO tags(user_id,name) VALUES(?,?)", (uid, "Ofertas"))
        tid = c.execute("SELECT id FROM tags WHERE user_id=?", (uid,)).fetchone()[0]
        for cname, title, desc, price, cur in ads:
            n = now_iso()
            c.execute("INSERT INTO ads(user_id,category_id,tag_id,title,description,price,currency,images,visible,created_at,updated_at)"
                      " VALUES(?,?,?,?,?,?,?,?,?,?,?)", (uid, cat[cname], tid, title, desc, price, cur, "[]", 1, n, n))
    c.commit()
    close_conns()
    print("Listo: usuarios demo1, demo2 y demo3 (clave demo123). demo3 esta vencido para ver el modo gris.")


def main():
    if len(sys.argv) > 1 and sys.argv[1] == "demo":
        return demo()
    init_db()
    if len(sys.argv) > 2 and sys.argv[1] == "clave-admin":
        c = db()
        salt = secrets.token_hex(16)
        c.execute("UPDATE users SET pw_hash=?, salt=? WHERE role='admin'", (hash_pw(clean_password(sys.argv[2]), salt), salt))
        c.commit()
        close_conns()
        return print("Clave del administrador cambiada.")
    host, port = os.environ.get("HOST", "0.0.0.0"), int(os.environ.get("PORT", "8080"))
    print(f"TU LOCAL en http://{host}:{port}")
    ThreadingHTTPServer((host, port), Handler).serve_forever()


if __name__ == "__main__":
    main()
