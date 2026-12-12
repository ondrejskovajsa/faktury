'use strict';
/* Faktury – vše běží v prohlížeči, data v localStorage. */

const $ = (s, el = document) => el.querySelector(s);
const $$ = (s, el = document) => [...el.querySelectorAll(s)];
const KEY = 'faktury.v1';

/* ---------- pomocné funkce ---------- */
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const r2 = n => Math.round((n + Number.EPSILON) * 100) / 100;
const num = v => { const n = parseFloat(String(v ?? '').replace(/\s| /g, '').replace(',', '.')); return Number.isFinite(n) ? n : 0; };
const pad = (n, l = 2) => String(n).padStart(l, '0');
const isoDate = d => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
const today = () => isoDate(new Date());
const addDays = (iso, days) => { const d = new Date(iso + 'T12:00:00'); d.setDate(d.getDate() + days); return isoDate(d); };
const fmtDate = iso => { if (!iso) return ''; const [y, m, d] = iso.split('-'); return `${+d}. ${+m}. ${y}`; };
const daysBetween = (a, b) => Math.round((new Date(b + 'T12:00:00') - new Date(a + 'T12:00:00')) / 864e5);
const uid = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 7);
const money = (n, cur = 'CZK') => new Intl.NumberFormat('cs-CZ', { style: 'currency', currency: cur, minimumFractionDigits: 2 }).format(n);
const qtyFmt = n => new Intl.NumberFormat('cs-CZ', { maximumFractionDigits: 3 }).format(n);
const ascii = s => String(s || '').normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/[^\x20-\x7e]/g, '').replace(/\*/g, '');
const fmtZip = z => { const d = String(z || '').replace(/\D/g, ''); return d.length === 5 ? d.slice(0, 3) + ' ' + d.slice(3) : String(z || ''); };

/* ---------- účet a IBAN ---------- */
function mod97(str) { let r = 0; for (const ch of str) r = (r * 10 + +ch) % 97; return r; }
function ibanValid(iban) {
  const s = iban.replace(/\s/g, '').toUpperCase();
  if (!/^[A-Z]{2}\d{2}[A-Z0-9]{8,30}$/.test(s)) return false;
  const re = (s.slice(4) + s.slice(0, 4)).replace(/[A-Z]/g, c => c.charCodeAt(0) - 55);
  return mod97(re) === 1;
}
function czAccValid(part, weights) {
  const d = part.padStart(weights.length, '0');
  let sum = 0; for (let i = 0; i < weights.length; i++) sum += +d[i] * weights[i];
  return sum % 11 === 0;
}
/** "19-123456789/0100" → { iban } | { error } */
function accountToIban(acc) {
  const m = String(acc || '').replace(/\s/g, '').match(/^(?:(\d{1,6})-)?(\d{2,10})\/(\d{4})$/);
  if (!m) return { error: 'Číslo účtu zadejte ve tvaru 123456789/0800 (případně s předčíslím 19-123456789/0800).' };
  const [, pre = '', no, bank] = m;
  if (pre && !czAccValid(pre, [10, 5, 8, 4, 2, 1])) return { error: 'Předčíslí účtu nesedí (kontrolní součet).' };
  if (!czAccValid(no, [6, 3, 7, 9, 10, 5, 8, 4, 2, 1])) return { error: 'Číslo účtu nesedí (kontrolní součet). Zkontrolujte překlep.' };
  const bban = bank + pre.padStart(6, '0') + no.padStart(10, '0');
  const check = 98 - mod97(bban + '123500');
  return { iban: 'CZ' + pad(check) + bban };
}
const ibanPretty = s => s.replace(/\s/g, '').replace(/(.{4})/g, '$1 ').trim();

/* ---------- data ---------- */
const defaultSupplier = () => ({
  ico: '', dic: '', vatPayer: false, name: '', street: '', zip: '', city: '', country: '',
  register: '', email: '', phone: '', web: '', account: '', iban: '', swift: '',
  dueDays: 14, numFormat: 'YYYYNNN', color: '#2563eb', issuer: '', logo: ''
});
function load() {
  try {
    const d = JSON.parse(localStorage.getItem(KEY));
    if (d && typeof d === 'object') {
      d.supplier = { ...defaultSupplier(), ...(d.supplier || {}) };
      d.customers ||= []; d.invoices ||= [];
      return d;
    }
  } catch { /* poškozená data: začneme znovu */ }
  return { supplier: defaultSupplier(), customers: [], invoices: [], draft: null };
}
let db = load();
let storageOk = true;
function persist() {
  try { localStorage.setItem(KEY, JSON.stringify(db)); storageOk = true; }
  catch { storageOk = false; flash($('#saveMsg'), 'Nepodařilo se uložit do prohlížeče (plné úložiště nebo anonymní režim).', 'err'); }
}

