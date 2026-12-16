# EDLP & Mailer Tracker – website

**Start:** double-click `run.bat`. The browser opens http://127.0.0.1:8001. Keep the black window open while you work.
**For the whole office network:** use `run-shared.bat` instead. Colleagues open the address it shows (http://<this PC's IP>:8001).

## Pages
| Group | Page | What it does |
|---|---|---|
| Track | Dashboard | KPIs, chain × SKU price matrix, execution by chain, weekly on-price trend, region table, gap by SKU, worst breaches. Excel or PDF report. |
| | Coverage | Checks expected this week (PAF SKUs × regions per chain) against checks done. Lists missing checks and copies a WhatsApp reminder. |
| | Follow-up | Every check above threshold or without a price. Each has a status, owner, due date, remark by Sales and remark by SD. Can close issues that a later check found on price. |
| | Mailer calendar | Mailer periods per chain (executed / partial / not executed), plus PAF mailer plans with no mailer found yet. |
| Capture | WhatsApp inbox | Reads the WhatsApp Assistant folder `1. Whatsapp Assistant\Chats\KSA Price Audit - Database` (messages.jsonl + Photo). Shows the new #EDLP / #MAILER posts; you review and save. Posts already saved, or sent twice, are skipped. The folder can be changed in Masters & rules. The old exported-chat (.zip) import is under "Other ways to import". |
| | Shelf check / Mailer | Same as the first tracker: paste photos, crop mailer SKUs, import the WhatsApp chat export, and match photos by the price read on them. |
| Data | Tracking log | Filters, detail window with price history and follow-up, Excel and PDF export. |
| | PAF price list | Monthly PAF lines per chain group. |
| | Masters & rules | Threshold, follow-up days, regions, owners, regions covered per chain, and the SKU master (code, full name, normal RSP). |
| | Backup & export | Excel report with photos, full backup .zip, single-file view-only copy, import of the old tracker's backup .json or of a Masterfile .xlsx. |
| | Activity | Who changed what, and when. |

## Files
- `app.py`: the server (FastAPI). `seed.py` loads the Masterfile sample into an empty database. `python seed.py --force` reloads the sample and **erases all entered data**.
- `static/`: the page (`index.html`, `app.js`, `style.css`). After you edit them, change the `?v=` number in index.html.
- `data/edlp.sqlite3`: all checks, PAF lines, SKUs, settings and activity.
- `data/uploads/`: photos added in the site. `data/photos/`: photos that came with the Masterfile.
- `data/backups/`: one copy of the database per day (the last 30 days).

## Moving data from the old EDLP-Tracker.html
1. In the old file, open Data & settings and click **Download full backup (with photos)**.
2. In the site, open Backup & export and click **Import old tracker backup**.

Checks that are already in the site, such as the Masterfile sample, are skipped.
