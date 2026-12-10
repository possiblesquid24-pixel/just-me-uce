"""Entry and media library: Mega folder sync, files added from the PC, thumbnails."""
import os, time, hashlib, shutil, io
from . import db, mega, config, comp
from .config import log


def sync_source(sid):
    """Read the Mega link again. Subfolders become entries (created once, then kept); files become media.
    Nothing is ever deleted: files no longer in Mega are marked 'missing'."""
    s = db.q1("SELECT * FROM sources WHERE id=?", (sid,))
    listing = mega.list_folder(s["url"])
    now = time.time()
    seen, new_media, new_entries = set(), 0, 0
    folders = listing["folders"]
    root = listing["root"]

    def entry_folder(parent):
        """The entry folder for a file: the first-level subfolder under the shared root (deeper folders roll up)."""
        h = parent
        chain = []
        while h in folders and h != root:
            chain.append(h)
            h = folders[h]["parent"]
        return chain[-1] if chain else None

    entry_for_folder = {}
    pending = {}
    for f in listing["files"]:
        if not f["kind"]:
            continue
        seen.add(f["handle"])
        row = db.q1("SELECT * FROM media WHERE source_id=? AND mega_handle=?", (sid, f["handle"]))
        if row:
            db.x("UPDATE media SET name=?, description=?, size_bytes=?, mega_key=?, mega_folder=?, mega_parent=?, status=CASE WHEN status='deleted' THEN 'deleted' ELSE 'ok' END, updated_at=? WHERE id=?",
                 (f["name"], f["description"], f["size"], f["key"], f["folder"], f["parent"], now, row["id"]))
            mid = row["id"]
            if row["status"] == "deleted":
                continue
        else:
            mid = db.x("""INSERT INTO media(source_id,kind,mega_handle,mega_key,mega_folder,mega_parent,name,description,size_bytes,
                          playable,status,created_at,updated_at) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?)""",
                       (sid, f["kind"], f["handle"], f["key"], f["folder"], f["parent"], f["name"], f["description"], f["size"],
                        None, "ok", now, now))
            new_media += 1
        ef = entry_folder(f["parent"]) if listing["kind"] == "folder" else None
        if ef:
            if ef not in entry_for_folder:
                e = db.q1("SELECT id, active FROM entries WHERE source_id=? AND source_folder=?", (sid, ef))
                if not e:
                    # a competitor with this name already exists (e.g. typed into a bracket): give it these videos
                    e = db.q1("""SELECT id, active FROM entries WHERE active=1 AND source_folder IS NULL AND kind='subject'
                                 AND name=? COLLATE NOCASE ORDER BY id LIMIT 1""", (folders[ef]["name"].strip(),))
                    if e:
                        db.x("UPDATE entries SET source_id=?, source_folder=?, updated_at=? WHERE id=?", (sid, ef, now, e["id"]))
                if not e:
                    eid = db.x("INSERT INTO entries(kind,name,description,source_id,source_folder,active,created_at,updated_at) VALUES(?,?,?,?,?,?,?,?)",
                               ("subject", folders[ef]["name"], "", sid, ef, 1, now, now))
                    new_entries += 1
                else:
                    eid = None if e["active"] == -1 else e["id"]      # deleted by the organizer: stays deleted
                entry_for_folder[ef] = eid
            if entry_for_folder[ef]:
                pending.setdefault(entry_for_folder[ef], []).append(mid)
    for eid, mids in pending.items():
        comp.link_media(eid, mids)
    gone = db.q("SELECT id, mega_handle FROM media WHERE source_id=? AND status='ok'", (sid,))
    missing = [g["id"] for g in gone if g["mega_handle"] not in seen]
    for m in missing:
        db.x("UPDATE media SET status='missing', updated_at=? WHERE id=?", (now, m))
    report = dict(files=len(seen), new_media=new_media, new_entries=new_entries, missing=len(missing),
                  entry_ids=[r["id"] for r in db.q("SELECT id FROM entries WHERE source_id=? AND active=1 ORDER BY name COLLATE NOCASE", (sid,))],
                  skipped=sum(1 for f in listing["files"] if not f["kind"]), at=now)
    db.x("UPDATE sources SET last_sync_at=?, sync_report=?, folder_handle=?, label=COALESCE(NULLIF(label,''),?) WHERE id=?",
         (now, db.dumps(report), listing["handle"], folders.get(root, {}).get("name") if root else None, sid))
    return report


def add_source(url, label=""):
    mega.parse_link(url)          # validates
    ex = db.q1("SELECT id FROM sources WHERE url=?", (url.strip(),))
    sid = ex["id"] if ex else db.x("INSERT INTO sources(kind,url,label,created_at) VALUES(?,?,?,?)", ("mega", url.strip(), label, time.time()))
    rep = sync_source(sid)
    return sid, rep


def local_source():
    s = db.q1("SELECT id FROM sources WHERE kind='local'")
    return s["id"] if s else db.x("INSERT INTO sources(kind,url,label,created_at) VALUES(?,?,?,?)", ("local", "", "Added from this PC", time.time()))


