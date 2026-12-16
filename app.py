"""EDLP & Mailer Tracker - website (FastAPI + SQLite).

Start with run.bat -> http://127.0.0.1:8001
Data lives in data/: edlp.sqlite3 (checks, PAF lines, SKUs, settings, activity), uploads/ (photos added in the
site), photos/ (photos that came with the Masterfile), backups/ (a copy of the database each day the site starts).
Rows, PAF lines and SKUs are stored as JSON documents, so the page keeps the same data model as the first
single-file tracker. Every save sends only the changed documents, so several people can work at the same time.
"""
import io
import json
import os
import re
import shutil
import sqlite3
import threading
import uuid
import zipfile
from datetime import date, datetime
from pathlib import Path
from typing import List, Optional

from fastapi import FastAPI, File, Form, HTTPException, UploadFile
from fastapi.responses import FileResponse, HTMLResponse, StreamingResponse
from fastapi.staticfiles import StaticFiles
from pydantic import BaseModel

ROOT = Path(__file__).resolve().parent
DATA = ROOT / "data"
DB = DATA / "edlp.sqlite3"
UPLOADS = DATA / "uploads"
PHOTOS = DATA / "photos"
BACKUPS = DATA / "backups"
STATIC = ROOT / "static"
for p in (DATA, UPLOADS, PHOTOS, BACKUPS):
    p.mkdir(parents=True, exist_ok=True)

KINDS = ("row", "ref", "sku")
LOCK = threading.Lock()

app = FastAPI(title="EDLP Tracker")


def connect():
    c = sqlite3.connect(DB, timeout=30)
    c.row_factory = sqlite3.Row
    c.execute("PRAGMA journal_mode=WAL")
    return c


def init_db():
    with connect() as c:
        c.executescript("""
        CREATE TABLE IF NOT EXISTS docs(
            kind TEXT NOT NULL, id TEXT NOT NULL, data TEXT NOT NULL,
            updated_at TEXT, updated_by TEXT, deleted INTEGER DEFAULT 0,
            PRIMARY KEY(kind, id));
        CREATE TABLE IF NOT EXISTS settings(k TEXT PRIMARY KEY, v TEXT);
        CREATE TABLE IF NOT EXISTS photos(id TEXT PRIMARY KEY, file TEXT, size INTEGER, created_at TEXT, created_by TEXT);
        CREATE TABLE IF NOT EXISTS activity(id INTEGER PRIMARY KEY AUTOINCREMENT, ts TEXT, user TEXT, action TEXT, detail TEXT);
        CREATE TABLE IF NOT EXISTS meta(k TEXT PRIMARY KEY, v TEXT);
        """)
        c.execute("INSERT OR IGNORE INTO meta VALUES('version','1')")


def now():
    return datetime.now().isoformat(timespec="seconds")


def version(c):
    return int(c.execute("SELECT v FROM meta WHERE k='version'").fetchone()[0])


def bump(c):
    v = version(c) + 1
    c.execute("UPDATE meta SET v=? WHERE k='version'", (str(v),))
    return v


def log(c, user, action, detail=""):
    c.execute("INSERT INTO activity(ts,user,action,detail) VALUES(?,?,?,?)", (now(), user or "", action, detail))


def get_settings(c):
    r = c.execute("SELECT v FROM settings WHERE k='settings'").fetchone()
    return json.loads(r[0]) if r else {"threshold": 5, "chains": [], "regions": []}


def daily_backup():
    """Keep one copy of the database per day (the last 30 days)."""
    if not DB.exists():
        return
    target = BACKUPS / f"edlp {date.today().isoformat()}.sqlite3"
    if target.exists():
        return
    src = sqlite3.connect(DB)
    dst = sqlite3.connect(target)
    with dst:
        src.backup(dst)
    src.close()
    dst.close()
    for old in sorted(BACKUPS.glob("edlp *.sqlite3"))[:-30]:
        old.unlink(missing_ok=True)


