/* =========================================================
 * APOTEK ELLISE — Stock Opname PWA (app.js)
 * Vanilla JS. Offline-first via IndexedDB + Service Worker.
 * ========================================================= */

/* ====== 1. KONFIGURASI ====== */
// GANTI dengan URL Web App hasil Deploy Apps Script Anda:
const API_URL = 'https://script.google.com/macros/s/AKfycbxHqaXBuKHUBtZ4LlS02T1uvJNGVlDRmDvZruegRYjJmc06wtFc6AZMM_Gg2UBzdgTL/exec';

/* ====== 2. STATE ====== */
const state = {
  user: null, token: null,
  master: [], rak: [], settings: {}, sessions: [],
  cart: [],            // item opname yang sedang dihitung
  opnameMeta: { sesiNama: '', kategoriOpname: 'Umum' },
  page: 'dashboard',
  online: navigator.onLine,
  pendingCount: 0
};

/* ====== 3. INDEXEDDB (offline cache + antrian) ====== */
const DB_NAME = 'ellise_db', DB_VER = 1;
let _db = null;
function idb() {
  return new Promise((res, rej) => {
    if (_db) return res(_db);
    const r = indexedDB.open(DB_NAME, DB_VER);
    r.onupgradeneeded = e => {
      const db = e.target.result;
      if (!db.objectStoreNames.contains('kv')) db.createObjectStore('kv');
      if (!db.objectStoreNames.contains('pending')) db.createObjectStore('pending', { keyPath: 'localId' });
    };
    r.onsuccess = e => { _db = e.target.result; res(_db); };
    r.onerror = e => rej(e.target.error);
  });
}
async function idbSet(store, key, val) {
  const db = await idb();
  return new Promise((res, rej) => {
    const tx = db.transaction(store, 'readwrite');
    const req = key === undefined ? tx.objectStore(store).put(val) : tx.objectStore(store).put(val, key);
    req.onsuccess = () => res(true); req.onerror = e => rej(e.target.error);
  });
}
async function idbGet(store, key) {
  const db = await idb();
  return new Promise((res, rej) => {
    const req = db.transaction(store, 'readonly').objectStore(store).get(key);
    req.onsuccess = () => res(req.result); req.onerror = e => rej(e.target.error);
  });
}
async function idbAll(store) {
  const db = await idb();
  return new Promise((res, rej) => {
    const req = db.transaction(store, 'readonly').objectStore(store).getAll();
    req.onsuccess = () => res(req.result || []); req.onerror = e => rej(e.target.error);
  });
}
async function idbDel(store, key) {
  const db = await idb();
  return new Promise((res, rej) => {
    const req = db.transaction(store, 'readwrite').objectStore(store).delete(key);
    req.onsuccess = () => res(true); req.onerror = e => rej(e.target.error);
  });
}

/* ====== 4. API ====== */
async function api(action, payload) {
  if (API_URL.indexOf('PASTE_URL') === 0)
    return { ok: false, error: 'NOURL', message: 'API_URL belum diisi di app.js (baris ~10).' };
  const body = JSON.stringify({ action, username: state.user?.username, token: state.token, payload });
  const res = await fetch(API_URL, {
    method: 'POST', redirect: 'follow',
    headers: { 'Content-Type': 'text/plain;charset=utf-8' }, body
  });
  return res.json();
}

/* ====== 5. UTIL ====== */
const $ = (s, el = document) => el.querySelector(s);
const $$ = (s, el = document) => [...el.querySelectorAll(s)];
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const num = v => { const n = parseFloat(v); return isNaN(n) ? 0 : n; };
function rupiah(v) { const s = state.settings.mataUang || 'Rp'; return s + ' ' + Math.round(num(v)).toLocaleString('id-ID'); }
function fmtNum(v) { const n = num(v); return Number.isInteger(n) ? n.toLocaleString('id-ID') : n.toLocaleString('id-ID', { maximumFractionDigits: 3 }); }
function todayStr() { return new Date().toLocaleDateString('id-ID', { day: '2-digit', month: 'short', year: 'numeric' }); }
function daysUntil(dateStr) {
  if (!dateStr) return null;
  let d = parseDateAny(dateStr); if (!d) return null;
  return Math.floor((d - new Date()) / 86400000);
}
function parseDateAny(v) {
  if (v instanceof Date) return v;
  const s = String(v).trim(); let m;
  if ((m = s.match(/^(\d{4})-(\d{1,2})-(\d{1,2})/))) return new Date(+m[1], +m[2] - 1, +m[3]);
  if ((m = s.match(/^(\d{1,2})[\/\-](\d{1,2})[\/\-](\d{4})/))) return new Date(+m[3], +m[2] - 1, +m[1]);
  const d = new Date(s); return isNaN(d) ? null : d;
}
function toast(msg, type = '') {
  const t = $('#toast'); t.textContent = msg; t.className = 'show ' + type;
  clearTimeout(t._t); t._t = setTimeout(() => t.className = '', 2600);
}
function loading(on) { $('#loader').classList.toggle('hidden', !on); }

/* ====== 6. MODAL SHEET ====== */
function openSheet(html) {
  $('#sheetBox').innerHTML = '<div class="grabber"></div>' + html;
  $('#sheetOverlay').classList.add('show');
  document.body.style.overflow = 'hidden';
}
function closeSheet() {
  $('#sheetOverlay').classList.remove('show');
  document.body.style.overflow = '';
}
$('#sheetOverlay').addEventListener('click', e => { if (e.target.id === 'sheetOverlay') closeSheet(); });

/* ====== 7. AUTH ====== */
async function doLogin() {
  const u = $('#liUser').value.trim(), p = $('#liPass').value;
  if (!u || !p) return toast('Isi username & password', 'err');
  loading(true);
  try {
    const r = await api('login', null) // dummy untuk cek URL
      .catch(() => ({ ok: false }));
    // login sebenarnya:
    const res = await fetch(API_URL, {
      method: 'POST', redirect: 'follow',
      headers: { 'Content-Type': 'text/plain;charset=utf-8' },
      body: JSON.stringify({ action: 'login', username: u, password: p })
    }).then(x => x.json());
    if (!res.ok) { loading(false); return toast(res.message || 'Login gagal', 'err'); }
    state.user = res.user; state.token = res.token;
    await idbSet('kv', 'session', { user: res.user, token: res.token });
    await afterLogin();
  } catch (err) {
    // coba login offline dgn sesi tersimpan
    const sess = await idbGet('kv', 'session');
    if (sess && sess.user?.username?.toLowerCase() === u.toLowerCase()) {
      state.user = sess.user; state.token = sess.token;
      toast('Login offline (data tersimpan)', '');
      await afterLogin(true);
    } else {
      toast('Tidak ada koneksi & belum pernah login', 'err');
    }
  }
  loading(false);
}

async function afterLogin(offline = false) {
  $('#loginView').classList.add('hidden');
  $('#appView').classList.remove('hidden');
  await bootstrap(offline);
  navigate('dashboard');
  await refreshPending();
}

async function logout() {
  await idbDel('kv', 'session');
  state.user = null; state.token = null;
  $('#appView').classList.add('hidden');
  $('#loginView').classList.remove('hidden');
  $('#liPass').value = '';
}

/* ====== 8. BOOTSTRAP / SYNC DATA ====== */
async function bootstrap(offline = false) {
  // tampilkan dulu dari cache supaya cepat & offline-ready
  const cached = await idbGet('kv', 'bootstrap');
  if (cached) {
    state.master = cached.master || []; state.rak = cached.rak || [];
    state.settings = cached.settings || {}; state.sessions = cached.sessions || [];
    applySettings();
  }
  if (offline || !navigator.onLine) return;
  try {
    const r = await api('getBootstrap', null);
    if (r.ok) {
      state.master = r.master; state.rak = r.rak; state.settings = r.settings; state.sessions = r.sessions;
      await idbSet('kv', 'bootstrap', { master: r.master, rak: r.rak, settings: r.settings, sessions: r.sessions });
      applySettings();
    } else if (r.error === 'AUTH') { toast('Sesi berakhir, login ulang', 'err'); return logout(); }
  } catch (e) { /* offline, pakai cache */ }
}
function applySettings() {
  const nm = state.settings.namaApotek || 'Apotek Ellise';
  $('#brandName').textContent = nm;
}