function nextNumber(issued) {
  const fmt = db.supplier.numFormat || 'YYYYNNN';
  const y = (issued || today()).slice(0, 4);
  const prefix = fmt.startsWith('YYYY') ? y : y.slice(2);
  const digits = fmt.length - (fmt.startsWith('YYYY') ? 4 : 2);
  let max = 0;
  for (const inv of db.invoices) {
    const n = String(inv.number);
    if (n.length === prefix.length + digits && n.startsWith(prefix)) max = Math.max(max, +n.slice(prefix.length) || 0);
  }
  return prefix + pad(max + 1, digits);
}
const emptyItem = () => ({ desc: '', qty: 1, unit: '', price: '', vat: 21 });
function blankInvoice() {
  const issued = today();
  return {
    id: null, number: nextNumber(issued), issued, due: addDays(issued, +db.supplier.dueDays || 0), taxDate: issued,
    payment: 'transfer', currency: 'CZK', round: false, intro: '', note: '',
    customer: { ico: '', dic: '', name: '', street: '', zip: '', city: '', country: '' },
    items: [emptyItem()], paid: null, supplier: null
  };
}

/* ---------- výpočty ---------- */
function totals(inv, vatPayer) {
  const rates = {};
  let sum = 0;
  const lines = inv.items.map(it => {
    const base = r2(num(it.qty) * num(it.price));
    sum += base;
    if (vatPayer) { const k = +it.vat || 0; rates[k] = (rates[k] || 0) + base; }
    return base;
  });
  let vatTotal = 0;
  const recap = vatPayer ? Object.keys(rates).map(Number).sort((a, b) => b - a).map(rate => {
    const base = r2(rates[rate]); const vat = r2(base * rate / 100); vatTotal += vat;
    return { rate, base, vat, total: r2(base + vat) };
  }) : [];
  const exact = r2(sum + vatTotal);
  const total = inv.round ? Math.round(exact) : exact;
  return { lines, recap, base: r2(sum), vat: r2(vatTotal), exact, rounding: r2(total - exact), total };
}

/* ---------- QR platba (formát SPD 1.0) ---------- */
function spdString(inv, sup, t) {
  const iban = (sup.iban || '').replace(/\s/g, '').toUpperCase();
  if (inv.payment !== 'transfer' || !ibanValid(iban) || !(t.total > 0)) return '';
  const vs = String(inv.number).replace(/\D/g, '').slice(-10);
  const parts = ['SPD', '1.0', 'ACC:' + iban + (sup.swift ? '+' + sup.swift.replace(/\s/g, '').toUpperCase() : ''),
    'AM:' + t.total.toFixed(2), 'CC:' + inv.currency];
  if (inv.due) parts.push('DT:' + inv.due.replace(/-/g, ''));
  if (vs) parts.push('X-VS:' + vs);
  const rn = ascii(sup.name).slice(0, 35).trim();
  if (rn) parts.push('RN:' + rn);
  parts.push('MSG:' + ascii('Faktura ' + inv.number).slice(0, 60));
  return parts.join('*');
}
function qrSvg(text) {
  const qr = qrcode(0, 'M'); qr.addData(text); qr.make();
  const n = qr.getModuleCount(); let d = '';
  for (let y = 0; y < n; y++) for (let x = 0; x < n; x++) if (qr.isDark(y, x)) d += `M${x} ${y}h1v1h-1z`;
  return `<svg viewBox="-2 -2 ${n + 4} ${n + 4}" xmlns="http://www.w3.org/2000/svg" shape-rendering="crispEdges" role="img" aria-label="QR platba"><rect x="-2" y="-2" width="${n + 4}" height="${n + 4}" fill="#fff"/><path d="${d}" fill="#000"/></svg>`;
}

