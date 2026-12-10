"""Mega public links: read a shared folder (names, sizes, descriptions) and, only as a fallback, download a clip.
Mega encrypts everything; the key is the part after '#'. Participants' browsers normally fetch and decrypt clips
themselves (static/p/mega.js); this module is for the organizer side and for the PC fallback."""
import base64, json, re, struct, time, urllib.request, urllib.error, os, random, threading
from .config import log, CACHE

API = "https://g.api.mega.co.nz/cs"
VIDEO_EXT = {".mp4", ".m4v", ".mov", ".webm", ".mkv", ".avi", ".3gp", ".wmv", ".mpg", ".mpeg"}
IMAGE_EXT = {".jpg", ".jpeg", ".png", ".webp", ".gif", ".heic"}
BROWSER_VIDEO = {".mp4", ".m4v", ".mov", ".webm"}
ERRORS = {-2: "bad request", -3: "Mega is busy, try again", -4: "rate limited by Mega", -6: "too many connections",
          -9: "not found (link removed or wrong)", -11: "access denied", -16: "blocked by Mega (taken down)",
          -17: "over Mega quota", -18: "temporarily unavailable"}


class MegaError(Exception):
    pass


def b64d(s):
    s = s.replace("-", "+").replace("_", "/").replace(",", "")
    return base64.b64decode(s + "=" * (-len(s) % 4))


def b64e(b):
    return base64.b64encode(b).decode().replace("+", "-").replace("/", "_").rstrip("=")


def _aes():
    from cryptography.hazmat.primitives.ciphers import Cipher, algorithms, modes
    return Cipher, algorithms, modes


def parse_link(url):
    """-> dict(kind='file'|'folder', handle, key(bytes), sub=None). Accepts new and old Mega link formats."""
    url = (url or "").strip()
    m = re.search(r"mega\.(?:nz|co\.nz|io)/(file|folder)/([A-Za-z0-9_-]{8})#([A-Za-z0-9_,-]{20,})(?:/(?:file|folder)/([A-Za-z0-9_-]{8}))?", url)
    if m:
        return dict(kind=m.group(1), handle=m.group(2), key=b64d(m.group(3)), sub=m.group(4))
    m = re.search(r"mega\.(?:nz|co\.nz)/#(F?)!([A-Za-z0-9_-]{8})!([A-Za-z0-9_,-]{20,})", url)
    if m:
        return dict(kind="folder" if m.group(1) else "file", handle=m.group(2), key=b64d(m.group(3)), sub=None)
    raise MegaError("That does not look like a Mega link with its key. Use Mega's 'Share link' and keep the part after #.")


def _api(payload, folder=None, tries=6):
    url = f"{API}?id={random.randint(0, 2**31)}" + (f"&n={folder}" if folder else "")
    delay = 0.5
    for i in range(tries):
        try:
            req = urllib.request.Request(url, data=json.dumps([payload]).encode(), headers={"Content-Type": "application/json"})
            r = json.loads(urllib.request.urlopen(req, timeout=30).read())
        except (urllib.error.URLError, TimeoutError, OSError) as e:
            if i == tries - 1:
                raise MegaError(f"Cannot reach Mega ({e}). Check the internet connection.")
            time.sleep(delay); delay *= 2
            continue
        if isinstance(r, int):
            r = [r]
        res = r[0]
        if isinstance(res, int) and res < 0:
            if res in (-3, -4, -6, -18) and i < tries - 1:
                time.sleep(delay); delay *= 2
                continue
            raise MegaError(ERRORS.get(res, f"Mega error {res}"))
        return res
    raise MegaError("Mega did not answer")


def file_key_parts(k32):
    """32-byte file key -> (aes_key 16 bytes, ctr_iv 16 bytes)."""
    k = struct.unpack(">8I", k32)
    aes = struct.pack(">4I", k[0] ^ k[4], k[1] ^ k[5], k[2] ^ k[6], k[3] ^ k[7])
    iv = struct.pack(">4I", k[4], k[5], 0, 0)
    return aes, iv


def decrypt_attrs(at_b64, aes_key):
    Cipher, algorithms, modes = _aes()
    raw = Cipher(algorithms.AES(aes_key), modes.CBC(b"\0" * 16)).decryptor().update(b64d(at_b64))
    raw = raw.rstrip(b"\0")
    if not raw.startswith(b"MEGA{"):
        raise MegaError("Wrong key: the part after # in the link does not match")
    try:
        return json.loads(raw[4:].decode("utf-8", "replace"))
    except Exception:
        return {}


def _ecb_decrypt(key, data):
    Cipher, algorithms, modes = _aes()
    return Cipher(algorithms.AES(key), modes.ECB()).decryptor().update(data)


def kind_of(name):
    ext = os.path.splitext(name or "")[1].lower()
    if ext in VIDEO_EXT:
        return "video"
    if ext in IMAGE_EXT:
        return "image"
    return None