/* ====== 9. ROUTING ====== */
const TITLES = { dashboard: 'Dashboard', master: 'Master Obat', opname: 'Stock Opname',
  history: 'Riwayat Opname', reports: 'Laporan', rak: 'Manajemen Rak', settings: 'Pengaturan', users: 'Akun Pengguna' };
function navigate(page) {
  state.page = page;
  $('#pageTitle').textContent = TITLES[page] || page;
  $$('.bottomnav button').forEach(b => b.classList.toggle('active', b.dataset.page === page));
  const fab = $('#fab'); fab.classList.add('hidden');
  const render = { dashboard: renderDashboard, master: renderMaster, opname: renderOpname,
    history: renderHistory, reports: renderReports, rak: renderRak, settings: renderSettings, users: renderUsers }[page];
  if (render) render();
  window.scrollTo(0, 0);
}

/* ====== 10. DASHBOARD ====== */
function computeDashboard() {
  let totalNilai = 0, exp30 = 0, exp60 = 0, exp90 = 0, expired = 0, minus = 0;
  state.master.forEach(m => {
    totalNilai += num(m.stokSistem) * num(m.hargaBeli);
    if (num(m.stokSistem) < 0) minus++;
    const d = daysUntil(m.expired);
    if (d !== null) {
      if (d < 0) expired++; else if (d <= 30) exp30++; else if (d <= 60) exp60++; else if (d <= 90) exp90++;
    }
  });
  const last = state.sessions[0];
  return { totalItem: state.master.length, totalNilai, exp30, exp60, exp90, expired, minus, last };
}
function renderDashboard() {
  const d = computeDashboard();
  const c = $('#content');
  c.innerHTML = `
    ${syncBanner()}
    <div class="card" style="background:linear-gradient(135deg,var(--green),var(--green-d));color:#fff;border:none">
      <div style="font-size:13px;opacity:.9">Halo, ${esc(state.user?.nama || '')} 👋</div>
      <div style="font-size:19px;font-weight:800;margin-top:2px">${esc(state.settings.namaApotek || 'Apotek Ellise')}</div>
      <div style="font-size:12px;opacity:.85">${esc(state.settings.alamat || '')} · ${todayStr()}</div>
    </div>
    <div class="stat-grid">
      <div class="stat"><div class="v">${fmtNum(d.totalItem)}</div><div class="l">Total Item Obat</div></div>
      <div class="stat info"><div class="v" style="font-size:18px">${rupiah(d.totalNilai)}</div><div class="l">Nilai Stok (harga beli)</div></div>
      <div class="stat warn"><div class="v">${d.exp30 + d.exp60 + d.exp90}</div><div class="l">Hampir Expired (≤90 hr)</div></div>
      <div class="stat danger"><div class="v">${d.expired}</div><div class="l">Sudah Expired</div></div>
    </div>
    ${d.minus ? `<div class="card" style="border-color:var(--danger)"><b style="color:var(--danger)">⚠ ${d.minus} item stok minus</b><div class="hint">Kemungkinan salah input/penjualan tak tercatat. Cek Master Obat.</div></div>` : ''}
    <div class="card">
      <h3>Opname Terakhir</h3>
      ${d.last ? `
        <div class="kv"><span class="k">Sesi</span><span class="v">${esc(d.last.sesiNama)}</span></div>
        <div class="kv"><span class="k">Tanggal</span><span class="v">${esc(d.last.tanggal)}</span></div>
        <div class="kv"><span class="k">Item dihitung</span><span class="v">${fmtNum(d.last.jumlahItem)}</span></div>
        <div class="kv"><span class="k">Total selisih</span><span class="v" style="color:${d.last.totalSelisih<0?'var(--danger)':'var(--green-d)'}">${fmtNum(d.last.totalSelisih)}</span></div>
        <div class="kv"><span class="k">Nilai selisih</span><span class="v">${rupiah(d.last.totalNilai)}</span></div>
        <div class="kv"><span class="k">Status</span><span class="v"><span class="pill ${d.last.status==='APPLIED'?'green':'warn'}">${d.last.status==='APPLIED'?'Sudah diterapkan':'Belum diterapkan'}</span></span></div>
      ` : `<div class="empty"><div class="e">📋</div>Belum ada opname. Mulai dari menu Opname.</div>`}
    </div>
    <div class="row">
      <button class="btn" onclick="navigate('opname')">📋 Mulai Opname</button>
      <button class="btn sec" onclick="navigate('reports')">📊 Lihat Laporan</button>
    </div>`;
}
function syncBanner() {
  if (state.pendingCount > 0)
    return `<div class="sync-banner" onclick="syncPending()">⏳ ${state.pendingCount} opname belum tersinkron. Ketuk untuk sinkron.</div>`;
  if (!state.online)
    return `<div class="sync-banner">📴 Mode offline — data dari penyimpanan lokal.</div>`;
  return '';
}