/* ---------- vykreslení faktury ---------- */
const PAY = { transfer: 'Převodem', cash: 'Hotově', card: 'Kartou' };
function addrHtml(p) {
  const lines = [p.street, [fmtZip(p.zip), p.city].filter(Boolean).join(' '), p.country].filter(Boolean);
  return lines.map(esc).join('<br>');
}
function idHtml(p) {
  return [p.ico && `IČO: ${esc(p.ico)}`, p.dic && `DIČ: ${esc(p.dic)}`].filter(Boolean).join('<br>');
}
function renderSheet(inv) {
  const sup = inv.supplier || db.supplier;
  const vp = !!sup.vatPayer;
  const t = totals(inv, vp);
  const cur = inv.currency;
  const spd = spdString(inv, sup, t);
  const accent = sup.color || '#2563eb';
  const rows = inv.items.filter(it => it.desc || num(it.price)).map((it, i) => {
    const base = r2(num(it.qty) * num(it.price));
    return `<tr><td>${esc(it.desc)}</td><td class="num">${qtyFmt(num(it.qty))}${it.unit ? ' ' + esc(it.unit) : ''}</td><td class="num">${money(num(it.price), cur)}</td>${vp ? `<td class="num">${+it.vat} %</td>` : ''}<td class="num">${money(base, cur)}</td></tr>`;
  }).join('');
  const recap = vp && t.recap.length ? `<table class="s-recap"><thead><tr><th>Sazba</th><th class="num">Základ</th><th class="num">DPH</th><th class="num">Celkem</th></tr></thead><tbody>${t.recap.map(r => `<tr><td>${r.rate} %</td><td class="num">${money(r.base, cur)}</td><td class="num">${money(r.vat, cur)}</td><td class="num">${money(r.total, cur)}</td></tr>`).join('')}</tbody></table>` : '';
  const pay = [
    ['Datum vystavení', fmtDate(inv.issued)],
    ['Datum splatnosti', fmtDate(inv.due)],
    vp ? ['DUZP', fmtDate(inv.taxDate)] : null,
    ['Forma úhrady', PAY[inv.payment]],
    inv.payment === 'transfer' && sup.account ? ['Číslo účtu', sup.account] : null,
    inv.payment === 'transfer' && sup.iban ? ['IBAN', ibanPretty(sup.iban)] : null,
    inv.payment === 'transfer' && sup.swift ? ['SWIFT', sup.swift] : null,
    inv.payment === 'transfer' ? ['Variabilní symbol', String(inv.number).replace(/\D/g, '').slice(-10)] : null
  ].filter(Boolean);
  const contact = [sup.email, sup.phone, sup.web].filter(Boolean).map(esc).join(' · ');
  return `
  <div class="s-inner" style="--acc:${esc(accent)}">
    <div class="s-head">
      <div class="s-logo">${sup.logo ? `<img src="${esc(sup.logo)}" alt="">` : ''}</div>
      <div class="s-title"><h2>${vp ? 'Faktura – daňový doklad' : 'Faktura'}</h2><p>č. ${esc(inv.number)}</p></div>
    </div>
    <div class="s-parties">
      <div><h3>Dodavatel</h3><p class="s-name">${esc(sup.name) || '<span class="s-ph">Vaše jméno nebo firma</span>'}</p><p>${addrHtml(sup)}</p><p>${idHtml(sup)}</p>${sup.register ? `<p class="s-small">${esc(sup.register)}</p>` : ''}${vp ? '' : '<p class="s-small">Není plátce DPH.</p>'}</div>
      <div class="s-cust"><h3>Odběratel</h3><p class="s-name">${esc(inv.customer.name) || '<span class="s-ph">Odběratel</span>'}</p><p>${addrHtml(inv.customer)}</p><p>${idHtml(inv.customer)}</p></div>
    </div>
    <div class="s-pay">
      <dl>${pay.map(([k, v]) => `<div><dt>${k}</dt><dd>${esc(v)}</dd></div>`).join('')}</dl>
      ${spd ? `<figure class="s-qr">${qrSvg(spd)}<figcaption>QR platba</figcaption></figure>` : ''}
    </div>
    ${inv.intro ? `<p class="s-intro">${esc(inv.intro)}</p>` : ''}
    <table class="s-items">
      <thead><tr><th>Popis</th><th class="num">Množství</th><th class="num">${vp ? 'Cena/j. bez DPH' : 'Cena/j.'}</th>${vp ? '<th class="num">DPH</th>' : ''}<th class="num">${vp ? 'Základ' : 'Celkem'}</th></tr></thead>
      <tbody>${rows || `<tr><td colspan="${vp ? 5 : 4}" class="s-ph">Zatím žádné položky</td></tr>`}</tbody>
    </table>
    <div class="s-sum">
      ${recap}
      <div class="s-total">
        ${t.rounding ? `<p><span>Zaokrouhlení</span><span>${money(t.rounding, cur)}</span></p>` : ''}
        <p class="s-big"><span>Celkem k úhradě</span><strong>${money(t.total, cur)}</strong></p>
      </div>
    </div>
    ${inv.note ? `<p class="s-note">${esc(inv.note)}</p>` : ''}
    <div class="s-foot">
      <span>${sup.issuer ? 'Vystavil(a): ' + esc(sup.issuer) : ''}</span>
      <span>${contact}</span>
    </div>
  </div>`;
}

/* ---------- editor ---------- */
let cur = db.draft ? db.draft : blankInvoice();
let dirty = !!db.draft?.dirty;
const form = $('#form');
const F = name => form.elements[name];

