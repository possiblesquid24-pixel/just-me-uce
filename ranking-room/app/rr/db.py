"""SQLite storage: one file, WAL mode, one connection per thread, a small write lock.
Schema changes are additive migrations (MIGRATIONS) so later versions never need a rebuild."""
import sqlite3, threading, json, time, shutil, os, glob
from .config import DB_PATH, BACKUPS, log

_local = threading.local()
WLOCK = threading.RLock()

MIGRATIONS = [
    """
CREATE TABLE seasons(id INTEGER PRIMARY KEY, name TEXT, status TEXT DEFAULT 'active', age_gate INTEGER DEFAULT 0,
  created_at REAL, archived_at REAL);
CREATE TABLE sources(id INTEGER PRIMARY KEY, kind TEXT, url TEXT, label TEXT, folder_handle TEXT, folder_key TEXT,
  last_sync_at REAL, sync_report TEXT, created_at REAL);
CREATE TABLE media(id INTEGER PRIMARY KEY, source_id INTEGER, kind TEXT, mega_handle TEXT, mega_key TEXT, mega_folder TEXT,
  mega_parent TEXT, name TEXT, description TEXT, size_bytes INTEGER, duration_s REAL, width INTEGER, height INTEGER,
  thumb TEXT, local_path TEXT, playable INTEGER, status TEXT DEFAULT 'ok', created_at REAL, updated_at REAL,
  UNIQUE(source_id, mega_handle));
CREATE TABLE entries(id INTEGER PRIMARY KEY, kind TEXT DEFAULT 'subject', parent_entry_id INTEGER, name TEXT,
  description TEXT, thumb_media_id INTEGER, metadata TEXT, active INTEGER DEFAULT 1, source_id INTEGER,
  source_folder TEXT, created_at REAL, updated_at REAL);
CREATE TABLE entry_media(entry_id INTEGER, media_id INTEGER, sort INTEGER DEFAULT 0, PRIMARY KEY(entry_id, media_id));
CREATE TABLE entry_stats(entry_id INTEGER, competition_id INTEGER DEFAULT 0, key TEXT, value TEXT,
  PRIMARY KEY(entry_id, competition_id, key));
CREATE TABLE competitions(id INTEGER PRIMARY KEY, season_id INTEGER, name TEXT, description TEXT,
  status TEXT DEFAULT 'draft', media_mode TEXT DEFAULT 'random', random_scope TEXT DEFAULT 'matchup',
  show_stats INTEGER DEFAULT 0, stat_keys TEXT DEFAULT '[]', bracket TEXT, bracket_style TEXT DEFAULT 'h2h',
  seed TEXT, require_watch_s INTEGER DEFAULT 0, allow_edit_after_submit INTEGER DEFAULT 0,
  opens_at REAL, closes_at REAL, published_at REAL, created_at REAL, updated_at REAL, sort INTEGER DEFAULT 0);
CREATE TABLE competition_entries(competition_id INTEGER, entry_id INTEGER, seed_no INTEGER, fixed_media_id INTEGER,
  allowed_media TEXT, PRIMARY KEY(competition_id, entry_id));
CREATE TABLE match_media(competition_id INTEGER, match_id TEXT, entry_id INTEGER, media_id INTEGER,
  PRIMARY KEY(competition_id, match_id, entry_id));
CREATE TABLE media_choice(competition_id INTEGER, scope_key TEXT, entry_id INTEGER, media_id INTEGER,
  PRIMARY KEY(competition_id, scope_key, entry_id));
CREATE TABLE participants(id INTEGER PRIMARY KEY, season_id INTEGER, label TEXT, name TEXT, telegram TEXT,
  token TEXT UNIQUE, status TEXT DEFAULT 'invited', is_preview INTEGER DEFAULT 0, expires_at REAL,
  created_at REAL, registered_at REAL, last_seen_at REAL, age_ok_at REAL);
CREATE TABLE runs(id INTEGER PRIMARY KEY, participant_id INTEGER, competition_id INTEGER,
  status TEXT DEFAULT 'in_progress', started_at REAL, updated_at REAL, submitted_at REAL, champion_entry_id INTEGER,
  UNIQUE(participant_id, competition_id));
CREATE TABLE picks(id INTEGER PRIMARY KEY, run_id INTEGER, match_id TEXT, seq INTEGER, ranking TEXT, entrants TEXT,
  client_id TEXT, decided_ms INTEGER, created_at REAL, superseded_at REAL, superseded_why TEXT);
CREATE INDEX picks_run ON picks(run_id, superseded_at);
CREATE UNIQUE INDEX picks_client ON picks(run_id, client_id);
CREATE TABLE events(id INTEGER PRIMARY KEY, at REAL, kind TEXT, participant_id INTEGER, detail TEXT);
CREATE TABLE settings(key TEXT PRIMARY KEY, value TEXT);
CREATE TABLE stats_counters(day TEXT, key TEXT, value INTEGER DEFAULT 0, PRIMARY KEY(day, key));
""",
    # 1.2: the bracket as text (when made from text), so it can be edited again
    """
ALTER TABLE competitions ADD COLUMN bracket_text TEXT;
""",
    # 1.4: a chosen profile picture per competitor (file in data/thumbs)
    """
ALTER TABLE entries ADD COLUMN avatar TEXT;
ALTER TABLE media ADD COLUMN codec TEXT;
""",
]