/* ====== 11. MASTER OBAT ====== */
let masterFilter = '';
function renderMaster() {
  const c = $('#content');
  const list = filterMaster(masterFilter);
  c.innerHTML = `
    <div class="searchbar">
      <input id="mSearch" placeholder="Cari nama / kode obat…" value="${esc(masterFilter)}">
      <button class="iconbtn" onclick="scanTo('mSearch', renderMaster)">📷</button>
    </div>
    <div class="hint" style="margin:0 4px 8px">${list.length} obat ditemukan</div>
    <div id="mList">${list.map(masterCard).join('') || emptyBox('💊', 'Belum ada obat')}</div>`;
  $('#mSearch').addEventListener('input', e => { masterFilter = e.target.value; $('#mList').innerHTML = filterMaster(masterFilter).map(masterCard).join('') || emptyBox('💊','Tidak ada hasil'); });
  const fab = $('#fab'); fab.classList.remove('hidden'); fab.onclick = () => obatForm();
}
function filterMaster(q) {
  q = q.trim().toLowerCase();
  if (!q) return state.master;
  return state.master.filter(m =>
    String(m.nama).toLowerCase().includes(q) || String(m.kode).toLowerCase().includes(q) ||
    String(m.barcode).toLowerCase() === q || String(m.kategori).toLowerCase().includes(q));
}
function masterCard(m) {
  const d = daysUntil(m.expired);
  let expPill = '';
  if (d !== null) {
    if (d < 0) expPill = '<span class="pill danger">Expired</span>';
    else if (d <= 90) expPill = `<span class="pill warn">Exp ${d} hr</span>`;
  }
  const stok = num(m.stokSistem);
  const lowPill = (m.minStok && stok <= num(m.minStok)) ? '<span class="pill danger">Stok rendah</span>' : '';
  return `<div class="listitem" onclick='obatForm(${JSON.stringify(m.kode)})'>
    <div class="meta">
      <div class="t">${esc(m.nama)}</div>
      <div class="s">${esc(m.kode)} · ${esc(m.kategori||'-')} · Rak ${esc(m.rak||'-')}</div>
      <div class="s" style="margin-top:3px">Stok: <b>${fmtNum(stok)} ${esc(m.satuan)}</b> · ${rupiah(num(m.hargaBeli))} ${expPill} ${lowPill}</div>
    </div>
    <div style="font-size:20px;color:var(--muted)">›</div>
  </div>`;
}
function obatForm(kode) {
  const m = kode ? state.master.find(x => x.kode === kode) : {};
  const isEdit = !!kode;
  const bentuk = ['tablet','kapsul','blister','cair','ampul','vial','bulk','lainnya'];
  openSheet(`
    <h3>${isEdit ? 'Edit' : 'Tambah'} Obat</h3>
    <label>Kode Obat *</label>
    <input id="f_kode" value="${esc(m.kode||'')}" ${isEdit?'readonly style="background:var(--green-xl)"':''} placeholder="OBT001">
    <label>Nama Obat *</label>
    <input id="f_nama" value="${esc(m.nama||'')}" placeholder="Paracetamol 500mg">
    <div class="grid2">
      <div><label>Kategori</label><input id="f_kategori" value="${esc(m.kategori||'')}" placeholder="Analgesik"></div>
      <div><label>Bentuk</label><select id="f_bentuk">${bentuk.map(b=>`<option ${m.bentuk===b?'selected':''}>${b}</option>`).join('')}</select></div>
    </div>
    <div class="grid2">
      <div><label>Satuan (unit stok)</label><input id="f_satuan" value="${esc(m.satuan||'tablet')}" placeholder="tablet/botol/box"></div>
      <div><label>Isi per satuan</label><input id="f_isi" type="number" step="any" value="${esc(m.isiPerSatuan||1)}"><div class="hint">Sub-unit per 1 satuan (mis. 10 tab/strip)</div></div>
    </div>
    <div class="grid2">
      <div><label>Harga Beli</label><input id="f_hb" type="number" step="any" value="${esc(m.hargaBeli||0)}"></div>
      <div><label>Harga Jual</label><input id="f_hj" type="number" step="any" value="${esc(m.hargaJual||0)}"></div>
    </div>
    <div class="grid2">
      <div><label>Stok Sistem</label><input id="f_stok" type="number" step="any" value="${esc(m.stokSistem||0)}"></div>
      <div><label>Stok Minimum</label><input id="f_min" type="number" step="any" value="${esc(m.minStok||0)}"></div>
    </div>
    <div class="grid2">
      <div><label>Rak / Zona</label>
        <select id="f_rak"><option value="">- pilih -</option>${state.rak.map(r=>`<option value="${esc(r.kodeRak)}" ${m.rak===r.kodeRak?'selected':''}>${esc(r.kodeRak)} · ${esc(r.namaRak)}</option>`).join('')}</select></div>
      <div><label>ABC</label><select id="f_abc">${['','A','B','C'].map(a=>`<option ${m.abc===a?'selected':''}>${a}</option>`).join('')}</select></div>
    </div>
    <div class="grid2">
      <div><label>No. Batch</label><input id="f_batch" value="${esc(m.batch||'')}"></div>
      <div><label>Expired (tgl)</label><input id="f_exp" type="date" value="${esc(toISO(m.expired))}"></div>
    </div>
    <label>Barcode</label>
    <div class="row"><input id="f_barcode" value="${esc(m.barcode||'')}"><button class="btn sm sec" style="flex:none" onclick="scanTo('f_barcode')">📷 Scan</button></div>
    <label>Fast Moving?</label>
    <select id="f_fast"><option value="TIDAK" ${m.fastMoving!=='YA'?'selected':''}>Tidak</option><option value="YA" ${m.fastMoving==='YA'?'selected':''}>Ya</option></select>
    <div style="height:16px"></div>
    <button class="btn" onclick="saveObat()">💾 Simpan</button>
    ${isEdit && state.user.role==='admin' ? `<div style="height:8px"></div><button class="btn danger" onclick="delObat(${JSON.stringify(m.kode)})">🗑 Hapus Obat</button>` : ''}
    <div style="height:8px"></div>
    <button class="btn ghost" onclick="closeSheet()">Batal</button>
  `);
}
function toISO(v){ const d=parseDateAny(v); if(!d) return ''; return d.toISOString().slice(0,10); }
async function saveObat() {
  const o = {
    kode: $('#f_kode').value.trim(), nama: $('#f_nama').value.trim(),
    kategori: $('#f_kategori').value.trim(), bentuk: $('#f_bentuk').value,
    satuan: $('#f_satuan').value.trim(), isiPerSatuan: num($('#f_isi').value),
    hargaBeli: num($('#f_hb').value), hargaJual: num($('#f_hj').value),
    stokSistem: num($('#f_stok').value), minStok: num($('#f_min').value),
    rak: $('#f_rak').value, abc: $('#f_abc').value, batch: $('#f_batch').value.trim(),
    expired: $('#f_exp').value, barcode: $('#f_barcode').value.trim(), fastMoving: $('#f_fast').value
  };
  if (!o.kode || !o.nama) return toast('Kode & nama wajib diisi', 'err');
  if (!navigator.onLine) return toast('Perlu online untuk simpan master', 'err');
  loading(true);
  const r = await api('saveObat', o);
  loading(false);
  if (r.ok) { toast('Obat disimpan', 'ok'); closeSheet(); await bootstrap(); renderMaster(); }
  else toast(r.message || 'Gagal simpan', 'err');
}
async function delObat(kode) {
  if (!confirm('Hapus obat ini?')) return;
  loading(true); const r = await api('deleteObat', { kode }); loading(false);
  if (r.ok) { toast('Obat dihapus', 'ok'); closeSheet(); await bootstrap(); renderMaster(); }
  else toast(r.message || 'Gagal', 'err');
}

/* ====== 12. STOCK OPNAME ====== */
function renderOpname() {
  const c = $('#content');
  const counted = new Set(state.cart.map(i => i.kode));
  c.innerHTML = `
    ${syncBanner()}
    <div class="card">
      <h3>Sesi Opname</h3>
      <label>Nama sesi</label>
      <input id="opSesiNama" value="${esc(state.opnameMeta.sesiNama)}" placeholder="Opname ${todayStr()}">
      <label>Jenis opname (parsial/siklus)</label>
      <select id="opKategori" onchange="onOpnameFilterChange()">
        <option value="Umum">Semua Obat</option>
        <option value="FastMoving">Fast Moving</option>
        <option value="ABC-A">ABC Analysis — Kelas A</option>
        <option value="ABC-B">ABC — Kelas B</option>
        <option value="ABC-C">ABC — Kelas C</option>
        <option value="Rak">Per Rak / Zona</option>
      </select>
      <div id="rakPicker" class="hidden"><label>Pilih Rak</label>
        <select id="opRak">${state.rak.map(r=>`<option value="${esc(r.kodeRak)}">${esc(r.kodeRak)} · ${esc(r.namaRak)}</option>`).join('')}</select></div>
    </div>

    <div class="searchbar">
      <input id="opSearch" placeholder="Cari obat untuk dihitung…">
      <button class="iconbtn" onclick="scanOpname()">📷</button>
    </div>
    <div id="opList"></div>

    <div class="section-title">Keranjang Hitung (${state.cart.length})</div>
    <div id="opCart">${renderCart()}</div>
    ${state.cart.length ? `<button class="btn" onclick="submitOpname()">✅ Simpan Opname (${state.cart.length} item)</button>
      <div style="height:8px"></div><button class="btn ghost" onclick="clearCart()">Kosongkan keranjang</button>` : ''}
  `;
  if (state.opnameMeta.kategoriOpname) $('#opKategori').value = state.opnameMeta.kategoriOpname;
  $('#opSearch').addEventListener('input', refreshOpnameList);
  refreshOpnameList();
}
function onOpnameFilterChange() {
  const k = $('#opKategori').value;
  state.opnameMeta.kategoriOpname = k;
  $('#rakPicker').classList.toggle('hidden', k !== 'Rak');
  $('#opRak') && $('#opRak').addEventListener('change', refreshOpnameList);
  refreshOpnameList();
}
function opnameSourceList() {
  const k = $('#opKategori')?.value || 'Umum';
  let list = state.master.slice();
  if (k === 'FastMoving') list = list.filter(m => m.fastMoving === 'YA');
  else if (k.startsWith('ABC-')) { const cls = k.split('-')[1]; list = list.filter(m => m.abc === cls); }
  else if (k === 'Rak') { const rak = $('#opRak')?.value; list = list.filter(m => m.rak === rak); }
  return list;
}
function refreshOpnameList() {
  const q = ($('#opSearch')?.value || '').trim().toLowerCase();
  let list = opnameSourceList();
  if (q) list = list.filter(m => String(m.nama).toLowerCase().includes(q) || String(m.kode).toLowerCase().includes(q) || String(m.barcode).toLowerCase() === q);
  const counted = new Set(state.cart.map(i => i.kode));
  const el = $('#opList'); if (!el) return;
  el.innerHTML = `<div class="hint" style="margin:0 4px 6px">${list.length} obat · ${counted.size} sudah dihitung</div>` +
    (list.slice(0, 60).map(m => {
      const done = counted.has(m.kode);
      return `<div class="listitem" onclick='opnameItem(${JSON.stringify(m.kode)})' style="${done?'border-color:var(--green);background:var(--green-xl)':''}">
        <div class="meta"><div class="t">${esc(m.nama)} ${done?'<span class="pill green">✓ dihitung</span>':''}</div>
          <div class="s">${esc(m.kode)} · Stok sistem: <b>${fmtNum(m.stokSistem)} ${esc(m.satuan)}</b> · ${esc(m.bentuk)}</div></div>
        <div style="font-size:18px;color:var(--green-d)">${done?'✏️':'＋'}</div></div>`;
    }).join('') || emptyBox('🔍', 'Tidak ada obat pada filter ini'));
}

