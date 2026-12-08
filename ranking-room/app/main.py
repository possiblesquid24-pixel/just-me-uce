"""BCD Official Ranking Room: starts the organizer dashboard (this PC only), the participant site and the public link."""
import os, sys, json, socket, time, threading, urllib.request, webbrowser, subprocess

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from rr import config, db, tunnel
from rr.config import log

LOCK = os.path.join(config.DATA, "instance.json")


def running_instance():
    try:
        info = json.load(open(LOCK, encoding="utf-8"))
        url = f"http://127.0.0.1:{info['org_port']}"
        r = json.loads(urllib.request.urlopen(url + "/api/status", timeout=3).read())
        if r.get("version"):
            return url
    except Exception:
        pass
    return None


def free_port(prefs):
    for p in prefs:
        s = socket.socket()
        if not config.IS_WIN:      # same rule uvicorn uses, so a quick restart keeps the same port
            s.setsockopt(socket.SOL_SOCKET, socket.SO_REUSEADDR, 1)
        try:
            s.bind(("127.0.0.1", p)); s.close(); return p
        except OSError:
            s.close()
    s = socket.socket(); s.bind(("127.0.0.1", 0)); p = s.getsockname()[1]; s.close(); return p


def open_window(url):
    if os.environ.get("RR_NO_BROWSER"):
        return
    if config.IS_WIN:
        for base in (os.environ.get("ProgramFiles(x86)", r"C:\Program Files (x86)"), os.environ.get("ProgramFiles", r"C:\Program Files"),
                     os.environ.get("LOCALAPPDATA", "")):
            edge = os.path.join(base, "Microsoft", "Edge", "Application", "msedge.exe")
            if os.path.isfile(edge):
                prof = os.path.join(config.DATA, "edge-profile")
                subprocess.Popen([edge, f"--app={url}", f"--user-data-dir={prof}", "--no-first-run", "--window-size=1440,920",
                                  "--disable-features=Translate"])
                return
    webbrowser.open(url)


def keep_awake():
    """Stop Windows from going to sleep while the app runs (the screen may still turn off)."""
    if config.IS_WIN:
        try:
            import ctypes
            ctypes.windll.kernel32.SetThreadExecutionState(0x80000000 | 0x00000001)   # ES_CONTINUOUS | ES_SYSTEM_REQUIRED
        except Exception as e:
            log.warning("keep awake failed: %s", e)


def nightly_backups():
    while True:
        try:
            last = db.setting("last_auto_backup")
            if not last or time.time() - float(last) > 20 * 3600:
                db.backup("auto")
                db.set_setting("last_auto_backup", time.time())
        except Exception as e:
            log.warning("backup failed: %s", e)
        time.sleep(1800)


def serve(app, port, name):
    import uvicorn
    cfg = uvicorn.Config(app, host="127.0.0.1", port=port, log_level="warning", access_log=False,
                         proxy_headers=False, timeout_keep_alive=30)
    server = uvicorn.Server(cfg)
    t = threading.Thread(target=server.run, daemon=True, name=name)
    t.start()
    return server


def main():
    url = running_instance()
    if url:
        print("BCD Official Ranking Room is already running. Opening the dashboard.")
        open_window(url)
        return
    db.init()
    org_port = free_port(config.ORG_PORTS)
    part_port = free_port(config.PART_PORTS)
    with open(LOCK, "w", encoding="utf-8") as f:
        json.dump({"org_port": org_port, "part_port": part_port, "pid": os.getpid(), "started": time.time()}, f)
    from rr import org, part
    org.PART_PORT["port"] = part_port
    serve(org.app, org_port, "organizer")
    serve(part.app, part_port, "participant")
    if not os.environ.get("RR_NO_TUNNEL"):
        tunnel.start(part_port)
    keep_awake()
    threading.Thread(target=nightly_backups, daemon=True, name="backups").start()
    url = f"http://127.0.0.1:{org_port}"
    threading.Timer(1.0, open_window, args=(url,)).start()
    print("=" * 64)
    print("  BCD Official Ranking Room is running.")
    print("  Organizer dashboard (this PC only):", url)
    print("  Keep this window open while people are voting.")
    print("  To stop: close this window.")
    print("=" * 64)
    log.info("started: organizer %s, participant port %s", url, part_port)
    try:
        while True:
            time.sleep(5)
            if tunnel.STATE.get("url") and not getattr(main, "_shown", None):
                print("  Public link for participants:", tunnel.STATE["url"])
                main._shown = True
    except KeyboardInterrupt:
        pass
    finally:
        tunnel.stop()


if __name__ == "__main__":
    main()