function fillForm() {
  for (const k of ['number', 'issued', 'due', 'taxDate', 'payment', 'currency', 'intro', 'note']) F(k).value = cur[k] ?? '';
  F('round').checked = !!cur.round;
  for (const k of Object.keys(cur.customer)) if (F('c_' + k)) F('c_' + k).value = cur.customer[k] || '';
  const box = $('#items'); box.innerHTML = '';
  cur.items.forEach(it => box.append(itemRow(it)));
}
function itemRow(it) {
  const row = $('#itemTpl').content.firstElementChild.cloneNode(true);
  $('.i-desc', row).value = it.desc || '';
  $('.i-qty', row).value = it.qty ?? 1;
  $('.i-unit', row).value = it.unit || '';
  $('.i-price', row).value = it.price ?? '';
  $('.i-vat', row).value = String(it.vat ?? 21);
  return row;
}
function readForm() {
  for (const k of ['number', 'issued', 'due', 'taxDate', 'payment', 'currency', 'intro', 'note']) cur[k] = F(k).value.trim ? F(k).value.trim() : F(k).value;
  cur.round = F('round').checked;
  for (const k of Object.keys(cur.customer)) if (F('c_' + k)) cur.customer[k] = F('c_' + k).value.trim();
  cur.items = $$('#items .item').map(r => ({
    desc: $('.i-desc', r).value.trim(), qty: $('.i-qty', r).value.trim(), unit: $('.i-unit', r).value.trim(),
    price: $('.i-price', r).value.trim(), vat: +$('.i-vat', r).value
  }));
}
function sheetSupplier() { return cur.id && cur.supplier ? cur.supplier : db.supplier; }
function refresh() {
  const sup = sheetSupplier();
  document.body.classList.toggle('novat', !sup.vatPayer);
  const t = totals(cur, !!sup.vatPayer);
  $$('#items .item').forEach((r, i) => { $('.i-total', r).textContent = money(t.lines[i] || 0, cur.currency); });
  $('#sheet').innerHTML = renderSheet({ ...cur, supplier: sup });
  fitPreview();
  $('#setupNotice').hidden = !!db.supplier.name;
  const st = $('#editState');
  if (!cur.id) st.textContent = 'Nová, neuložená';
  else st.textContent = dirty ? 'Upraveno, neuloženo' : (cur.paid ? 'Uložená · uhrazena' : 'Uložená');
  st.className = 'state' + (dirty || !cur.id ? ' warn' : '');
}
let draftTimer;
function onEdit() {
  readForm(); dirty = true; refresh();
  clearTimeout(draftTimer);
  draftTimer = setTimeout(() => { db.draft = { ...cur, dirty: true }; persist(); }, 400);
}
form.addEventListener('input', e => {
  if (e.target.name === 'issued' && !cur.id) {
    // datum vystavení táhne splatnost, DUZP a číslo nové faktury
    const iss = e.target.value; if (iss) {
      F('due').value = addDays(iss, +db.supplier.dueDays || 0);
      F('taxDate').value = iss;
      if (cur.number === nextNumber(cur.issued) || !F('number').value) F('number').value = nextNumber(iss);
    }
  }
  onEdit();
});
form.addEventListener('change', onEdit);
$('#addItem').addEventListener('click', () => {
  const last = cur.items[cur.items.length - 1];
  const row = itemRow({ ...emptyItem(), vat: last ? last.vat : 21, unit: last ? last.unit : '' });
  $('#items').append(row); $('.i-desc', row).focus(); onEdit();
});
$('#items').addEventListener('click', e => {
  const del = e.target.closest('.i-del'); if (!del) return;
  const rows = $$('#items .item');
  if (rows.length === 1) { rows[0].querySelectorAll('input').forEach(i => { i.value = i.classList.contains('i-qty') ? '1' : ''; }); }
  else del.closest('.item').remove();
  onEdit();
});
$('#items').addEventListener('keydown', e => {
  if (e.key === 'Enter' && e.target.matches('input')) { e.preventDefault(); const row = e.target.closest('.item'); if (!row.nextElementSibling) $('#addItem').click(); else $('.i-desc', row.nextElementSibling).focus(); }
});