// Modal hitung 1 item dengan kalkulator pintar per bentuk
function opnameItem(kode) {
  const m = state.master.find(x => x.kode === kode); if (!m) return;
  const existing = state.cart.find(i => i.kode === kode);
  const bentuk = (m.bentuk || 'tablet').toLowerCase();
  const isi = num(m.isiPerSatuan) || 1;
  const init = existing || {};
  // mode default berdasar bentuk
  let modeTabs = `<div class="tabs" id="calcTabs">
    <button data-mode="biasa" class="active">Hitung Biasa</button>
    <button data-mode="pecahan">Kalkulator Pecahan</button>
    ${bentuk==='bulk'?'<button data-mode="timbang">Timbang</button>':''}
  </div>`;

  openSheet(`
    <h3>${esc(m.nama)}</h3>
    <div class="kv"><span class="k">Kode / Bentuk</span><span class="v">${esc(m.kode)} · ${esc(bentuk)}</span></div>
    <div class="kv"><span class="k">Stok Sistem</span><span class="v">${fmtNum(m.stokSistem)} ${esc(m.satuan)}</span></div>
    <div class="kv"><span class="k">Isi per satuan</span><span class="v">${fmtNum(isi)} sub-unit</span></div>

    ${modeTabs}
    <div id="calcBody"></div>

    <div class="calc-out" id="calcOut"></div>

    <div class="grid2">
      <div><label>Rusak / Kadaluarsa</label><input id="o_rusak" type="number" step="any" value="${esc(init.rusakKadaluarsa||0)}"><div class="hint">Termasuk dalam fisik tapi tak layak jual</div></div>
      <div><label>No. Batch</label><input id="o_batch" value="${esc(init.batch||m.batch||'')}"></div>
    </div>
    <label>Tgl Expired (jika berbeda)</label>
    <input id="o_exp" type="date" value="${esc(toISO(init.expired||m.expired))}">
    <label>Keterangan</label>
    <textarea id="o_ket" placeholder="mis. selisih karena retur, blister tergunting, dll">${esc(init.keterangan||'')}</textarea>

    <div style="height:14px"></div>
    <button class="btn" onclick="addToCart(${JSON.stringify(kode)})">✅ Masukkan ke keranjang</button>
    ${existing?`<div style="height:8px"></div><button class="btn danger" onclick="removeFromCart(${JSON.stringify(kode)})">Hapus dari keranjang</button>`:''}
    <div style="height:8px"></div>
    <button class="btn ghost" onclick="closeSheet()">Batal</button>
  `);

  const ctx = { m, isi, bentuk, mode: bentuk === 'bulk' ? 'biasa' : 'biasa' };
  window._calcCtx = ctx;
  $$('#calcTabs button').forEach(b => b.onclick = () => {
    $$('#calcTabs button').forEach(x => x.classList.remove('active')); b.classList.add('active');
    ctx.mode = b.dataset.mode; renderCalcBody(ctx, init); });
  renderCalcBody(ctx, init);
}
function renderCalcBody(ctx, init) {
  const { m, isi, bentuk, mode } = ctx;
  const body = $('#calcBody'); if (!body) return;
  const subUnitName = bentuk === 'cair' ? 'ml' : (['tablet','kapsul','blister','bulk'].includes(bentuk) ? 'tablet/kapsul' : 'pcs');
  if (mode === 'biasa') {
    body.innerHTML = `<label>Jumlah fisik (${esc(m.satuan)})</label>
      <input id="c_fisik" type="number" step="any" inputmode="decimal" value="${esc(init.stokFisik??'')}" oninput="calcUpdate()">`;
  } else if (mode === 'pecahan') {
    body.innerHTML = `
      <div class="grid2">
        <div><label>${esc(m.satuan)} utuh</label><input id="c_utuh" type="number" step="any" inputmode="decimal" value="${esc(init._utuh??'')}" oninput="calcUpdate()"></div>
        <div><label>Sisa pecahan (${subUnitName})</label><input id="c_pecah" type="number" step="any" inputmode="decimal" value="${esc(init._pecah??'')}" oninput="calcUpdate()"></div>
      </div>
      <label>Isi per ${esc(m.satuan)} (${subUnitName})</label>
      <input id="c_isi" type="number" step="any" value="${esc(isi)}" oninput="calcUpdate()">
      <div class="hint">Contoh blister: 9 box utuh + 47 tablet lepas, isi 100 → 9,47 ${esc(m.satuan)}. Cairan: 30 botol + 35 ml, isi 60 → 30,58 botol.</div>`;
  } else if (mode === 'timbang') {
    body.innerHTML = `
      <div class="grid2">
        <div><label>Berat total (g)</label><input id="t_total" type="number" step="any" inputmode="decimal" value="${esc(init._tTotal??'')}" oninput="calcUpdate()"></div>
        <div><label>Berat wadah/tara (g)</label><input id="t_tara" type="number" step="any" inputmode="decimal" value="${esc(init._tTara??0)}" oninput="calcUpdate()"></div>
      </div>
      <label>Berat per butir (g)</label>
      <input id="t_unit" type="number" step="any" inputmode="decimal" value="${esc(init._tUnit??'')}" oninput="calcUpdate()">
      <div class="hint">Jumlah = (berat total − tara) ÷ berat per butir. Hasil dibulatkan; cek manual untuk akurasi.</div>`;
  }
  calcUpdate();
}
function calcFisik() {
  const ctx = window._calcCtx; if (!ctx) return { fisik: 0 };
  const { m, mode } = ctx;
  if (mode === 'biasa') {
    return { fisik: num($('#c_fisik')?.value), detail: { mode } };
  } else if (mode === 'pecahan') {
    const utuh = num($('#c_utuh')?.value), pecah = num($('#c_pecah')?.value), isi = num($('#c_isi')?.value) || 1;
    const fisik = +(utuh + pecah / isi).toFixed(3);
    return { fisik, detail: { mode, utuh, pecah, isi }, _utuh: utuh, _pecah: pecah };
  } else if (mode === 'timbang') {
    const total = num($('#t_total')?.value), tara = num($('#t_tara')?.value), unit = num($('#t_unit')?.value) || 1;
    const fisik = +((total - tara) / unit).toFixed(3);
    return { fisik, detail: { mode, beratTotal: total, tara, beratPerUnit: unit }, _tTotal: total, _tTara: tara, _tUnit: unit };
  }
  return { fisik: 0 };
}
function calcUpdate() {
  const ctx = window._calcCtx; if (!ctx) return;
  const { m } = ctx;
  const { fisik } = calcFisik();
  const sistem = num(m.stokSistem), selisih = +(fisik - sistem).toFixed(3);
  const nilai = +(selisih * num(m.hargaBeli)).toFixed(2);
  const warn = Math.abs(selisih) >= (num(state.settings.thresholdSelisih) || 5);
  $('#calcOut').innerHTML = `
    Stok Fisik: <b>${fmtNum(fisik)} ${esc(m.satuan)}</b><br>
    Selisih: <b style="color:${selisih<0?'var(--danger)':selisih>0?'var(--info)':'var(--green-d)'}">${selisih>0?'+':''}${fmtNum(selisih)} ${esc(m.satuan)}</b>
    ${warn?'<span class="pill danger" style="margin-left:6px">selisih besar</span>':''}<br>
    Nilai selisih: <b>${rupiah(nilai)}</b>`;
}
function addToCart(kode) {
  const m = state.master.find(x => x.kode === kode);
  const r = calcFisik();
  const item = {
    kode: m.kode, namaObat: m.nama, satuan: m.satuan, bentuk: m.bentuk,
    stokSistem: num(m.stokSistem), stokFisik: r.fisik, hargaBeli: num(m.hargaBeli),
    rusakKadaluarsa: num($('#o_rusak').value), batch: $('#o_batch').value.trim(),
    expired: $('#o_exp').value, keterangan: $('#o_ket').value.trim(),
    detailHitung: r.detail, _utuh: r._utuh, _pecah: r._pecah, _tTotal: r._tTotal, _tTara: r._tTara, _tUnit: r._tUnit
  };
  const i = state.cart.findIndex(x => x.kode === kode);
  if (i >= 0) state.cart[i] = item; else state.cart.push(item);
  closeSheet(); toast('Ditambahkan ke keranjang', 'ok'); renderOpname();
}
function removeFromCart(kode) { state.cart = state.cart.filter(x => x.kode !== kode); closeSheet(); renderOpname(); }
function clearCart() { if (confirm('Kosongkan keranjang opname?')) { state.cart = []; renderOpname(); } }
function renderCart() {
  if (!state.cart.length) return emptyBox('🧮', 'Belum ada item dihitung');
  return state.cart.map(it => {
    const sel = +(it.stokFisik - it.stokSistem).toFixed(3);
    return `<div class="listitem" onclick='opnameItem(${JSON.stringify(it.kode)})'>
      <div class="meta"><div class="t">${esc(it.namaObat)}</div>
      <div class="s">Sistem ${fmtNum(it.stokSistem)} → Fisik ${fmtNum(it.stokFisik)} · Selisih <b style="color:${sel<0?'var(--danger)':sel>0?'var(--info)':'var(--muted)'}">${sel>0?'+':''}${fmtNum(sel)}</b></div></div>
      <div style="font-size:18px;color:var(--muted)">✏️</div></div>`;
  }).join('');
}
async function submitOpname() {
  if (!state.cart.length) return;
  const sesiNama = ($('#opSesiNama').value || ('Opname ' + todayStr())).trim();
  const kategoriOpname = $('#opKategori').value;
  const sesiId = 'S' + new Date().toISOString().replace(/[-:.TZ]/g, '').slice(0, 14) + '-' + Math.random().toString(36).slice(2, 5);
  const payload = { sesiId, sesiNama, kategoriOpname, items: state.cart };

  if (navigator.onLine) {
    loading(true);
    try {
      const r = await api('saveOpname', payload);
      loading(false);
      if (r.ok) { toast(`Opname tersimpan (${r.jumlah} item)`, 'ok'); state.cart = []; await bootstrap(); navigate('history'); return; }
      toast(r.message || 'Gagal, disimpan offline', 'err');
    } catch (e) { loading(false); }
  }
  // simpan ke antrian offline
  await idbSet('pending', undefined, { localId: sesiId, payload, savedAt: new Date().toISOString() });
  state.cart = []; await refreshPending();
  toast('Disimpan offline. Akan sinkron saat online.', '');
  navigate('history');
}