def add_local_file(filename, data, entry_id=None):
    """A file added from the PC. Images are shrunk; videos are stored as they are (MP4/WebM/MOV play in browsers)."""
    name = os.path.basename(filename or "file")
    kind = mega.kind_of(name)
    if not kind:
        raise ValueError(f"{name}: only videos (mp4, mov, webm) and images (jpg, png, webp) can be added")
    ext = os.path.splitext(name)[1].lower()
    if kind == "video" and ext not in mega.BROWSER_VIDEO:
        raise ValueError(f"{name}: this video type does not play in phone browsers. Use MP4.")
    h = hashlib.sha1(data).hexdigest()[:16]
    sid = local_source()
    ex = db.q1("SELECT id FROM media WHERE source_id=? AND mega_handle=?", (sid, "local:" + h))
    if ex:
        mid = ex["id"]
    else:
        if kind == "image":
            from PIL import Image, ImageOps
            im = ImageOps.exif_transpose(Image.open(io.BytesIO(data))).convert("RGB")
            im.thumbnail((1280, 1280))
            path = os.path.join(config.UPLOADS, h + ".jpg")
            im.save(path, "JPEG", quality=86)
            w, hh = im.size
            make_thumb_from_image(im, h)
            thumb = h + ".jpg"
        else:
            path = os.path.join(config.UPLOADS, h + ext)
            with open(path, "wb") as f:
                f.write(data)
            w = hh = None
            thumb = None
        now = time.time()
        mid = db.x("""INSERT INTO media(source_id,kind,mega_handle,name,size_bytes,width,height,thumb,local_path,playable,status,created_at,updated_at)
                      VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?)""",
                   (sid, kind, "local:" + h, name, len(data), w, hh, thumb, path, 1, "ok", now, now))
    if entry_id:
        comp.link_media(entry_id, [mid])
    return mid


def make_thumb_from_image(im, key):
    from PIL import Image
    t = im.copy()
    t.thumbnail((480, 480))
    t.save(os.path.join(config.THUMBS, key + ".jpg"), "JPEG", quality=82)


CODECS = [(b"hvc1", "HEVC"), (b"hev1", "HEVC"), (b"avc1", "H.264"), (b"avc3", "H.264"), (b"av01", "AV1"),
          (b"vp09", "VP9"), (b"mp4v", "MPEG-4"), (b"apcn", "ProRes"), (b"apch", "ProRes"), (b"apcs", "ProRes")]


def sniff_codec(head, tail=b""):
    """Video codec from the file's own header boxes (no extra tools needed)."""
    for blob in (head, tail):
        for tag, name in CODECS:
            if tag in blob:
                return name
    return "unknown"


def check_media(m):
    """Read just the start and end of a clip (local or Mega) and record its codec."""
    N = 3_000_000
    size = m["size_bytes"] or 0
    if m["local_path"] and os.path.isfile(m["local_path"]):
        size = os.path.getsize(m["local_path"])
        with open(m["local_path"], "rb") as f:
            head = f.read(N)
            f.seek(max(0, size - N))
            tail = f.read(N)
    elif m["mega_handle"] and m["mega_key"]:
        size = size or mega.size_of(m["mega_handle"], m["mega_folder"])
        head = b"".join(mega.stream_range(m["mega_handle"], m["mega_key"], m["mega_folder"], 0, min(size, N) - 1))
        tail = b"".join(mega.stream_range(m["mega_handle"], m["mega_key"], m["mega_folder"], max(0, size - N), size - 1)) if size > N else b""
    else:
        return None
    codec = sniff_codec(head, tail)
    db.x("UPDATE media SET codec=?, size_bytes=COALESCE(NULLIF(size_bytes,0),?) WHERE id=?", (codec, size, m["id"]))
    return codec


def avatar_url(e):
    a = e["avatar"] if "avatar" in e.keys() else None
    return f"/a/{e['id']}.jpg?v={a.split('_')[-1].split('.')[0]}" if a else None


def save_avatar(eid, jpeg_bytes):
    """Store a competitor's profile picture (square JPEG made in the dashboard). Keeps one file per competitor."""
    from PIL import Image
    im = Image.open(io.BytesIO(jpeg_bytes))
    im = im.convert("RGB")
    side = min(im.size)
    if im.size[0] != im.size[1]:
        l, t = (im.size[0] - side) // 2, (im.size[1] - side) // 2
        im = im.crop((l, t, l + side, t + side))
    if side > 640:
        im = im.resize((640, 640), Image.LANCZOS)
    name = f"av_{eid}_{int(time.time() * 1000)}.jpg"
    im.save(os.path.join(config.THUMBS, name), "JPEG", quality=90)
    old = db.q1("SELECT avatar FROM entries WHERE id=?", (eid,))
    db.x("UPDATE entries SET avatar=?, updated_at=? WHERE id=?", (name, time.time(), eid))
    remove_avatar_file(old["avatar"] if old else None)
    return name