init_db()
try:
    daily_backup()
except Exception as e:  # a failed backup must not stop the site
    print("backup failed:", e)


# ---------------------------------------------------------------- pages
@app.get("/", response_class=HTMLResponse)
def home():
    return (STATIC / "index.html").read_text(encoding="utf-8")


app.mount("/static", StaticFiles(directory=STATIC), name="static")
app.mount("/photos", StaticFiles(directory=PHOTOS), name="photos")


# ---------------------------------------------------------------- data
@app.get("/api/state")
def state():
    with connect() as c:
        out = {k: [] for k in KINDS}
        for r in c.execute("SELECT kind,data FROM docs WHERE deleted=0"):
            out[r["kind"]].append(json.loads(r["data"]))
        n_photos = c.execute("SELECT COUNT(*) FROM photos").fetchone()[0]
        return {"rows": out["row"], "ref": out["ref"], "skus": out["sku"], "settings": get_settings(c),
                "version": version(c), "photos": n_photos}


@app.get("/api/version")
def get_version():
    with connect() as c:
        last = c.execute("SELECT ts,user,action FROM activity ORDER BY id DESC LIMIT 1").fetchone()
        return {"version": version(c), "last": dict(last) if last else None}


class Part(BaseModel):
    put: List[dict] = []
    delete: List[str] = []


class SyncIn(BaseModel):
    user: str = ""
    note: str = ""
    rows: Part = Part()
    ref: Part = Part()
    skus: Part = Part()
    settings: Optional[dict] = None


@app.post("/api/sync")
def sync(body: SyncIn):
    """Save changed documents. Each document is saved on its own: two people editing different checks never clash."""
    t = now()
    with LOCK, connect() as c:
        counts = []
        for kind, part, label in (("row", body.rows, "check"), ("ref", body.ref, "PAF line"), ("sku", body.skus, "SKU")):
            for d in part.put:
                if not d.get("id"):
                    continue
                d["updatedAt"], d["updatedBy"] = t, body.user
                ex = c.execute("SELECT 1 FROM docs WHERE kind=? AND id=?", (kind, d["id"])).fetchone()
                if not ex:
                    d.setdefault("createdAt", t)
                    d.setdefault("createdBy", body.user)
                c.execute("INSERT OR REPLACE INTO docs(kind,id,data,updated_at,updated_by,deleted) VALUES(?,?,?,?,?,0)",
                          (kind, d["id"], json.dumps(d, ensure_ascii=False), t, body.user))
            for i in part.delete:
                c.execute("UPDATE docs SET deleted=1, updated_at=?, updated_by=? WHERE kind=? AND id=?", (t, body.user, kind, i))
            if part.put:
                counts.append(f"{len(part.put)} {label}(s) saved")
            if part.delete:
                counts.append(f"{len(part.delete)} {label}(s) deleted")
        if body.settings is not None:
            c.execute("INSERT OR REPLACE INTO settings VALUES('settings',?)", (json.dumps(body.settings, ensure_ascii=False),))
            counts.append("settings")
        v = bump(c)
        if counts or body.note:
            log(c, body.user, body.note or "Saved", " · ".join(counts))
        return {"version": v, "at": t}


@app.get("/api/activity")
def activity(limit: int = 300):
    with connect() as c:
        return [dict(r) for r in c.execute("SELECT ts,user,action,detail FROM activity ORDER BY id DESC LIMIT ?", (min(limit, 2000),))]


@app.get("/api/history/{row_id}")
def history(row_id: str):
    with connect() as c:
        r = c.execute("SELECT updated_at,updated_by,deleted FROM docs WHERE kind='row' AND id=?", (row_id,)).fetchone()
        return dict(r) if r else {}


