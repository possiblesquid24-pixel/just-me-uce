"""Entry and media library: Mega folder sync, files added from the PC, thumbnails."""
import os, time, hashlib, shutil, io
from . import db, mega, config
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
    for f in listing["files"]:
        if not f["kind"]:
            continue
        seen.add(f["handle"])
        row = db.q1("SELECT * FROM media WHERE source_id=? AND mega_handle=?", (sid, f["handle"]))
        if row:
            db.x("UPDATE media SET name=?, description=?, size_bytes=?, mega_key=?, mega_folder=?, mega_parent=?, status='ok', updated_at=? WHERE id=?",
                 (f["name"], f["description"], f["size"], f["key"], f["folder"], f["parent"], now, row["id"]))
            mid = row["id"]
        else:
            mid = db.x("""INSERT INTO media(source_id,kind,mega_handle,mega_key,mega_folder,mega_parent,name,description,size_bytes,
                          playable,status,created_at,updated_at) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?)""",
                       (sid, f["kind"], f["handle"], f["key"], f["folder"], f["parent"], f["name"], f["description"], f["size"],
                        None, "ok", now, now))
            new_media += 1
        ef = entry_folder(f["parent"]) if listing["kind"] == "folder" else None
        if ef:
            if ef not in entry_for_folder:
                e = db.q1("SELECT id FROM entries WHERE source_id=? AND source_folder=?", (sid, ef))
                if not e:
                    eid = db.x("INSERT INTO entries(kind,name,description,source_id,source_folder,active,created_at,updated_at) VALUES(?,?,?,?,?,?,?,?)",
                               ("subject", folders[ef]["name"], "", sid, ef, 1, now, now))
                    new_entries += 1
                else:
                    eid = e["id"]
                entry_for_folder[ef] = eid
            db.x("INSERT OR IGNORE INTO entry_media(entry_id,media_id,sort) VALUES(?,?,?)", (entry_for_folder[ef], mid, 0))
    gone = db.q("SELECT id, mega_handle FROM media WHERE source_id=? AND status='ok'", (sid,))
    missing = [g["id"] for g in gone if g["mega_handle"] not in seen]
    for m in missing:
        db.x("UPDATE media SET status='missing', updated_at=? WHERE id=?", (now, m))
    report = dict(files=len(seen), new_media=new_media, new_entries=new_entries, missing=len(missing),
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
        db.x("INSERT OR IGNORE INTO entry_media(entry_id,media_id,sort) VALUES(?,?,?)", (entry_id, mid, 0))
    return mid


def make_thumb_from_image(im, key):
    from PIL import Image
    t = im.copy()
    t.thumbnail((480, 480))
    t.save(os.path.join(config.THUMBS, key + ".jpg"), "JPEG", quality=82)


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
                mega=dict(h=m["mega_handle"], k=m["mega_key"], n=m["mega_folder"]) if m["mega_key"] else None)