/* ====== 13. ANTRIAN OFFLINE / SYNC ====== */
async function refreshPending() {
  const list = await idbAll('pending');
  state.pendingCount = list.length;
  const dot = $('#netdot'); dot.classList.toggle('off', !navigator.onLine);
}
async function syncPending() {
  if (!navigator.onLine) return toast('Masih offline', 'err');
  const list = await idbAll('pending');
  if (!list.length) return toast('Tidak ada yang perlu disinkron');
  loading(true); let ok = 0;
  for (const p of list) {
    try { const r = await api('saveOpname', p.payload); if (r.ok) { await idbDel('pending', p.localId); ok++; } } catch (e) {}
  }
  loading(false); await refreshPending(); await bootstrap();
  toast(`${ok} sesi tersinkron`, 'ok');
  if (state.page === 'history') renderHistory(); else if (state.page === 'dashboard') renderDashboard();
}

/* ====== 14. RIWAYAT OPNAME ====== */
async function renderHistory() {
  const c = $('#content');
  c.innerHTML = `${syncBanner()}<div id="histList"><div class="empty"><div class="spinner" style="border-color:rgba(20,158,90,.25);border-top-color:var(--green)"></div></div></div>`;
  let sessions = state.sessions;
  if (navigator.onLine) { try { const r = await api('getSessions', null); if (r.ok) { sessions = r.data; state.sessions = r.data; } } catch (e) {} }
  // tambahkan sesi pending (offline)
  const pend = await idbAll('pending');
  const pendCards = pend.map(p => `<div class="card" style="border-color:var(--warn)">
    <div class="row" style="align-items:center"><div class="meta" style="flex:1"><b>${esc(p.payload.sesiNama)}</b>
    <div class="hint">${p.payload.items.length} item · belum tersinkron</div></div>
    <span class="pill warn">offline</span></div></div>`).join('');
  $('#histList').innerHTML = pendCards + (sessions.length ? sessions.map(histCard).join('') : emptyBox('🕓', 'Belum ada riwayat opname'));
}
function histCard(s) {
  return `<div class="card" onclick='openSession(${JSON.stringify(s.sesiId)})'>
    <div style="display:flex;align-items:flex-start;gap:8px">
      <div style="flex:1">
        <b>${esc(s.sesiNama)}</b>
        <div class="hint">${esc(s.tanggal)} · ${esc(s.petugas)} · ${esc(s.kategoriOpname)}</div>
      </div>
      <span class="pill ${s.status==='APPLIED'?'green':'warn'}">${s.status==='APPLIED'?'diterapkan':'pending'}</span>
    </div>
    <div class="kv"><span class="k">Item</span><span class="v">${fmtNum(s.jumlahItem)}</span></div>
    <div class="kv"><span class="k">Total selisih</span><span class="v" style="color:${s.totalSelisih<0?'var(--danger)':'var(--green-d)'}">${fmtNum(s.totalSelisih)}</span></div>
    <div class="kv"><span class="k">Nilai selisih</span><span class="v">${rupiah(s.totalNilai)}</span></div>
  </div>`;
}
async function openSession(sesiId) {
  loading(true);
  let rows = [];
  try { const r = await api('getHistory', { sesiId }); if (r.ok) rows = r.data; } catch (e) {}
  loading(false);
  const s = state.sessions.find(x => x.sesiId === sesiId) || {};
  const isAdmin = state.user.role === 'admin';
  openSheet(`
    <h3>${esc(s.sesiNama||'Detail Opname')}</h3>
    <div class="hint">${esc(s.tanggal||'')} · ${esc(s.petugas||'')}</div>
    <div style="height:10px"></div>
    ${rows.map(r=>{
      const sel=num(r.selisih);
      return `<div class="listitem"><div class="meta"><div class="t">${esc(r.namaObat)}</div>
        <div class="s">Sistem ${fmtNum(r.stokSistem)} → Fisik ${fmtNum(r.stokFisik)} ${esc(r.satuan)} · Selisih <b style="color:${sel<0?'var(--danger)':sel>0?'var(--info)':'var(--muted)'}">${sel>0?'+':''}${fmtNum(sel)}</b></div>
        ${r.keterangan?`<div class="s">📝 ${esc(r.keterangan)}</div>`:''}
        ${num(r.rusakKadaluarsa)?`<div class="s" style="color:var(--danger)">Rusak/ED: ${fmtNum(r.rusakKadaluarsa)}</div>`:''}</div>
        <div style="text-align:right"><div class="s">${rupiah(r.nilaiSelisih)}</div></div></div>`;
    }).join('')||emptyBox('📄','Tidak ada data')}
    <div style="height:12px"></div>
    <button class="btn sec" onclick="exportSessionPDF(${JSON.stringify(sesiId)})">📄 Export PDF</button>
    <div style="height:8px"></div>
    <button class="btn sec" onclick="exportSessionXLS(${JSON.stringify(sesiId)})">📊 Export Excel</button>
    ${isAdmin && s.status!=='APPLIED' ? `<div style="height:8px"></div><button class="btn warn" onclick="applyAdjust(${JSON.stringify(sesiId)})">✔ Terapkan ke Stok Sistem</button>` : ''}
    ${isAdmin ? `<div style="height:8px"></div><button class="btn danger" onclick="delSession(${JSON.stringify(sesiId)})">🗑 Hapus Sesi</button>` : ''}
    <div style="height:8px"></div><button class="btn ghost" onclick="closeSheet()">Tutup</button>
  `);
  window._sessionRows = rows; window._sessionMeta = s;
}
async function applyAdjust(sesiId) {
  if (!confirm('Stok sistem akan diubah agar sama dengan stok fisik hasil opname ini. Lanjutkan?')) return;
  loading(true); const r = await api('applyAdjustment', { sesiId }); loading(false);
  if (r.ok) { toast(`${r.applied} stok diperbarui`, 'ok'); closeSheet(); await bootstrap(); renderHistory(); }
  else toast(r.message || 'Gagal', 'err');
}
async function delSession(sesiId) {
  if (!confirm('Hapus seluruh sesi opname ini?')) return;
  loading(true); const r = await api('deleteSession', { sesiId }); loading(false);
  if (r.ok) { toast('Sesi dihapus', 'ok'); closeSheet(); await bootstrap(); renderHistory(); }
  else toast(r.message || 'Gagal', 'err');
}