function validate() {
  readForm();
  const errs = [];
  if (!db.supplier.name) errs.push('vyplňte své údaje v „Moje údaje“');
  if (!cur.number) errs.push('chybí číslo faktury');
  else if (db.invoices.some(i => i.number === cur.number && i.id !== cur.id)) errs.push(`číslo ${cur.number} už jste použili`);
  if (!cur.issued || !cur.due) errs.push('doplňte datum vystavení a splatnosti');
  if (!cur.customer.name) errs.push('chybí jméno odběratele');
  if (!cur.items.some(i => i.desc && num(i.price))) errs.push('přidejte aspoň jednu položku s popisem a cenou');
  const sup = sheetSupplier();
  if (cur.payment === 'transfer' && !ibanValid(sup.iban || '')) errs.push('pro platbu převodem vyplňte platný účet v „Moje údaje“');
  return errs;
}
function saveInvoice() {
  const errs = validate();
  if (errs.length) { flash($('#saveMsg'), (window.T ? T('Nelze uložit: ', 'Cannot save: ') + errs.map((e) => T(e)).join(', ') : 'Nelze uložit: ' + errs.join(', ')) + '.', 'err', 6000); return false; }
  cur.items = cur.items.filter(i => i.desc || num(i.price));
  if (!cur.id) { cur.id = uid(); cur.created = new Date().toISOString(); }
  // údaje dodavatele se uloží do faktury, aby se stará faktura nezměnila po úpravě nastavení
  cur.supplier = JSON.parse(JSON.stringify(cur.supplier && cur.id && db.invoices.some(i => i.id === cur.id) ? cur.supplier : db.supplier));
  const copy = JSON.parse(JSON.stringify(cur));
  const idx = db.invoices.findIndex(i => i.id === cur.id);
  if (idx >= 0) db.invoices[idx] = copy; else db.invoices.push(copy);
  upsertCustomer(cur.customer);
  db.draft = null; dirty = false;
  persist(); fillForm(); refresh(); renderList(); fillCustomers();
  if (storageOk) flash($('#saveMsg'), `Faktura ${cur.number} je uložená.`, 'ok');
  return true;
}
$('#save').addEventListener('click', saveInvoice);

$('#print').addEventListener('click', () => {
  if (dirty || !cur.id) { if (!saveInvoice()) return; }
  const prev = document.title;
  document.title = `Faktura ${cur.number}${cur.customer.name ? ' - ' + cur.customer.name : ''}`;
  window.addEventListener('afterprint', () => { document.title = prev; }, { once: true });
  window.print();
});
$('#newInv').addEventListener('click', () => { cur = blankInvoice(); dirty = false; db.draft = null; persist(); fillForm(); refresh(); F('c_name').focus(); });
function openInvoice(id, asCopy = false) {
  const src = db.invoices.find(i => i.id === id); if (!src) return;
  cur = JSON.parse(JSON.stringify(src));
  if (asCopy) {
    const issued = today();
    Object.assign(cur, { id: null, paid: null, supplier: null, created: null, issued, taxDate: issued, due: addDays(issued, +db.supplier.dueDays || 0) });
    cur.number = nextNumber(issued); dirty = true;
  } else dirty = false;
  fillForm(); refresh(); show('edit'); window.scrollTo({ top: 0 });
}

/* ---------- odběratelé ---------- */
function upsertCustomer(c) {
  if (!c.name) return;
  const key = x => (x.ico || '').trim() || x.name.trim().toLowerCase();
  const i = db.customers.findIndex(x => key(x) === key(c));
  const rec = { ...c };
  if (i >= 0) db.customers[i] = rec; else db.customers.push(rec);
  db.customers.sort((a, b) => a.name.localeCompare(b.name, 'cs'));
  persist();
}
function fillCustomers() {
  const sel = $('#customerPick');
  sel.innerHTML = '<option value="">vybrat</option>' + db.customers.map((c, i) => `<option value="${i}">${esc(c.name)}${c.ico ? ' · ' + esc(c.ico) : ''}</option>`).join('');
  sel.parentElement.hidden = !db.customers.length;
}
$('#customerPick').addEventListener('change', e => {
  const c = db.customers[e.target.value]; if (!c) return;
  for (const k of Object.keys(cur.customer)) if (F('c_' + k)) F('c_' + k).value = c[k] || '';
  e.target.value = ''; onEdit();
});

