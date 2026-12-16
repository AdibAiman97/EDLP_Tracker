'use strict';
const S = { rows: [], ref: [], skus: [], settings: { threshold: 5, chains: [], regions: [], coverage: {}, owners: [] } };
const OTHER_GROUP = 'ALL MT (EXCEPT OTHAIM)';
const uid = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 7);
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const $ = id => document.getElementById(id);
const fmt = n => n == null || n === '' || isNaN(n) ? '–' : Number(n).toFixed(2);
const uniq = a => [...new Set(a.filter(v => v != null && v !== ''))];
// view-only copy: data and photos come from window.SHARE inside the file; nothing is read from or written to this browser's storage
const RO = !!window.SHARE;
function toast(m) { const t = $('toast'); t.textContent = m; t.classList.add('on'); clearTimeout(t._h); t._h = setTimeout(() => t.classList.remove('on'), 2200); }

// ---------- domain ----------
function isoWeek(ds) { const d = new Date(ds + 'T00:00:00Z'); const day = d.getUTCDay() || 7; d.setUTCDate(d.getUTCDate() + 4 - day);
  const y = new Date(Date.UTC(d.getUTCFullYear(), 0, 1)); return Math.ceil(((d - y) / 864e5 + 1) / 7); }
function addDays(ds, n) { const d = new Date(ds + 'T00:00:00Z'); d.setUTCDate(d.getUTCDate() + n); return d.toISOString().slice(0, 10); }
const monthOf = ds => (ds || '').slice(0, 7);
const monthLabel = m => { if (!m) return ''; const [y, mo] = m.split('-'); return new Date(Date.UTC(+y, +mo - 1, 1)).toLocaleString('en', { month: 'short', year: 'numeric', timeZone: 'UTC' }); };
function chainGroup(chain) { return S.ref.some(r => r.chainGroup === chain) ? chain : OTHER_GROUP; }
function refsFor(chain, type, date) {
  const g = chainGroup(chain); const m = monthOf(date);
  const pool = S.ref.filter(r => r.chainGroup === g && (!type || r.promoType === type));
  const months = uniq(pool.map(r => r.month)).sort();
  const useM = months.includes(m) ? m : months.filter(x => x <= m).pop() || months[months.length - 1];
  return pool.filter(r => r.month === useM);
}
function lookupPaf(chain, sku, type, date) { const r = refsFor(chain, type, date).find(r => r.sku === sku); return r ? r.promoPrice : null; }
function status(r) {
  if (r.actual == null || r.actual === '') return r.promoType === 'Mailer' && r.activated === false ? { k: 'none', t: 'Not in mailer' } : { k: 'none', t: 'No price' };
  if (r.proposed == null) return { k: 'warn', t: 'No PAF' };
  const lim = r.proposed * (1 + S.settings.threshold / 100);
  if (r.actual > lim + 1e-9) return { k: 'bad', t: 'Above threshold' };
  if (r.actual < r.proposed - 1e-9) return { k: 'info', t: 'Below PAF' };
  return { k: 'ok', t: 'On price' };
}
const diff = r => r.actual == null || r.proposed == null ? null : r.actual - r.proposed;
const diffPct = r => r.actual == null || !r.proposed ? null : (r.actual - r.proposed) / r.proposed * 100;
const chip = s => `<span class="chip s-${s.k}">${s.t}</span>`;

// ---------- photos ----------
const urlCache = new Map();
const fileUrl = p => !p ? null : RO ? (SHARE.files[p] || null) : p;   // pictures from the photos folder (inside the file in a view-only copy)
async function photoUrl(id) { if (!id) return null; if (RO) return SHARE.photos[id] || null; return '/up/' + id; }
async function compress(file, max = 1600) {
  const bmp = await createImageBitmap(file); const k = Math.min(1, max / Math.max(bmp.width, bmp.height));
  const c = document.createElement('canvas'); c.width = Math.round(bmp.width * k); c.height = Math.round(bmp.height * k);
  c.getContext('2d').drawImage(bmp, 0, 0, c.width, c.height);
  return new Promise(res => c.toBlob(res, 'image/jpeg', 0.82));
}
function hydrateThumbs(root) { root.querySelectorAll('img[data-pid]').forEach(async im => { const u = await photoUrl(im.dataset.pid); if (u) im.src = u; }); }
// Mailer rows hold two pictures: the mailer screenshot and the scanner / shelf photo. EDLP rows hold only the scanner / shelf photo.
const isM = r => r.promoType === 'Mailer';
const scanPic = r => isM(r) ? { id: r.scanPhotoId, file: r.scanFile } : { id: r.photoId, file: r.photoFile };
const mailPic = r => isM(r) ? { id: r.photoId || r.mailerPhotoId, file: r.photoFile || (r.mailerFiles || [])[0] } : {};
const picUrl = async p => (await photoUrl(p.id)) || fileUrl(p.file);
const pthumb = (p, rid, label) => p.id ? `<img class="thumb" data-pid="${p.id}" data-open="${rid}" title="${label}" alt="${label}">`
  : fileUrl(p.file) ? `<img class="thumb" src="${esc(fileUrl(p.file))}" loading="lazy" data-open="${rid}" title="${label}" alt="${label}" onerror="this.outerHTML='<div class=nophoto title=&quot;photos folder not found next to this file&quot;>missing</div>'">` : '';
const thumb = r => !isM(r) ? (pthumb(scanPic(r), r.id, 'Scanner / shelf photo') || '<div class="nophoto">no photo</div>')
  : `<div class="pair">${[[mailPic(r), 'Mailer'], [scanPic(r), 'Scanner']].map(([p, l]) => `<figure>${pthumb(p, r.id, l) || '<div class="nophoto">–</div>'}<figcaption>${l}</figcaption></figure>`).join('')}</div>`;

// ---------- nav ----------
let tab = 'dash';
$('nav').onclick = e => { const b = e.target.closest('button'); if (!b) return; go(b.dataset.tab); };
const SUB = { dash: 'Shelf & mailer prices against the PAF, by chain, SKU and region', cover: 'Which checks are done this week and which are still missing', fu: 'Prices above threshold and missing prices to follow up with the chains',
  cal: 'Mailer periods per chain, found vs planned', wa: 'New #EDLP and #MAILER posts from the WhatsApp group', capture: 'Enter a scanner or shelf price check by hand', mailer: 'Enter a mailer found in a chain app, website or flyer',
  log: 'Every check, with filters, photos and exports', paf: 'Monthly PAF promo prices per chain group', master: 'Threshold, regions, chains, SKUs and the WhatsApp folder', data: 'Excel reports, backups, view-only copy and imports', act: 'Who changed what, and when' };
function go(t) { tab = t; document.querySelectorAll('#nav button').forEach(b => b.classList.toggle('on', b.dataset.tab === t)); $('page-title').textContent = document.querySelector(`#nav [data-tab=${t}] span`)?.textContent || ''; $('page-sub').textContent = SUB[t] || ''; document.body.classList.remove('nav-open'); window.scrollTo(0, 0); if (location.hash !== '#' + t) history.replaceState(null, '', '#' + t);
  document.querySelectorAll('main > section').forEach(s => s.classList.toggle('hidden', s.id !== 'tab-' + t)); render(); }
function render() { if (WAF?.data && !RO) waCount(); ({ dash: renderDash, cover: renderCover, fu: renderFu, cal: renderCal, capture: renderCapture, mailer: renderMailer, wa: renderWaReview, log: renderLog, paf: renderPaf, master: renderMaster, data: renderData, act: renderAct })[tab](); badges(); }

function fillSelect(sel, opts, allLabel, keep = true) { const cur = sel.value;
  sel.innerHTML = (allLabel ? `<option value="">${allLabel}</option>` : '') + opts.map(o => typeof o === 'object' ? `<option value="${esc(o.v)}">${esc(o.t)}</option>` : `<option>${esc(o)}</option>`).join('');
  if (keep && [...sel.options].some(o => o.value === cur)) sel.value = cur; }
const months = () => uniq(S.rows.map(r => monthOf(r.date))).sort().reverse();
// region options: the "no filter" entry is "Any region"; the data value "All Region" (national) is labelled so it is not confused with it
const regionOpts = () => uniq(S.rows.map(r => r.region).filter(Boolean)).sort((a, b) => (/^all/i.test(b) - /^all/i.test(a)) || a.localeCompare(b)).map(r => ({ v: r, t: /^all/i.test(r) ? r + ' (national)' : r }));

// ---------- multi-select dropdown (tick boxes) ----------
const MS = {};
function msInit(id, allLabel, noun, onChange) {
  const el = $(id), st = MS[id] = { sel: new Set(), opts: [], all: allLabel, noun, onChange };
  el.innerHTML = '<button type="button" class="ms-btn"></button><div class="ms-pop hidden"></div>';
  const pop = el.querySelector('.ms-pop');
  el.querySelector('.ms-btn').onclick = e => { e.stopPropagation(); document.querySelectorAll('.ms-pop').forEach(p => p !== pop && p.classList.add('hidden')); pop.classList.toggle('hidden'); };
  pop.onclick = e => e.stopPropagation();
  pop.onchange = e => { e.stopPropagation(); const cb = e.target; if (cb.dataset.all) st.sel.clear(); else cb.checked ? st.sel.add(cb.value) : st.sel.delete(cb.value); msDraw(id); st.onChange(); };
}
document.addEventListener('click', () => document.querySelectorAll('.ms-pop').forEach(p => p.classList.add('hidden')));
function msSet(id, opts) { const st = MS[id]; st.opts = opts; const ok = new Set(opts.map(o => o.v)); [...st.sel].forEach(v => ok.has(v) || st.sel.delete(v)); msDraw(id); }
function msPick(id, vals) { const st = MS[id]; st.sel = new Set(vals.map(String)); msDraw(id); }
const msVals = id => [...MS[id].sel];
function msText(id) { const st = MS[id], ch = st.opts.filter(o => st.sel.has(o.v)).map(o => o.t);
  return !ch.length ? '' : ch.length <= 3 ? ch.join(', ') : `${ch.length} ${st.noun} selected`; }
function msDraw(id) { const st = MS[id], el = $(id);
  el.querySelector('.ms-btn').textContent = msText(id) || st.all;
  el.querySelector('.ms-pop').innerHTML = `<label class="all"><input type="checkbox" data-all="1" ${st.sel.size ? '' : 'checked'}> ${esc(st.all)}</label>` +
    (st.opts.length ? st.opts.map(o => `<label><input type="checkbox" value="${esc(o.v)}" ${st.sel.has(o.v) ? 'checked' : ''}> ${esc(o.t)}</label>`).join('') : '<div class="muted" style="padding:6px 8px">Nothing yet</div>'); }
const inSet = (vals, v) => !vals.length || vals.includes(String(v));
// a city filter also shows national ("All Region") checks; picking "All Region" shows only the national ones
const isNat = rg => !rg || /^all/i.test(rg);
const regionOk = (sel, r) => !sel || r.region === sel || (!isNat(sel) && isNat(r.region));

// ---------- dashboard ----------
msInit('d-month', 'All months', 'months', () => renderDash());
msInit('d-week', 'All weeks', 'weeks', () => renderDash());
['d-type', 'd-region'].forEach(id => $(id).onchange = () => renderDash());
function dashRows() {
  const ms = msVals('d-month'), ws = msVals('d-week'), t = $('d-type').value, rg = $('d-region').value;
  return S.rows.filter(r => inSet(ms, monthOf(r.date)) && inSet(ws, r.week) && (!t || r.promoType === t) && regionOk(rg, r));
}
// saved WhatsApp EDLP rows whose post had several photos and whose photo was never confirmed by price, caption or by hand
function waUnsure() { const groups = {};
  S.rows.filter(r => r.waKey && r.promoType === 'EDLP' && r.photoId).forEach(r => { const g = r.waKey.split('|').slice(0, 5).join('|'); (groups[g] = groups[g] || []).push(r); });
  return Object.values(groups).filter(rs => rs.length > 1).flat().filter(r => !['price', 'caption', 'manual'].includes(r.photoMatch)); }
function renderDash() {
  { const n = RO ? 0 : waUnsure().length; $('wa-warn').classList.toggle('hidden', !n); $('wa-warn').style.display = n ? 'flex' : 'none'; $('wa-warn-n').textContent = n; }
  const all = months(); msSet('d-month', all.map(m => ({ v: m, t: monthLabel(m) })));
  if (!$('d-month').dataset.init && all.length) { msPick('d-month', [all[0]]); $('d-month').dataset.init = 1; }
  const ms = msVals('d-month');
  msSet('d-week', uniq(S.rows.filter(r => inSet(ms, monthOf(r.date))).map(r => r.week)).sort((a, b) => a - b).map(w => ({ v: String(w), t: 'Week ' + w })));
  fillSelect($('d-region'), regionOpts(), 'Any region');
  const rows = dashRows();
  const priced = rows.filter(r => r.actual != null);
  const st = rows.map(status);
  const ok = st.filter(s => s.k === 'ok' || s.k === 'info').length, bad = st.filter(s => s.k === 'bad').length;
  const act = rows.filter(r => r.activated).length;
  const gaps = priced.filter(r => r.proposed != null).map(diff);
  const avg = gaps.length ? gaps.reduce((a, b) => a + b, 0) / gaps.length : null;
  $('d-note').textContent = `Threshold: PAF + ${S.settings.threshold}%`;
  $('d-kpis').innerHTML = [
    ['Price checks', rows.length, `${uniq(rows.map(r => r.chain)).length} chains · ${uniq(rows.map(r => r.sku)).length} SKUs`],
    ['Promo activated', rows.length ? Math.round(act / rows.length * 100) + '%' : '–', `${act} of ${rows.length} checks`],
    ['On price (≤ threshold)', priced.length ? Math.round(ok / priced.length * 100) + '%' : '–', `${ok} of ${priced.length} priced`],
    ['Above threshold', bad, 'need follow-up with chain'],
    ['Avg gap vs PAF', avg == null ? '–' : (avg >= 0 ? '+' : '') + avg.toFixed(2), 'SAR per unit'],
  ].map(([l, v, s]) => `<div class="kpi"><div class="l">${l}</div><div class="v">${v}</div><div class="s">${s}</div></div>`).join('');

  // matrix: latest per chain × sku
  const chains = uniq(rows.map(r => r.chain)).sort(), skus = uniq(rows.map(r => r.sku)).sort();
  const latest = {}; rows.forEach(r => { const k = r.chain + '|' + r.sku; if (!latest[k] || latest[k].date <= r.date) latest[k] = r; });
  const cnt = {}; rows.forEach(r => { const k = r.chain + '|' + r.sku; cnt[k] = (cnt[k] || 0) + 1; });
  $('d-matrix').innerHTML = `<thead><tr><th>Chain</th>${skus.map(s => `<th>${esc(s)}</th>`).join('')}</tr></thead><tbody>` +
    chains.map(c => `<tr><td><b>${esc(c)}</b></td>${skus.map(s => { const r = latest[c + '|' + s]; if (!r) return '<td class="muted">·</td>';
      const st = status(r); return `<td class="c s-${st.k}" data-chain="${esc(c)}" data-sku="${esc(s)}" title="${esc(st.t)} · PAF ${fmt(r.proposed)} · ${r.date} · ${cnt[c + '|' + s]} check(s)">${r.actual == null ? '–' : fmt(r.actual)}</td>`; }).join('')}</tr>`).join('') + '</tbody>';
  $('d-legend').innerHTML = [['ok', 'On price'], ['info', 'Below PAF'], ['bad', 'Above threshold'], ['none', 'No price'], ['warn', 'No PAF price']].map(([k, t]) => `<span class="chip s-${k}">${t}</span>`).join('');
  $('d-matrix').onclick = e => { const td = e.target.closest('td.c'); if (!td) return;
    go('log'); $('l-chain').value = td.dataset.chain; $('l-sku').value = td.dataset.sku; msPick('l-month', msVals('d-month')); msPick('l-week', msVals('d-week')); renderLog(); };

  // execution by chain
  const exec = chains.map(c => { const cr = rows.filter(r => r.chain === c);
    const cms = uniq(cr.map(r => monthOf(r.date)));
    const target = uniq(cms.flatMap(mo => refsFor(c, $('d-type').value, mo + '-01')).map(r => r.sku)).length || uniq(cr.map(r => r.sku)).length;
    const done = uniq(cr.filter(r => r.activated).map(r => r.sku)).length;
    const res = done >= target ? ['ok', '100% SKUs executed'] : done > 0 ? ['warn', 'Partial'] : ['bad', 'Not executed'];
    return { c, done, target, p: target ? Math.min(1, done / target) : 0, res }; }).sort((a, b) => b.p - a.p);
  $('d-exec').innerHTML = `<thead><tr><th>Chain</th><th class="n">Executed</th><th class="n">Target</th><th>Progress</th><th>Result</th></tr></thead><tbody>` +
    exec.map(x => `<tr><td>${esc(x.c)}</td><td class="n">${x.done}</td><td class="n">${x.target}</td><td><div class="bar"><i style="width:${x.p * 100}%"></i></div></td><td><span class="chip s-${x.res[0]}">${x.res[1]}</span></td></tr>`).join('') + '</tbody>';

  // weekly trend (ignores week filter)
  const tms = msVals('d-month'), tt = $('d-type').value, trg = $('d-region').value;
  const base = S.rows.filter(r => (!tt || r.promoType === tt) && regionOk(trg, r) && r.actual != null);
  let weeks = uniq(base.map(r => r.date.slice(0, 4) + '-' + String(r.week).padStart(2, '0'))).sort();
  if (tms.length) { const inM = uniq(base.filter(r => tms.includes(monthOf(r.date))).map(r => r.date.slice(0, 4) + '-' + String(r.week).padStart(2, '0'))); const last = inM.sort().pop(); weeks = weeks.filter(w => w <= last); }
  weeks = weeks.slice(-10);
  const pts = weeks.map(w => { const wr = base.filter(r => r.date.slice(0, 4) + '-' + String(r.week).padStart(2, '0') === w); const okc = wr.filter(r => ['ok', 'info'].includes(status(r).k)).length; return { w, n: wr.length, p: wr.length ? okc / wr.length : 0 }; });
  const W = 560, H = 190, pad = 28, bw = pts.length ? (W - pad * 2) / pts.length : 0;
  $('d-trend').innerHTML = pts.length ? `<svg viewBox="0 0 ${W} ${H}" width="100%" role="img" aria-label="Weekly on-price rate">
    ${[0, .5, 1].map(g => `<line x1="${pad}" x2="${W - pad}" y1="${H - pad - g * (H - pad * 2)}" y2="${H - pad - g * (H - pad * 2)}" stroke="var(--line)"/><text x="${pad - 4}" y="${H - pad - g * (H - pad * 2) + 4}" text-anchor="end">${g * 100}%</text>`).join('')}
    ${pts.map((p, i) => { const h = p.p * (H - pad * 2), x = pad + i * bw + bw * .18; return `<rect x="${x}" y="${H - pad - h}" width="${bw * .64}" height="${h}" rx="3" fill="var(--accent)"><title>Week ${+p.w.slice(5)}: ${Math.round(p.p * 100)}% of ${p.n} checks</title></rect>
      <text x="${x + bw * .32}" y="${H - pad - h - 4}" text-anchor="middle">${Math.round(p.p * 100)}%</text><text x="${x + bw * .32}" y="${H - pad + 14}" text-anchor="middle">W${+p.w.slice(5)}</text>`; }).join('')}
  </svg>` : '<p class="muted">No priced checks yet.</p>';

  // breaches
  const br = rows.filter(r => status(r).k === 'bad').sort((a, b) => diffPct(b) - diffPct(a)).slice(0, 25);
  $('d-breach').innerHTML = br.length ? `<thead><tr><th>Photo</th><th>Date</th><th>Chain</th><th>Region</th><th>SKU</th><th>Type</th><th class="n">PAF</th><th class="n">Shelf</th><th class="n">Gap</th><th class="n">Gap %</th></tr></thead><tbody>` +
    br.map(r => `<tr><td>${thumb(r)}</td><td>${r.date}</td><td>${esc(r.chain)}</td><td>${esc(r.region)}</td><td>${esc(r.sku)}</td><td>${r.promoType}</td><td class="n">${fmt(r.proposed)}</td><td class="n">${fmt(r.actual)}</td><td class="n" style="color:var(--bad)">+${fmt(diff(r))}</td><td class="n">${diffPct(r).toFixed(1)}%</td></tr>`).join('') + '</tbody>'
    : '<tbody><tr><td class="muted">Nothing above threshold in this period. 🎉</td></tr></tbody>';
  hydrateThumbs($('d-breach'));
  dashExtra(rows);
}