/* ====== 15. LAPORAN ====== */
async function renderReports() {
  const c = $('#content');
  c.innerHTML = `${syncBanner()}<div id="repBody"><div class="empty"><div class="spinner" style="border-color:rgba(20,158,90,.25);border-top-color:var(--green)"></div></div></div>`;
  let data = null;
  if (navigator.onLine) { try { const r = await api('getReports', null); if (r.ok) { data = r.data; await idbSet('kv', 'reports', data); } } catch (e) {} }
  if (!data) data = await idbGet('kv', 'reports') || localReports();
  window._reportData = data;
  const d = data.dashboard;
  $('#repBody').innerHTML = `
    <div class="tabs" id="repTabs">
      <button data-t="ringkas" class="active">Ringkasan</button>
      <button data-t="expired">Expired</button>
      <button data-t="selisih">Selisih</button>
    </div>
    <div id="repPane"></div>`;
  $$('#repTabs button').forEach(b => b.onclick = () => { $$('#repTabs button').forEach(x => x.classList.remove('active')); b.classList.add('active'); repPane(b.dataset.t); });
  repPane('ringkas');
}
function localReports() {
  // fallback dari master cache (offline)
  const today = new Date(); const out = { dashboard: {}, expired: [], exp30: [], exp60: [], exp90: [], selisihBesar: [] };
  let nilai = 0, minus = 0;
  state.master.forEach(m => {
    nilai += num(m.stokSistem) * num(m.hargaBeli); if (num(m.stokSistem) < 0) minus++;
    const dd = daysUntil(m.expired);
    if (dd !== null) { const it = { kode: m.kode, nama: m.nama, batch: m.batch, expired: toISO(m.expired), sisaHari: dd, stok: num(m.stokSistem), rak: m.rak };
      if (dd < 0) out.expired.push(it); else if (dd <= 30) out.exp30.push(it); else if (dd <= 60) out.exp60.push(it); else if (dd <= 90) out.exp90.push(it); }
  });
  out.dashboard = { totalItem: state.master.length, totalNilaiStok: nilai, itemHampirExpired: out.exp30.length + out.exp60.length + out.exp90.length, itemExpired: out.expired.length, itemMinus: minus };
  return out;
}
function repPane(t) {
  const data = window._reportData; const pane = $('#repPane');
  if (t === 'ringkas') {
    const d = data.dashboard;
    pane.innerHTML = `
      <div class="stat-grid">
        <div class="stat"><div class="v">${fmtNum(d.totalItem)}</div><div class="l">Total Item</div></div>
        <div class="stat info"><div class="v" style="font-size:17px">${rupiah(d.totalNilaiStok)}</div><div class="l">Nilai Stok</div></div>
        <div class="stat warn"><div class="v">${fmtNum(d.itemHampirExpired)}</div><div class="l">Hampir Expired</div></div>
        <div class="stat danger"><div class="v">${fmtNum(d.itemExpired)}</div><div class="l">Expired</div></div>
      </div>
      <div class="card"><h3>Export Laporan Stok</h3>
        <div class="row"><button class="btn sec" onclick="exportStockPDF()">📄 PDF</button>
        <button class="btn sec" onclick="exportStockXLS()">📊 Excel</button></div></div>`;
  } else if (t === 'expired') {
    const groups = [['Sudah Expired', data.expired, 'danger'], ['≤ 30 hari', data.exp30, 'danger'], ['31–60 hari', data.exp60, 'warn'], ['61–90 hari', data.exp90, 'warn']];
    pane.innerHTML = groups.map(([title, arr, cls]) => `
      <div class="section-title">${title} (${arr.length})</div>
      ${arr.length ? arr.map(x => `<div class="listitem"><div class="meta"><div class="t">${esc(x.nama)}</div>
        <div class="s">${esc(x.kode)} · Batch ${esc(x.batch||'-')} · Exp ${esc(x.expired)} · Stok ${fmtNum(x.stok)}</div></div>
        <span class="pill ${cls}">${x.sisaHari<0?'lewat '+Math.abs(x.sisaHari)+' hr':x.sisaHari+' hr'}</span></div>`).join('') : '<div class="hint" style="margin:0 4px 10px">— tidak ada —</div>'}`).join('') +
      `<div style="height:8px"></div><button class="btn sec" onclick="exportExpiredPDF()">📄 Export Daftar Expired (PDF)</button>`;
  } else {
    const arr = data.selisihBesar || [];
    pane.innerHTML = `<div class="hint" style="margin:0 4px 8px">Selisih besar pada opname terakhir (ambang ±${state.settings.thresholdSelisih||5})</div>` +
      (arr.length ? arr.map(x => `<div class="listitem"><div class="meta"><div class="t">${esc(x.nama)}</div>
        <div class="s">Sistem ${fmtNum(x.sistem)} → Fisik ${fmtNum(x.fisik)} · ${esc(x.keterangan||'')}</div></div>
        <div style="text-align:right"><b style="color:${x.selisih<0?'var(--danger)':'var(--info)'}">${x.selisih>0?'+':''}${fmtNum(x.selisih)}</b><div class="s">${rupiah(x.nilai)}</div></div></div>`).join('') : emptyBox('✅', 'Tidak ada selisih besar'));
  }
}