# ---------------------------------------------------------------- photos
@app.post("/api/photos")
async def upload_photo(file: UploadFile = File(...), user: str = Form("")):
    data = await file.read()
    if not data:
        raise HTTPException(400, "empty file")
    if len(data) > 25 * 1024 * 1024:
        raise HTTPException(413, "photo too large")
    ext = ".png" if data[:4] == b"\x89PNG" else ".webp" if data[8:12] == b"WEBP" else ".jpg"
    pid = uuid.uuid4().hex[:16]
    sub = UPLOADS / date.today().strftime("%Y-%m")
    sub.mkdir(exist_ok=True)
    path = sub / (pid + ext)
    path.write_bytes(data)
    with connect() as c:
        c.execute("INSERT INTO photos VALUES(?,?,?,?,?)", (pid, str(path.relative_to(DATA)).replace("\\", "/"), len(data), now(), user))
    return {"id": pid}


def photo_path(pid):
    with connect() as c:
        r = c.execute("SELECT file FROM photos WHERE id=?", (pid,)).fetchone()
    if not r:
        return None
    p = DATA / r[0]
    return p if p.exists() else None


@app.get("/up/{pid}")
def get_photo(pid: str):
    p = photo_path(pid)
    if not p:
        raise HTTPException(404, "photo not found")
    return FileResponse(p, headers={"Cache-Control": "public, max-age=31536000, immutable"})


@app.delete("/api/photos/{pid}")
def delete_photo(pid: str):
    """Only removes a photo that no check uses any more."""
    with connect() as c:
        used = c.execute("SELECT 1 FROM docs WHERE kind='row' AND deleted=0 AND data LIKE ?", (f'%"{pid}"%',)).fetchone()
        if used:
            return {"deleted": False}
        r = c.execute("SELECT file FROM photos WHERE id=?", (pid,)).fetchone()
        if r:
            (DATA / r[0]).unlink(missing_ok=True)
            c.execute("DELETE FROM photos WHERE id=?", (pid,))
    return {"deleted": True}


# ---------------------------------------------------------------- Excel report
def status(r, thr):
    a, p = r.get("actual"), r.get("proposed")
    if a is None or a == "":
        return ("none", "Not in mailer") if r.get("promoType") == "Mailer" and r.get("activated") is False else ("none", "No price")
    if p is None:
        return ("warn", "No PAF")
    if a > p * (1 + thr / 100) + 1e-9:
        return ("bad", "Above threshold")
    if a < p - 1e-9:
        return ("info", "Below PAF")
    return ("ok", "On price")


def pic_file(r, which):
    """Path of the scanner / shelf photo or of the mailer photo of a check, if any."""
    is_m = r.get("promoType") == "Mailer"
    if which == "scan":
        pid, f = (r.get("scanPhotoId"), r.get("scanFile")) if is_m else (r.get("photoId"), r.get("photoFile"))
    else:
        if not is_m:
            return None
        pid = r.get("photoId") or r.get("mailerPhotoId")
        f = r.get("photoFile") or (r.get("mailerFiles") or [None])[0]
    if pid:
        p = photo_path(pid)
        if p:
            return p
    if isinstance(f, str) and f.startswith("photos/"):
        p = PHOTOS / f[len("photos/"):]
        if p.exists():
            return p
    return None


class ReportIn(BaseModel):
    ids: List[str]
    desc: str = ""
    photos: bool = True