// ---------- capture ----------
let cap = { photos: [], lines: [] };
const today = () => new Date().toISOString().slice(0, 10);
function initCapture() {
  if ($('c-date').value) return;
  $('c-date').value = today(); $('c-from').value = today(); $('c-to').value = addDays(today(), 6);
}
function renderCapture() {
  initCapture();
  fillSelect($('c-chain'), S.settings.chains);
  $('dl-region').innerHTML = S.settings.regions.map(r => `<option value="${esc(r)}">`).join('');
  $('dl-sku').innerHTML = skuList().map(s => `<option value="${esc(s)}">`).join('');
  $('c-week').value = 'W' + isoWeek($('c-date').value);
  buildLines(); renderPhotos();
}
function buildLines() {
  const chain = $('c-chain').value, type = $('c-type').value, date = $('c-date').value;
  const refs = refsFor(chain, type, date);
  const prev = Object.fromEntries(cap.lines.map(l => [l.sku, l]));
  const extra = cap.lines.filter(l => l.extra);
  cap.lines = refs.map(r => ({ sku: r.sku, proposed: r.promoPrice, actual: prev[r.sku]?.actual ?? null, activated: prev[r.sku]?.activated ?? null, photo: prev[r.sku]?.photo ?? 0, autoAct: prev[r.sku]?.autoAct ?? true }))
    .concat(extra.filter(e => !refs.some(r => r.sku === e.sku)));
  const g = chainGroup(chain); const rm = refs[0]?.month;
  $('c-pafnote').textContent = refs.length ? `PAF: ${g} · ${type} · ${monthLabel(rm)}` : `No PAF lines for ${g} · ${type} — add SKUs manually or set up the PAF price list.`;
  if (refs[0] && type === 'Mailer' && refs[0].from) { /* keep user period */ }
  drawLines();
}
function drawLines() {
  const opts = i => cap.photos.length ? `<select data-i="${i}" data-f="photo">${['<option value="-1">none</option>'].concat(cap.photos.map((p, j) => `<option value="${j}">Photo ${j + 1}</option>`)).join('')}</select>` : '<span class="muted">–</span>';
  $('c-skus').innerHTML = `<thead><tr><th>SKU</th><th class="n">PAF price</th><th class="n">Shelf price (SAR)</th><th class="n">Gap</th><th>Status</th><th>Activated</th><th>Photo</th><th></th></tr></thead><tbody>` +
    cap.lines.map((l, i) => { const st = status(l); const d = diff(l);
      return `<tr><td>${l.extra ? `<input data-i="${i}" data-f="sku" value="${esc(l.sku)}" list="dl-sku" style="width:150px">` : `<b>${esc(l.sku)}</b>`}</td>
      <td class="n"><input type="number" step="0.01" data-i="${i}" data-f="proposed" value="${l.proposed ?? ''}"></td>
      <td class="n"><input type="number" step="0.01" data-i="${i}" data-f="actual" value="${l.actual ?? ''}" placeholder="—"></td>
      <td class="n" style="color:${d > 0 ? 'var(--bad)' : 'var(--muted)'}">${d == null ? '' : (d > 0 ? '+' : '') + d.toFixed(2)}</td>
      <td>${l.actual == null ? '<span class="muted">skip</span>' : chip(st)}</td>
      <td><input type="checkbox" data-i="${i}" data-f="activated" ${l.activated ? 'checked' : ''}></td>
      <td>${opts(i)}</td><td>${l.extra ? `<button class="btn sm danger" data-del="${i}">✕</button>` : ''}</td></tr>`; }).join('') + '</tbody>';
  $('c-skus').querySelectorAll('select[data-f=photo]').forEach(s => s.value = cap.lines[s.dataset.i].photo);
}
$('c-skus').addEventListener('change', e => { const el = e.target, i = el.dataset.i, f = el.dataset.f; if (i == null) return; const l = cap.lines[i];
  if (f === 'activated') { l.activated = el.checked; l.autoAct = false; return; }
  if (f === 'photo') { l.photo = +el.value; return; }
  if (f === 'sku') { l.sku = el.value.trim(); l.proposed = lookupPaf($('c-chain').value, l.sku, $('c-type').value, $('c-date').value) ?? l.proposed; drawLines(); return; }
  l[f] = el.value === '' ? null : +el.value;
  if (l.autoAct) l.activated = l.actual != null && ['ok', 'info'].includes(status(l).k);
  drawLines(); const nx = $('c-skus').querySelector(`input[data-i="${+i + 1}"][data-f="actual"]`); if (f === 'actual' && nx && document.activeElement === document.body) nx.focus(); });
$('c-skus').addEventListener('click', e => { const b = e.target.closest('[data-del]'); if (b) { cap.lines.splice(+b.dataset.del, 1); drawLines(); } });
$('c-addsku').onclick = () => { cap.lines.push({ sku: '', proposed: null, actual: null, activated: false, photo: 0, autoAct: true, extra: true }); drawLines(); };
['c-chain', 'c-type'].forEach(id => $(id).onchange = buildLines);
$('c-date').onchange = () => { const d = $('c-date').value; $('c-week').value = 'W' + isoWeek(d); $('c-from').value = d; $('c-to').value = addDays(d, 6); buildLines(); };

function renderPhotos() {
  $('c-photos').innerHTML = cap.photos.map((p, i) => `<figure><img src="${p.url}" alt=""><button class="x" data-x="${i}" title="Remove">✕</button><figcaption>Photo ${i + 1}</figcaption></figure>`).join('');
}
$('c-photos').onclick = e => { const b = e.target.closest('[data-x]'); if (!b) return; const i = +b.dataset.x; cap.photos.splice(i, 1);
  cap.lines.forEach(l => { if (l.photo === i) l.photo = cap.photos.length ? 0 : -1; else if (l.photo > i) l.photo--; }); renderPhotos(); drawLines(); };
async function addFiles(files) {
  for (const f of files) { if (!f.type.startsWith('image/')) continue; const blob = await compress(f); cap.photos.push({ blob, url: URL.createObjectURL(blob) }); }
  cap.lines.forEach(l => { if (l.photo == null || l.photo < 0) l.photo = 0; });
  renderPhotos(); drawLines(); toast(`${cap.photos.length} photo(s) attached`);
}
const drop = $('c-drop');
drop.onclick = () => $('c-file').click();
$('c-file').onchange = e => { addFiles(e.target.files); e.target.value = ''; };
drop.ondragover = e => { e.preventDefault(); drop.classList.add('hot'); };
drop.ondragleave = () => drop.classList.remove('hot');
drop.ondrop = e => { e.preventDefault(); drop.classList.remove('hot'); addFiles(e.dataTransfer.files); };
document.addEventListener('paste', e => { if (tab !== 'capture' && tab !== 'mailer') return; const fs = [...e.clipboardData.items].filter(i => i.type.startsWith('image/')).map(i => i.getAsFile());
  if (fs.length) { e.preventDefault(); tab === 'mailer' ? addShots(fs) : addFiles(fs); } });

$('c-save').onclick = async () => {
  const chain = $('c-chain').value, region = $('c-region').value.trim(), date = $('c-date').value;
  if (!chain || !date) return toast('Pick a chain and date');
  if (!region) return toast('Enter a region');
  const lines = cap.lines.filter(l => l.sku && l.actual != null);
  if (!lines.length) return toast('Enter at least one shelf price');
  const pids = [];
  for (const p of cap.photos) pids.push(await putPhoto(p.blob));
  const type = $('c-type').value;
  for (const l of lines) { const pid = l.photo >= 0 ? pids[l.photo] ?? null : null;
    S.rows.push({ id: uid(), date, week: isoWeek(date), activated: !!l.activated, region, chain, sku: l.sku, promoType: type,
      pafRef: $('c-pafref').value.trim() || null, from: $('c-from').value, to: $('c-to').value, proposed: l.proposed, actual: l.actual,
      // shelf-check photos are scanner / shelf photos; on a Mailer row that is the second picture, not the mailer
      photoId: type === 'Mailer' ? null : pid, scanPhotoId: type === 'Mailer' ? pid : null, remark: $('c-remark').value.trim() }); }
  if (!S.settings.regions.includes(region)) S.settings.regions.push(region);
  linkScans(); await save(`Shelf check · ${chain} ${region} · ${lines.length} SKU(s)`);
  cap.photos.forEach(p => URL.revokeObjectURL(p.url)); cap = { photos: [], lines: [] };
  toast(`Saved ${lines.length} price check(s) for ${chain}`); renderCapture();
};

// ---------- mailer ----------
let mail = { shots: [], lines: [] };
const newMailLine = (sku, proposed, extra) => ({ sku, proposed, actual: null, shelfPrice: null, inMailer: false, auto: true, src: 0, crop: null, cropUrl: null, scan: null, scanUrl: null, extra });
function renderMailer() {
  if (!$('m2-date').value) { const t = today(); $('m2-date').value = t; $('m2-from').value = t; $('m2-to').value = addDays(t, 6); }
  fillSelect($('m2-chain'), S.settings.chains);
  $('dl-region').innerHTML = S.settings.regions.map(r => `<option value="${esc(r)}">`).join('');
  $('dl-sku').innerHTML = skuList().map(s => `<option value="${esc(s)}">`).join('');
  buildMailLines(); drawShots();
}
function buildMailLines() {
  const chain = $('m2-chain').value, date = $('m2-from').value || $('m2-date').value;
  const refs = refsFor(chain, 'Mailer', date);
  const prev = Object.fromEntries(mail.lines.map(l => [l.sku, l]));
  mail.lines = refs.map(r => ({ ...(prev[r.sku] || newMailLine(r.sku)), sku: r.sku, proposed: r.promoPrice, extra: false }))
    .concat(mail.lines.filter(l => l.extra && !refs.some(r => r.sku === l.sku)));
  $('m2-pafnote').textContent = refs.length ? `PAF mailer lines: ${chainGroup(chain)} · ${monthLabel(refs[0].month)}` : `No PAF mailer lines for ${chainGroup(chain)} — add the SKUs you see.`;
  drawMailLines();
}
function drawMailLines() {
  $('m2-skus').innerHTML = `<thead><tr><th>SKU</th><th>In mailer</th><th class="n">Mailer price</th><th class="n">Shelf price</th><th class="n">Disc vs shelf</th><th class="n">PAF mailer price</th><th class="n">Gap vs PAF</th><th>Status</th><th>Mailer photo</th><th>Scanner photo</th><th></th></tr></thead><tbody>` +
    mail.lines.map((l, i) => { const d = diff(l), disc = l.shelfPrice && l.actual != null ? (1 - l.actual / l.shelfPrice) * 100 : null;
      const st = l.actual == null ? (l.inMailer ? '<span class="muted">enter price</span>' : '<span class="chip s-none">Not in mailer</span>') : chip(status(l));
      return `<tr><td>${l.extra ? `<input data-i="${i}" data-f="sku" value="${esc(l.sku)}" list="dl-sku" style="width:160px" placeholder="type SKU">` : `<b>${esc(l.sku)}</b>`}</td>
      <td><input type="checkbox" data-i="${i}" data-f="inMailer" ${l.inMailer ? 'checked' : ''}></td>
      <td class="n"><input type="number" step="0.01" data-i="${i}" data-f="actual" value="${l.actual ?? ''}" placeholder="—"></td>
      <td class="n"><input type="number" step="0.01" data-i="${i}" data-f="shelfPrice" value="${l.shelfPrice ?? ''}" placeholder="normal price"></td>
      <td class="n">${disc == null ? '' : (disc >= 0 ? '-' : '+') + Math.abs(disc).toFixed(0) + '%'}</td>
      <td class="n"><input type="number" step="0.01" data-i="${i}" data-f="proposed" value="${l.proposed ?? ''}"></td>
      <td class="n" style="color:${d > 0 ? 'var(--bad)' : 'var(--muted)'}">${d == null ? '' : (d > 0 ? '+' : '') + d.toFixed(2)}</td>
      <td>${st}</td>
      <td>${mail.shots.length ? `<div class="linephoto">${l.cropUrl ? `<img src="${l.cropUrl}" alt="">` : `<span class="muted">${mail.shots.length > 1 ? 'Shot ' + (l.src + 1) : 'whole shot'}</span>`}<button class="btn sm" data-crop="${i}">${l.cropUrl ? 'Re-crop' : 'Crop SKU'}</button></div>` : '<span class="muted">add screenshot</span>'}</td>
      <td><div class="linephoto">${l.scanUrl ? `<img src="${l.scanUrl}" alt="Scanner">` : ''}<label class="btn sm">${l.scanUrl ? 'Change' : 'Add'}<input type="file" accept="image/*" data-scan="${i}" class="hidden"></label></div></td>
      <td>${l.extra ? `<button class="btn sm danger" data-mdel="${i}">✕</button>` : ''}</td></tr>`; }).join('') + '</tbody>';
}
$('m2-skus').addEventListener('change', async e => { const el = e.target, i = el.dataset.i, f = el.dataset.f;
  if (el.dataset.scan != null) { const l = mail.lines[+el.dataset.scan], file = el.files[0]; if (!file) return;
    if (l.scanUrl) URL.revokeObjectURL(l.scanUrl); l.scan = await compress(file); l.scanUrl = URL.createObjectURL(l.scan); return drawMailLines(); }
  if (i == null) return; const l = mail.lines[i];
  if (f === 'inMailer') { l.inMailer = el.checked; l.auto = false; return drawMailLines(); }
  if (f === 'sku') { l.sku = el.value.trim(); const p = lookupPaf($('m2-chain').value, l.sku, 'Mailer', $('m2-from').value || $('m2-date').value); if (p != null) l.proposed = p; return drawMailLines(); }
  l[f] = el.value === '' ? null : +el.value;
  if (f === 'actual' && l.auto) l.inMailer = l.actual != null;
  drawMailLines(); });
$('m2-skus').addEventListener('click', async e => {
  const c = e.target.closest('[data-crop]');
  if (c) { const l = mail.lines[+c.dataset.crop]; const res = await cropDialog(mail.shots, l.src || 0);
    if (res) { l.src = res.idx; if (l.cropUrl) URL.revokeObjectURL(l.cropUrl); l.crop = res.blob; l.cropUrl = res.blob ? URL.createObjectURL(res.blob) : null; drawMailLines(); } return; }
  const d = e.target.closest('[data-mdel]'); if (d) { mail.lines.splice(+d.dataset.mdel, 1); drawMailLines(); } });
$('m2-addsku').onclick = () => { mail.lines.push(newMailLine('', null, true)); drawMailLines(); };
$('m2-chain').onchange = buildMailLines; $('m2-from').onchange = buildMailLines;
function drawShots() {
  $('m2-photos').innerHTML = mail.shots.map((p, i) => `<figure><img src="${p.url}" alt=""><button class="x" data-x="${i}" title="Remove">✕</button><figcaption>Shot ${i + 1}</figcaption></figure>`).join('');
}
$('m2-photos').onclick = e => { const b = e.target.closest('[data-x]'); if (!b) return; const i = +b.dataset.x; URL.revokeObjectURL(mail.shots[i].url); mail.shots.splice(i, 1);
  mail.lines.forEach(l => { if (l.src === i) { l.src = 0; l.crop = null; l.cropUrl = null; } else if (l.src > i) l.src--; }); drawShots(); drawMailLines(); };
async function addShots(files) {
  for (const f of files) { if (!f.type.startsWith('image/')) continue; const blob = await compress(f, 2200); mail.shots.push({ blob, url: URL.createObjectURL(blob) }); }
  drawShots(); drawMailLines(); toast(`${mail.shots.length} screenshot(s) attached`);
}
const mdrop = $('m2-drop');
mdrop.onclick = () => $('m2-file').click();
$('m2-file').onchange = e => { addShots(e.target.files); e.target.value = ''; };
mdrop.ondragover = e => { e.preventDefault(); mdrop.classList.add('hot'); };
mdrop.ondragleave = () => mdrop.classList.remove('hot');
mdrop.ondrop = e => { e.preventDefault(); mdrop.classList.remove('hot'); addShots(e.dataTransfer.files); };
$('m2-save').onclick = async () => {
  const chain = $('m2-chain').value, region = $('m2-region').value.trim() || 'All Region', date = $('m2-date').value;
  if (!chain || !date) return toast('Pick a chain and date');
  const keepMissing = $('m2-missing').checked;
  const lines = mail.lines.filter(l => l.sku && (l.actual != null || l.inMailer || (keepMissing && !l.extra)));
  if (!lines.length) return toast('Enter at least one SKU price');
  if (!mail.shots.length && !confirm('No mailer screenshot attached. Save anyway?')) return;
  const shotIds = []; for (const s of mail.shots) shotIds.push(await putPhoto(s.blob));
  for (const l of lines) {
    const full = shotIds[l.src || 0] ?? null; let pid = full;
    if (l.crop) pid = await putPhoto(l.crop);
    let sid = null; if (l.scan) sid = await putPhoto(l.scan);
    S.rows.push({ scanPhotoId: sid, id: uid(), date, week: isoWeek(date), activated: !!(l.inMailer || l.actual != null), region, chain, sku: l.sku, promoType: 'Mailer',
      pafRef: $('m2-pafref').value.trim() || null, from: $('m2-from').value, to: $('m2-to').value, proposed: l.proposed, actual: l.actual, shelfPrice: l.shelfPrice,
      mailerName: $('m2-name').value.trim(), source: $('m2-source').value, photoId: pid, mailerPhotoId: full, remark: '' });
  }
  if (!S.settings.regions.includes(region)) S.settings.regions.push(region);
  linkScans(); await save(`Mailer · ${chain} ${region} · ${lines.length} SKU(s)`);
  mail.shots.forEach(s => URL.revokeObjectURL(s.url)); mail.lines.forEach(l => { l.cropUrl && URL.revokeObjectURL(l.cropUrl); l.scanUrl && URL.revokeObjectURL(l.scanUrl); }); mail = { shots: [], lines: [] };
  toast(`Saved ${lines.length} mailer line(s) for ${chain}`); renderMailer();
};

// crop tool: resolves {idx, blob|null} or undefined if cancelled
function cropDialog(shots, idx) {
  return new Promise(resolve => {
    const M = $('crop'), cv = $('crop-cv'), g = cv.getContext('2d'); let cur, bmp, s = 1, rect = null, drag = false;
    $('crop-thumbs').innerHTML = shots.length > 1 ? shots.map((p, i) => `<img data-ci="${i}" src="${p.url}" alt="Shot ${i + 1}">`).join('') : '';
    const norm = r => ({ x: Math.min(r.x0, r.x1), y: Math.min(r.y0, r.y1), w: Math.abs(r.x1 - r.x0), h: Math.abs(r.y1 - r.y0) });
    const draw = () => { g.drawImage(bmp, 0, 0, cv.width, cv.height); if (!rect) return; const r = norm(rect);
      g.fillStyle = 'rgba(0,0,0,.55)'; g.fillRect(0, 0, cv.width, r.y); g.fillRect(0, r.y + r.h, cv.width, cv.height - r.y - r.h); g.fillRect(0, r.y, r.x, r.h); g.fillRect(r.x + r.w, r.y, cv.width - r.x - r.w, r.h);
      g.strokeStyle = '#ffb27a'; g.lineWidth = 2; g.strokeRect(r.x, r.y, r.w, r.h); };
    const load = async i => { cur = i; bmp = await createImageBitmap(shots[i].blob);
      const maxW = Math.min(window.innerWidth - 80, 1040), maxH = window.innerHeight * 0.7; s = Math.min(1, maxW / bmp.width, maxH / bmp.height);
      cv.width = Math.round(bmp.width * s); cv.height = Math.round(bmp.height * s); rect = null; draw();
      [...$('crop-thumbs').children].forEach((t, j) => t.classList.toggle('on', j === i)); };
    const pos = e => { const b = cv.getBoundingClientRect(); return { x: Math.max(0, Math.min(cv.width, (e.clientX - b.left) * cv.width / b.width)), y: Math.max(0, Math.min(cv.height, (e.clientY - b.top) * cv.height / b.height)) }; };
    cv.onpointerdown = e => { cv.setPointerCapture(e.pointerId); const p = pos(e); rect = { x0: p.x, y0: p.y, x1: p.x, y1: p.y }; drag = true; draw(); };
    cv.onpointermove = e => { if (!drag) return; const p = pos(e); rect.x1 = p.x; rect.y1 = p.y; draw(); };
    cv.onpointerup = () => { drag = false; };
    $('crop-thumbs').onclick = e => { const t = e.target.closest('[data-ci]'); if (t) load(+t.dataset.ci); };
    const done = v => { M.classList.remove('on'); resolve(v); };
    $('crop-cancel').onclick = () => done(undefined);
    $('crop-full').onclick = () => done({ idx: cur, blob: null });
    $('crop-ok').onclick = () => { if (!rect) return toast('Drag a box around the SKU first'); const r = norm(rect); if (r.w < 8 || r.h < 8) return toast('Box is too small');
      const c = document.createElement('canvas'); c.width = Math.round(r.w / s); c.height = Math.round(r.h / s);
      c.getContext('2d').drawImage(bmp, r.x / s, r.y / s, r.w / s, r.h / s, 0, 0, c.width, c.height); c.toBlob(b => done({ idx: cur, blob: b }), 'image/jpeg', 0.9); };
    M.classList.add('on'); load(Math.min(idx, shots.length - 1));
  });
}