def conn():
    c = getattr(_local, "c", None)
    if c is None:
        c = sqlite3.connect(DB_PATH, timeout=30, check_same_thread=False)
        c.row_factory = sqlite3.Row
        c.execute("PRAGMA journal_mode=WAL")
        c.execute("PRAGMA synchronous=NORMAL")
        c.execute("PRAGMA foreign_keys=OFF")
        _local.c = c
    return c


def init():
    with WLOCK:
        c = conn()
        v = c.execute("PRAGMA user_version").fetchone()[0]
        for i, sql in enumerate(MIGRATIONS[v:], start=v):
            c.executescript(sql)
            c.execute(f"PRAGMA user_version={i + 1}")
            log.info("database migrated to v%d", i + 1)
        c.commit()
        if not q1("SELECT id FROM seasons WHERE status='active'"):
            x("INSERT INTO seasons(name,status,created_at) VALUES(?,?,?)", (time.strftime("%Y"), "active", time.time()))


def q(sql, args=()):
    return [dict(r) for r in conn().execute(sql, args).fetchall()]


def q1(sql, args=()):
    r = conn().execute(sql, args).fetchone()
    return dict(r) if r else None


def x(sql, args=()):
    with WLOCK:
        c = conn()
        cur = c.execute(sql, args)
        c.commit()
        return cur.lastrowid


def tx(fn):
    """Run fn(connection) in one transaction."""
    with WLOCK:
        c = conn()
        try:
            c.execute("BEGIN IMMEDIATE")
            r = fn(c)
            c.commit()
            return r
        except Exception:
            c.rollback()
            raise


def setting(k, default=None):
    r = q1("SELECT value FROM settings WHERE key=?", (k,))
    return r["value"] if r else default


def set_setting(k, v):
    x("INSERT OR REPLACE INTO settings(key,value) VALUES(?,?)", (k, str(v)))


def j(s, default=None):
    if s is None or s == "":
        return default
    try:
        return json.loads(s)
    except Exception:
        return default


def dumps(o):
    return json.dumps(o, ensure_ascii=False, separators=(",", ":"))


def active_season():
    return q1("SELECT * FROM seasons WHERE status='active' ORDER BY id DESC LIMIT 1")


def count(key, n=1):
    try:
        x("INSERT INTO stats_counters(day,key,value) VALUES(?,?,?) ON CONFLICT(day,key) DO UPDATE SET value=value+?",
          (time.strftime("%Y-%m-%d"), key, n, n))
    except Exception:
        pass


def event(kind, participant_id=None, **detail):
    try:
        x("INSERT INTO events(at,kind,participant_id,detail) VALUES(?,?,?,?)", (time.time(), kind, participant_id, dumps(detail)))
    except Exception:
        pass


# ---------------------------------------------------------------- backups
def backup(reason="auto", keep=14):
    os.makedirs(BACKUPS, exist_ok=True)
    name = os.path.join(BACKUPS, time.strftime(f"ranking-%Y%m%d-%H%M%S-{reason}.sqlite3"))
    src = sqlite3.connect(DB_PATH)
    dst = sqlite3.connect(name)
    with WLOCK:
        src.backup(dst)
    dst.close(); src.close()
    files = sorted(glob.glob(os.path.join(BACKUPS, "ranking-*-auto.sqlite3")))
    for f in files[:-keep]:
        try:
            os.remove(f)
        except Exception:
            pass
    extra = setting("backup_copy_dir")
    if extra and os.path.isdir(extra):
        try:
            shutil.copy2(name, os.path.join(extra, os.path.basename(name)))
            # videos and pictures added from this PC: copy the ones not copied yet
            from .config import UPLOADS
            dst_up = os.path.join(extra, "uploads")
            os.makedirs(dst_up, exist_ok=True)
            for fn in os.listdir(UPLOADS):
                src_f = os.path.join(UPLOADS, fn)
                if not fn.startswith(".") and os.path.isfile(src_f) and not os.path.exists(os.path.join(dst_up, fn)):
                    shutil.copy2(src_f, os.path.join(dst_up, fn))
        except Exception as e:
            log.warning("backup copy failed: %s", e)
    return name


def backups():
    out = []
    for f in sorted(glob.glob(os.path.join(BACKUPS, "ranking-*.sqlite3")), reverse=True):
        out.append(dict(name=os.path.basename(f), size=os.path.getsize(f), at=os.path.getmtime(f)))
    return out