/* ====== 16. EXPORT PDF / EXCEL ====== */
function ensureLib(name) {
  if (name === 'pdf') return window.jspdf;
  if (name === 'xlsx') return window.XLSX;
}
function exportStockPDF() {
  const L = ensureLib('pdf'); if (!L) return toast('Library PDF belum termuat (perlu online sekali)', 'err');
  const doc = new L.jsPDF();
  doc.setFontSize(14); doc.text((state.settings.namaApotek || 'Apotek Ellise') + ' — Laporan Stok', 14, 16);
  doc.setFontSize(9); doc.text('Tanggal: ' + todayStr(), 14, 22);
  doc.autoTable({ startY: 26, styles: { fontSize: 8 }, headStyles: { fillColor: [20, 158, 90] },
    head: [['Kode', 'Nama', 'Satuan', 'Stok', 'H.Beli', 'Nilai', 'Rak', 'Exp']],
    body: state.master.map(m => [m.kode, m.nama, m.satuan, fmtNum(m.stokSistem), fmtNum(m.hargaBeli), fmtNum(num(m.stokSistem) * num(m.hargaBeli)), m.rak, toISO(m.expired)]) });
  doc.save('Laporan_Stok_' + Date.now() + '.pdf');
}
function exportStockXLS() {
  const X = ensureLib('xlsx'); if (!X) return toast('Library Excel belum termuat', 'err');
  const rows = state.master.map(m => ({ Kode: m.kode, Nama: m.nama, Kategori: m.kategori, Satuan: m.satuan, Bentuk: m.bentuk,
    Stok: num(m.stokSistem), HargaBeli: num(m.hargaBeli), Nilai: num(m.stokSistem) * num(m.hargaBeli), Rak: m.rak, Batch: m.batch, Expired: toISO(m.expired) }));
  const ws = X.utils.json_to_sheet(rows); const wb = X.utils.book_new(); X.utils.book_append_sheet(wb, ws, 'Stok');
  X.writeFile(wb, 'Laporan_Stok_' + Date.now() + '.xlsx');
}
function exportExpiredPDF() {
  const L = ensureLib('pdf'); if (!L) return toast('Library PDF belum termuat', 'err');
  const data = window._reportData; const doc = new L.jsPDF();
  doc.setFontSize(14); doc.text('Daftar Obat Hampir/Sudah Expired', 14, 16);
  const all = [...data.expired.map(x => ['LEWAT', x]), ...data.exp30.map(x => ['≤30', x]), ...data.exp60.map(x => ['≤60', x]), ...data.exp90.map(x => ['≤90', x])];
  doc.autoTable({ startY: 22, styles: { fontSize: 8 }, headStyles: { fillColor: [224, 168, 0] },
    head: [['Status', 'Kode', 'Nama', 'Batch', 'Expired', 'Sisa Hari', 'Stok']],
    body: all.map(([s, x]) => [s, x.kode, x.nama, x.batch, x.expired, x.sisaHari, fmtNum(x.stok)]) });
  doc.save('Obat_Expired_' + Date.now() + '.pdf');
}
function exportSessionPDF(sesiId) {
  const L = ensureLib('pdf'); if (!L) return toast('Library PDF belum termuat', 'err');
  const rows = window._sessionRows || []; const s = window._sessionMeta || {};
  const doc = new L.jsPDF();
  doc.setFontSize(13); doc.text('Berita Acara Stock Opname', 14, 15);
  doc.setFontSize(9);
  doc.text((state.settings.namaApotek || 'Apotek Ellise') + ' · ' + (s.sesiNama || ''), 14, 21);
  doc.text('Petugas: ' + (s.petugas || '') + '   Tanggal: ' + (s.tanggal || ''), 14, 26);
  doc.autoTable({ startY: 30, styles: { fontSize: 8 }, headStyles: { fillColor: [20, 158, 90] },
    head: [['Kode', 'Nama', 'Sistem', 'Fisik', 'Selisih', 'Nilai', 'Ket']],
    body: rows.map(r => [r.kode, r.namaObat, fmtNum(r.stokSistem), fmtNum(r.stokFisik), fmtNum(r.selisih), fmtNum(r.nilaiSelisih), r.keterangan || '']) });
  const y = doc.lastAutoTable.finalY + 16;
  doc.text('Petugas Opname', 20, y); doc.text('Mengetahui (APA/Pemilik)', 120, y);
  doc.text('(__________________)', 20, y + 22); doc.text('(__________________)', 120, y + 22);
  doc.save('BA_Opname_' + sesiId + '.pdf');
}
function exportSessionXLS(sesiId) {
  const X = ensureLib('xlsx'); if (!X) return toast('Library Excel belum termuat', 'err');
  const rows = (window._sessionRows || []).map(r => ({ Kode: r.kode, Nama: r.namaObat, Satuan: r.satuan, Sistem: num(r.stokSistem),
    Fisik: num(r.stokFisik), Selisih: num(r.selisih), Nilai: num(r.nilaiSelisih), Batch: r.batch, Expired: r.expired, Keterangan: r.keterangan }));
  const ws = X.utils.json_to_sheet(rows); const wb = X.utils.book_new(); X.utils.book_append_sheet(wb, ws, 'Opname');
  X.writeFile(wb, 'Opname_' + sesiId + '.xlsx');
}

/* ====== 17. RAK / ZONA ====== */
function renderRak() {
  const c = $('#content');
  c.innerHTML = `<div id="rakList">${state.rak.map(r => `<div class="listitem" onclick='rakForm(${JSON.stringify(r.kodeRak)})'>
    <div class="meta"><div class="t">${esc(r.kodeRak)} · ${esc(r.namaRak)}</div><div class="s">${esc(r.zona||'')} · ${esc(r.keterangan||'')}</div></div>
    <div style="color:var(--muted)">›</div></div>`).join('') || emptyBox('🗄️', 'Belum ada rak')}</div>`;
  const fab = $('#fab'); fab.classList.remove('hidden'); fab.onclick = () => rakForm();
}
function rakForm(kode) {
  const r = kode ? state.rak.find(x => x.kodeRak === kode) : {};
  openSheet(`<h3>${kode ? 'Edit' : 'Tambah'} Rak</h3>
    <label>Kode Rak *</label><input id="r_kode" value="${esc(r.kodeRak||'')}" ${kode?'readonly':''} placeholder="A1">
    <label>Nama Rak</label><input id="r_nama" value="${esc(r.namaRak||'')}" placeholder="Rak A Baris 1">
    <label>Zona</label><input id="r_zona" value="${esc(r.zona||'')}" placeholder="Zona A - OTC">
    <label>Keterangan</label><input id="r_ket" value="${esc(r.keterangan||'')}">
    <div style="height:14px"></div><button class="btn" onclick="saveRak()">💾 Simpan</button>
    ${kode && state.user.role==='admin'?`<div style="height:8px"></div><button class="btn danger" onclick="delRak(${JSON.stringify(kode)})">🗑 Hapus</button>`:''}
    <div style="height:8px"></div><button class="btn ghost" onclick="closeSheet()">Batal</button>`);
}
async function saveRak() {
  const o = { kodeRak: $('#r_kode').value.trim(), namaRak: $('#r_nama').value.trim(), zona: $('#r_zona').value.trim(), keterangan: $('#r_ket').value.trim() };
  if (!o.kodeRak) return toast('Kode rak wajib', 'err');
  loading(true); const r = await api('saveRak', o); loading(false);
  if (r.ok) { toast('Rak disimpan', 'ok'); closeSheet(); await bootstrap(); renderRak(); } else toast(r.message || 'Gagal', 'err');
}
async function delRak(kode) {
  if (!confirm('Hapus rak ini?')) return;
  loading(true); const r = await api('deleteRak', { kodeRak: kode }); loading(false);
  if (r.ok) { toast('Dihapus', 'ok'); closeSheet(); await bootstrap(); renderRak(); } else toast(r.message || 'Gagal', 'err');
}