// ---------- PDF report ----------
const fmtD = ds => { if (!ds) return ''; const d = new Date(ds + 'T00:00:00Z'); return isNaN(d) ? ds : d.toLocaleDateString('en-GB', { day: '2-digit', month: 'short', year: '2-digit', timeZone: 'UTC' }).replace(/ /g, '-'); };
let rep = { rows: [], desc: '' };
function filterDesc(ids) { return ids.map(id => { if (MS[id]) return msText(id) || null; const s = $(id); return s && s.value ? s.options[s.selectedIndex].text : null; }).filter(Boolean).join(' · ') || 'All data'; }
$('l-pdf').onclick = () => openReport(logRows(), filterDesc(LF));
$('d-pdf').onclick = () => openReport(dashRows(), filterDesc(['d-month', 'd-week', 'd-type', 'd-region']));
$('rep-photos').onchange = () => buildReport();
$('rep-close').onclick = () => { $('rep').classList.remove('on'); document.title = 'EDLP Price Tracker'; };
function openReport(rows, desc) { if (!rows.length) return toast('No rows to report — change the filters'); rep = { rows, desc }; $('rep').classList.add('on'); $('rep').scrollTop = 0; buildReport(); }
async function buildReport() {
  const withPhotos = $('rep-photos').checked, thr = S.settings.threshold;
  const rows = rep.rows.slice().sort((a, b) => a.chain.localeCompare(b.chain) || a.date.localeCompare(b.date) || (a.region || '').localeCompare(b.region || '') || a.promoType.localeCompare(b.promoType) || a.sku.localeCompare(b.sku));
  const chains = uniq(rows.map(r => r.chain));
  $('rep-info').textContent = `${rows.length} checks · ${chains.length} chains · ${rep.desc}`;
  $('rep-print').disabled = true; $('rep-paper').innerHTML = '<p class="meta">Building report…</p>';
  const pct = (a, b) => b ? Math.round(a / b * 100) + '%' : '–';
  let h = `<h1>EDLP &amp; Mailer Tracking Report</h1><div class="meta">${esc(rep.desc)} · ${rows.length} checks · Threshold: PAF + ${thr}% · Generated ${new Date().toLocaleString('en-GB')}</div>`;
  h += `<h2>Summary by chain</h2><table class="rt"><thead><tr><th>Chain</th><th class="n">Checks</th><th class="n">Promo activated</th><th class="n">On price (≤ threshold)</th><th class="n">Above threshold</th><th class="n">No price / not in mailer</th><th class="n">Avg gap vs PAF (SAR)</th></tr></thead><tbody>` +
    chains.map(c => { const cr = rows.filter(r => r.chain === c), st = cr.map(status), pr = cr.filter(r => r.actual != null), g = pr.filter(r => r.proposed != null).map(diff);
      const ok = st.filter(s => s.k === 'ok' || s.k === 'info').length, bad = st.filter(s => s.k === 'bad').length, avg = g.length ? g.reduce((a, b) => a + b, 0) / g.length : null;
      return `<tr><td><b>${esc(c)}</b></td><td class="n">${cr.length}</td><td class="n">${cr.filter(r => r.activated).length} (${pct(cr.filter(r => r.activated).length, cr.length)})</td><td class="n">${ok} (${pct(ok, pr.length)})</td><td class="n ${bad ? 'bad' : ''}">${bad}</td><td class="n">${st.filter(s => s.k === 'none').length}</td><td class="n">${avg == null ? '–' : (avg > 0 ? '+' : '') + avg.toFixed(2)}</td></tr>`; }).join('') + '</tbody></table>';
  for (const c of chains) {
    const cr = rows.filter(r => r.chain === c);
    h += `<section><h2>${esc(c)} <span class="meta">· ${cr.length} checks</span></h2><table class="rt"><thead><tr><th>Date</th><th>Week</th><th>Promo Activation</th><th>Region</th><th>SKU</th><th>Promo Type</th><th>PAF Ref</th><th>Period</th><th class="n">Proposed Price (PAF)</th><th class="n">Activated Price</th><th class="n">Price Diff</th><th class="n">${thr}% threshold</th><th>Status</th>${withPhotos ? '<th>Scanner / shelf photo</th><th>Mailer photo</th>' : ''}</tr></thead><tbody>`;
    const pcell = u => `<td>${u ? `<img src="${esc(u)}" alt="">` : '<span class="meta">–</span>'}</td>`;
    for (const r of cr) { const d = diff(r), st = status(r);
      const su = withPhotos ? await picUrl(scanPic(r)) : null, mu = withPhotos && isM(r) ? await picUrl(mailPic(r)) : null;
      h += `<tr><td>${fmtD(r.date)}</td><td>${r.week}</td><td>${r.activated ? 'Yes' : 'No'}</td><td>${esc(r.region)}</td><td>${esc(r.sku)}</td><td>${r.promoType}${r.mailerName ? `<br><span class="meta">${esc(r.mailerName)}</span>` : ''}${r.shelfPrice != null ? `<br><span class="meta">Shelf ${fmt(r.shelfPrice)}</span>` : ''}</td><td>${esc(r.pafRef || '')}</td>
        <td>${fmtD(r.from)}${r.to ? ' – ' + fmtD(r.to) : ''}</td><td class="n">${fmt(r.proposed)}</td><td class="n">${fmt(r.actual)}</td><td class="n ${d > 0 ? 'bad' : ''}">${d == null ? '–' : (d > 0 ? '+' : '') + d.toFixed(2)}</td>
        <td class="n">${r.proposed == null ? '–' : fmt(r.proposed * (1 + thr / 100))}</td><td class="st-${st.k}">${st.t}</td>${withPhotos ? pcell(su) + pcell(mu) : ''}</tr>`; }
    h += '</tbody></table>';
    const mids = uniq(cr.flatMap(r => [r.mailerPhotoId, ...(r.mailerPageIds || [])])), mfiles = uniq(cr.flatMap(r => r.mailerFiles || []));
    if (withPhotos && (mids.length || mfiles.length)) { h += '<h3>Mailer screenshots</h3><div class="mgal">';
      const cap = r => `${esc(r.mailerName || 'Mailer')} · valid ${fmtD(r.from)} – ${fmtD(r.to)}${r.source ? ' · ' + esc(r.source) : ''}`;
      for (const id of mids) { const r = cr.find(x => x.mailerPhotoId === id || (x.mailerPageIds || []).includes(id)), u = await photoUrl(id); if (u) h += `<figure><img src="${u}" alt=""><figcaption>${cap(r)}</figcaption></figure>`; }
      for (const p of mfiles) { const r = cr.find(x => (x.mailerFiles || []).includes(p)), u = fileUrl(p); if (u) h += `<figure><img src="${esc(u)}" alt=""><figcaption>${cap(r)}</figcaption></figure>`; }
      h += '</div>'; }
    h += '</section>';
  }
  $('rep-paper').innerHTML = h;
  await Promise.all([...$('rep-paper').querySelectorAll('img')].map(im => im.complete ? 0 : new Promise(r => { im.onload = im.onerror = r; })));
  $('rep-print').disabled = false;
}
$('rep-print').onclick = () => { document.title = `EDLP Tracking Report - ${rep.desc.replace(/[\\/:*?"<>|]/g, '')}`; window.print(); };
window.addEventListener('afterprint', () => { document.title = 'EDLP Price Tracker'; });

// ---------- log ----------
const LF = ['l-month', 'l-week', 'l-chain', 'l-region', 'l-sku', 'l-type', 'l-status'];
msInit('l-month', 'All months', 'months', () => renderLog());
msInit('l-week', 'All weeks', 'weeks', () => renderLog());
LF.filter(id => !MS[id]).forEach(id => $(id).onchange = renderLog); $('l-q').oninput = renderLog;
function logRows() {
  const v = id => $(id).value, q = $('l-q').value.toLowerCase(), lm = msVals('l-month'), lw = msVals('l-week');
  return S.rows.filter(r => inSet(lm, monthOf(r.date)) && inSet(lw, r.week) && (!v('l-chain') || r.chain === v('l-chain'))
    && regionOk(v('l-region'), r) && (!v('l-sku') || r.sku === v('l-sku')) && (!v('l-type') || r.promoType === v('l-type')) && (!v('l-status') || status(r).k === v('l-status'))
    && (!q || [r.chain, r.sku, r.region, r.remark, r.pafRef, r.mailerName, r.source, r.createdBy, r.updatedBy, r.fu?.sales, r.fu?.sd].join(' ').toLowerCase().includes(q)))
    .sort((a, b) => b.date.localeCompare(a.date) || a.chain.localeCompare(b.chain) || a.sku.localeCompare(b.sku));
}
function renderLog() {
  msSet('l-month', months().map(m => ({ v: m, t: monthLabel(m) })));
  const lm = msVals('l-month');
  msSet('l-week', uniq(S.rows.filter(r => inSet(lm, monthOf(r.date))).map(r => r.week)).sort((a, b) => a - b).map(w => ({ v: String(w), t: 'Week ' + w })));
  fillSelect($('l-chain'), uniq(S.rows.map(r => r.chain)).sort(), 'All chains');
  fillSelect($('l-region'), regionOpts(), 'Any region');
  fillSelect($('l-sku'), uniq(S.rows.map(r => r.sku)).sort(), 'All SKUs');
  fillSelect($('l-status'), [{ v: 'ok', t: 'On price' }, { v: 'info', t: 'Below PAF' }, { v: 'bad', t: 'Above threshold' }, { v: 'none', t: 'No price' }, { v: 'warn', t: 'No PAF' }], 'All');
  const rows = logRows(); const shown = rows.slice(0, 500);
  $('l-count').innerHTML = `${rows.length} price checks <small>${rows.length > 500 ? '(showing first 500 — narrow the filters)' : ''}</small>`;
  $('l-table').innerHTML = `<thead><tr><th>Photo</th><th>Date</th><th>Wk</th><th>Chain</th><th>Region</th><th>SKU</th><th>Type</th><th class="n">PAF</th><th class="n">Shelf</th><th class="n">Gap</th><th class="n">Gap %</th><th>Status</th><th>Activated</th><th>Remark</th><th></th></tr></thead><tbody>` +
    shown.map(r => { const d = diff(r), p = diffPct(r);
      return `<tr><td>${thumb(r)}</td><td>${r.date}</td><td>${r.week}</td><td>${esc(r.chain)}</td><td>${esc(r.region)}</td><td>${esc(r.sku)}</td><td>${r.promoType}</td>
      <td class="n">${fmt(r.proposed)}</td><td class="n">${fmt(r.actual)}</td><td class="n" style="color:${d > 0 ? 'var(--bad)' : 'inherit'}">${d == null ? '–' : (d > 0 ? '+' : '') + d.toFixed(2)}</td>
      <td class="n">${p == null ? '–' : p.toFixed(1) + '%'}</td><td>${chip(status(r))}</td><td>${r.activated ? 'Yes' : 'No'}</td><td class="muted" style="max-width:200px;overflow:hidden;text-overflow:ellipsis">${esc(r.remark)}</td>
      <td><button class="btn sm" data-open="${r.id}">Open</button></td></tr>`; }).join('') + '</tbody>';
  hydrateThumbs($('l-table'));
}
document.addEventListener('click', e => { const t = e.target.closest('[data-open]'); if (t) openRow(t.dataset.open); });
$('l-export').onclick = () => exportXlsx(logRows());

// ---------- detail modal ----------
async function openRow(id) {
  const r = S.rows.find(x => x.id === id); if (!r) return;
  const m = isM(r), views = [];
  const su = await picUrl(scanPic(r));
  if (m) { const mu = await picUrl(mailPic(r)), cropped = r.mailerPhotoId && r.mailerPhotoId !== r.photoId;
    if (mu) views.push({ t: cropped ? 'Mailer (SKU crop)' : 'Mailer', u: mu });
    if (cropped) { const fu = await photoUrl(r.mailerPhotoId); if (fu) views.push({ t: 'Full mailer', u: fu }); }
    (r.mailerFiles || []).forEach((p, i) => { const u = fileUrl(p); if (u && u !== mu) views.push({ t: 'Mailer page ' + (i + 1), u }); });
    for (const [i, id] of (r.mailerPageIds || []).entries()) { const pu = await photoUrl(id); if (pu) views.push({ t: 'Mailer page ' + (i + 2), u: pu }); }
    if (su) views.push({ t: r.scanFromId ? 'Scanner (from EDLP check)' : 'Scanner', u: su }); }
  else if (su) views.push({ t: 'Photo', u: su });
  const show = i => { $('m-img').innerHTML = views[i] ? `<img src="${esc(views[i].u)}" alt="${views[i].t}">` : `<div class="muted" style="color:#aaa;padding:40px;text-align:center">No photo for this check.</div>`;
    $('m-side').querySelectorAll('[data-view]').forEach(b => b.classList.toggle('primary', +b.dataset.view === i)); };
  const up = (id, label) => `<label class="btn">${label}<input type="file" accept="image/*" id="${id}" class="hidden"></label>`;
  const f = (k, label, type = 'text', step) => `<label class="f">${label}<input data-k="${k}" type="${type}" ${step ? `step="${step}"` : ''} value="${esc(r[k] ?? '')}"></label>`;
  $('m-side').innerHTML = `<div class="row" style="justify-content:space-between;align-items:center"><h2 style="margin:0">${esc(r.chain)} · ${esc(r.sku)}</h2><button class="btn sm" id="m-close">Close</button></div>
    <p>${chip(status(r))} <span class="muted">${r.promoType} · W${r.week}</span></p>
    ${r.mailerName || r.source || r.shelfPrice != null ? `<p class="muted">Mailer: ${esc(r.mailerName || '–')} · Source: ${esc(r.source || '–')}${r.shelfPrice != null ? ` · Shelf price ${fmt(r.shelfPrice)}` : ''}</p>` : ''}
    ${views.length > 1 ? `<p class="row" style="gap:6px">${views.map((v, i) => `<button class="btn sm" data-view="${i}">${v.t}</button>`).join('')}</p>` : ''}
    ${m && !su ? '<p class="muted">No scanner photo yet — it is added automatically when an #EDLP check for this chain &amp; SKU comes in during the mailer period.</p>' : ''}
    ${m && r.scanPrice != null ? `<p class="muted">Scanner price (EDLP check): ${fmt(r.scanPrice)}</p>` : ''}
    <div class="row">${f('date', 'Date', 'date')}${f('region', 'Region')}</div>
    <div class="row" style="margin-top:8px">${f('chain', 'Chain')}${f('sku', 'SKU')}</div>
    <div class="row" style="margin-top:8px"><label class="f">Promo type<select data-k="promoType"><option ${r.promoType === 'EDLP' ? 'selected' : ''}>EDLP</option><option ${r.promoType === 'Mailer' ? 'selected' : ''}>Mailer</option></select></label>${f('pafRef', 'PAF ref')}</div>
    <div class="row" style="margin-top:8px">${f('proposed', 'PAF price', 'number', '0.01')}${f('actual', 'Shelf price', 'number', '0.01')}</div>
    <div class="row" style="margin-top:8px">${f('from', 'Period from', 'date')}${f('to', 'Period to', 'date')}</div>
    <label class="f" style="margin-top:8px">Remark<textarea data-k="remark" rows="2">${esc(r.remark)}</textarea></label>
    <label style="display:block;margin-top:8px"><input type="checkbox" data-k="activated" ${r.activated ? 'checked' : ''}> Promo activated</label>
    ${fuBlock(r)}
    <div class="row" style="margin-top:14px"><button class="btn primary" id="m-save">Save</button>
      ${m ? up('m-file-m', mailPic(r).id || mailPic(r).file ? 'Replace mailer' : 'Attach mailer') + up('m-file-s', su ? 'Replace scanner photo' : 'Attach scanner photo') : up('m-file-s', su ? 'Replace photo' : 'Attach photo')}
      <button class="btn danger right" id="m-del">Delete</button></div>
    ${histBlock(r)}`;
  $('m').classList.add('on'); show(0);
  $('m-close').onclick = closeModal;
  $('m-side').querySelectorAll('[data-view]').forEach(b => b.onclick = () => show(+b.dataset.view));
  const attach = (el, slot) => { if (el) el.onchange = async e => { const f = e.target.files[0]; if (!f) return; const pid = await putPhoto(await compress(f));
    if (slot === 'mailer') { r.photoId = pid; r.mailerPhotoId = null; } else if (m) r.scanPhotoId = pid; else r.photoId = pid;
    await save(`Photo changed · ${r.chain} ${r.sku}`); openRow(r.id); render(); }; };
  attach($('m-file-m'), 'mailer'); attach($('m-file-s'), 'scan');
  $('m-save').onclick = async () => { $('m-side').querySelectorAll('[data-k]').forEach(el => { const k = el.dataset.k;
      r[k] = el.type === 'checkbox' ? el.checked : el.type === 'number' ? (el.value === '' ? null : +el.value) : el.value.trim() || (k === 'remark' ? '' : null); });
    r.week = isoWeek(r.date); readFu(r); await save(`Edited check · ${r.chain} ${r.region} ${r.sku}`); closeModal(); render(); toast('Saved'); };
  $('m-del').onclick = async () => { if (!confirm('Delete this price check?')) return; S.rows = S.rows.filter(x => x !== r); await save(`Deleted check · ${r.chain} ${r.region} ${r.sku} ${r.date}`); closeModal(); render(); toast('Deleted'); };
}
function closeModal() { $('m').classList.remove('on'); }
$('m').onclick = e => { if (e.target.id === 'm') closeModal(); };
document.addEventListener('keydown', e => { if (e.key !== 'Escape') return; if ($('crop').classList.contains('on')) return $('crop-cancel').click(); if ($('m').classList.contains('on')) return closeModal(); $('rep-close').click(); });

// ---------- PAF ----------
$('p-month').onchange = renderPaf;
function renderPaf() {
  const ms = uniq(S.ref.map(r => r.month)).sort().reverse();
  fillSelect($('p-month'), ms.map(m => ({ v: m, t: monthLabel(m) })), 'All months');
  if (!$('p-month').dataset.init && ms.length) { $('p-month').value = ms[0]; $('p-month').dataset.init = 1; }
  const m = $('p-month').value; const rows = S.ref.filter(r => !m || r.month === m);
  const cols = [['chainGroup', 'Chain / group', 'text', 190], ['skuCode', 'SKU code', 'text', 80], ['sku', 'SKU', 'text', 120], ['month', 'Month', 'month', 130], ['promoType', 'Promo type', 'sel', 90], ['uom', 'UOM', 'number', 60],
    ['discUnit', 'Disc/unit', 'number', 70], ['promoPrice', 'Promo RSP/unit', 'number', 85], ['from', 'Start', 'date', 135], ['to', 'End', 'date', 135], ['mechanic', 'Promotion type', 'text', 170], ['remark', 'Remark', 'text', 220]];
  $('p-table').innerHTML = `<thead><tr>${cols.map(c => `<th>${c[1]}</th>`).join('')}<th></th></tr></thead><tbody>` + rows.map(r => `<tr>${cols.map(([k, , t, w]) =>
    `<td>${t === 'sel' ? `<select data-id="${r.id}" data-k="${k}"><option ${r[k] === 'EDLP' ? 'selected' : ''}>EDLP</option><option ${r[k] === 'Mailer' ? 'selected' : ''}>Mailer</option></select>`
      : `<input data-id="${r.id}" data-k="${k}" type="${t}" ${t === 'number' ? 'step="0.01"' : ''} style="width:${w}px" value="${esc(r[k] ?? '')}" ${k === 'chainGroup' ? 'list="dl-group"' : ''}>`}</td>`).join('')}
    <td><button class="btn sm danger" data-pdel="${r.id}">✕</button></td></tr>`).join('') + '</tbody>' +
    `<datalist id="dl-group">${uniq([OTHER_GROUP, ...S.ref.map(r => r.chainGroup), ...S.settings.chains]).map(g => `<option value="${esc(g)}">`).join('')}</datalist>`;
}
// Give checks that have no PAF price one from a matching PAF line (same chain group, SKU, promo type).
// A line with start/end dates only matches checks whose period starts inside it; a line without dates matches by month.
function fillMissingPaf() {
  let n = 0;
  for (const r of S.rows) {
    if (r.proposed != null || !r.sku) continue;
    const g = chainGroup(r.chain), d = r.from || r.date;
    const hit = S.ref.find(p => p.chainGroup === g && p.sku === r.sku && p.promoType === r.promoType && p.promoPrice != null &&
      (p.from && p.to ? d >= p.from && d <= p.to : p.month === monthOf(d)));
    if (hit) { r.proposed = hit.promoPrice; n++; }
  }
  return n;
}
async function afterPafChange(msg) { const n = fillMissingPaf(); await save('PAF price list · ' + msg); toast(n ? `${msg} · PAF price filled for ${n} check(s)` : msg); }
$('p-table').addEventListener('change', async e => { const el = e.target; const r = S.ref.find(x => x.id === el.dataset.id); if (!r) return;
  r[el.dataset.k] = el.type === 'number' ? (el.value === '' ? null : +el.value) : el.value.trim(); await afterPafChange('PAF updated'); });