/* ---------- ARES ---------- */
function icoValid(ico) {
  if (!/^\d{8}$/.test(ico)) return false;
  let s = 0; for (let i = 0; i < 7; i++) s += +ico[i] * (8 - i);
  return ((11 - (s % 11)) % 10) === +ico[7];
}
async function ares(ico) {
  const r = await fetch('https://ares.gov.cz/ekonomicke-subjekty-v-be/rest/ekonomicke-subjekty/' + ico, { headers: { Accept: 'application/json' } });
  if (r.status === 404) throw new Error('Subjekt s tímto IČO v ARES není.');
  if (!r.ok) throw new Error('ARES teď neodpovídá (' + r.status + '). Zkuste to za chvíli.');
  const j = await r.json();
  const s = j.sidlo || {};
  const no = s.cisloDomovni ? (s.typCisloDomovni === 2 ? 'č. ev. ' : '') + s.cisloDomovni + (s.cisloOrientacni ? '/' + s.cisloOrientacni + (s.cisloOrientacniPismeno || '') : '') : '';
  const streetName = s.nazevUlice || (s.nazevCastiObce && s.nazevCastiObce !== s.nazevObce ? s.nazevCastiObce : s.nazevObce) || '';
  const street = [streetName, no].filter(Boolean).join(' ') || (j.adresaDorucovaci?.radekAdresy1 || '');
  const city = s.nazevObce === 'Praha' && s.nazevMestskehoObvodu ? s.nazevMestskehoObvodu : (s.nazevObce || '');
  return {
    ico: j.ico || ico, dic: j.dic || '', name: j.obchodniJmeno || '', street, zip: s.psc ? fmtZip(s.psc) : '', city,
    country: s.kodStatu && s.kodStatu !== 'CZ' ? (s.nazevStatu || '') : '',
    fo: String(j.pravniForma || '').startsWith('10')
  };
}
document.addEventListener('click', async e => {
  const b = e.target.closest('[data-ares]'); if (!b) return;
  const forCust = b.dataset.ares === 'c';
  const f = forCust ? form : $('#sForm');
  const field = n => f.elements[(forCust ? 'c_' : '') + n];
  const msg = forCust ? $('#aresMsgC') : $('#aresMsgS');
  const ico = field('ico').value.replace(/\s/g, '');
  if (!icoValid(ico)) { flash(msg, 'IČO musí mít 8 číslic a platný kontrolní součet.', 'err'); field('ico').focus(); return; }
  b.disabled = true; flash(msg, 'Hledám v ARES…', '', 0);
  try {
    const d = await ares(ico);
    for (const k of ['ico', 'dic', 'name', 'street', 'zip', 'city', 'country']) if (field(k)) field(k).value = d[k];
    if (!forCust && d.fo && !f.elements.register.value) f.elements.register.value = 'Fyzická osoba zapsaná v živnostenském rejstříku.';
    flash(msg, `Doplněno z ARES: ${d.name.replace(/\.$/, '')}` + (!forCust && d.dic ? '. DIČ ještě neznamená plátcovství DPH, zaškrtněte to podle skutečnosti.' : ''), 'ok', 7000);
    f.dispatchEvent(new Event('input', { bubbles: true }));
  } catch (err) {
    flash(msg, err.message.includes('fetch') ? 'Nepodařilo se spojit s ARES. Jste online?' : err.message, 'err');
  } finally { b.disabled = false; }
});

/* ---------- nastavení ---------- */
const sForm = $('#sForm');
function fillSettings() {
  const s = db.supplier;
  for (const el of sForm.elements) {
    if (!el.name) continue;
    if (el.type === 'checkbox') el.checked = !!s[el.name]; else el.value = s[el.name] ?? '';
  }
  renderLogo();
}
let sTimer;
sForm.addEventListener('input', e => {
  const s = db.supplier;
  for (const el of sForm.elements) {
    if (!el.name) continue;
    s[el.name] = el.type === 'checkbox' ? el.checked : (el.type === 'number' ? +el.value : el.value.trim());
  }
  if (e.target.name === 'account') {
    const v = e.target.value.trim();
    if (!v) { flash($('#accMsg'), '', ''); }
    else {
      const res = accountToIban(v);
      if (res.iban) { s.iban = res.iban; sForm.elements.iban.value = ibanPretty(res.iban); flash($('#accMsg'), 'Účet je v pořádku, IBAN doplněn.', 'ok'); }
      else flash($('#accMsg'), res.error, 'err', 0);
    }
  }
  if (e.target.name === 'iban') {
    const v = e.target.value.replace(/\s/g, '');
    s.iban = v.toUpperCase();
    flash($('#accMsg'), v && !ibanValid(v) ? 'IBAN nemá platný kontrolní součet.' : '', 'err', 0);
  }
  if (e.target.name === 'numFormat' && !cur.id) { cur.number = nextNumber(cur.issued); F('number').value = cur.number; }
  if (e.target.name === 'dueDays' && !cur.id && cur.issued) { F('due').value = addDays(cur.issued, +s.dueDays || 0); readForm(); }
  clearTimeout(sTimer);
  sTimer = setTimeout(() => { persist(); if (storageOk) flash($('#sSaved'), 'Uloženo', 'ok', 1500); }, 300);
  refresh();
});
sForm.addEventListener('change', e => sForm.dispatchEvent(new Event('input')));
function renderLogo() {
  $('#logoBox').innerHTML = db.supplier.logo ? `<img src="${esc(db.supplier.logo)}" alt="Logo">` : '<span>Bez loga</span>';
  $('#logoClear').hidden = !db.supplier.logo;
}
$('#logoFile').addEventListener('change', async e => {
  const file = e.target.files[0]; if (!file) return;
  try {
    const img = await createImageBitmap(file);
    const k = Math.min(1, 600 / img.width, 240 / img.height);
    const c = document.createElement('canvas');
    c.width = Math.round(img.width * k); c.height = Math.round(img.height * k);
    c.getContext('2d').drawImage(img, 0, 0, c.width, c.height);
    db.supplier.logo = c.toDataURL('image/png');
    persist(); renderLogo(); refresh();
  } catch { flash($('#backupMsg'), 'Tento obrázek se nepodařilo načíst.', 'err'); }
  e.target.value = '';
});
$('#logoClear').addEventListener('click', () => { db.supplier.logo = ''; persist(); renderLogo(); refresh(); });