def list_folder(url):
    """Read a shared folder. Returns dict(root=..., folders={handle: dict(name, parent)}, files=[...])."""
    L = parse_link(url)
    if L["kind"] == "file":
        return list_file(url)
    fk = L["key"][:16]
    res = _api({"a": "f", "c": 1, "r": 1, "ca": 1}, folder=L["handle"])
    folders, files = {}, []
    root = None
    for n in res.get("f", []):
        kstr = n.get("k") or ""
        if ":" not in kstr:
            continue
        enc = b64d(kstr.split(":", 1)[1].split("/")[0])
        try:
            key = _ecb_decrypt(fk, enc)
        except Exception:
            continue
        if n.get("t") == 1:
            attrs = decrypt_attrs(n["a"], key[:16]) if n.get("a") else {}
            folders[n["h"]] = dict(name=attrs.get("n", "Folder"), parent=n.get("p"), handle=n["h"])
            if root is None or n["h"] == L["handle"]:
                pass
        elif n.get("t") == 0 and len(key) >= 32:
            aes, _ = file_key_parts(key[:32])
            try:
                attrs = decrypt_attrs(n["a"], aes)
            except MegaError:
                continue
            name = attrs.get("n", "file")
            files.append(dict(handle=n["h"], key=b64e(key[:32]), parent=n.get("p"), name=name,
                              description=attrs.get("des") or "", size=n.get("s", 0), kind=kind_of(name),
                              mtime=n.get("ts"), folder=L["handle"]))
    # the root is the folder whose parent is not in the listing
    roots = [h for h, f in folders.items() if f["parent"] not in folders]
    root = roots[0] if roots else None
    return dict(kind="folder", handle=L["handle"], key=b64e(L["key"]), root=root, folders=folders, files=files)


def list_file(url):
    L = parse_link(url)
    res = _api({"a": "g", "p": L["handle"], "ssl": 2})
    aes, _ = file_key_parts(L["key"][:32])
    attrs = decrypt_attrs(res["at"], aes)
    name = attrs.get("n", "file")
    f = dict(handle=L["handle"], key=b64e(L["key"][:32]), parent=None, name=name, description=attrs.get("des") or "",
             size=res.get("s", 0), kind=kind_of(name), folder=None)
    return dict(kind="file", handle=L["handle"], key=b64e(L["key"]), root=None, folders={}, files=[f])


_dl_lock = threading.Lock()


def download(handle, key_b64, folder=None, dest=None):
    """PC fallback: fetch and decrypt one file into the cache. Returns the local path."""
    dest = dest or os.path.join(CACHE, "mega", f"{handle}.bin")
    if os.path.isfile(dest) and os.path.getsize(dest) > 0:
        return dest
    os.makedirs(os.path.dirname(dest), exist_ok=True)
    payload = {"a": "g", "g": 1, "ssl": 2}
    payload["n" if folder else "p"] = handle
    res = _api(payload, folder=folder)
    url = res.get("g")
    if not url:
        raise MegaError("Mega did not give a download address (quota or removed file)")
    aes, iv = file_key_parts(b64d(key_b64)[:32])
    Cipher, algorithms, modes = _aes()
    dec = Cipher(algorithms.AES(aes), modes.CTR(iv)).decryptor()
    tmp = dest + ".part"
    with urllib.request.urlopen(url, timeout=120) as r, open(tmp, "wb") as f:
        while True:
            chunk = r.read(1 << 16)
            if not chunk:
                break
            f.write(dec.update(chunk))
        f.write(dec.finalize())
    os.replace(tmp, dest)
    return dest


# ---------------------------------------------------------------- streaming (1.4)
# Mega files are AES-CTR encrypted, so any byte range can be decrypted on its own. The PC fetches just the bytes a
# phone asks for and decrypts them on the fly: videos start in a second or two, nothing is stored on the PC.
_urls = {}            # handle -> (download url, size, fetched at)
_url_lock = threading.Lock()


def download_url(handle, folder=None, fresh=False):
    with _url_lock:
        hit = _urls.get(handle)
        if hit and not fresh and time.time() - hit[2] < 3600:
            return hit[0], hit[1]
    payload = {"a": "g", "g": 1, "ssl": 2}
    payload["n" if folder else "p"] = handle
    res = _api(payload, folder=folder)
    if not res.get("g"):
        raise MegaError("Mega did not give a download address (quota or removed file)")
    with _url_lock:
        _urls[handle] = (res["g"], int(res.get("s") or 0), time.time())
    return res["g"], int(res.get("s") or 0)


def stream_range(handle, key_b64, folder, start, end, chunk=1 << 16):
    """Yield decrypted bytes start..end (inclusive) of a Mega file."""
    aes, iv = file_key_parts(b64d(key_b64)[:32])
    block = start // 16
    skip = start - block * 16
    ctr = iv[:8] + struct.pack(">Q", block)
    Cipher, algorithms, modes = _aes()
    dec = Cipher(algorithms.AES(aes), modes.CTR(ctr)).decryptor()
    for attempt in range(2):
        url, _ = download_url(handle, folder, fresh=attempt > 0)
        try:
            r = urllib.request.urlopen(f"{url}/{block * 16}-{end}", timeout=30)
            break
        except urllib.error.HTTPError as e:
            if attempt or e.code not in (403, 404, 410, 509):
                raise MegaError("Mega refused the download (%s)" % e.code)
    with r:
        while True:
            data = r.read(chunk)
            if not data:
                break
            out = dec.update(data)
            if skip:
                out, skip = out[skip:], max(0, skip - len(out))
            if out:
                yield out


def size_of(handle, folder=None):
    return download_url(handle, folder)[1]