$('p-table').addEventListener('click', async e => { const b = e.target.closest('[data-pdel]'); if (!b || !confirm('Delete this PAF line?')) return; S.ref = S.ref.filter(r => r.id !== b.dataset.pdel); await save('PAF line deleted'); renderPaf(); });
$('p-add').onclick = async () => { const m = $('p-month').value || today().slice(0, 7); S.ref.push({ id: uid(), chainGroup: OTHER_GROUP, skuCode: '', sku: '', month: m, uom: null, discUnit: null, promoPrice: null, from: m + '-01', to: '', mechanic: '', remark: '', promoType: 'EDLP' }); await save('PAF line added'); renderPaf(); };
$('p-copy').onclick = async () => { const m = $('p-month').value; if (!m) return toast('Pick a month first');
  const [y, mo] = m.split('-').map(Number); const n = new Date(Date.UTC(y, mo, 1)).toISOString().slice(0, 7);
  if (S.ref.some(r => r.month === n) && !confirm(`${monthLabel(n)} already has PAF lines. Add copies anyway?`)) return;
  S.ref.push(...S.ref.filter(r => r.month === m).map(r => ({ ...r, id: uid(), month: n, from: n + '-01', to: '' })));
  await afterPafChange('Copied'); $('p-month').value = n; renderPaf(); toast(`Copied to ${monthLabel(n)} — update prices & dates`); };

// ---------- data / settings ----------
function exportXlsx(rows) {
  const t = rows.map(r => ({ 'Date': r.date, 'Week': r.week, 'Promo Activation': r.activated ? 'Yes' : 'No', 'Region': r.region, 'Chain': r.chain, 'SKU': r.sku, 'Promo Type': r.promoType,
    'PAF Ref': r.pafRef || '', 'Period from': r.from, 'Period to': r.to, 'Proposed Price (PAF)': r.proposed, 'Activated Price': r.actual, 'Price Diff': diff(r) == null ? null : +diff(r).toFixed(2),
    [`${S.settings.threshold}% threshold`]: r.proposed == null ? null : +(r.proposed * (1 + S.settings.threshold / 100)).toFixed(2), 'Status': status(r).t, 'Mailer name': r.mailerName || '', 'Shelf price': r.shelfPrice ?? null, 'Source': r.source || '',
    'Scanner photo': scanPic(r).id ? 'yes (in app)' : scanPic(r).file || '', 'Mailer photo': mailPic(r).id ? 'yes (in app)' : mailPic(r).file || '', 'Remark': r.remark || '', 'Follow-up status': r.fu?.status || (isIssue(r) ? 'Open' : ''), 'Follow-up owner': r.fu?.owner || '', 'Remark by Sales': r.fu?.sales || '', 'Remark by SD': r.fu?.sd || '', 'Entered by': r.createdBy || r.updatedBy || '' }));
  const p = S.ref.map(r => ({ 'Chain / Classtype': r.chainGroup, 'SKU Code': r.skuCode, 'SKU': r.sku, 'Month': r.month, 'UOM': r.uom, 'Discount Per Unit (SAR)': r.discUnit, 'Promotion RSP Per Unit (SAR)': r.promoPrice,
    'Flyer': r.flyer || '', 'Start': r.from, 'End': r.to, 'Promotion Type': r.mechanic, 'Remark': r.remark, 'Promo Type': r.promoType }));
  const wb = XLSX.utils.book_new(); XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(t), 'EDLP Tracking'); XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(p), 'Ref Promo');
  XLSX.writeFile(wb, `EDLP Tracking ${today()}.xlsx`);
}
$('x-import').onclick = () => $('x-import-file').click();
$('x-import-file').onchange = async e => { const f = e.target.files[0]; if (!f) return; toast('Reading workbook…');
  try {
    const wb = XLSX.read(await f.arrayBuffer(), { sheets: ['EDLP Tracking', 'Ref Promo'] });
    const xd = v => typeof v === 'number' ? new Date(Math.round((v - 25569) * 864e5)).toISOString().slice(0, 10) : (v ? String(v).slice(0, 10) : null);
    const num = v => v === '' || v == null || isNaN(+v) ? null : Math.round(+v * 100) / 100;
    const ws = wb.Sheets['EDLP Tracking']; if (!ws) throw new Error('Sheet "EDLP Tracking" not found');
    const tr = XLSX.utils.sheet_to_json(ws, { defval: '' }).filter(r => r['Chain']).map(r => { const date = xd(r['Date']);
      return { id: uid(), date, week: +r['Week'] || isoWeek(date), activated: String(r['Promo Activation']).toLowerCase() === 'yes', region: String(r['Region']).trim(), chain: String(r['Chain']).trim(), sku: String(r['SKU']).trim(),
        promoType: String(r['Promo Type']).trim(), pafRef: r['PAF Ref'] || null, from: xd(r['Period from']), to: xd(r['Period to']), proposed: num(r['Proposed Price (PAF)']), actual: num(r['Activated Price']), photoId: null, remark: '' }; });
    const rs = wb.Sheets['Ref Promo']; let rf = [];
    if (rs) rf = XLSX.utils.sheet_to_json(rs, { header: 1, defval: '' }).slice(1).filter(r => r[3]).map(r => ({ id: uid(), chainGroup: String(r[1]).trim(), skuCode: String(r[2]), sku: String(r[3]).trim(),
      month: (xd(r[4]) || '').slice(0, 7), uom: num(r[5]), discUnit: num(r[6]), promoPrice: num(r[8]), flyer: r[9], from: xd(r[10]), to: xd(r[11]), mechanic: r[12], remark: r[15], promoType: String(r[16]).trim() }));
    if ($('x-replace').checked) { if (!confirm(`Replace ALL ${S.rows.length} checks in the site with the ${tr.length} from this file?`)) return; S.rows = tr; if (rf.length) S.ref = rf; } else { S.rows.push(...tr); S.ref.push(...rf); }
    S.settings.chains = uniq([...S.settings.chains, ...tr.map(r => r.chain)]); S.settings.regions = uniq([...S.settings.regions, ...tr.map(r => r.region)]);
    fillMissingPaf(); linkScans(); await save(`Masterfile import · ${f.name}`); toast(`Imported ${tr.length} checks, ${rf.length} PAF lines`); render();
  } catch (err) { alert('Import failed: ' + err.message); }
  e.target.value = ''; };

// ---------- server sync ----------
// Everything is saved on the site's server. save() sends only the checks / PAF lines / SKUs that changed since the
// last save (compared with a snapshot), so two people working at the same time do not overwrite each other.
let ME = localStorage.getItem('edlpUser') || '';
let VER = 0, saving = Promise.resolve(), pendingRender = false;
const SNAP = { rows: new Map(), ref: new Map(), skus: new Map(), settings: '' };
function snapAll() { for (const k of ['rows', 'ref', 'skus']) SNAP[k] = new Map(S[k].map(d => [d.id, JSON.stringify(d)])); SNAP.settings = JSON.stringify(S.settings); }
function setSync(t, err) { const el = $('sync-state'); if (!el) return; el.textContent = t; el.classList.toggle('err', !!err); }
async function api(url, opt) { const r = await fetch(url, opt); if (!r.ok) throw new Error((await r.text()).slice(0, 300) || r.statusText); return r.json(); }
function save(note = '') {
  if (RO) return Promise.resolve();
  saving = saving.catch(() => {}).then(() => doSave(note));
  return saving;
}
async function doSave(note) {
  const body = { user: ME, note, settings: null }; let any = false;
  for (const k of ['rows', 'ref', 'skus']) {
    const cur = new Map(S[k].map(d => [d.id, d])), put = [], del = [];
    for (const [id, d] of cur) if (SNAP[k].get(id) !== JSON.stringify(d)) put.push(d);
    for (const id of SNAP[k].keys()) if (!cur.has(id)) del.push(id);
    body[k] = { put, delete: del }; if (put.length || del.length) any = true;
  }
  const sj = JSON.stringify(S.settings); if (sj !== SNAP.settings) { body.settings = S.settings; any = true; }
  if (!any) return;
  setSync('Saving…');
  try {
    const r = await api('/api/sync', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
    for (const k of ['rows', 'ref', 'skus']) {
      for (const d of body[k].put) { d.updatedAt = r.at; d.updatedBy = ME; if (!d.createdAt) { d.createdAt = r.at; d.createdBy = d.createdBy || ME; } SNAP[k].set(d.id, JSON.stringify(d)); }
      for (const id of body[k].delete) SNAP[k].delete(id);
    }
    SNAP.settings = sj;
    const missed = r.version > VER + 1; VER = r.version;
    setSync('Saved ' + new Date().toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' }));
    if (missed) setTimeout(() => refresh(true), 50);   // someone else saved in between: fetch their changes too
  } catch (err) {
    setSync('NOT SAVED – server offline?', true);
    alert('Could not save to the server: ' + err.message + '\n\nIs the EDLP Tracker window (run.bat) still open? Your change stays on this page; it is sent again with the next save.');
    throw err;
  }
}
async function putPhoto(blob) {
  const fd = new FormData(); fd.append('file', blob, 'photo.jpg'); fd.append('user', ME);
  return (await api('/api/photos', { method: 'POST', body: fd })).id;
}
async function loadState() {
  const d = await api('/api/state');
  S.rows = d.rows; S.ref = d.ref; S.skus = d.skus || []; S.settings = Object.assign({ threshold: 5, chains: [], regions: [], coverage: {}, owners: [], dueDays: 7 }, d.settings);
  VER = d.version; snapAll();
}
const busy = () => { const a = document.activeElement; return (a && /^(INPUT|TEXTAREA|SELECT)$/.test(a.tagName) && a.closest('main')) || ['m', 'crop', 'who'].some(id => $(id).classList.contains('on')) || $('rep').classList.contains('on'); };
async function refresh(quiet) {
  try { await saving; } catch {}
  await loadState();
  if (busy()) pendingRender = true; else render();
  if (!quiet) setSync('Updated ' + new Date().toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' }));
}
async function poll() {
  if (RO || document.hidden) return;
  try {
    const v = await api('/api/version');
    if (v.version > VER) { await refresh(); if (v.last && v.last.user && v.last.user !== ME) toast(`Updated by ${v.last.user}: ${v.last.action}`); }
    else if (pendingRender && !busy()) { pendingRender = false; render(); }
    if ($('sync-state').classList.contains('err')) setSync('Back online');
  } catch { setSync('Server offline – start run.bat', true); }
}
document.addEventListener('visibilitychange', () => { if (!document.hidden) poll(); });

// ---------- user name & theme ----------
function showWho() { $('who-name').value = ME; $('who').classList.add('on'); setTimeout(() => $('who-name').focus(), 50); }
$('who-ok').onclick = () => { const n = $('who-name').value.trim(); if (!n) return $('who-name').focus(); ME = n; localStorage.setItem('edlpUser', n); $('who').classList.remove('on'); drawMe(); if (pendingRender) { pendingRender = false; render(); } };
$('who-name').onkeydown = e => { if (e.key === 'Enter') $('who-ok').click(); };
function drawMe() { const ini = (ME || '?').split(/\s+/).filter(Boolean).slice(0, 2).map(w => w[0].toUpperCase()).join('') || '?';
  $('me-btn').innerHTML = `<span class="av">${esc(ini)}</span><span class="nm">${esc(ME || 'Your name')}</span>`; }
$('me-btn').onclick = showWho;
function applyTheme() { const t = localStorage.getItem('edlpTheme') || ''; if (t) document.documentElement.dataset.theme = t; else delete document.documentElement.dataset.theme; }
$('theme-btn').onclick = () => { const dark = matchMedia('(prefers-color-scheme: dark)').matches, cur = localStorage.getItem('edlpTheme') || (dark ? 'dark' : 'light');
  localStorage.setItem('edlpTheme', cur === 'dark' ? 'light' : 'dark'); applyTheme(); };
document.addEventListener('click', e => { const g = e.target.closest('[data-go]'); if (g) { e.preventDefault(); go(g.dataset.go); } });

// ---------- shared helpers ----------
const skuList = () => uniq([...S.skus.filter(x => x.active !== false).map(x => x.sku), ...S.ref.map(r => r.sku), ...S.rows.map(r => r.sku)]);
const FU_DONE = ['Resolved', 'Not needed'];
const isIssue = r => ['bad', 'none'].includes(status(r).k);
const fuStatus = r => r.fu?.status || 'Open';
const fuOpen = r => (isIssue(r) || r.fu) && !FU_DONE.includes(fuStatus(r));
const dueOf = r => r.fu?.due || addDays(r.date, +S.settings.dueDays || 7);
const sameReg = (a, b) => a === b || isNat(a) || isNat(b);
// a newer check of the same chain, SKU and type (and region) that is on price: the issue was fixed
function laterFix(r) { return S.rows.filter(x => x !== r && x.chain === r.chain && x.sku === r.sku && x.promoType === r.promoType && x.date > r.date && sameReg(x.region, r.region) && ['ok', 'info'].includes(status(x).k))
  .sort((a, b) => a.date.localeCompare(b.date))[0] || null; }
const daysAgo = ds => Math.round((Date.parse(today()) - Date.parse(ds)) / 864e5);
async function xlsxReport(rows, desc, photos = true) {
  if (!rows.length) return toast('No rows for the report — change the filters');
  toast('Building the Excel report…');
  try {
    const r = await fetch('/api/report.xlsx', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ ids: rows.map(r => r.id), desc, photos }) });
    if (!r.ok) throw new Error(await r.text());
    const a = document.createElement('a'); a.href = URL.createObjectURL(await r.blob()); a.download = `EDLP Tracking Report ${today()}.xlsx`; a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 60e3); toast(`Excel report saved to Downloads · ${rows.length} checks`);
  } catch (err) { alert('Excel report failed: ' + err.message); }
}
$('d-xlsx').onclick = () => xlsxReport(dashRows(), filterDesc(['d-month', 'd-week', 'd-type', 'd-region']));
$('l-xlsx').onclick = () => xlsxReport(logRows(), filterDesc(LF));
$('d-go-fu').onclick = e => { e.preventDefault(); go('fu'); };

// ---------- dashboard extras ----------
function dashExtra(rows) {
  const open = rows.filter(fuOpen), over = open.filter(r => dueOf(r) < today()).length;
  const cov = coverage(weekMonday(today()), 'EDLP');
  $('d-kpis').insertAdjacentHTML('beforeend',
    `<div class="kpi click" data-go="fu"><div class="l">Open follow-ups</div><div class="v ${open.length ? 'bad' : 'ok'}">${open.length}</div><div class="s">${over} overdue · in this period</div></div>` +
    `<div class="kpi click" data-go="cover"><div class="l">Coverage this week</div><div class="v">${cov.exp ? Math.round(cov.done / cov.exp * 100) + '%' : '–'}</div><div class="s">${cov.done} of ${cov.exp} EDLP checks done</div></div>`);
  // by region
  const regs = uniq(rows.map(r => r.region)).sort((a, b) => (isNat(b) - isNat(a)) || a.localeCompare(b));
  $('d-region-tbl').innerHTML = `<thead><tr><th>Region</th><th class="n">Checks</th><th class="n">Priced</th><th class="n">Above</th><th>On-price rate</th></tr></thead><tbody>` +
    regs.map(g => { const rr = rows.filter(r => r.region === g), pr = rr.filter(r => r.actual != null), ok = pr.filter(r => ['ok', 'info'].includes(status(r).k)).length, bad = rr.filter(r => status(r).k === 'bad').length, p = pr.length ? ok / pr.length : 0;
      return `<tr><td>${esc(g)}</td><td class="n">${rr.length}</td><td class="n">${pr.length}</td><td class="n" style="color:${bad ? 'var(--bad)' : 'inherit'}">${bad}</td><td><div class="row" style="gap:8px;align-items:center;flex-wrap:nowrap"><div class="bar grow"><i style="width:${p * 100}%"></i></div><b style="width:38px;text-align:right">${pr.length ? Math.round(p * 100) + '%' : '–'}</b></div></td></tr>`; }).join('') + '</tbody>';
  // average gap by SKU: diverging bars around 0
  const skus = uniq(rows.map(r => r.sku)).map(s => { const g = rows.filter(r => r.sku === s && diff(r) != null).map(diffPct); return { s, n: g.length, v: g.length ? g.reduce((a, b) => a + b, 0) / g.length : null }; })
    .filter(x => x.v != null).sort((a, b) => b.v - a.v);
  const max = Math.max(5, ...skus.map(x => Math.abs(x.v)));
  $('d-skugap').innerHTML = skus.length ? skus.map(x => `<div class="row" style="gap:8px;align-items:center;flex-wrap:nowrap;margin:5px 0" title="${x.n} priced checks">
      <span style="width:110px;font-size:13px">${esc(x.s)}</span>
      <div style="flex:1;display:flex;height:14px;background:var(--soft);border-radius:4px;position:relative">
        <i style="position:absolute;left:50%;top:-2px;bottom:-2px;border-left:1px solid var(--muted)"></i>
        <i style="position:absolute;height:100%;border-radius:3px;${x.v >= 0 ? `left:50%;width:${x.v / max * 50}%;background:var(--bad)` : `right:50%;width:${-x.v / max * 50}%;background:var(--info)`}"></i></div>
      <b style="width:60px;text-align:right;font-size:13px;color:${x.v > S.settings.threshold ? 'var(--bad)' : 'inherit'}">${x.v > 0 ? '+' : ''}${x.v.toFixed(1)}%</b></div>`).join('') +
    `<p class="hint">Right of the line = shelf price above PAF; left = deeper than PAF. Threshold: +${S.settings.threshold}%.</p>` : '<p class="muted">No priced checks with a PAF price in this period.</p>';
}