def remove_avatar_file(name):
    if name and name.startswith("av_"):
        try:
            os.remove(os.path.join(config.THUMBS, name))
        except OSError:
            pass


def save_thumb(mid, jpeg_bytes, meta=None):
    """Thumbnail made by the organizer's browser from the clip's first second."""
    from PIL import Image
    im = Image.open(io.BytesIO(jpeg_bytes)).convert("RGB")
    key = f"m{mid}"
    make_thumb_from_image(im, key)
    meta = meta or {}
    db.x("UPDATE media SET thumb=?, width=COALESCE(?,width), height=COALESCE(?,height), duration_s=COALESCE(?,duration_s), playable=1, updated_at=? WHERE id=?",
         (key + ".jpg", meta.get("w"), meta.get("h"), meta.get("duration"), time.time(), mid))


def media_view(m):
    return dict(id=m["id"], kind=m["kind"], name=m["name"], description=m["description"] or "", size=m["size_bytes"],
                duration=m["duration_s"], w=m["width"], h=m["height"], status=m["status"], playable=m["playable"],
                thumb=f"/t/{m['id']}.jpg" if m["thumb"] else None, local=bool(m["local_path"]),
                codec=m["codec"] if "codec" in m.keys() else None,
                mega=dict(h=m["mega_handle"], k=m["mega_key"], n=m["mega_folder"]) if m["mega_key"] else None)


def add_local_path(filename, tmp_path, h, size, entry_id=None, cid=None):
    """A file streamed from the PC to a temporary file: keep a permanent copy in data/uploads."""
    name = os.path.basename(filename or "file")
    kind = mega.kind_of(name)
    if not kind:
        raise ValueError(f"{name}: only videos (mp4, mov, webm) and images (jpg, png, webp) can be added")
    ext = os.path.splitext(name)[1].lower()
    if kind == "video" and ext not in mega.BROWSER_VIDEO:
        raise ValueError(f"{name}: this video type does not play in phone browsers. Use MP4.")
    if kind == "image":
        with open(tmp_path, "rb") as f:
            mid = add_local_file(name, f.read(), None)
        if entry_id:
            comp.link_media(entry_id, [mid], cid)
        return mid
    sid = local_source()
    ex = db.q1("SELECT id, status FROM media WHERE source_id=? AND mega_handle=?", (sid, "local:" + h))
    now = time.time()
    if ex:
        mid = ex["id"]
        if ex["status"] != "ok":          # added again after being deleted
            path = os.path.join(config.UPLOADS, h + ext)
            shutil.copyfile(tmp_path, path)
            db.x("UPDATE media SET status='ok', local_path=?, name=?, updated_at=? WHERE id=?", (path, name, now, mid))
    else:
        path = os.path.join(config.UPLOADS, h + ext)
        shutil.copyfile(tmp_path, path)
        mid = db.x("""INSERT INTO media(source_id,kind,mega_handle,name,size_bytes,local_path,playable,status,created_at,updated_at)
                      VALUES(?,?,?,?,?,?,?,?,?,?)""", (sid, kind, "local:" + h, name, size, path, None, "ok", now, now))
    if entry_id:
        comp.link_media(entry_id, [mid], cid)
    return mid


def media_usage(mid):
    """Where a clip is used, so the organizer is warned before deleting it."""
    rows = db.q("""SELECT DISTINCT c.id, c.name, c.status FROM entry_media em
                   JOIN competition_entries ce ON ce.entry_id=em.entry_id JOIN competitions c ON c.id=ce.competition_id
                   WHERE em.media_id=?""", (mid,))
    ents = db.q("SELECT e.id, e.name FROM entry_media em JOIN entries e ON e.id=em.entry_id WHERE em.media_id=? AND e.active>=0", (mid,))
    return dict(entries=ents, live=[r for r in rows if r["status"] != "draft"], drafts=[r for r in rows if r["status"] == "draft"])


def delete_media(mid):
    """Remove a clip from the app. A copy saved on this PC is deleted from disk; a Mega clip stays on Mega but
    is not brought back by “Refresh from Mega”."""
    m = db.q1("SELECT * FROM media WHERE id=?", (mid,))
    if not m:
        return
    db.x("DELETE FROM entry_media WHERE media_id=?", (mid,))
    db.x("UPDATE competition_entries SET fixed_media_id=NULL WHERE fixed_media_id=?", (mid,))
    db.x("DELETE FROM match_media WHERE media_id=?", (mid,))
    db.x("DELETE FROM media_choice WHERE media_id=?", (mid,))
    db.x("UPDATE entries SET thumb_media_id=NULL WHERE thumb_media_id=?", (mid,))
    db.x("UPDATE media SET status='deleted', local_path=NULL, updated_at=? WHERE id=?", (time.time(), mid))
    if m["local_path"] and not db.q1("SELECT id FROM media WHERE local_path=? AND id!=?", (m["local_path"], mid)):
        try:
            os.remove(m["local_path"])
        except OSError:
            pass