@app.post("/api/report.xlsx")
def report(body: ReportIn):
    from openpyxl import Workbook
    from openpyxl.drawing.image import Image as XLImage
    from openpyxl.styles import Alignment, Font, PatternFill
    from openpyxl.utils import get_column_letter
    from PIL import Image

    with connect() as c:
        thr = float(get_settings(c).get("threshold", 5) or 0)
        want = set(body.ids)
        rows = [json.loads(r[0]) for r in c.execute("SELECT data FROM docs WHERE kind='row' AND deleted=0")]
    rows = [r for r in rows if r["id"] in want]
    rows.sort(key=lambda r: (r.get("chain") or "", r.get("date") or "", r.get("region") or "", r.get("promoType") or "", r.get("sku") or ""))

    brown, white = "6B3E26", "FFFFFF"
    head_fill, head_font = PatternFill("solid", fgColor=brown), Font(bold=True, color=white)
    fills = {"ok": "E5F4EA", "bad": "FBE9E6", "info": "E7EEFB", "warn": "FDF1DC", "none": "EEF0F3"}
    wb = Workbook()

    # Summary by chain (like the Summary sheet of the Masterfile)
    ws = wb.active
    ws.title = "Summary"
    ws.append(["EDLP & Mailer Tracking Report"])
    ws["A1"].font = Font(bold=True, size=14, color=brown)
    ws.append([body.desc or "All data"])
    ws.append([f"Threshold: PAF + {thr:g}%  ·  {len(rows)} checks  ·  generated {datetime.now():%d-%b-%Y %H:%M}"])
    ws.append([])
    hdr = ["Chain", "Checks", "SKUs checked", "SKUs executed", "SKUs not executed", "Progress rate", "Result",
           "On price", "Above threshold", "No price / not in mailer", "Avg gap vs PAF (SAR)"]
    ws.append(hdr)
    for cell in ws[5]:
        cell.fill, cell.font = head_fill, head_font
    for ch in sorted({r.get("chain") for r in rows if r.get("chain")}):
        cr = [r for r in rows if r.get("chain") == ch]
        skus = {r.get("sku") for r in cr}
        done = {r.get("sku") for r in cr if r.get("activated")}
        st = [status(r, thr)[0] for r in cr]
        gaps = [r["actual"] - r["proposed"] for r in cr if r.get("actual") is not None and r.get("proposed") is not None]
        rate = len(done) / len(skus) if skus else 0
        res = "100% SKUs Executed" if rate >= 1 else "Partial SKUs Executed" if rate > 0 else "Not Executed"
        ws.append([ch, len(cr), len(skus), len(done), len(skus) - len(done), rate, res,
                   st.count("ok") + st.count("info"), st.count("bad"), st.count("none"),
                   round(sum(gaps) / len(gaps), 2) if gaps else None])
        ws.cell(ws.max_row, 6).number_format = "0%"
        ws.cell(ws.max_row, 7).fill = PatternFill("solid", fgColor=fills["ok" if rate >= 1 else "warn" if rate > 0 else "bad"])
    for i, w in enumerate([24, 9, 13, 14, 17, 13, 22, 10, 16, 22, 20], 1):
        ws.column_dimensions[get_column_letter(i)].width = w

    # EDLP Tracking (same columns as the Masterfile) + status, follow-up and photos
    ws = wb.create_sheet("EDLP Tracking")
    cols = ["Date", "Week", "Promo Activation", "Region", "Chain", "SKU", "Promo Type", "PAF Ref", "Period from", "Period to",
            "Proposed Price (PAF)", "Activated Price", "Price Diff", f"{thr:g}% threshold", "Status", "Mailer name", "Shelf price",
            "Source", "Remark", "Follow-up status", "Remark by Sales", "Remark by SD", "Entered by"]
    if body.photos:
        cols += ["Scanner / shelf photo", "Mailer photo"]
    ws.append(cols)
    for cell in ws[1]:
        cell.fill, cell.font = head_fill, head_font
        cell.alignment = Alignment(wrap_text=True, vertical="center")
    ws.freeze_panes = "A2"
    tmp = []
    for r in rows:
        a, p = r.get("actual"), r.get("proposed")
        k, t = status(r, thr)
        fu = r.get("fu") or {}
        ws.append([r.get("date"), r.get("week"), "Yes" if r.get("activated") else "No", r.get("region"), r.get("chain"), r.get("sku"),
                   r.get("promoType"), r.get("pafRef") or "", r.get("from"), r.get("to"), p, a,
                   round(a - p, 2) if a is not None and p is not None else None,
                   round(p * (1 + thr / 100), 2) if p is not None else None, t, r.get("mailerName") or "", r.get("shelfPrice"),
                   r.get("source") or "", r.get("remark") or "", fu.get("status") or "", fu.get("sales") or "", fu.get("sd") or "",
                   r.get("createdBy") or r.get("updatedBy") or ""])
        n = ws.max_row
        ws.cell(n, 15).fill = PatternFill("solid", fgColor=fills[k])
        for col in (11, 12, 13, 14, 17):
            ws.cell(n, col).number_format = "0.00"
        if body.photos:
            placed = False
            for j, which in enumerate(("scan", "mail")):
                f = pic_file(r, which)
                if not f:
                    continue
                try:
                    im = Image.open(f)
                    im.thumbnail((150, 150))
                    buf = io.BytesIO()
                    im.convert("RGB").save(buf, "JPEG", quality=70)
                    buf.seek(0)
                    tmp.append(buf)
                    xi = XLImage(buf)
                    ws.add_image(xi, f"{get_column_letter(len(cols) - 1 + j)}{n}")
                    placed = True
                except Exception:
                    pass
            if placed:
                ws.row_dimensions[n].height = 116
    widths = [11, 6, 9, 12, 16, 14, 10, 10, 11, 11, 10, 10, 9, 10, 15, 22, 9, 12, 28, 13, 24, 24, 14, 22, 22]
    for i, w in enumerate(widths[:len(cols)], 1):
        ws.column_dimensions[get_column_letter(i)].width = w
    ws.auto_filter.ref = f"A1:{get_column_letter(len(cols))}{ws.max_row}"

    # Follow-up list
    ws = wb.create_sheet("Follow-up")
    ws.append(["Date", "Chain", "Region", "SKU", "Type", "PAF", "Shelf", "Gap %", "Issue", "Follow-up status", "Owner", "Due",
               "Remark by Sales", "Remark by SD"])
    for cell in ws[1]:
        cell.fill, cell.font = head_fill, head_font
    for r in rows:
        k, t = status(r, thr)
        fu = r.get("fu") or {}
        if k not in ("bad", "none") and not fu:
            continue
        a, p = r.get("actual"), r.get("proposed")
        ws.append([r.get("date"), r.get("chain"), r.get("region"), r.get("sku"), r.get("promoType"), p, a,
                   round((a - p) / p * 100, 1) if a is not None and p else None, t, fu.get("status") or "Open",
                   fu.get("owner") or "", fu.get("due") or "", fu.get("sales") or "", fu.get("sd") or ""])
    for i, w in enumerate([11, 16, 12, 14, 9, 9, 9, 8, 16, 15, 14, 11, 34, 34], 1):
        ws.column_dimensions[get_column_letter(i)].width = w

    out = io.BytesIO()
    wb.save(out)
    out.seek(0)
    name = f"EDLP Tracking Report {date.today().isoformat()}.xlsx"
    return StreamingResponse(out, media_type="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
                             headers={"Content-Disposition": f'attachment; filename="{name}"'})