// ---------- coverage ----------
function weekMonday(ds) { const d = new Date(ds + 'T00:00:00Z'), day = d.getUTCDay() || 7; d.setUTCDate(d.getUTCDate() - day + 1); return d.toISOString().slice(0, 10); }
const weekLabel = mon => `W${isoWeek(mon)} · ${fmtD(mon)} – ${fmtD(addDays(mon, 6))}`;
const chainRegions = c => { const r = (S.settings.coverage || {})[c] || []; return r.length ? r : ['All Region']; };
// PAF lines a chain must show in the week starting mon. A month with no PAF lines yet carries the latest month's EDLP lines over.
function expectedLines(chain, mon, type) {
  const sun = addDays(mon, 6), g = chainGroup(chain), out = [];
  for (const t of type ? [type] : ['EDLP', 'Mailer']) {
    const pool = S.ref.filter(r => r.chainGroup === g && r.promoType === t && r.sku);
    for (const m of uniq([monthOf(mon), monthOf(sun)])) {
      let lines = pool.filter(r => r.month === m);
      if (lines.length) lines = lines.filter(p => !(p.from && p.to) || (p.from <= sun && p.to >= mon));
      else if (t === 'EDLP') { const prev = uniq(pool.map(r => r.month)).sort().filter(x => x < m).pop(); lines = pool.filter(r => r.month === prev); }
      lines.forEach(p => { if (!out.some(o => o.sku === p.sku && o.type === t)) out.push({ sku: p.sku, type: t, paf: p.promoPrice }); });
    }
  }
  return out;
}
function coverage(mon, type, onlyChain) {
  const sun = addDays(mon, 6), wk = S.rows.filter(r => r.date >= mon && r.date <= sun);
  const cells = {}, miss = []; let exp = 0, done = 0;
  for (const c of S.settings.chains) { if (onlyChain && c !== onlyChain) continue;
    const lines = expectedLines(c, mon, type); if (!lines.length) continue;
    for (const reg of chainRegions(c)) {
      const cell = cells[c + '|' + reg] = { exp: lines.length, done: 0, miss: [] };
      for (const l of lines) {
        const hit = wk.some(r => r.chain === c && r.promoType === l.type && skuKey(r.sku) === skuKey(l.sku) && sameReg(r.region, reg));
        exp++; if (hit) { done++; cell.done++; } else {
          const last = S.rows.filter(r => r.chain === c && skuKey(r.sku) === skuKey(l.sku) && r.promoType === l.type && sameReg(r.region, reg) && r.date < mon).sort((a, b) => b.date.localeCompare(a.date))[0];
          const m = { chain: c, region: reg, ...l, last: last?.date || null }; cell.miss.push(m); miss.push(m); }
      }
    }
  }
  return { cells, miss, exp, done };
}
['cv-week', 'cv-type', 'cv-chain'].forEach(id => $(id).onchange = () => { CV.pick = null; renderCover(); });
const CV = { pick: null };
function renderCover() {
  const cur = weekMonday(today()), weeks = uniq([cur, ...S.rows.map(r => weekMonday(r.date))]).sort().reverse().slice(0, 30);
  fillSelect($('cv-week'), weeks.map(w => ({ v: w, t: weekLabel(w) + (w === cur ? ' (this week)' : '') })));
  if (!$('cv-week').value) $('cv-week').value = cur;
  fillSelect($('cv-chain'), S.settings.chains, 'All chains');
  const mon = $('cv-week').value, type = $('cv-type').value, ch = $('cv-chain').value;
  const cv = coverage(mon, type, ch);
  const chains = S.settings.chains.filter(c => (!ch || c === ch) && Object.keys(cv.cells).some(k => k.startsWith(c + '|')));
  const regs = uniq(Object.keys(cv.cells).map(k => k.split('|')[1])).sort((a, b) => (isNat(b) - isNat(a)) || a.localeCompare(b));
  const full = Object.values(cv.cells).filter(x => x.done >= x.exp).length, none = Object.values(cv.cells).filter(x => !x.done).length;
  $('cv-kpis').innerHTML = [['Checks expected', cv.exp, `${chains.length} chains · ${regs.length} regions`], ['Done', cv.done, cv.exp ? Math.round(cv.done / cv.exp * 100) + '% coverage' : ''],
    ['Missing', cv.miss.length, 'SKU × chain × region'], ['Chain-regions complete', `${full} / ${Object.keys(cv.cells).length}`, `${none} with no check at all`]]
    .map(([l, v, s], i) => `<div class="kpi"><div class="l">${l}</div><div class="v ${i === 2 && v ? 'bad' : ''}">${v}</div><div class="s">${s}</div></div>`).join('');
  $('cv-matrix').innerHTML = chains.length ? `<thead><tr><th>Chain</th>${regs.map(g => `<th>${esc(g)}</th>`).join('')}<th>Total</th></tr></thead><tbody>` + chains.map(c => {
    let te = 0, td = 0;
    const tds = regs.map(g => { const x = cv.cells[c + '|' + g]; if (!x) return '<td class="na">·</td>'; te += x.exp; td += x.done;
      const k = x.done >= x.exp ? 'ok' : x.done ? 'warn' : 'bad', on = CV.pick === c + '|' + g;
      return `<td class="c s-${k}" data-cv="${esc(c + '|' + g)}" style="${on ? 'outline:2px solid var(--accent);outline-offset:-2px' : ''}" title="${x.miss.map(m => m.sku).join(', ') || 'all done'}">${x.done} / ${x.exp}</td>`; }).join('');
    return `<tr><td><b>${esc(c)}</b></td>${tds}<td class="n"><b>${te ? Math.round(td / te * 100) : 0}%</b></td></tr>`; }).join('') + '</tbody>'
    : '<tbody><tr><td class="muted">No PAF lines for this week — add them in the PAF price list.</td></tr></tbody>';
  $('cv-matrix').onclick = e => { const td = e.target.closest('[data-cv]'); if (!td) return; CV.pick = CV.pick === td.dataset.cv ? null : td.dataset.cv; renderCover(); };
  const miss = cv.miss.filter(m => !CV.pick || m.chain + '|' + m.region === CV.pick);
  $('cv-miss-h').innerHTML = `Not checked yet <small>${weekLabel(mon)}${CV.pick ? ' · ' + esc(CV.pick.replace('|', ' · ')) + ' <a href="#" id="cv-all">show all</a>' : ''} · ${miss.length} missing</small>`;
  if ($('cv-all')) $('cv-all').onclick = e => { e.preventDefault(); CV.pick = null; renderCover(); };
  $('cv-miss').innerHTML = miss.length ? `<thead><tr><th>Chain</th><th>Region</th><th>SKU</th><th>Type</th><th class="n">PAF price</th><th>Last checked</th></tr></thead><tbody>` +
    miss.map(m => `<tr><td>${esc(m.chain)}</td><td>${esc(m.region)}</td><td>${esc(m.sku)}</td><td>${m.type}</td><td class="n">${fmt(m.paf)}</td><td>${m.last ? `${fmtD(m.last)} <span class="muted">(${daysAgo(m.last)} days ago)</span>` : '<span class="chip s-bad">never</span>'}</td></tr>`).join('') + '</tbody>'
    : '<tbody><tr><td class="muted">Everything expected this week has been checked. 🎉</td></tr></tbody>';
  $('cv-copy').onclick = async () => {
    if (!miss.length) return toast('Nothing missing');
    const by = {}; miss.forEach(m => { const k = `${m.chain} ${isNat(m.region) ? '' : m.region}`.trim(); (by[k] = by[k] || []).push(m.sku + (m.type === 'Mailer' ? ' (mailer)' : '')); });
    const txt = `*EDLP checks still needed – ${weekLabel(mon)}*\n` + Object.entries(by).map(([k, v]) => `• ${k}: ${uniq(v).join(', ')}`).join('\n') + `\n\nPlease post the scanner photo with: #EDLP <chain> <region> and one line per SKU, e.g. ACC 30+5 = 24.99`;
    try { await navigator.clipboard.writeText(txt); toast('Copied — paste it in the WhatsApp group'); } catch { prompt('Copy this text', txt); } };
}

// ---------- follow-up ----------
msInit('f-month', 'All months', 'months', () => renderFu());
['f-chain', 'f-issue', 'f-status', 'f-owner'].forEach(id => $(id).onchange = () => renderFu());
function fuRows() {
  const ms = msVals('f-month'), c = $('f-chain').value, is = $('f-issue').value, st = $('f-status').value, ow = $('f-owner').value;
  return S.rows.filter(r => (isIssue(r) || r.fu) && inSet(ms, monthOf(r.date)) && (!c || r.chain === c) && (!is || status(r).k === is)
    && (!st || (st === 'open' ? !FU_DONE.includes(fuStatus(r)) : fuStatus(r) === st)) && (!ow || (ow === '-' ? !r.fu?.owner : r.fu?.owner === ow)))
    .sort((a, b) => FU_DONE.includes(fuStatus(a)) - FU_DONE.includes(fuStatus(b)) || dueOf(a).localeCompare(dueOf(b)) || (diffPct(b) ?? -1) - (diffPct(a) ?? -1));
}
function renderFu() {
  const all = uniq(S.rows.filter(r => isIssue(r) || r.fu).map(r => monthOf(r.date))).sort().reverse();
  msSet('f-month', all.map(m => ({ v: m, t: monthLabel(m) })));
  if (!$('f-month').dataset.init && all.length) { msPick('f-month', [all[0]]); $('f-month').dataset.init = 1; }
  fillSelect($('f-chain'), uniq(S.rows.filter(r => isIssue(r) || r.fu).map(r => r.chain)).sort(), 'All chains');
  const owners = uniq([...(S.settings.owners || []), ...S.rows.map(r => r.fu?.owner)]);
  fillSelect($('f-owner'), [...owners, { v: '-', t: '(no owner)' }], 'Anyone');
  const rows = fuRows(), td = today(), shown = rows.slice(0, 400);
  const open = rows.filter(r => !FU_DONE.includes(fuStatus(r))), fixed = open.filter(laterFix);
  $('f-kpis').innerHTML = [['Open', open.filter(r => fuStatus(r) === 'Open').length, 'not started', 'bad'], ['In progress', open.filter(r => fuStatus(r) === 'In progress').length, 'with the chain', 'warn'],
    ['Overdue', open.filter(r => dueOf(r) < td).length, `due date passed`, 'bad'], ['Fixed by a later check', fixed.length, fixed.length ? '<a href="#" id="f-autofix">mark them resolved</a>' : 'nothing to close', 'ok'],
    ['Resolved', rows.filter(r => fuStatus(r) === 'Resolved').length, 'in this list', '']]
    .map(([l, v, s, k]) => `<div class="kpi"><div class="l">${l}</div><div class="v ${v ? k : ''}">${v}</div><div class="s">${s}</div></div>`).join('');
  if ($('f-autofix')) $('f-autofix').onclick = async e => { e.preventDefault(); if (!confirm(`Mark ${fixed.length} follow-up(s) as resolved? Each has a newer check of the same chain & SKU that is on price.`)) return;
    fixed.forEach(r => { const x = laterFix(r); r.fu = { ...(r.fu || {}), status: 'Resolved', closedAt: today(), sd: (r.fu?.sd ? r.fu.sd + ' · ' : '') + `On price again on ${fmtD(x.date)} (${fmt(x.actual)})` }; });
    await save(`Follow-up · ${fixed.length} resolved by later check`); renderFu(); };
  $('f-count').innerHTML = `${rows.length} issue(s) <small>${rows.length > 400 ? 'showing first 400 — narrow the filters' : ''}</small>`;
  const ownersDl = `<datalist id="dl-owner">${owners.map(o => `<option value="${esc(o)}">`).join('')}</datalist>`;
  $('f-table').innerHTML = ownersDl + `<thead><tr><th>Photo</th><th>Date</th><th>Chain · region</th><th>SKU</th><th class="n">PAF</th><th class="n">Shelf</th><th>Issue</th><th>Status</th><th>Owner</th><th>Due</th><th>Remark by Sales</th><th>Remark by SD</th><th></th></tr></thead><tbody>` +
    shown.map(r => { const f = r.fu || {}, s = fuStatus(r), due = dueOf(r), od = !FU_DONE.includes(s) && due < td, lf = !FU_DONE.includes(s) && laterFix(r), p = diffPct(r);
      return `<tr class="${od ? 'overdue' : ''}" data-fid="${r.id}"><td>${thumb(r)}</td><td>${fmtD(r.date)}<div class="hint">W${r.week} · ${r.promoType}</div></td><td><b>${esc(r.chain)}</b><div class="hint">${esc(r.region)}</div></td><td>${esc(r.sku)}</td>
      <td class="n">${fmt(r.proposed)}</td><td class="n">${fmt(r.actual)}${p != null ? `<div class="hint" style="color:${p > 0 ? 'var(--bad)' : 'inherit'}">${p > 0 ? '+' : ''}${p.toFixed(1)}%</div>` : ''}</td>
      <td>${chip(status(r))}${lf ? `<div class="hint" style="color:var(--ok)">on price again ${fmtD(lf.date)} ✓</div>` : ''}</td>
      <td><select data-fk="status">${['Open', 'In progress', 'Resolved', 'Not needed'].map(o => `<option ${o === s ? 'selected' : ''}>${o}</option>`).join('')}</select></td>
      <td><input data-fk="owner" list="dl-owner" value="${esc(f.owner || '')}" style="width:110px" placeholder="who"></td>
      <td><input type="date" data-fk="due" value="${due}" style="${od ? 'color:var(--bad);font-weight:600' : ''}"></td>
      <td><textarea data-fk="sales" placeholder="chain / KAM reply">${esc(f.sales || '')}</textarea></td>
      <td><textarea data-fk="sd" placeholder="SD note">${esc(f.sd || '')}</textarea></td>
      <td><button class="btn sm" data-open="${r.id}">Open</button>${f.by ? `<div class="hint">${esc(f.by)}</div>` : ''}</td></tr>`; }).join('') + '</tbody>';
  hydrateThumbs($('f-table'));
}
$('f-table').addEventListener('change', async e => { const el = e.target, k = el.dataset.fk; if (!k) return;
  const r = S.rows.find(x => x.id === el.closest('tr').dataset.fid); if (!r) return;
  r.fu = { ...(r.fu || { status: 'Open' }), [k]: el.value.trim(), by: ME, at: today() };
  if (k === 'status') r.fu.closedAt = FU_DONE.includes(el.value) ? today() : null;
  await save(`Follow-up · ${r.chain} ${r.region} ${r.sku} · ${k === 'status' ? el.value : k}`);
  if (k === 'status') renderFu(); else badges(); });
$('f-xlsx').onclick = () => xlsxReport(fuRows(), 'Follow-up · ' + filterDesc(['f-month', 'f-chain', 'f-issue', 'f-status', 'f-owner']));
// follow-up block in the detail window
function fuBlock(r) {
  if (!isIssue(r) && !r.fu) return '';
  const f = r.fu || {}, s = fuStatus(r);
  return `<fieldset style="border:1px solid var(--line);border-radius:8px;margin-top:12px;padding:8px 10px"><legend class="muted" style="font-size:12px;padding:0 4px">Follow-up</legend>
    <div class="row"><label class="f">Status<select data-fu="status">${['Open', 'In progress', 'Resolved', 'Not needed'].map(o => `<option ${o === s ? 'selected' : ''}>${o}</option>`).join('')}</select></label>
    <label class="f">Owner<input data-fu="owner" value="${esc(f.owner || '')}" list="dl-owner2"></label><label class="f">Due<input type="date" data-fu="due" value="${dueOf(r)}"></label></div>
    <datalist id="dl-owner2">${(S.settings.owners || []).map(o => `<option value="${esc(o)}">`).join('')}</datalist>
    <label class="f" style="margin-top:6px">Remark by Sales<textarea data-fu="sales" rows="2">${esc(f.sales || '')}</textarea></label>
    <label class="f" style="margin-top:6px">Remark by SD<textarea data-fu="sd" rows="2">${esc(f.sd || '')}</textarea></label></fieldset>`;
}
function readFu(r) {
  const els = $('m-side').querySelectorAll('[data-fu]'); if (!els.length) return;
  const n = {}; els.forEach(el => n[el.dataset.fu] = el.value.trim());
  const old = r.fu || {}, changed = Object.keys(n).some(k => (old[k] || (k === 'status' ? 'Open' : k === 'due' ? dueOf(r) : '')) !== n[k]);
  if (!changed) return;
  r.fu = { ...old, ...n, by: ME, at: today(), closedAt: FU_DONE.includes(n.status) ? (old.closedAt || today()) : null };
}
// price history of the same chain & SKU (same region, or national) in the detail window
function histBlock(r) {
  const h = S.rows.filter(x => x.chain === r.chain && x.sku === r.sku && x.actual != null && sameReg(x.region, r.region)).sort((a, b) => a.date.localeCompare(b.date)).slice(-16);
  const who = `<p class="hist">Entered by <b>${esc(r.createdBy || '–')}</b>${r.createdAt ? ' · ' + fmtD(r.createdAt.slice(0, 10)) : ''}${r.updatedBy && r.updatedAt && r.updatedAt !== r.createdAt ? ` · last change ${esc(r.updatedBy)} ${fmtD(r.updatedAt.slice(0, 10))}` : ''}</p>`;
  if (h.length < 2) return who;
  const W = 300, H = 110, p = 22, vals = h.flatMap(x => [x.actual, x.proposed]).filter(v => v != null), lo = Math.min(...vals) * 0.97, hi = Math.max(...vals) * 1.03;
  const X = i => p + i * (W - 2 * p) / (h.length - 1), Y = v => H - p - (v - lo) / (hi - lo || 1) * (H - 2 * p);
  const line = k => h.map((x, i) => x[k] == null ? '' : `${X(i)},${Y(x[k])}`).filter(Boolean).join(' ');
  return `<div style="margin-top:10px"><div class="muted" style="font-size:12px">Price history · ${esc(r.chain)} ${esc(r.sku)} <span style="color:var(--accent)">● shelf</span> <span>┅ PAF</span></div>
    <svg class="spark" viewBox="0 0 ${W} ${H}"><polyline points="${line('proposed')}" fill="none" stroke="var(--muted)" stroke-dasharray="4 3"/><polyline points="${line('actual')}" fill="none" stroke="var(--accent)" stroke-width="2"/>
    ${h.map((x, i) => `<circle cx="${X(i)}" cy="${Y(x.actual)}" r="${x === r ? 5 : 3}" fill="${{ ok: 'var(--ok)', info: 'var(--info)', bad: 'var(--bad)' }[status(x).k] || 'var(--muted)'}"><title>${fmtD(x.date)} · ${x.promoType} · ${fmt(x.actual)} (PAF ${fmt(x.proposed)})</title></circle>`).join('')}
    <text x="${p}" y="${H - 4}">${fmtD(h[0].date)}</text><text x="${W - p}" y="${H - 4}" text-anchor="end">${fmtD(h[h.length - 1].date)}</text></svg></div>` + who;
}

// ---------- mailer calendar ----------
let calM = today().slice(0, 7);
$('cal-prev').onclick = () => { calM = shiftMonth(calM, -1); renderCal(); };
$('cal-next').onclick = () => { calM = shiftMonth(calM, 1); renderCal(); };
$('cal-today').onclick = () => { calM = today().slice(0, 7); renderCal(); };
$('cal-show').onchange = () => renderCal();
function shiftMonth(m, n) { const [y, mo] = m.split('-').map(Number); return new Date(Date.UTC(y, mo - 1 + n, 1)).toISOString().slice(0, 7); }
function calEvents(a, b) {
  const show = $('cal-show').value, ev = [], seen = {};
  S.rows.filter(r => isM(r) && (r.from || r.date) <= b && (r.to || r.from || r.date) >= a).forEach(r => { const k = [r.chain, r.from || r.date, r.to || r.from || r.date].join('|'); (seen[k] = seen[k] || []).push(r); });
  if (show !== 'plan') for (const [k, rs] of Object.entries(seen)) { const [chain, from, to] = k.split('|'), ex = rs.filter(r => r.activated).length;
    ev.push({ chain, from, to, k: ex === rs.length ? 'ok' : ex ? 'info' : 'bad', t: `${chain} · ${ex}/${rs.length} SKU${rs.length > 1 ? 's' : ''}`, tip: `${uniq(rs.map(r => r.mailerName)).join(', ') || 'Mailer'} · ${uniq(rs.map(r => r.region)).join(', ')}\n` + rs.map(r => `${r.sku}: ${r.actual == null ? 'not in mailer' : fmt(r.actual)}`).join('\n'), go: { chain, m: monthOf(from) } }); }
  if (show !== 'seen') {
    const plan = {}; S.ref.filter(p => p.promoType === 'Mailer' && p.from && p.to && p.from <= b && p.to >= a).forEach(p => { const k = [p.chainGroup, p.from, p.to].join('|'); (plan[k] = plan[k] || []).push(p); });
    for (const [k, ps] of Object.entries(plan)) { const [g, from, to] = k.split('|');
      const chains = g === OTHER_GROUP ? S.settings.chains.filter(c => chainGroup(c) === OTHER_GROUP) : [g];
      const found = chains.filter(c => Object.keys(seen).some(sk => { const [sc, sf, st] = sk.split('|'); return sc === c && sf <= to && st >= from; }));
      if (found.length >= chains.length) continue;
      ev.push({ chain: g, from, to, k: 'warn', t: `Plan · ${g === OTHER_GROUP ? 'All MT' : g} · ${ps.length} SKU${ps.length > 1 ? 's' : ''}`, tip: `PAF mailer plan ${fmtD(from)} – ${fmtD(to)}\nNo mailer found yet for: ${chains.filter(c => !found.includes(c)).join(', ')}\n` + ps.map(p => `${p.sku}: ${fmt(p.promoPrice)}`).join('\n'), paf: monthOf(from) }); }
  }
  return ev.sort((x, y) => x.from.localeCompare(y.from) || x.chain.localeCompare(y.chain));
}
function renderCal() {
  const first = calM + '-01', last = addDays(shiftMonth(calM, 1) + '-01', -1), start = weekMonday(first), td = today();
  $('cal-title').textContent = monthLabel(calM);
  const weeks = []; for (let w = start; w <= last; w = addDays(w, 7)) weeks.push(w);
  const ev = calEvents(start, addDays(weeks[weeks.length - 1], 6));
  $('cal-grid').innerHTML = `<div class="calhead">${['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'].map(d => `<div class="dh">${d}</div>`).join('')}</div>` + weeks.map(w => {
    const sun = addDays(w, 6);
    const days = [0, 1, 2, 3, 4, 5, 6].map(i => { const d = addDays(w, i); return `<div class="day ${monthOf(d) !== calM ? 'out' : ''} ${d === td ? 'today' : ''}" style="grid-column:${i + 1}"><b>${+d.slice(8)}</b>${i === 0 ? ` <span class="hint">W${isoWeek(d)}</span>` : ''}</div>`; }).join('');
    const bars = ev.filter(e => e.from <= sun && e.to >= w).map(e => { const a = e.from < w ? 0 : (Date.parse(e.from) - Date.parse(w)) / 864e5, b = e.to > sun ? 6 : (Date.parse(e.to) - Date.parse(w)) / 864e5;
      return `<div class="ev s-${e.k}" style="grid-column:${a + 1}/${b + 2}" title="${esc(e.tip)}" data-ev="${esc(JSON.stringify(e.go || { paf: e.paf }))}">${e.from < w ? '‹ ' : ''}${esc(e.t)}${e.to > sun ? ' ›' : ''}</div>`; }).join('');
    return `<div class="calrow">${days}${bars}</div>`; }).join('') +
    (ev.length ? '' : '<p class="muted" style="padding:10px">No mailers in this month.</p>');
  $('cal-grid').onclick = e => { const el = e.target.closest('[data-ev]'); if (!el) return; const g = JSON.parse(el.dataset.ev);
    if (g.paf) { go('paf'); $('p-month').value = g.paf; renderPaf(); return; }
    go('log'); msPick('l-month', [g.m]); msPick('l-week', []); $('l-chain').value = g.chain; $('l-type').value = 'Mailer'; $('l-region').value = ''; $('l-sku').value = ''; $('l-status').value = ''; $('l-q').value = ''; renderLog(); };
}

