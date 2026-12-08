"""The public link: runs Cloudflare's free 'quick tunnel' (no account) pointed at the participant port only.
Restarts itself if it drops. The address is remembered so invitation links can be re-sent if it changes."""
import re, subprocess, threading, time, os
from . import db, config
from .config import log

STATE = dict(state="off", url=None, error=None, started=None, port=None, changed_at=None, previous_url=None)
_proc = None
_stop = threading.Event()
URL_RE = re.compile(r"https://(?!api\.)[a-z0-9]+(?:-[a-z0-9]+)+\.trycloudflare\.com")


def public_base():
    """Base address for invitation links: the tunnel if it is up, else the last one we had."""
    return STATE["url"] or db.setting("last_public_url") or None


_job = None
PIDFILE = os.path.join(config.DATA, "cloudflared.pid")


def _tie_to_app(proc):
    """Windows: put cloudflared in a job that closes when this app closes, so it never lingers."""
    global _job
    if not config.IS_WIN:
        return
    try:
        import ctypes
        from ctypes import wintypes
        k = ctypes.windll.kernel32
        k.CreateJobObjectW.restype = wintypes.HANDLE
        k.AssignProcessToJobObject.argtypes = [wintypes.HANDLE, wintypes.HANDLE]
        k.SetInformationJobObject.argtypes = [wintypes.HANDLE, ctypes.c_int, ctypes.c_void_p, wintypes.DWORD]

        class IO(ctypes.Structure):
            _fields_ = [(n, ctypes.c_ulonglong) for n in ("a", "b", "c", "d", "e", "f")]

        class BASIC(ctypes.Structure):
            _fields_ = [("t1", ctypes.c_int64), ("t2", ctypes.c_int64), ("LimitFlags", wintypes.DWORD), ("mn", ctypes.c_size_t),
                        ("mx", ctypes.c_size_t), ("apl", wintypes.DWORD), ("aff", ctypes.c_size_t), ("pc", wintypes.DWORD), ("sc", wintypes.DWORD)]

        class EXT(ctypes.Structure):
            _fields_ = [("basic", BASIC), ("io", IO), ("pml", ctypes.c_size_t), ("jml", ctypes.c_size_t), ("ppm", ctypes.c_size_t), ("pjm", ctypes.c_size_t)]
        if not _job:
            _job = k.CreateJobObjectW(None, None)
            info = EXT()
            info.basic.LimitFlags = 0x2000          # JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE
            k.SetInformationJobObject(_job, 9, ctypes.byref(info), ctypes.sizeof(info))
        k.AssignProcessToJobObject(_job, int(proc._handle))
    except Exception as e:
        log.warning("could not tie cloudflared to the app: %s", e)


def kill_leftover():
    """If an earlier run was closed abruptly, stop its cloudflared."""
    try:
        pid = int(open(PIDFILE).read().strip())
    except Exception:
        return
    try:
        if config.IS_WIN:
            out = subprocess.run(["tasklist", "/FI", f"PID eq {pid}", "/NH"], capture_output=True, text=True, creationflags=0x08000000).stdout
            if "cloudflared" in out.lower():
                subprocess.run(["taskkill", "/PID", str(pid), "/F"], capture_output=True, creationflags=0x08000000)
                log.info("stopped a leftover cloudflared (%s)", pid)
        os.remove(PIDFILE)
    except Exception:
        pass


def friendly(line):
    low = line.lower()
    if "no such host" in low or "dial tcp" in low or "timeout" in low:
        return "Your PC can't reach Cloudflare right now. Check the internet connection; it keeps retrying by itself."
    if "429" in low or "too many" in low:
        return "Cloudflare is limiting new links right now. It keeps retrying by itself (usually fine within a few minutes)."
    return "Cloudflare refused the public link: " + line.strip()[-160:]


def _run(port):
    global _proc
    exe = config.cloudflared_exe()
    if not exe:
        STATE.update(state="error", error="The public-link program (cloudflared) is missing from the bin folder.")
        return
    backoff = 3
    while not _stop.is_set():
        STATE.update(state="starting", error=None)
        args = [exe, "tunnel", "--no-autoupdate", "--url", f"http://127.0.0.1:{port}"]
        if db.setting("tunnel_protocol"):
            args += ["--protocol", db.setting("tunnel_protocol")]
        try:
            _proc = subprocess.Popen(args, stdout=subprocess.PIPE, stderr=subprocess.STDOUT, text=True, encoding="utf-8",
                                     errors="replace", creationflags=0x08000000 if config.IS_WIN else 0)
        except Exception as e:
            STATE.update(state="error", error=f"Could not start the public link: {e}")
            return
        _tie_to_app(_proc)
        try:
            with open(PIDFILE, "w") as f:
                f.write(str(_proc.pid))
        except Exception:
            pass
        t0 = time.time()
        for line in _proc.stdout:
            if _stop.is_set():
                break
            m = URL_RE.search(line)
            if m and STATE["url"] != m.group(0):
                old = db.setting("last_public_url")
                STATE.update(url=m.group(0), started=time.time())
                if old and old != m.group(0):
                    STATE.update(previous_url=old, changed_at=time.time())
                db.set_setting("last_public_url", m.group(0))
                log.info("public link: %s", m.group(0))
            if "Registered tunnel connection" in line or ("Connection" in line and "registered" in line):
                STATE.update(state="online", error=None)
                backoff = 3
            if "failed to request quick Tunnel" in line or ("error=" in line and "Unauthorized" in line):
                STATE.update(error=friendly(line))
        _proc.wait()
        STATE.update(url=None)          # that address is gone; a new one comes with the next start
        if _stop.is_set():
            break
        STATE.update(state="reconnecting", error=STATE["error"] or "The public link dropped; reconnecting…")
        log.warning("tunnel exited after %.0fs; restarting in %ss", time.time() - t0, backoff)
        _stop.wait(backoff)
        backoff = min(backoff * 2, 120)
    STATE.update(state="off")


def start(port):
    kill_leftover()
    STATE["port"] = port
    _stop.clear()
    threading.Thread(target=_run, args=(port,), daemon=True, name="tunnel").start()


def stop():
    _stop.set()
    if _proc and _proc.poll() is None:
        try:
            _proc.terminate()
        except Exception:
            pass


def restart():
    stop()
    time.sleep(1)
    STATE.update(url=None)
    start(STATE["port"])