# ---------------------------------------------------------------- backup
@app.get("/api/backup.zip")
def backup_zip():
    """Database + every uploaded photo in one zip (the Masterfile photos are not included: they never change)."""
    tmpdb = DATA / "_backup_tmp.sqlite3"
    src, dst = sqlite3.connect(DB), sqlite3.connect(tmpdb)
    with dst:
        src.backup(dst)
    src.close()
    dst.close()
    buf = io.BytesIO()
    with zipfile.ZipFile(buf, "w", zipfile.ZIP_DEFLATED) as z:
        z.write(tmpdb, "edlp.sqlite3")
        for f in UPLOADS.rglob("*"):
            if f.is_file():
                z.write(f, "uploads/" + str(f.relative_to(UPLOADS)).replace("\\", "/"), compress_type=zipfile.ZIP_STORED)
    tmpdb.unlink(missing_ok=True)
    buf.seek(0)
    return StreamingResponse(buf, media_type="application/zip",
                             headers={"Content-Disposition": f'attachment; filename="EDLP Tracker backup {date.today().isoformat()}.zip"'})


# ---------------------------------------------------------------- WhatsApp Assistant feed
# The WhatsApp Assistant (13. Application\1. Whatsapp Assistant) downloads the "KSA Price Audit - Database" group into
# Chats\<group>\messages.jsonl + Photo\. The page reads that folder here, shows the new #EDLP / #MAILER posts and saves
# the ones the user keeps. The folder can be changed in Masters & rules (settings.waFolder).
WA_DEFAULT = ROOT.parent.parent / "1. Whatsapp Assistant" / "Chats" / "KSA Price Audit - Database"
SAFE_NAME = re.compile(r"^[\w\-. ]+\.(jpe?g|png|webp|gif)$", re.I)


