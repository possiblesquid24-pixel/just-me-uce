"""Paths, ports and logging. Everything lives next to the launcher: data/ holds the database, cache and backups."""
import os, sys, logging, logging.handlers

APP_NAME = "BCD Official Ranking Room"
VERSION = "1.4.0"
IS_WIN = sys.platform.startswith("win")
APP_DIR = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
ROOT = os.environ.get("RR_ROOT") or os.path.dirname(APP_DIR)
DATA = os.path.join(ROOT, "data")
CACHE = os.path.join(DATA, "cache")
UPLOADS = os.path.join(DATA, "uploads")
THUMBS = os.path.join(DATA, "thumbs")
BACKUPS = os.path.join(DATA, "backups")
LOGS = os.path.join(ROOT, "logs")
BIN = os.path.join(ROOT, "bin")
STATIC = os.path.join(APP_DIR, "static")
DB_PATH = os.path.join(DATA, "ranking.sqlite3")
for d in (DATA, CACHE, UPLOADS, THUMBS, BACKUPS, LOGS):
    os.makedirs(d, exist_ok=True)

ORG_PORTS = (8770, 8772, 8774, 8776)
PART_PORTS = (8771, 8773, 8775, 8777)


def cloudflared_exe():
    for p in (os.path.join(BIN, "cloudflared.exe" if IS_WIN else "cloudflared"), os.environ.get("RR_CLOUDFLARED", "")):
        if p and os.path.isfile(p):
            return p
    import shutil
    return shutil.which("cloudflared")


log = logging.getLogger("rr")
if not log.handlers:
    log.setLevel(logging.INFO)
    h = logging.handlers.RotatingFileHandler(os.path.join(LOGS, "ranking-room.log"), maxBytes=2_000_000, backupCount=3,
                                             encoding="utf-8")
    h.setFormatter(logging.Formatter("%(asctime)s %(levelname)s %(threadName)s %(message)s"))
    log.addHandler(h)