/* ====== 18. PENGATURAN & USERS ====== */
function renderSettings() {
  const s = state.settings; const c = $('#content');
  c.innerHTML = `<div class="card"><h3>Pengaturan Apotek</h3>
    <label>Nama Apotek</label><input id="s_nama" value="${esc(s.namaApotek||'')}">
    <label>Alamat</label><input id="s_alamat" value="${esc(s.alamat||'')}">
    <div class="grid2">
      <div><label>Ambang selisih besar</label><input id="s_thr" type="number" value="${esc(s.thresholdSelisih||5)}"></div>
      <div><label>Peringatan expired (hari)</label><input id="s_exp" type="number" value="${esc(s.expWarnHari||90)}"></div>
    </div>
    <label>Simbol mata uang</label><input id="s_cur" value="${esc(s.mataUang||'Rp')}">
    <div style="height:14px"></div>
    ${state.user.role==='admin'?'<button class="btn" onclick="saveSettings()">💾 Simpan Pengaturan</button>':'<div class="hint">Hanya admin yang dapat mengubah pengaturan.</div>'}
  </div>
  <div class="card"><h3>Lainnya</h3>
    <button class="btn sec" onclick="navigate('rak')">🗄️ Manajemen Rak</button>
    ${state.user.role==='admin'?'<div style="height:8px"></div><button class="btn sec" onclick="navigate(\'users\')">👥 Akun Pengguna</button>':''}
    <div style="height:8px"></div><button class="btn ghost" onclick="syncPending()">🔄 Sinkron data offline (${state.pendingCount})</button>
    <div style="height:8px"></div><button class="btn danger" onclick="logout()">🚪 Keluar</button>
  </div>
  <div class="hint" style="text-align:center;margin-top:6px">Apotek Ellise · Stock Opname v1.0</div>`;
}
async function saveSettings() {
  const o = { namaApotek: $('#s_nama').value.trim(), alamat: $('#s_alamat').value.trim(),
    thresholdSelisih: $('#s_thr').value, expWarnHari: $('#s_exp').value, mataUang: $('#s_cur').value.trim() };
  loading(true); const r = await api('saveSettings', o); loading(false);
  if (r.ok) { state.settings = r.data; applySettings(); toast('Pengaturan disimpan', 'ok'); }
  else toast(r.message || 'Gagal', 'err');
}
async function renderUsers() {
  const c = $('#content');
  c.innerHTML = `<div id="uList"><div class="empty"><div class="spinner" style="border-color:rgba(20,158,90,.25);border-top-color:var(--green)"></div></div></div>`;
  const r = await api('getUsers', null);
  if (!r.ok) { c.innerHTML = emptyBox('🔒', r.message || 'Akses ditolak'); return; }
  $('#uList').innerHTML = r.data.map(u => `<div class="listitem" onclick='userForm(${JSON.stringify(u.username)})'>
    <div class="meta"><div class="t">${esc(u.nama)} ${u.role==='admin'?'<span class="pill green">admin</span>':''}</div>
    <div class="s">@${esc(u.username)} · ${u.aktif==='TIDAK'?'<span class="pill gray">nonaktif</span>':'aktif'}</div></div>
    <div style="color:var(--muted)">›</div></div>`).join('');
  window._users = r.data;
  const fab = $('#fab'); fab.classList.remove('hidden'); fab.onclick = () => userForm();
}
function userForm(username) {
  const u = username ? (window._users || []).find(x => x.username === username) : {};
  openSheet(`<h3>${username ? 'Edit' : 'Tambah'} Akun</h3>
    <label>Username *</label><input id="u_user" value="${esc(u.username||'')}" ${username?'readonly':''}>
    <label>Nama Lengkap</label><input id="u_nama" value="${esc(u.nama||'')}">
    <label>Password ${username?'(kosongkan jika tidak diubah)':''}</label><input id="u_pass" type="text" placeholder="${username?'•••• (tetap)':'password'}">
    <div class="grid2">
      <div><label>Role</label><select id="u_role"><option ${u.role==='staff'?'selected':''}>staff</option><option ${u.role==='admin'?'selected':''}>admin</option></select></div>
      <div><label>Aktif</label><select id="u_aktif"><option ${u.aktif!=='TIDAK'?'selected':''} value="YA">Ya</option><option ${u.aktif==='TIDAK'?'selected':''} value="TIDAK">Tidak</option></select></div>
    </div>
    <div style="height:14px"></div><button class="btn" onclick="saveUser()">💾 Simpan</button>
    ${username?`<div style="height:8px"></div><button class="btn danger" onclick="delUser(${JSON.stringify(username)})">🗑 Hapus</button>`:''}
    <div style="height:8px"></div><button class="btn ghost" onclick="closeSheet()">Batal</button>`);
}
async function saveUser() {
  const o = { username: $('#u_user').value.trim(), nama: $('#u_nama').value.trim(), password: $('#u_pass').value,
    role: $('#u_role').value, aktif: $('#u_aktif').value };
  if (!o.username) return toast('Username wajib', 'err');
  loading(true); const r = await api('saveUser', o); loading(false);
  if (r.ok) { toast('Akun disimpan', 'ok'); closeSheet(); renderUsers(); } else toast(r.message || 'Gagal', 'err');
}
async function delUser(username) {
  if (!confirm('Hapus akun ini?')) return;
  loading(true); const r = await api('deleteUser', { username }); loading(false);
  if (r.ok) { toast('Dihapus', 'ok'); closeSheet(); renderUsers(); } else toast(r.message || 'Gagal', 'err');
}

/* ====== 19. BARCODE SCANNER (ZXing) ====== */
let _zxing = null;
async function startScan(onResult) {
  if (!window.ZXing) return toast('Library scan belum termuat (perlu online sekali)', 'err');
  openSheet(`<h3>📷 Scan Barcode</h3><div id="scanner"><video id="scanVideo" style="width:100%;height:100%;object-fit:cover"></video></div>
    <button class="btn ghost" onclick="stopScan()">Tutup Kamera</button>`);
  try {
    _zxing = new ZXing.BrowserMultiFormatReader();
    const devices = await _zxing.listVideoInputDevices();
    const back = devices.find(d => /back|belakang|rear|environment/i.test(d.label)) || devices[devices.length - 1];
    _zxing.decodeFromVideoDevice(back ? back.deviceId : undefined, 'scanVideo', (res, err) => {
      if (res) { const code = res.getText(); stopScan(); onResult(code); }
    });
  } catch (e) { toast('Kamera tidak dapat diakses', 'err'); }
}
function stopScan() { if (_zxing) { try { _zxing.reset(); } catch (e) {} _zxing = null; } closeSheet(); }
function scanTo(inputId, after) {
  startScan(code => { const el = $('#' + inputId); if (el) { el.value = code; el.dispatchEvent(new Event('input')); } if (after) after(); toast('Barcode: ' + code, 'ok'); });
}
function scanOpname() {
  startScan(code => {
    const m = state.master.find(x => String(x.barcode) === String(code) || String(x.kode) === String(code));
    if (m) { toast('Ditemukan: ' + m.nama, 'ok'); opnameItem(m.kode); }
    else toast('Barcode tidak terdaftar: ' + code, 'err');
  });
}

/* ====== 20. UTIL UI ====== */
function emptyBox(emoji, txt) { return `<div class="empty"><div class="e">${emoji}</div>${esc(txt)}</div>`; }
function toggleTheme() {
  const cur = document.documentElement.getAttribute('data-theme');
  const next = cur === 'dark' ? '' : 'dark';
  document.documentElement.setAttribute('data-theme', next);
  $('#btnTheme').textContent = next === 'dark' ? '☀️' : '🌙';
  $('#meta-theme') && null; document.querySelector('meta[name=theme-color]').setAttribute('content', next === 'dark' ? '#10241a' : '#149e5a');
  localStorage.setItem('theme', next);
}
function openMenu() {
  openSheet(`<h3>Menu</h3>
    <button class="btn sec" onclick="closeSheet();navigate('rak')">🗄️ Manajemen Rak</button>
    <div style="height:8px"></div><button class="btn sec" onclick="closeSheet();navigate('settings')">⚙️ Pengaturan</button>
    ${state.user.role==='admin'?'<div style="height:8px"></div><button class="btn sec" onclick="closeSheet();navigate(\'users\')">👥 Akun Pengguna</button>':''}
    <div style="height:8px"></div><button class="btn ghost" onclick="closeSheet();syncPending()">🔄 Sinkron (${state.pendingCount})</button>
    <div style="height:8px"></div><button class="btn danger" onclick="logout()">🚪 Keluar</button>`);
}

/* ====== 21. EVENT BINDING & INIT ====== */
$('#btnLogin').addEventListener('click', doLogin);
$('#liPass').addEventListener('keydown', e => { if (e.key === 'Enter') doLogin(); });
$('#btnTheme').addEventListener('click', toggleTheme);
$('#btnMenu').addEventListener('click', openMenu);
$$('.bottomnav button').forEach(b => b.addEventListener('click', () => navigate(b.dataset.page)));
window.addEventListener('online', () => { state.online = true; refreshPending(); if (state.pendingCount) syncPending(); toast('Kembali online', 'ok'); });
window.addEventListener('offline', () => { state.online = false; $('#netdot').classList.add('off'); toast('Mode offline', ''); });

// expose untuk onclick inline
Object.assign(window, { navigate, obatForm, saveObat, delObat, opnameItem, addToCart, removeFromCart, clearCart, submitOpname,
  calcUpdate, syncPending, openSession, applyAdjust, delSession, exportSessionPDF, exportSessionXLS, exportStockPDF, exportStockXLS,
  exportExpiredPDF, rakForm, saveRak, delRak, saveSettings, renderUsers, userForm, saveUser, delUser, scanTo, scanOpname, stopScan,
  closeSheet, onOpnameFilterChange });

(async function init() {
  const th = localStorage.getItem('theme'); if (th === 'dark') { document.documentElement.setAttribute('data-theme', 'dark'); $('#btnTheme').textContent = '☀️'; document.querySelector('meta[name=theme-color]').setAttribute('content', '#10241a'); }
  if ('serviceWorker' in navigator) { try { await navigator.serviceWorker.register('sw.js'); } catch (e) {} }
  const sess = await idbGet('kv', 'session');
  if (sess && sess.token) { state.user = sess.user; state.token = sess.token; await afterLogin(!navigator.onLine); }
})();