def wa_folder():
    with connect() as c:
        f = (get_settings(c).get("waFolder") or "").strip()
    return Path(f) if f else WA_DEFAULT


@app.get("/api/wa/feed")
def wa_feed():
    import calendar
    folder = wa_folder()
    src = folder / "messages.jsonl"
    if not src.exists():
        return {"ok": False, "folder": str(folder), "error": "messages.jsonl not found in this folder", "messages": [], "photos": []}
    raw = []
    for line in src.read_text(encoding="utf-8").splitlines():
        line = line.strip()
        if line:
            try:
                raw.append(json.loads(line))
            except ValueError:
                pass
    # one name per person: the WhatsApp name when it is known (the phone number is shown only when no name ever was)
    names = {}
    for m in sorted(raw, key=lambda m: m.get("ts") or 0):
        sid, s = str(m.get("sender_id") or m.get("sender") or ""), str(m.get("sender") or "")
        if s and not s.isdigit():
            names[sid] = s
        else:
            names.setdefault(sid, s)
    photos_dir = folder / "Photo"
    have = {p.name.lower(): p.name for p in photos_dir.iterdir()} if photos_dir.exists() else {}
    out = []
    for m in sorted(raw, key=lambda m: (m.get("ts") or 0, m.get("seq") or 0)):
        ts = m.get("ts")
        if not ts:
            continue
        local = datetime.fromtimestamp(ts)   # wall-clock time of this PC, as in the exported chat
        ms = calendar.timegm(local.timetuple()) * 1000
        sid = str(m.get("sender_id") or m.get("sender") or "")
        f = m.get("file")
        out.append({"id": m.get("id"), "ts": ms, "date": local.date().isoformat(), "sender": names.get(sid) or sid, "senderId": sid,
                    "text": m.get("text") or "", "files": [have.get(f.lower(), f)] if f else [],
                    "omitted": bool(m.get("media") == "image" and f and f.lower() not in have)})
    return {"ok": True, "folder": str(folder), "updated": datetime.fromtimestamp(src.stat().st_mtime).isoformat(timespec="seconds"),
            "messages": out, "photos": sorted(have.values())}


@app.get("/api/wa/photo/{name}")
def wa_photo(name: str):
    if not SAFE_NAME.match(name):
        raise HTTPException(400, "bad name")
    p = wa_folder() / "Photo" / name
    if not p.exists():
        raise HTTPException(404, "photo not found")
    return FileResponse(p, headers={"Cache-Control": "public, max-age=86400"})


@app.get("/api/stats")
def stats():
    with connect() as c:
        n = {k: c.execute("SELECT COUNT(*) FROM docs WHERE kind=? AND deleted=0", (k,)).fetchone()[0] for k in KINDS}
        n["photos"] = c.execute("SELECT COUNT(*) FROM photos").fetchone()[0]
        n["photoMB"] = round((c.execute("SELECT COALESCE(SUM(size),0) FROM photos").fetchone()[0]) / 1048576, 1)
        n["backups"] = len(list(BACKUPS.glob("*.sqlite3")))
        n["dataFolder"] = str(DATA)
        return n