// ---------- masters & rules ----------
function renderMaster() {
  $('s-thr').value = S.settings.threshold; $('s-due').value = S.settings.dueDays || 7;
  $('s-regions').value = S.settings.regions.join('\n'); $('s-owners').value = (S.settings.owners || []).join('\n'); $('s-wafolder').value = S.settings.waFolder || '';
  const regs = S.settings.regions.filter(r => !isNat(r)), cov = S.settings.coverage = S.settings.coverage || {};
  $('s-chain-tbl').innerHTML = `<thead><tr><th>Chain</th><th>PAF group</th><th>Regions checked weekly</th><th class="n">Checks</th><th></th></tr></thead><tbody>` +
    S.settings.chains.map((c, i) => `<tr><td><b>${esc(c)}</b></td><td class="muted">${esc(chainGroup(c) === OTHER_GROUP ? 'All MT' : chainGroup(c))}</td>
      <td><div class="regs">${regs.map(g => `<label><input type="checkbox" data-cc="${i}" value="${esc(g)}" ${(cov[c] || []).includes(g) ? 'checked' : ''}>${esc(g)}</label>`).join('')}${(cov[c] || []).length ? '' : '<span class="hint">national only</span>'}</div></td>
      <td class="n">${S.rows.filter(r => r.chain === c).length}</td><td><button class="btn sm danger" data-cdel="${i}" title="Remove from the list (its checks stay)">✕</button></td></tr>`).join('') + '</tbody>';
  const cols = [['sku', 'Short name (used in checks)', 'text', 130], ['code', 'Aujan code', 'text', 80], ['name', 'Full name', 'text', 300], ['rsp', 'Normal RSP (SAR)', 'number', 90]];
  $('s-sku-tbl').innerHTML = `<thead><tr>${cols.map(c => `<th>${c[1]}</th>`).join('')}<th>In use</th><th class="n">PAF price</th><th class="n">Promo disc.</th><th class="n">Checks</th><th></th></tr></thead><tbody>` +
    S.skus.map(x => { const paf = S.ref.filter(p => p.sku === x.sku && p.promoType === 'EDLP').sort((a, b) => b.month.localeCompare(a.month))[0]?.promoPrice;
      return `<tr>${cols.map(([k, , t, w]) => `<td><input data-sid="${x.id}" data-sk="${k}" type="${t}" ${t === 'number' ? 'step="0.01"' : ''} style="width:${w}px" value="${esc(x[k] ?? '')}"></td>`).join('')}
      <td><input type="checkbox" data-sid="${x.id}" data-sk="active" ${x.active !== false ? 'checked' : ''}></td><td class="n">${fmt(paf)}</td><td class="n">${paf != null && x.rsp ? '-' + Math.round((1 - paf / x.rsp) * 100) + '%' : '–'}</td>
      <td class="n">${S.rows.filter(r => r.sku === x.sku).length}</td><td><button class="btn sm danger" data-sdel="${x.id}">✕</button></td></tr>`; }).join('') + '</tbody>';
}
$('s-save').onclick = async () => { const lines = v => uniq(v.split('\n').map(s => s.trim()));
  S.settings.threshold = +$('s-thr').value || 0; S.settings.dueDays = +$('s-due').value || 7; S.settings.regions = lines($('s-regions').value); S.settings.owners = lines($('s-owners').value); S.settings.waFolder = $('s-wafolder').value.trim().replace(/^"|"$/g, '');
  await save('Rules changed'); toast('Rules saved'); renderMaster(); WAF.at = 0; waCheckFeed(); };
$('s-chain-tbl').addEventListener('change', async e => { const el = e.target; if (el.dataset.cc == null) return; const c = S.settings.chains[+el.dataset.cc], cov = S.settings.coverage;
  cov[c] = uniq([...(cov[c] || []).filter(g => g !== el.value), ...(el.checked ? [el.value] : [])]); await save(`Coverage · ${c}`); renderMaster(); });
$('s-chain-tbl').addEventListener('click', async e => { const b = e.target.closest('[data-cdel]'); if (!b) return; const c = S.settings.chains[+b.dataset.cdel];
  if (!confirm(`Remove ${c} from the chain list? Its checks stay in the log.`)) return; S.settings.chains = S.settings.chains.filter(x => x !== c); delete S.settings.coverage[c]; await save(`Chain removed · ${c}`); renderMaster(); });
$('s-addchain').onclick = async () => { const c = $('s-newchain').value.trim().toUpperCase(); if (!c) return; if (S.settings.chains.includes(c)) return toast('Already in the list');
  S.settings.chains.push(c); $('s-newchain').value = ''; await save(`Chain added · ${c}`); renderMaster(); };
$('s-sku-tbl').addEventListener('change', async e => { const el = e.target, x = S.skus.find(s => s.id === el.dataset.sid); if (!x) return; const k = el.dataset.sk;
  if (k === 'active') x.active = el.checked;
  else if (k === 'rsp') x.rsp = el.value === '' ? null : +el.value;
  else if (k === 'sku') { const old = x.sku, nw = el.value.trim(); if (!nw || nw === old) return;
    const nr = S.rows.filter(r => r.sku === old).length, np = S.ref.filter(r => r.sku === old).length;
    if ((nr || np) && confirm(`Rename "${old}" to "${nw}" in ${nr} check(s) and ${np} PAF line(s) too?`)) { S.rows.forEach(r => { if (r.sku === old) r.sku = nw; }); S.ref.forEach(r => { if (r.sku === old) r.sku = nw; }); }
    x.sku = nw; }
  else x[k] = el.value.trim();
  await save(`SKU master · ${x.sku}`); renderMaster(); });
$('s-sku-tbl').addEventListener('click', async e => { const b = e.target.closest('[data-sdel]'); if (!b) return; const x = S.skus.find(s => s.id === b.dataset.sdel);
  if (!confirm(`Delete SKU ${x.sku} from the master? Checks and PAF lines keep it.`)) return; S.skus = S.skus.filter(s => s !== x); await save(`SKU deleted · ${x.sku}`); renderMaster(); });
$('s-addsku').onclick = async () => { S.skus.push({ id: uid(), sku: '', code: '', name: '', rsp: null, active: true }); renderMaster(); const ins = $('s-sku-tbl').querySelectorAll('input[data-sk=sku]'); ins[ins.length - 1].focus(); };

// ---------- backup & export ----------
async function renderData() {
  try { const s = await api('/api/stats'); $('x-folder').textContent = s.dataFolder;
    $('x-stats').textContent = `${s.row} price checks · ${s.ref} PAF lines · ${s.sku} SKUs · ${s.photos} photos added in the site (${s.photoMB} MB) · ${s.backups} daily backups`; } catch {}
}
$('x-report').onclick = () => xlsxReport(S.rows, 'All data');
$('x-export').onclick = () => exportXlsx(S.rows);
$('x-share').onclick = () => buildShare();
async function shrinkUrl(blob) {   // smaller photos keep the copy easy to send
  const bmp = await createImageBitmap(blob), k = Math.min(1, 1100 / Math.max(bmp.width, bmp.height)), c = document.createElement('canvas');
  c.width = Math.round(bmp.width * k); c.height = Math.round(bmp.height * k); const g = c.getContext('2d'); g.fillStyle = '#fff'; g.fillRect(0, 0, c.width, c.height); g.drawImage(bmp, 0, 0, c.width, c.height);
  return c.toDataURL('image/jpeg', 0.72);
}
// view-only copy = this page + its CSS and JS inlined + the data and photos as window.SHARE, in one .html file
async function buildShare() {
  const btn = $('x-share'), label = btn.textContent; btn.disabled = true;
  try {
    const ms = $('x-share-months').checked ? msVals('d-month') : [], rows = S.rows.filter(r => inSet(ms, monthOf(r.date)));
    const ids = uniq(rows.flatMap(r => [r.photoId, r.mailerPhotoId, r.scanPhotoId, ...(r.mailerPageIds || [])]));
    const files = uniq(rows.flatMap(r => [r.photoFile, r.scanFile, ...(r.mailerFiles || [])]).filter(f => typeof f === 'string'));
    const photos = {}, fileUrls = {}, total = ids.length + files.length; let n = 0;
    const get = async u => { const r = await fetch(u); if (!r.ok) throw 0; return shrinkUrl(await r.blob()); };
    for (const id of ids) { btn.textContent = `Packing photos… ${++n} of ${total}`; try { photos[id] = await get('/up/' + id); } catch {} }
    for (const f of files) { btn.textContent = `Packing photos… ${++n} of ${total}`; try { fileUrls[f] = await get('/' + f); } catch {} }
    btn.textContent = 'Saving file…';
    const [html, css, js] = await Promise.all(['/', '/static/style.css', '/static/app.js'].map(u => fetch(u).then(r => r.text())));
    const share = { at: new Date().toISOString(), by: ME, months: ms, rows, ref: S.ref, skus: S.skus, settings: S.settings, photos, files: fileUrls };
    const out = html.replace(/<link rel="stylesheet" href="\/static\/style\.css[^"]*">/, () => '<style>' + css + '</style>')
      .replace(/<script src="\/static\/app\.js[^"]*"><\/script>/, () => '<script>window.SHARE = ' + JSON.stringify(share).replace(/</g, '\\u003c') + ';<\/script><script>' + js.replace(/<\/script/gi, '<\\/script') + '<\/script>');
    const blob = new Blob([out], { type: 'text/html' }), a = document.createElement('a');
    a.href = URL.createObjectURL(blob); a.download = `EDLP Tracker view-only ${today()}${ms.length ? ' (' + ms.map(monthLabel).join(', ') + ')' : ''}.html`; a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 60e3);
    toast(`View-only copy saved to Downloads · ${rows.length} checks · ${(blob.size / 1048576).toFixed(1)} MB`);
  } catch (err) { alert('Could not make the copy: ' + err.message); }
  finally { btn.disabled = false; btn.textContent = label; }
}
// backup .json of the first single-file tracker (data kept in one browser) → into the site
$('x-old').onclick = () => $('x-old-file').click();
$('x-old-file').onchange = async e => { const f = e.target.files[0]; e.target.value = ''; if (!f) return;
  let d; try { d = JSON.parse(await f.text()); } catch { return alert('This is not a tracker backup file.'); }
  if (!Array.isArray(d.rows)) return alert('This is not a tracker backup file (no checks inside).');
  const key = r => [r.date, r.chain, (r.region || '').trim(), r.sku, r.promoType, r.actual ?? '', r.from || ''].join('|');
  const have = new Set(S.rows.map(key)), haveId = new Set(S.rows.map(r => r.id)), haveWa = new Set(S.rows.map(r => r.waKey).filter(Boolean));
  const add = d.rows.filter(r => !haveId.has(r.id) && !(r.waKey && haveWa.has(r.waKey)) && !have.has(key(r)));
  if (!add.length) return toast('Nothing new — every check in this backup is already in the site');
  if (!confirm(`Add ${add.length} check(s) from this backup? (${d.rows.length - add.length} are already in the site and are skipped)`)) return;
  const need = uniq(add.flatMap(r => [r.photoId, r.mailerPhotoId, r.scanPhotoId, ...(r.mailerPageIds || [])])), map = new Map(); let n = 0;
  for (const id of need) { $('x-progress').textContent = `Uploading photos… ${++n} of ${need.length}`; const u = d.photos?.[id]; if (!u) continue;
    try { map.set(id, await putPhoto(await (await fetch(u)).blob())); } catch {} }
  const mp = id => id ? map.get(id) || null : id;
  for (const r of add) { r.photoId = mp(r.photoId); r.mailerPhotoId = mp(r.mailerPhotoId); r.scanPhotoId = mp(r.scanPhotoId); if (r.mailerPageIds) r.mailerPageIds = r.mailerPageIds.map(mp).filter(Boolean); r.createdBy = r.createdBy || 'Old tracker'; S.rows.push(r); }
  const pk = p => [p.chainGroup, p.sku, p.month, p.promoType, p.from || ''].join('|'), hp = new Set(S.ref.map(pk)), addRef = (d.ref || []).filter(p => p.sku && !hp.has(pk(p)));
  S.ref.push(...addRef.map(p => ({ ...p, id: p.id || uid() })));
  S.settings.chains = uniq([...S.settings.chains, ...(d.settings?.chains || []), ...add.map(r => r.chain)]);
  S.settings.regions = uniq([...S.settings.regions, ...(d.settings?.regions || []), ...add.map(r => r.region)]);
  linkScans(); await save(`Old tracker backup · ${add.length} checks, ${addRef.length} PAF lines`);
  $('x-progress').textContent = `Imported ${add.length} checks (${map.size} photos) and ${addRef.length} PAF lines.`; toast('Old backup imported'); };

// ---------- activity ----------
let ACT = [];
$('a-q').oninput = () => drawAct();
async function renderAct() { try { ACT = await api('/api/activity?limit=1000'); } catch { ACT = []; } drawAct(); }
function drawAct() { const q = $('a-q').value.toLowerCase(), rows = ACT.filter(a => !q || [a.user, a.action, a.detail].join(' ').toLowerCase().includes(q));
  $('a-table').innerHTML = `<thead><tr><th>When</th><th>Who</th><th>What</th><th>Details</th></tr></thead><tbody>` +
    rows.map(a => `<tr><td>${fmtD(a.ts.slice(0, 10))} ${a.ts.slice(11, 16)}</td><td><b>${esc(a.user || '–')}</b></td><td style="white-space:normal">${esc(a.action)}</td><td class="muted" style="white-space:normal">${esc(a.detail)}</td></tr>`).join('') + '</tbody>'; }

// ---------- sidebar badges ----------
function badges() {
  if (RO) return;
  const from = addDays(today(), -45), n = S.rows.filter(r => r.date >= from && fuOpen(r)).length; $('nb-fu').textContent = n || ''; $('nb-fu').title = `${n} open follow-ups in the last 45 days`;
  const cv = coverage(weekMonday(today()), 'EDLP'); $('nb-cover').textContent = cv.miss.length || '';
  $('nb-cover').title = `${cv.miss.length} EDLP checks missing this week`;
}


// ---------- WhatsApp import ----------
// The team posts each check as a photo with a caption:
//   "#EDLP <chain> <region>" + "SKU = price" lines                      (scanner / shelf photo)
//   "#MAILER <chain> <region>" + "Valid: dd/mm - dd/mm" + "SKU = price | none" lines   (mailer screenshot)
// The exported chat (.zip with media, or _chat.txt + photos) is read, shown for review, then saved.
const WA = { items: [], probs: [], media: new Map(), urls: new Map() };
const TAG = /#\s?(EDLP|MAILER)\b/i;
const CHAIN_ALIAS = { C4: 'CARREFOUR', CF: 'CARREFOUR', BDW: 'BIN DAWOOD', BD: 'BIN DAWOOD', ALOTHAIM: 'OTHAIM', ALTAMIMI: 'TAMIMI', ALDANUBE: 'DANUBE', LULUHYPERMARKET: 'LULU' };
const normKey = s => String(s || '').toUpperCase().replace(/[^A-Z0-9]/g, '');
function matchChain(words) {
  const chains = uniq([...S.settings.chains, ...S.rows.map(r => r.chain)]);
  for (let k = Math.min(3, words.length); k >= 1; k--) { const n = normKey(words.slice(0, k).join(' '));
    const hit = chains.find(c => normKey(c) === n) || CHAIN_ALIAS[n]; if (hit) return { chain: hit, rest: words.slice(k) }; }
  return { chain: null, rest: words };
}
function matchRegion(s) { s = (s || '').trim(); if (!s || /^all\b/i.test(s)) return 'All Region';
  return S.settings.regions.find(r => r.toLowerCase() === s.toLowerCase()) || s.replace(/\b\w/g, c => c.toUpperCase()); }
const skuKey = s => String(s || '').toUpperCase().replace(/(\d)\s*S\b/g, '$1').replace(/\bXV\b/g, '').replace(/[^A-Z0-9+]/g, '');
function matchSku(s) { const k = skuKey(s), hit = uniq([...S.ref.map(r => r.sku), ...S.rows.map(r => r.sku)]).find(x => skuKey(x) === k);
  return { sku: hit || s.trim(), known: !!hit }; }
