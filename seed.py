"""Load the starting data (Masterfile sample + weekly-report mailers) into an EMPTY database.

    python seed.py          only runs when the database has no checks yet
    python seed.py --force  wipes checks, PAF lines, SKUs and settings and loads the sample again (photos stay)

The sample comes from data/seed.json (taken from the first EDLP-Tracker.html). Its pictures are in data/photos/.
"""
import json
import sys
import uuid
from datetime import date

import app as site

SEED = site.DATA / "seed.json"


def uid():
    return uuid.uuid4().hex[:12]


def iso_week(ds):
    return date.fromisoformat(ds).isocalendar()[1]


def uniq(a):
    out = []
    for v in a:
        if v not in (None, "") and v not in out:
            out.append(v)
    return out


def link_scans(rows):
    """A mailer row's scanner photo = photo of the EDLP check of the same chain & SKU inside the mailer period."""
    edlp = [r for r in rows if r["promoType"] == "EDLP" and (r.get("photoId") or r.get("photoFile"))]
    n = 0
    for r in rows:
        if r["promoType"] != "Mailer" or r.get("scanPhotoId") or r.get("scanFile"):
            continue
        frm = r.get("from") or r["date"]
        to = r.get("to") or frm
        any_region = not r.get("region") or r["region"].lower().startswith("all")
        hits = sorted([e for e in edlp if e["chain"] == r["chain"] and e["sku"] == r["sku"] and frm <= e["date"] <= to
                       and (any_region or e["region"] == r["region"])], key=lambda e: e["date"], reverse=True)
        if not hits:
            continue
        e = hits[0]
        r["scanPhotoId"] = e.get("photoId")
        r["scanFile"] = None if e.get("photoId") else e.get("photoFile")
        r["scanPrice"] = e.get("actual")
        r["scanFromId"] = e["id"]
        n += 1
    return n


def build():
    s = json.loads(SEED.read_text(encoding="utf-8"))
    rows = [{"id": uid(), **r, "region": (r.get("region") or "").strip(), "photoId": None, "remark": ""} for r in s["tracking"]]
    ref = [{"id": uid(), **r} for r in s["ref"]]
    # weekly-report mailer blocks: rows already in the masterfile only get the screenshots
    for m in s.get("mailers", []):
        match = next((r for r in rows if r["promoType"] == "Mailer" and r["chain"] == m["chain"] and r["sku"] == m["sku"]
                      and (r.get("from") == m["from"] or r.get("to") == m["to"])), None)
        if match:
            if not match.get("mailerFiles") and m["images"]:
                match["mailerFiles"] = m["images"]
                match["mailerName"] = match.get("mailerName") or m["title"]
            continue
        rows.append({"id": uid(), "date": m["from"], "week": iso_week(m["from"]), "activated": bool(m["executed"]),
                     "region": m["region"], "chain": m["chain"], "sku": m["sku"], "promoType": "Mailer", "pafRef": None,
                     "from": m["from"], "to": m["to"], "proposed": None, "actual": m["price"], "shelfPrice": None,
                     "mailerName": m["title"], "source": "Weekly report", "photoId": None, "photoFile": None,
                     "mailerFiles": m["images"], "remark": "Imported from " + m["file"]})
    link_scans(rows)
    for r in rows:
        r["createdBy"] = "Masterfile import"
    skus = []
    for r in ref:
        if r["sku"] and not any(x["sku"] == r["sku"] for x in skus):
            skus.append({"id": uid(), "sku": r["sku"], "code": str(r.get("skuCode") or ""), "name": "", "rsp": None, "active": True})
    for name in uniq(r["sku"] for r in rows):
        if not any(x["sku"] == name for x in skus):
            skus.append({"id": uid(), "sku": name, "code": "", "name": "", "rsp": None, "active": False})
    regions = sorted(uniq(r["region"] for r in rows), key=lambda x: (not x.lower().startswith("all"), x))
    chains = uniq(s["chains"] + [r["chain"] for r in rows])
    cover = {}
    for ch in chains:
        cover[ch] = sorted(uniq(r["region"] for r in rows if r["chain"] == ch and not r["region"].lower().startswith("all")))
    settings = {"threshold": 5, "chains": chains, "regions": regions, "coverage": cover,
                "owners": [], "mailerPhotosV2": True, "weeklyMailersImported": True}
    return rows, ref, skus, settings


def main(force=False):
    with site.connect() as c:
        n = c.execute("SELECT COUNT(*) FROM docs WHERE kind='row'").fetchone()[0]
        if n and not force:
            print(f"Database already has {n} checks - nothing loaded (use --force to reload the sample).")
            return
        rows, ref, skus, settings = build()
        c.execute("DELETE FROM docs")
        t = site.now()
        for kind, docs in (("row", rows), ("ref", ref), ("sku", skus)):
            for d in docs:
                d["updatedAt"], d["updatedBy"] = t, "Masterfile import"
                c.execute("INSERT INTO docs(kind,id,data,updated_at,updated_by,deleted) VALUES(?,?,?,?,?,0)",
                          (kind, d["id"], json.dumps(d, ensure_ascii=False), t, "Masterfile import"))
        c.execute("INSERT OR REPLACE INTO settings VALUES('settings',?)", (json.dumps(settings, ensure_ascii=False),))
        site.bump(c)
        site.log(c, "seed.py", "Loaded Masterfile sample", f"{len(rows)} checks · {len(ref)} PAF lines · {len(skus)} SKUs")
        print(f"Loaded {len(rows)} checks, {len(ref)} PAF lines, {len(skus)} SKUs, {len(settings['chains'])} chains.")


if __name__ == "__main__":
    main("--force" in sys.argv)