/* ---------- záloha ---------- */
function download(name, data, type) {
  const a = document.createElement('a');
  a.href = URL.createObjectURL(new Blob([data], { type }));
  a.download = name; document.body.append(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(a.href), 2000);
}
$('#backup').addEventListener('click', () => {
  download(`faktury-zaloha-${today()}.json`, JSON.stringify({ app: 'faktury', version: 1, ...db, draft: undefined }, null, 2), 'application/json');
  flash($('#backupMsg'), 'Záloha stažena.', 'ok');
});
$('#restore').addEventListener('change', async e => {
  const file = e.target.files[0]; if (!file) return;
  try {
    const d = JSON.parse(await file.text());
    if (!d || !Array.isArray(d.invoices)) throw 0;
    const known = new Set(db.invoices.map(i => i.id));
    const added = d.invoices.filter(i => i && i.id && !known.has(i.id));
    db.invoices.push(...added);
    if (d.supplier && !db.supplier.name) db.supplier = { ...defaultSupplier(), ...d.supplier };
    for (const c of d.customers || []) upsertCustomer(c);
    persist(); fillSettings(); fillCustomers(); renderList(); refresh();
    flash($('#backupMsg'), `Obnoveno: ${added.length} faktur přidáno` + (d.invoices.length - added.length ? `, ${d.invoices.length - added.length} už tu bylo` : '') + '.', 'ok', 6000);
  } catch { flash($('#backupMsg'), 'Soubor není záloha z této aplikace.', 'err'); }
  e.target.value = '';
});