function parseRange(s, ref) {   // "21/11 - 27/11" or "21/11/2026 to 27/11/2026" (day first)
  const m = s.match(/(\d{1,2})[\/.\-](\d{1,2})(?:[\/.\-](\d{2,4}))?\s*(?:-|–|to|until|till)\s*(\d{1,2})[\/.\-](\d{1,2})(?:[\/.\-](\d{2,4}))?/i); if (!m) return null;
  const ry = +ref.slice(0, 4), rm = +ref.slice(5, 7);
  const mk = (d, mo, y) => { y = y ? (+y < 100 ? 2000 + +y : +y) : mo - rm > 6 ? ry - 1 : rm - mo > 6 ? ry + 1 : ry; return `${y}-${String(mo).padStart(2, '0')}-${String(d).padStart(2, '0')}`; };
  const from = mk(+m[1], +m[2], m[3]); let to = mk(+m[4], +m[5], m[6] || m[3]); if (to < from) to = mk(+m[4], +m[5], String(+from.slice(0, 4) + 1));
  return { from, to };
}
// Android: "03/12/2026, 10:15 - Ali: IMG-20261203-WA0012.jpg (file attached)"   iOS: "[03/12/2026, 10:15:22] Ali: <attached: 00000012-PHOTO-….jpg>"
function parseChat(text) {
  text = text.replace(/[  ]/g, ' ').replace(/\r/g, '');
  const H = /^[‎‏]?\[?(\d{1,4})[\/.\-](\d{1,2})[\/.\-](\d{2,4}),?\s+(\d{1,2})[:.](\d{2})(?:[:.](\d{2}))?\s*([AaPp]\.?\s?[Mm]\.?)?\]?\s*[-–]?\s*([^:]{1,60}?):\s?([\s\S]*)$/;
  const raw = [];
  for (const line of text.split('\n')) { const m = line.match(H); if (m) raw.push({ m, text: m[9] }); else if (raw.length) raw[raw.length - 1].text += '\n' + line; }
  let order = 'DMY';
  if (raw.some(x => x.m[1].length === 4)) order = 'YMD'; else if (raw.some(x => +x.m[2] > 12) && !raw.some(x => +x.m[1] > 12)) order = 'MDY';
  return raw.map(({ m, text }) => {
    const [a, b, c] = [+m[1], +m[2], +m[3]]; let [d, mo, y] = order === 'YMD' ? [c, b, a] : order === 'MDY' ? [b, a, c] : [a, b, c];
    if (y < 100) y += 2000; let h = +m[4]; const ap = (m[7] || '').toLowerCase(); if (ap.startsWith('p') && h < 12) h += 12; if (ap.startsWith('a') && h === 12) h = 0;
    const ts = Date.UTC(y, mo - 1, d, h, +m[5], +(m[6] || 0)), files = [];
    const t = text.replace(/<attached:\s*([^>]+)>/gi, (_, f) => { files.push(f.trim()); return ''; })
      .replace(/([^\s<>:"]+\.(?:jpe?g|png|webp|gif))\s*\([^)]*\)/gi, (_, f) => { files.push(f.trim()); return ''; }).replace(/[‎‏]/g, '').trim();
    return { ts, date: new Date(ts).toISOString().slice(0, 10), sender: m[8].trim(), text: t, files, omitted: /media omitted|image omitted/i.test(text) };
  });
}
function buildWa(msgs) {
  const posts = [], loose = [], capd = [], probs = [], items = [];
  // a photo whose caption is just "SKU = price" (no hashtag) belongs to that SKU of the tagged post above it: an exact match, no photo reading needed
  const capLines = t => t.split('\n').map(s => s.trim()).filter(l => /^(.+?)\s*[=:]\s*(.+)$/.test(l) && !/^(valid|period|date|chain|region|(mailer\s*)?name)\b/i.test(l));
  let prev = null;
  for (const m of msgs) { const t = m.text.replace(/<[^>]+>/g, '').trim();
    if (TAG.test(m.text)) posts.push({ ...m, photos: [...m.files], caps: [] });
    else if ((m.files.length || m.omitted) && !t) loose.push(m);
    else if (m.files.length && capLines(t).length) capd.push({ ...m, lines: capLines(t) });
    else if (!m.files.length && prev && prev.sender === m.sender && m.ts - prev.ts <= 5e3 && loose[loose.length - 1] === prev && capLines(t).length) { loose.pop(); capd.push({ ...prev, lines: capLines(t) }); }   // caption exported as its own message
    prev = m; }
  const nearPost = l => { const near = posts.filter(p => p.sender === l.sender && Math.abs(p.ts - l.ts) <= 10 * 60e3); return near.filter(p => p.ts <= l.ts).pop() || near[0]; };
  // photos sent without a caption belong to the tagged post of the same person just before (or just after) them
  for (const l of loose) { const p = nearPost(l); if (!p) continue; p.photos.push(...l.files); p.omitted = p.omitted || l.omitted; }
  for (const c of capd) { const p = nearPost(c); if (!p) continue; p.photos.push(...c.files); p.caps.push(c); }
  for (const p of posts) {
    const lines = p.text.split('\n').map(s => s.trim()).filter(Boolean), hi = lines.findIndex(l => TAG.test(l));
    const type = lines[hi].match(TAG)[1].toUpperCase() === 'MAILER' ? 'Mailer' : 'EDLP';
    let { chain, rest } = matchChain(lines[hi].replace(/^.*?#\s?(EDLP|MAILER)\b[:\-\s]*/i, '').split(/\s+/).filter(Boolean));
    let region = rest.join(' '), from = null, to = null, name = ''; const skus = [];
    for (const l of lines.slice(hi + 1)) { let m;
      if ((m = l.match(/^chain\s*[:=]\s*(.+)$/i))) { chain = matchChain(m[1].split(/\s+/)).chain || chain; continue; }
      if ((m = l.match(/^region\s*[:=]\s*(.+)$/i))) { region = m[1]; continue; }
      if ((m = l.match(/^(?:mailer\s*)?name\s*[:=]\s*(.+)$/i))) { name = m[1]; continue; }
      if ((m = l.match(/^(?:valid|period|date)\b\s*[:=]?\s*(.+)$/i))) { const v = parseRange(m[1], p.date); if (v) ({ from, to } = v); continue; }
      if ((m = l.match(/^(.+?)\s*[=:]\s*(.+)$/))) { skus.push({ raw: m[1], val: m[2] }); continue; }
      if (!chain) { const c = matchChain(l.split(/\s+/)); if (c.chain) { chain = c.chain; region = region || c.rest.join(' '); } }
    }
    // captioned photos: tie each photo to the SKU named in its caption (adding the SKU if the post text did not list it)
    for (const c of p.caps) c.lines.forEach((l, j) => { const m = l.match(/^(.+?)\s*[=:]\s*(.+)$/), f = c.files[j] || c.files[0];
      const s = skus.find(s => !s.cap && skuKey(matchSku(s.raw).sku) === skuKey(matchSku(m[1]).sku));
      if (s) { s.cap = f; s.capVal = m[2]; } else skus.push({ raw: m[1], val: m[2], cap: f }); });
    if (!chain) { probs.push({ p, why: 'chain not recognised' }); continue; }
    if (!skus.length) { probs.push({ p, why: 'no "SKU = price" line' }); continue; }
    const f0 = type === 'Mailer' ? from || p.date : p.date, t0 = type === 'Mailer' ? to || addDays(f0, 6) : addDays(p.date, 6);
    const capFiles = new Set(skus.map(s => s.cap).filter(Boolean)), freeSkus = skus.filter(s => !s.cap), freePhotos = p.photos.filter(f => !capFiles.has(f));
    skus.forEach(s => {
      const { sku, known } = matchSku(s.raw), notIn = /^(none|no|nil|not|n\/a|tiada|x\b|-)/i.test(s.val.trim());
      const nums = (s.val.match(/\d+(?:[.,]\d+)?/g) || []).map(x => +x.replace(',', '.'));
      // several EDLP SKUs with several photos: one photo per SKU. A captioned photo is certain; the rest start in posting order and waAutoMatch() pairs them by the price read on the photo.
      const byCap = type === 'EDLP' && !!s.cap, i = freeSkus.indexOf(s);
      const split = type === 'EDLP' && !byCap && freeSkus.length > 1 && freePhotos.length > 1;
      const photos = type !== 'EDLP' ? p.photos : byCap ? [s.cap] : split ? (freePhotos[i] ? [freePhotos[i]] : []) : freePhotos;
      const key = ['wa', p.ts, p.senderId || p.sender, type, chain, sku].join('|'), dup = S.rows.some(r => r.waKey === key), notes = [];
      const price = notIn ? null : nums[0] ?? null;
      if (dup) notes.push('already imported — tick to update its photo & price');
      if (s.capVal && /\d/.test(s.capVal) && cents((s.capVal.match(/\d+(?:[.,]\d+)?/) || [''])[0].replace(',', '.')) !== cents(nums[0])) notes.push(`photo caption says ${s.capVal}`);
      if (!notIn && price == null) notes.push('no price');
      if (!known) notes.push('SKU name not in PAF list');
      if (!photos.length) notes.push(p.omitted ? 'photo not in export — export with "Include media"' : 'no photo');
      else if (photos.some(f => !WA.media.has(f.toLowerCase()))) notes.push('photo file missing from export');
      if (type === 'Mailer' && !from) notes.push('no "Valid:" dates — used 7 days from post date');
      items.push({ key, type, date: p.date, ts: p.ts, sender: p.sender, chain, region: matchRegion(region), sku, price, shelf: notIn ? null : nums[1] ?? null, notIn,
        from: f0, to: t0, name, photos, notes, include: !dup && (notIn || price != null), dup,
        grp: split ? p.ts + '|' + p.sender : null, pool: split ? [...freePhotos] : byCap ? [...p.photos] : null, match: split ? 'order' : byCap ? 'caption' : null });
    });
  }
  // the same post sent again (same mailer, same prices; or the same EDLP check on the same day) is saved only once
  const sig = x => [x.type, x.chain, x.region, skuKey(x.sku), x.type === 'Mailer' ? x.from + '>' + x.to : x.date, x.notIn ? 'none' : cents(x.price)].join('|');
  const saved = new Map(); S.rows.forEach(r => { if (r.waKey) saved.set(sig({ type: r.promoType, chain: r.chain, region: r.region, sku: r.sku, from: r.from, to: r.to, date: r.date, notIn: r.actual == null, price: r.actual }), r.date); });
  const seen = new Map();
  for (const it of items) { if (it.dup) continue; const k = sig(it);
    const when = saved.get(k) || seen.get(k);
    if (when) { it.same = true; it.include = false; it.notes.unshift(`same ${it.type === 'Mailer' ? 'mailer' : 'check'} already ${saved.has(k) ? 'saved' : 'posted'} (${when}) — tick to save it again`); }
    else seen.set(k, it.date); }
  return { items, probs };
}
async function waLoad(files) {
  WA.media.clear(); WA.urls.forEach(u => URL.revokeObjectURL(u)); WA.urls.clear(); WA.pidMap = null; let chat = null;
  const typed = (b, n) => new Blob([b], { type: /\.png$/i.test(n) ? 'image/png' : /\.webp$/i.test(n) ? 'image/webp' : 'image/jpeg' });
  for (const f of files) {
    if (/\.zip$/i.test(f.name)) {
      if (!window.JSZip) return alert('The zip reader needs internet the first time. Unzip the export instead and pick the _chat.txt together with its photos.');
      const z = await JSZip.loadAsync(f);
      for (const e of Object.values(z.files)) { if (e.dir) continue; const base = e.name.split('/').pop();
        if (/\.txt$/i.test(base)) { const t = await e.async('string'); if (!chat || TAG.test(t)) chat = t; }
        else if (/\.(jpe?g|png|webp|gif)$/i.test(base)) WA.media.set(base.toLowerCase(), async () => typed(await e.async('blob'), base)); }
    } else if (/\.txt$/i.test(f.name)) chat = await f.text();
    else if (f.type.startsWith('image/')) WA.media.set(f.name.toLowerCase(), async () => f);
  }
  if (!chat) return toast('No chat text found — pick the exported .zip (or _chat.txt)');
  const r = buildWa(parseChat(chat)); WA.items = r.items; WA.probs = r.probs; WA.matchMsg = '';
  renderWaReview();
  toast(WA.items.length ? `${WA.items.length} checks found — review and save` : 'No #EDLP / #MAILER messages found in this chat');
  waAutoMatch();
}
// ---- re-match photos of EDLP checks that were already saved from WhatsApp (one group = one post: same time, sender, chain)
function waFromSaved() {
  WA.run = (WA.run || 0) + 1; WA.media.clear(); WA.urls.forEach(u => URL.revokeObjectURL(u)); WA.urls.clear(); WA.pidMap = new Map();
  const groups = {};
  S.rows.filter(r => r.waKey && r.promoType === 'EDLP' && r.photoId).forEach(r => { const g = r.waKey.split('|').slice(0, 5).join('|'); (groups[g] = groups[g] || []).push(r); });
  const items = [];
  const ok = r => ['price', 'caption', 'manual'].includes(r.photoMatch);
  for (const [g, rs] of Object.entries(groups)) { if (rs.length < 2 || rs.every(ok)) continue;   // posts whose photos are all confirmed are left alone
    const pool = rs.map(r => 'pid:' + r.photoId);
    rs.forEach(r => { const k = ('pid:' + r.photoId).toLowerCase(); WA.pidMap.set(k, r.photoId); WA.media.set(k, async () => (await fetch('/up/' + r.photoId)).blob()); });
    const [, ts, sender] = g.split('|');
    rs.forEach(r => items.push({ key: r.waKey, type: 'EDLP', date: r.date, ts: +ts, sender, chain: r.chain, region: r.region, sku: r.sku, price: r.actual, shelf: null, notIn: r.actual == null,
      from: r.from, to: r.to, name: '', photos: ['pid:' + r.photoId], notes: ['saved check'], include: true, dup: true, grp: g, pool, match: 'order' }));
  }
  WA.items = items.sort((a, b) => b.date.localeCompare(a.date) || a.chain.localeCompare(b.chain) || a.region.localeCompare(b.region)); WA.probs = []; WA.matchMsg = '';
  renderWaReview();
  if (!items.length) return toast('All saved WhatsApp photos are confirmed ✓ nothing to re-check');
  toast(`${items.length} saved checks loaded — matching photos…`); waAutoMatch();
}
$('wa-recheck').onclick = waFromSaved;
$('wa-warn-go').onclick = () => { go('wa'); waFromSaved(); };
// ---- pair each EDLP photo with its SKU by reading the price on the photo (Tesseract OCR, loaded from the internet on first use) ----
let tessP = null;
function loadTess() { if (window.Tesseract) return Promise.resolve();
  return tessP || (tessP = new Promise((res, rej) => { const s = document.createElement('script'); s.src = 'https://cdn.jsdelivr.net/npm/tesseract.js@5.1.1/dist/tesseract.min.js';
    s.onload = res; s.onerror = () => { tessP = null; s.remove(); rej(new Error('offline')); }; document.head.appendChild(s); })); }
const cents = v => v == null ? null : Math.round(v * 100);
// prices written "20.99", and — only for the prices posted in the chat — shelf-tag style "20 99" / "20⁹⁹" (cents raised, no dot)
function ocrPrices(text, expect) { const out = new Set(), t = text.replace(/[Oo](?=\d)|(?<=\d)[Oo]/g, '0');
  for (const m of t.matchAll(/(\d{1,3})\s?[.,·]\s?(\d{2})(?!\d)/g)) out.add(+m[1] * 100 + +m[2]);
  for (const p of expect || []) { const a = String(Math.floor(p / 100)), b = String(p % 100).padStart(2, '0');
    if (new RegExp(`(?<![\\d.,])${a}\\s{0,2}[.,·'"]?\\s{0,2}${b}(?![\\d.,]?\\d)`).test(t)) out.add(p); }
  return out; }
async function ocrBlob(w, blob, expect, needWords) {   // read as scattered text (photos have lots of background); if none of the posted prices was found, try again with other colour treatments
  const bmp = await createImageBitmap(blob), k = Math.min(2, 1800 / Math.max(bmp.width, bmp.height));
  const draw = (crop, scale) => { const [sx, sy, sw, sh] = crop || [0, 0, bmp.width, bmp.height], c = document.createElement('canvas'); c.width = Math.round(sw * scale); c.height = Math.round(sh * scale);
    const g = c.getContext('2d', { willReadFrequently: true }); g.drawImage(bmp, sx, sy, sw, sh, 0, 0, c.width, c.height); return c; };
  const px = (c, fn) => { const g = c.getContext('2d'), d = g.getImageData(0, 0, c.width, c.height), a = d.data;   // per-pixel grey value, then stretch contrast
    let lo = 255, hi = 0; for (let i = 0; i < a.length; i += 4) { const v = fn(a[i], a[i + 1], a[i + 2]); a[i] = v; if (v < lo) lo = v; if (v > hi) hi = v; }
    const s = 255 / Math.max(1, hi - lo); for (let i = 0; i < a.length; i += 4) { const v = (a[i] - lo) * s; a[i] = a[i + 1] = a[i + 2] = v; }
    g.putImageData(d, 0, 0); return c; };
  const passes = [
    () => draw(null, k),
    () => px(draw(null, k), (r, g, b) => Math.min(r, g, b)),                // coloured text (red / green / purple) on a light screen → dark text
    () => px(draw(null, k), (r, g, b) => 255 - Math.min(r, g, b)),          // white text on a red / dark screen → dark text
    () => px(draw(null, k), (r, g, b) => Math.max(0, 255 - (Math.max(r, g, b) - Math.min(r, g, b)) * 2)),   // pale coloured text: the stronger the colour, the darker
  ];
  const mid = [bmp.width * 0.1, bmp.height * 0.08, bmp.width * 0.8, bmp.height * 0.6], z = Math.min(3, 2400 / (bmp.width * 0.8));   // zoom on the middle: small product names, washed-out screens
  const zoom = [() => px(draw(mid, z), (r, g, b) => Math.min(r, g, b)), () => px(draw(mid, z), (r, g, b) => 255 - Math.min(r, g, b))];
  const found = t => [...ocrPrices(t, expect)].some(x => expect.has(x));
  let t = '';
  for (const p of [...passes, ...zoom]) { t += '\n' + (await w.recognize(p())).data.text; if (found(t)) break; }
  if (needWords && found(t)) t += '\n' + (await w.recognize(zoom[0]())).data.text;   // two SKUs share this price: read the product name too
  return t;
}
// 10 = the posted price is on the photo; 6 = a price that differs in one digit (a common misread, e.g. 32.99 read as 52.99)
function priceScore(price, seen) { const p = cents(price); if (p == null) return 0; if (seen.has(p)) return 10;
  const a = String(p); for (const q of seen) { const b = String(q); if (b.length === a.length && [...a].filter((ch, i) => ch !== b[i]).length === 1) return 6; } return 0; }
// product words seen on scanner screens / shelf tags, used when two SKUs have the same price or the price could not be read
const SKU_WORDS = [[/ATSG|GINGER/, /GING|GNGR|GINGR|ALITEA|ALI\s?TEA|20\s?\+\s?5/], [/SFR|FRENCH/, /FRENCH|FRNCH|FRENC|SGNTR\s?3|X\s?30\b/], [/2IN1/, /2\s?IN\s?1|2N1|CLSC\s?2|2\s?IN1|NAS\s?20/],
  [/^IR|ITALIAN/, /ITAL|ITLN|ITLIN|RICH|24\s?\+\s?4/], [/^ACC|CLASSIC/, /CLASSIC|CLSSC|CLASC|CLASSC|CLASIC|3\s?N\s?1\s?CL|30\s?\+\s?5/]];
function skuWordScore(sku, text) { const k = skuKey(sku), t = text.toUpperCase(), mine = SKU_WORDS.findIndex(([sk]) => sk.test(k)); let s = 0;
  if (mine < 0) return 0;
  SKU_WORDS.forEach(([, words], i) => { const hit = words.test(t); if (i === mine) s += hit ? 2 : 0; else if (hit) s -= 1; });   // its own words count, other SKUs' words count against
  return s; }
async function waAutoMatch() {
  const run = WA.run = (WA.run || 0) + 1, groups = {};
  WA.items.forEach(it => { if (it.grp) (groups[it.grp] = groups[it.grp] || []).push(it); });
  const gs = Object.values(groups); if (!gs.length) return;
  WA.ocr = WA.ocr || new Map();
  const files = uniq(gs.flatMap(g => g[0].pool)).filter(f => !WA.ocr.has(f.toLowerCase()) && WA.media.has(f.toLowerCase()));
  const expectOf = f => new Set(gs.filter(g => g[0].pool.includes(f)).flat().map(it => cents(it.price)).filter(p => p != null));
  const tieOf = f => gs.some(g => g[0].pool.includes(f) && new Set(g.map(it => cents(it.price)).filter(p => p != null)).size < g.filter(it => it.price != null).length);
  const msg = t => { WA.matchMsg = t; const el = $('wa-match'); if (el) el.textContent = t; };
  if (files.length) {
    msg('Loading the photo reader…');
    const fail = why => { msg(`The photo reader could not start (${why}). Photos are in posting order — click each photo to choose the right one.`); WA.items.forEach(it => { if (it.grp && it.match !== 'manual') it.match = 'order'; }); renderWaReview(); };
    try { await loadTess(); } catch { return fail('needs internet'); }
    let w; try { w = await Promise.race([Tesseract.createWorker('eng'), new Promise((_, rej) => setTimeout(() => rej(new Error('timed out')), 90e3))]); }
    catch (e) { return fail(e.message || 'error'); }
    try { await w.setParameters({ tessedit_pageseg_mode: '11' });
      for (let i = 0; i < files.length; i++) { if (run !== WA.run) return;
        msg(`Reading prices on the photos to match them to SKUs… ${i + 1} of ${files.length}`);
        const k = files[i].toLowerCase(); try { const ex = expectOf(files[i]), t = await ocrBlob(w, await WA.media.get(k)(), ex, tieOf(files[i])); WA.ocr.set(k, { p: ocrPrices(t, ex), t }); } catch { WA.ocr.set(k, { p: new Set(), t: '' }); } }
    } finally { await w.terminate(); }
  }
  if (run !== WA.run) return;
  let byPrice = 0, byOrder = 0;
  for (const g of gs) {
    const pool = g[0].pool, free = new Set(pool), todo = new Set(g), o = f => WA.ocr.get(f.toLowerCase()) || { p: new Set(), t: '' };
    // score every SKU × photo: price seen on the photo = 10, product words ±; take the surest pairs first
    const score = (it, f) => priceScore(it.price, o(f).p) + skuWordScore(it.sku, o(f).t);
    for (;;) { let best = null;
      for (const it of todo) { const c = [...free].map(f => ({ f, s: score(it, f), ps: priceScore(it.price, o(f).p) })).filter(x => x.s >= 2).sort((a, b) => b.s - a.s);
        if (!c.length) continue; const top = c[0], margin = top.s - (c[1]?.s ?? 0);
        if (!best || top.s > best.s || (top.s === best.s && margin > best.margin)) best = { it, f: top.f, s: top.s, ps: top.ps, margin }; }
      if (!best) break; best.it.photos = [best.f]; best.it.match = best.ps ? 'price' : 'order';   // product words alone are only a guess: still "check photo"
      best.ps ? byPrice++ : byOrder++; free.delete(best.f); todo.delete(best.it); }
    const rest = pool.filter(f => free.has(f));
    if (todo.size === 1 && rest.length === 1 && g.every(it => todo.has(it) || it.match === 'price')) { const it = [...todo][0]; it.photos = [rest[0]]; it.match = 'price'; byPrice++; continue; }   // the last one left
    for (const it of g) if (todo.has(it)) { it.photos = rest.length ? [rest.shift()] : []; it.match = 'order'; byOrder++; }   // could not tell: posting order
    // two SKUs with the same price can't be told apart by price: flag both unless the product words on the photo settle it
    for (const it of g) { if (it.match !== 'price' || !it.photos[0]) continue;
      if (g.some(x => x !== it && cents(x.price) != null && cents(x.price) === cents(it.price)) && skuWordScore(it.sku, o(it.photos[0]).t) <= 0) { it.match = 'order'; it.tie = true; byPrice--; byOrder++; } }
    const unsure = g.filter(it => it.match !== 'price');   // every other photo was matched by price: the last one is certain too
    if (unsure.length === 1 && !unsure[0].tie && pool.length === g.length && unsure[0].photos.length) { unsure[0].match = 'price'; byPrice++; byOrder--; }
  }
  msg(byOrder ? `${byPrice} photo(s) matched to their SKU by the price on the photo. ${byOrder} could not be read (orange below) — check those and click a photo to change it.`
    : `All ${byPrice} photos matched to their SKU by the price on the photo ✓`);
  renderWaReview();
}
function waAssign(it, f) {   // give photo f to this SKU; the SKU that had it gets this SKU's old photo
  const other = WA.items.find(x => x !== it && x.grp && x.grp === it.grp && x.photos[0] === f), old = it.photos[0];
  it.photos = [f]; it.match = 'manual'; if (it.dup) it.include = true;
  if (other) { other.photos = old ? [old] : []; other.match = 'manual'; if (other.dup) other.include = true; }
}
async function waPicker(i) {
  const it = WA.items[i], pool = it.pool || it.photos;
  const urls = await Promise.all(pool.map(waUrl)), seen = f => [...(WA.ocr?.get(f.toLowerCase())?.p || [])].filter(c => c >= 100).map(c => (c / 100).toFixed(2));
  $('m-img').innerHTML = `<div class="wa-pick">${pool.map((f, j) => `<figure class="${it.photos[0] === f ? 'on' : ''}" data-pf="${esc(f)}"><img src="${urls[j] || ''}" alt=""><figcaption>${seen(f).length ? 'read: ' + seen(f).join(', ') : '&nbsp;'}</figcaption></figure>`).join('')}</div>`;
  $('m-side').innerHTML = `<div class="row" style="justify-content:space-between"><b>${esc(it.chain)} · ${esc(it.region)}</b><button class="btn sm" onclick="closeModal()">Close</button></div>
    <p><b>${esc(it.sku)}</b> = ${fmt(it.price)}</p><p class="hint">${it.grp ? 'Click the photo that shows this SKU. The SKU that had that photo gets this one\'s photo instead.' : 'All photos of this post.'}</p>`;
  $('m').classList.add('on');
  if (it.grp) $('m-img').querySelector('.wa-pick').onclick = e => { const fg = e.target.closest('figure[data-pf]'); if (!fg) return; waAssign(it, fg.dataset.pf); closeModal(); renderWaReview(); };
}
async function waUrl(name) { const k = name.toLowerCase(); if (WA.urls.has(k)) return WA.urls.get(k); const get = WA.media.get(k); if (!get) return null;
  const u = URL.createObjectURL(await get()); WA.urls.set(k, u); return u; }
function waPaf(it) { return lookupPaf(it.chain, it.sku, it.type, it.type === 'Mailer' ? it.from : it.date); }
function renderWaReview() {
  const box = $('wa-review'); box.classList.toggle('hidden', !WA.items.length && !WA.probs.length); if (box.classList.contains('hidden')) return;
  const sel = WA.items.filter(i => i.include), nE = WA.items.filter(i => i.type === 'EDLP').length;
  const nDup = WA.items.filter(i => i.dup || i.same).length, hide = $('wa-hidedup').checked, shown = it => !hide || !(it.dup || it.same) || it.include;
  $('wa-sum').innerHTML = `${WA.items.length} checks found <small>${nE} EDLP · ${WA.items.length - nE} mailer · <b>${sel.length} selected</b>${nDup ? ` · ${nDup} already saved${hide ? ' (hidden)' : ' (tick them to update their photo &amp; price)'}` : ''}</small>` +
    `<div class="hint" id="wa-match" style="font-weight:400;margin-top:4px">${esc(WA.matchMsg || '')}</div>`;
  $('wa-save').textContent = `Save ${sel.length} selected`; $('wa-save').disabled = !sel.length;
  $('wa-probs').innerHTML = WA.probs.length ? `<details><summary class="wa-note" style="cursor:pointer">${WA.probs.length} tagged message(s) could not be read — click to see</summary>` +
    WA.probs.map(x => `<div class="hint"><b>${x.p.date} · ${esc(x.p.sender)}</b> — ${x.why}: <code>${esc(x.p.text.replace(/\n/g, ' ⏎ ').slice(0, 180))}</code></div>`).join('') + '</details>' : '';
  $('wa-table').innerHTML = `<thead><tr><th><input type="checkbox" id="wa-all" ${WA.items.filter(shown).every(i => i.include) ? 'checked' : ''}></th><th>Date</th><th>Type</th><th>Chain</th><th>Region</th><th>SKU</th><th class="n">Price</th><th class="n">PAF</th><th>Status</th><th>Mailer valid</th><th>Photo</th><th>From</th><th>Check</th></tr></thead><tbody>` +
    WA.items.map((it, i) => { if (!shown(it)) return ''; const proposed = waPaf(it), st = status({ actual: it.price, proposed, promoType: it.type, activated: !it.notIn });
      return `<tr style="${it.include ? '' : 'opacity:.55'}"><td><input type="checkbox" data-wi="${i}" data-wf="include" ${it.include ? 'checked' : ''}></td><td>${it.date}</td><td>${it.type}</td><td>${esc(it.chain)}</td><td>${esc(it.region)}</td>
      <td><input type="text" data-wi="${i}" data-wf="sku" value="${esc(it.sku)}" list="dl-sku"></td>
      <td class="n">${it.notIn ? '<span class="muted">none</span>' : `<input type="number" step="0.01" data-wi="${i}" data-wf="price" value="${it.price ?? ''}">`}${it.shelf != null ? `<div class="hint">shelf ${fmt(it.shelf)}</div>` : ''}</td>
      <td class="n">${fmt(proposed)}</td><td>${chip(st)}</td><td>${it.type === 'Mailer' ? `${fmtD(it.from)} – ${fmtD(it.to)}` : ''}</td>
      <td><div class="wa-ph" data-wpi="${i}" title="${it.grp ? 'Click to choose the right photo for this SKU' : 'Click to see the photos'}">${it.photos.map(f => `<img class="thumb${it.match === 'order' ? ' wa-chk' : ''}" data-wph="${esc(f)}" alt="">`).join('') || '<div class="nophoto">none</div>'}</div>
        ${it.match === 'caption' ? '<div class="hint" style="color:var(--ok)">matched by caption ✓</div>' : it.match === 'price' ? '<div class="hint" style="color:var(--ok)">matched by price ✓</div>' : it.match === 'manual' ? '<div class="hint">chosen by you</div>' : it.match === 'order' ? '<div class="hint" style="color:var(--warn)">check photo</div>' : ''}</td>
      <td class="muted">${esc(it.sender)}</td><td class="wa-note">${it.notes.map(esc).join('<br>')}</td></tr>`; }).join('') + '</tbody>';
  $('wa-table').querySelectorAll('img[data-wph]').forEach(async im => { const u = await waUrl(im.dataset.wph); if (u) im.src = u; else im.replaceWith(Object.assign(document.createElement('div'), { className: 'nophoto', textContent: 'missing' })); });
  $('dl-sku').innerHTML = skuList().map(s => `<option value="${esc(s)}">`).join('');
}
$('wa-table').addEventListener('change', e => { const el = e.target;
  if (el.id === 'wa-all') { const hide = $('wa-hidedup').checked; WA.items.forEach(it => { if (!hide || !(it.dup || it.same)) it.include = el.checked; }); return renderWaReview(); }
  const it = WA.items[el.dataset.wi]; if (!it) return; const f = el.dataset.wf;
  if (f === 'include') it.include = el.checked; else if (f === 'sku') it.sku = matchSku(el.value).sku; else if (f === 'price') it.price = el.value === '' ? null : +el.value;
  renderWaReview(); });
$('wa-table').addEventListener('click', e => { const ph = e.target.closest('[data-wpi]'); if (ph) waPicker(+ph.dataset.wpi); });
$('wa-hidedup').onchange = () => renderWaReview();
$('wa-cancel').onclick = () => { WA.run = (WA.run || 0) + 1; WA.items = []; WA.probs = []; WA.matchMsg = ''; renderWaReview(); };
$('wa-save').onclick = async () => {
  const sel = WA.items.filter(i => i.include); if (!sel.length) return toast('Nothing selected');
  $('wa-save').disabled = true; $('wa-save').textContent = 'Saving…';
  const pidOf = new Map();
  const store = async f => { const k = f.toLowerCase(); if (WA.pidMap?.has(k)) return WA.pidMap.get(k);   // photo already in the app (re-check of saved checks)
    if (pidOf.has(k)) return pidOf.get(k); const get = WA.media.get(k); if (!get) return null;
    const pid = await putPhoto(await compress(await get())); pidOf.set(k, pid); return pid; };
  try {
    const oldPids = new Set(); let updated = 0;
    for (const [n, it] of sel.entries()) {
      $('wa-save').textContent = `Saving… ${n + 1} of ${sel.length}`;
      const pids = []; for (const f of it.photos) { const id = await store(f); if (id) pids.push(id); }
      const proposed = waPaf(it);
      // already imported: update that row's photo & price instead of adding it again
      const ex = it.dup ? S.rows.find(r => r.waKey === it.key) : null;
      if (ex) { [ex.photoId, ex.mailerPhotoId, ...(ex.mailerPageIds || [])].forEach(p => p && oldPids.add(p));
        Object.assign(ex, { sku: it.sku, proposed, actual: it.notIn ? null : it.price, from: it.from, to: it.to, photoId: pids[0] || null, photoMatch: it.match || null });
        if (isM(ex)) Object.assign(ex, { activated: !it.notIn && it.price != null, shelfPrice: it.shelf, mailerPhotoId: pids[0] || null, mailerPageIds: pids.slice(1) });
        else { ex.activated = it.price != null && ['ok', 'info'].includes(status({ actual: it.price, proposed }).k);
          S.rows.forEach(m => { if (isM(m) && m.scanFromId === ex.id) { m.scanPhotoId = null; m.scanFile = null; m.scanFromId = null; } }); }   // re-linked below
        updated++; continue; }
      const base = { id: uid(), date: it.date, week: isoWeek(it.date), region: it.region, chain: it.chain, sku: it.sku, pafRef: null, from: it.from, to: it.to,
        proposed, actual: it.notIn ? null : it.price, source: 'WhatsApp', waKey: it.key, remark: 'WhatsApp · ' + it.sender };
      if (it.type === 'EDLP') S.rows.push({ ...base, promoType: 'EDLP', activated: it.price != null && ['ok', 'info'].includes(status({ actual: it.price, proposed }).k), photoId: pids[0] || null, photoMatch: it.match || null });
      else S.rows.push({ ...base, promoType: 'Mailer', activated: !it.notIn && it.price != null, shelfPrice: it.shelf, mailerName: it.name || `${it.chain} mailer ${fmtD(it.from)} – ${fmtD(it.to)}`,
        photoId: pids[0] || null, mailerPhotoId: pids[0] || null, mailerPageIds: pids.slice(1) });
    }
    S.settings.chains = uniq([...S.settings.chains, ...sel.map(i => i.chain)]); S.settings.regions = uniq([...S.settings.regions, ...sel.map(i => i.region)]);
    const linked = linkScans(); await save(`WhatsApp import · ${sel.length - updated} new${updated ? ', ' + updated + ' updated' : ''}`);
    // remove photos that the updated rows no longer use
    const used = new Set(S.rows.flatMap(r => [r.photoId, r.mailerPhotoId, r.scanPhotoId, ...(r.mailerPageIds || [])]).filter(Boolean));
    for (const p of oldPids) if (!used.has(p)) fetch('/api/photos/' + p, { method: 'DELETE' }).catch(() => {});
    WA.run = (WA.run || 0) + 1; WA.items = []; WA.probs = []; WA.matchMsg = ''; WA.pidMap = null;
    toast(`Saved ${sel.length - updated} new${updated ? ` · updated ${updated}` : ''}${linked ? ` · ${linked} mailer row(s) got their scanner photo` : ''}`);
    waCount();
    go('log');
  } catch (err) { alert('Save failed: ' + err.message); } finally { $('wa-save').disabled = false; }
};
const wdrop = $('wa-drop');
wdrop.onclick = () => $('wa-file').click();
$('wa-file').onchange = e => { waLoad([...e.target.files]); e.target.value = ''; };
wdrop.ondragover = e => { e.preventDefault(); wdrop.classList.add('hot'); };
wdrop.ondragleave = () => wdrop.classList.remove('hot');
wdrop.ondrop = e => { e.preventDefault(); wdrop.classList.remove('hot'); waLoad([...e.dataTransfer.files]); };
document.querySelectorAll('[data-copy]').forEach(b => b.onclick = async () => { try { await navigator.clipboard.writeText($(b.dataset.copy).textContent); toast('Copied — paste it as the photo caption in WhatsApp'); } catch { toast('Select the text and copy it'); } });

// A mailer row's scanner photo is the photo of the EDLP check of the same chain & SKU taken inside the mailer's valid period
// (same region too, unless the mailer is for all regions). Fills only mailer rows that have no scanner photo yet.
function linkScans() {
  const edlp = S.rows.filter(r => r.promoType === 'EDLP' && (r.photoId || r.photoFile));
  let n = 0;
  for (const r of S.rows) {
    if (!isM(r) || r.scanPhotoId || r.scanFile) continue;
    const from = r.from || r.date, to = r.to || from, anyRegion = !r.region || /^all/i.test(r.region);
    const e = edlp.filter(e => e.chain === r.chain && e.sku === r.sku && e.date >= from && e.date <= to && (anyRegion || e.region === r.region))
      .sort((a, b) => b.date.localeCompare(a.date))[0];
    if (!e) continue;
    r.scanPhotoId = e.photoId || null; r.scanFile = e.photoId ? null : e.photoFile; r.scanPrice = e.actual; r.scanFromId = e.id; n++;
  }
  return n;
}

// ---------- WhatsApp Assistant folder (KSA Price Audit - Database) ----------
// The WhatsApp Assistant saves the group to Chats\<group>\messages.jsonl + Photo\. The server reads it (/api/wa/feed);
// the page counts the posts not saved yet and loads them into the review table above.
const WAF = { at: 0, data: null, nNew: 0, busy: false };
const waFeedMedia = d => { const m = new Map(); d.photos.forEach(f => m.set(f.toLowerCase(), async () => { const r = await fetch('/api/wa/photo/' + encodeURIComponent(f)); if (!r.ok) throw new Error('photo'); return r.blob(); })); return m; };
const ago = iso => { if (!iso) return ''; const m = Math.round((Date.now() - Date.parse(iso)) / 60e3); return m < 1 ? 'just now' : m < 60 ? m + ' min ago' : m < 1440 ? Math.round(m / 60) + ' h ago' : Math.round(m / 1440) + ' day(s) ago'; };
function waCount() {   // how many checks in the folder are not saved yet
  const d = WAF.data; if (!d || !d.ok) { WAF.nNew = 0; return waBadges(); }
  const keep = WA.media; WA.media = waFeedMedia(d); const r = buildWa(d.messages); WA.media = keep;
  const items = r.items, posts = d.messages.filter(m => TAG.test(m.text)).length;
  WAF.nNew = items.filter(i => !i.dup && !i.same).length;
  const nSaved = items.filter(i => i.dup).length, nSame = items.filter(i => i.same).length, last = d.messages[d.messages.length - 1];
  $('wa-feed-title').textContent = d.folder.split(/[\\/]/).pop();
  $('wa-feed-info').innerHTML = `<svg class="ic" style="width:14px;height:14px;vertical-align:-2px"><use href="#i-folder"/></svg> ${esc(d.folder)}`;
  $('wa-feed-stats').innerHTML = [[WAF.nNew, 'new checks to review', WAF.nNew ? 'hi' : ''], [nSaved, 'already saved'], [nSame, 'sent twice (skipped)'], [posts, '#EDLP / #MAILER posts'], [d.photos.length, 'photos'],
    [ago(d.updated), 'last download' + (last ? ` · last post ${fmtD(last.date)}` : '')]].map(([v, t, c]) => `<div class="stat ${c || ''}"><b>${v}</b><span>${t}</span></div>`).join('');
  waBadges();
}
function waBadges() {
  const n = WAF.nNew || '';
  $('nb-wa').textContent = n; $('wa-sync-n').textContent = n;
  $('wa-new').classList.toggle('hidden', !n || RO); $('wa-new-n').textContent = n;
  if (WAF.data?.ok) $('wa-new-sub').textContent = `${WAF.data.folder.split(/[\\/]/).pop()} · downloaded ${ago(WAF.data.updated)}`;
}
async function waCheckFeed(force) {   // read the folder again (at most every minute unless forced)
  if (RO || WAF.busy || (!force && Date.now() - WAF.at < 60e3)) return;
  WAF.busy = true; $('wa-sync-btn').classList.add('spin');
  try { WAF.data = await api('/api/wa/feed'); WAF.at = Date.now();
    if (!WAF.data.ok) { $('wa-feed-info').textContent = `${WAF.data.folder} — ${WAF.data.error}. Set the folder in Masters & rules.`; $('wa-feed-stats').innerHTML = ''; }
    waCount();
  } catch (e) { $('wa-feed-info').textContent = 'Could not read the WhatsApp folder: ' + e.message; }
  finally { WAF.busy = false; $('wa-sync-btn').classList.remove('spin'); }
}
async function waLoadFeed() {   // put the folder's posts in the review table
  await waCheckFeed(true); const d = WAF.data; if (!d?.ok) return toast('WhatsApp folder not found — set it in Masters & rules');
  WA.run = (WA.run || 0) + 1; WA.media.clear(); WA.urls.forEach(u => URL.revokeObjectURL(u)); WA.urls.clear(); WA.pidMap = null;
  waFeedMedia(d).forEach((v, k) => WA.media.set(k, v));
  const r = buildWa(d.messages); WA.items = r.items.sort((a, b) => (a.dup || a.same) - (b.dup || b.same) || b.ts - a.ts); WA.probs = r.probs; WA.matchMsg = '';
  renderWaReview();
  const n = WA.items.filter(i => !i.dup && !i.same).length;
  toast(n ? `${n} new check(s) to review` : 'No new posts — everything in the group is already saved ✓');
  if (n) { $('wa-review').scrollIntoView({ behavior: 'smooth', block: 'start' }); waAutoMatch(); }
}
$('wa-feed-load').onclick = waLoadFeed;
$('wa-sync-btn').onclick = () => { go('wa'); waLoadFeed(); };

// ---------- shell: menu, collapse, global search ----------
$('menu-btn').onclick = () => document.body.classList.toggle('nav-open');
$('scrim').onclick = () => document.body.classList.remove('nav-open');
if (localStorage.getItem('edlpMini') === '1') document.body.classList.add('mini');
$('collapse-btn').onclick = () => { const m = document.body.classList.toggle('mini'); localStorage.setItem('edlpMini', m ? '1' : '0'); };
$('g-search').onkeydown = e => { if (e.key !== 'Enter') return; const q = e.target.value.trim();
  go('log'); msPick('l-month', []); msPick('l-week', []); ['l-chain', 'l-region', 'l-sku', 'l-type', 'l-status'].forEach(id => $(id).value = ''); $('l-q').value = q; renderLog(); e.target.blur(); };
document.addEventListener('keydown', e => { if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k') { e.preventDefault(); $('g-search').focus(); $('g-search').select(); }
  if (e.key === 'Escape') { document.body.classList.remove('nav-open'); } });

// ---------- boot ----------
const TABS = new Set(['dash', 'cover', 'fu', 'cal', 'capture', 'mailer', 'wa', 'log', 'paf', 'master', 'data', 'act']);
(async () => {
  applyTheme();
  if (RO) {   // view-only copy
    S.rows = SHARE.rows; S.ref = SHARE.ref; S.skus = SHARE.skus || []; S.settings = Object.assign({ coverage: {}, owners: [] }, SHARE.settings); document.body.classList.add('ro');
    const at = new Date(SHARE.at), b = $('ro-badge');
    b.textContent = `View-only copy · data as of ${at.toLocaleString('en-GB', { day: '2-digit', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' })}`; b.classList.remove('hidden');
    document.title = 'EDLP Price Tracker (view-only)';
    if (SHARE.months?.length) { msPick('d-month', SHARE.months); $('d-month').dataset.init = 1; }
    go('dash'); return;
  }
  drawMe();
  try { await loadState(); setSync('Connected'); }
  catch (err) { setSync('Server offline', true); document.querySelector('main').innerHTML = `<div class="card"><h2>Cannot reach the tracker server</h2><p>Start <b>run.bat</b> in the edlp-site folder, then reload this page.</p><p class="hint">${esc(err.message)}</p></div>`; return; }
  const h = location.hash.slice(1); go(TABS.has(h) ? h : 'dash');
  if (!ME) showWho();
  setInterval(poll, 15000);
  waCheckFeed(true); setInterval(() => waCheckFeed(), 120e3);
})();
window.addEventListener('hashchange', () => { const h = location.hash.slice(1); if (TABS.has(h) && h !== tab) go(h); });