/* ---------- přehled ---------- */
function status(inv) {
  if (inv.paid) return { k: 'paid', t: 'Uhrazena ' + fmtDate(inv.paid) };
  const late = daysBetween(inv.due, today());
  if (late > 0) return { k: 'late', t: `Po splatnosti ${late} d.` };
  return { k: 'open', t: late === 0 ? 'Splatná dnes' : `Splatná za ${-late} d.` };
}
const invTotal = inv => totals(inv, !!inv.supplier?.vatPayer);
function renderList() {
  const q = $('#search').value.trim().toLowerCase();
  const f = $('#filter').value;
  const y = $('#yearFilter').value;
  const years = [...new Set(db.invoices.map(i => i.issued.slice(0, 4)))].sort().reverse();
  const ySel = $('#yearFilter');
  ySel.innerHTML = '<option value="">Všechny roky</option>' + years.map(v => `<option${v === y ? ' selected' : ''}>${v}</option>`).join('');
  const list = db.invoices.filter(i => {
    const s = status(i).k;
    if (f !== 'all' && !(f === s || (f === 'open' && s === 'late'))) return false;
    if (y && !i.issued.startsWith(y)) return false;
    return !q || i.number.toLowerCase().includes(q) || (i.customer.name || '').toLowerCase().includes(q) || (i.customer.ico || '').includes(q);
  }).sort((a, b) => b.issued.localeCompare(a.issued) || b.number.localeCompare(a.number));

  $('#listBody').innerHTML = list.map(i => {
    const s = status(i); const t = invTotal(i);
    return `<tr data-id="${esc(i.id)}">
      <td class="mono"><button type="button" class="link" data-act="open">${esc(i.number)}</button></td>
      <td>${esc(i.customer.name)}</td><td>${fmtDate(i.issued)}</td><td>${fmtDate(i.due)}</td>
      <td class="num mono">${money(t.total, i.currency)}</td>
      <td><span class="pill ${s.k}">${s.t}</span></td>
      <td class="acts">
        <button type="button" class="btn ghost sm" data-act="paid">${i.paid ? 'Zrušit úhradu' : 'Uhrazeno'}</button>
        <button type="button" class="btn ghost sm" data-act="copy">Kopie</button>
        <button type="button" class="btn ghost sm danger" data-act="del">Smazat</button>
      </td></tr>`;
  }).join('');
  $('#listEmpty').hidden = list.length > 0;
  $('#listEmpty').textContent = db.invoices.length ? 'Filtru neodpovídá žádná faktura.' : 'Zatím tu nic není. Vystavte první fakturu.';
  $('#countBadge').textContent = db.invoices.length;

  // souhrn za vybraný rok (nebo letošek)
  const yr = y || today().slice(0, 4);
  const sums = {};
  for (const i of db.invoices.filter(i => i.issued.startsWith(yr))) {
    const c = i.currency; sums[c] ||= { all: 0, paid: 0, open: 0, late: 0, n: 0 };
    const t = invTotal(i).total; const s = status(i).k;
    sums[c].all += t; sums[c].n++;
    if (s === 'paid') sums[c].paid += t; else { sums[c].open += t; if (s === 'late') sums[c].late += t; }
  }
  const cards = Object.entries(sums).flatMap(([c, s]) => [
    [`Vystaveno ${yr}`, money(s.all, c), `${s.n} faktur`],
    ['Uhrazeno', money(s.paid, c), ''],
    ['Čeká na úhradu', money(s.open, c), ''],
    ['Po splatnosti', money(s.late, c), '', s.late > 0 ? 'late' : '']
  ]);
  $('#stats').innerHTML = cards.map(([k, v, sub, cls]) => `<div class="stat ${cls || ''}"><span>${k}</span><strong>${v}</strong>${sub ? `<small>${sub}</small>` : ''}</div>`).join('');
}
['input', 'change'].forEach(ev => { $('#search').addEventListener(ev, renderList); $('#filter').addEventListener(ev, renderList); $('#yearFilter').addEventListener(ev, renderList); });
$('#listBody').addEventListener('click', e => {
  const b = e.target.closest('[data-act]'); if (!b) return;
  const id = b.closest('tr').dataset.id;
  const inv = db.invoices.find(i => i.id === id); if (!inv) return;
  const act = b.dataset.act;
  if (act === 'open') openInvoice(id);
  if (act === 'copy') openInvoice(id, true);
  if (act === 'paid') {
    inv.paid = inv.paid ? null : today();
    if (cur.id === id) cur.paid = inv.paid;
    persist(); renderList(); refresh();
  }
  if (act === 'del') {
    if (b.dataset.confirm) {
      db.invoices = db.invoices.filter(i => i.id !== id);
      if (cur.id === id) { cur = blankInvoice(); dirty = false; fillForm(); refresh(); }
      persist(); renderList();
    } else {
      b.dataset.confirm = '1'; b.textContent = 'Opravdu?';
      setTimeout(() => { if (b.isConnected) { delete b.dataset.confirm; b.textContent = 'Smazat'; } }, 3000);
    }
  }
});
$('#csv').addEventListener('click', () => {
  const head = ['Číslo', 'Odběratel', 'IČO', 'Vystaveno', 'Splatnost', 'DUZP', 'Základ', 'DPH', 'Celkem', 'Měna', 'Uhrazeno'];
  const n = v => String(v.toFixed(2)).replace('.', ',');
  const cell = v => /[;"\n]/.test(v) ? `"${String(v).replace(/"/g, '""')}"` : v;
  const rows = db.invoices.slice().sort((a, b) => a.number.localeCompare(b.number)).map(i => {
    const t = invTotal(i);
    return [i.number, i.customer.name, i.customer.ico, fmtDate(i.issued), fmtDate(i.due), i.supplier?.vatPayer ? fmtDate(i.taxDate) : '', n(t.base), n(t.vat), n(t.total), i.currency, i.paid ? fmtDate(i.paid) : ''].map(cell).join(';');
  });
  download(`faktury-${today()}.csv`, '﻿' + [head.join(';'), ...rows].join('\r\n'), 'text/csv;charset=utf-8');
});

/* ---------- navigace, náhled ---------- */
function show(view) {
  $$('.view').forEach(v => { v.hidden = v.id !== 'view-' + view; });
  $$('.tabs button').forEach(b => { b.classList.toggle('on', b.dataset.view === view); b.setAttribute('aria-current', b.dataset.view === view ? 'page' : 'false'); });
  if (view === 'list') renderList();
  if (view === 'edit') fitPreview();
  history.replaceState(null, '', view === 'edit' ? location.pathname : '#' + view);
}
$$('.tabs button').forEach(b => b.addEventListener('click', () => show(b.dataset.view)));
document.addEventListener('click', e => { const g = e.target.closest('[data-goto]'); if (g) show(g.dataset.goto); });

function fitPreview() {
  const wrap = $('#previewScale'), sheet = $('#sheet');
  if (!wrap.offsetParent) return;
  const k = Math.min(1, wrap.clientWidth / sheet.offsetWidth);
  sheet.style.transform = `scale(${k})`;
  wrap.style.height = sheet.offsetHeight * k + 'px';
}
new ResizeObserver(fitPreview).observe($('#previewScale'));
window.addEventListener('beforeprint', () => { $('#sheet').style.transform = 'none'; });
window.addEventListener('afterprint', fitPreview);

const timers = new WeakMap();
function flash(el, text, kind = '', ms = 4000) {
  el.textContent = text; el.className = 'msg' + (kind ? ' ' + kind : '');
  clearTimeout(timers.get(el));
  if (ms && text) timers.set(el, setTimeout(() => { el.textContent = ''; }, ms));
}

/* ---------- start ---------- */
fillSettings(); fillCustomers(); fillForm(); refresh(); renderList();
const start = location.hash.slice(1);
show(['list', 'settings'].includes(start) ? start : (db.supplier.name ? 'edit' : 'settings'));
if (document.fonts) document.fonts.ready.then(fitPreview);
