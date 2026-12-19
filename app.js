/* ============================================================
 *  キャンプしおり — フロントエンド（app.js）
 * ============================================================ */
'use strict';

const APP_VERSION = '2.0.0';
const APP_UPDATED = '2026-12-19';
const CFG = Object.assign({ GAS_URL: '', APP_URL: '', EARTH_BG_VIDEO: '', EARTH_BG_POSTER: '', DEFAULT_VOICE: 'Kore' },
  window.APP_CONFIG || {});
const GAS_URL = String(CFG.GAS_URL || '').trim();
const GAS_READY = /^https:\/\/script\.google\.com\/.+\/exec/.test(GAS_URL) && !/XXXX/.test(GAS_URL);
const APP_URL = (CFG.APP_URL || (location.origin + location.pathname)).replace(/index\.html$/, '');

const LS = { token: 'cs_token', member: 'cs_member', ai: 'cs_ai', checks: 'cs_checks_' };
const S = {
  token: localStorage.getItem(LS.token) || '',
  member: safeJson(localStorage.getItem(LS.member)) || null,
  gasVersion: '',
  trips: [], shared: [],
  trip: null, role: '', files: [],
  recip: null, // 公開相手編集中 { tripId, selected:[{id,nickname}] }
  narrBlob: null,
};

const $ = id => document.getElementById(id);
function safeJson(s) { try { return JSON.parse(s); } catch (e) { return null; } }
function esc(s) { return String(s == null ? '' : s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c])); }
function genId() { return Date.now().toString(36) + Math.random().toString(36).slice(2, 7); }

// ============================================================
//  UI ユーティリティ
// ============================================================
let toastTimer;
function toast(msg, ms) {
  const el = $('toast'); el.textContent = msg; el.classList.add('show');
  clearTimeout(toastTimer); toastTimer = setTimeout(() => el.classList.remove('show'), ms || 2800);
}
function loading(on, msg) { $('loading').hidden = !on; $('loading-msg').textContent = msg || '通信中…'; }
function openModal(id) { $(id).classList.add('open'); }
function closeModal(id) { $(id).classList.remove('open'); }
function confirmBox(title, msg, okLabel) {
  return new Promise(res => {
    $('confirm-title').textContent = title; $('confirm-msg').textContent = msg || '';
    $('confirm-yes').textContent = okLabel || 'OK';
    const ov = $('confirm-overlay'); ov.classList.add('open');
    const done = v => { ov.classList.remove('open'); $('confirm-yes').onclick = $('confirm-no').onclick = null; res(v); };
    $('confirm-yes').onclick = () => done(true); $('confirm-no').onclick = () => done(false);
  });
}
function showScreen(name) {
  ['auth', 'app', 'trip'].forEach(n => $(n + '-screen').hidden = n !== name);
}

// ============================================================
//  API（GAS）
// ============================================================
async function api(action, data, opt) {
  opt = opt || {};
  if (!GAS_READY) throw new Error('config.js の GAS_URL が設定されていません');
  if (!opt.silent) loading(true, opt.msg);
  try {
    const res = await fetch(GAS_URL, {
      method: 'POST', redirect: 'follow',
      headers: { 'Content-Type': 'text/plain;charset=utf-8' },
      body: JSON.stringify(Object.assign({ action: action, token: S.token }, data || {})),
    });
    const j = await res.json();
    if (j.gasVersion) setGasVersion(j.gasVersion);
    if (!j.ok) {
      if (j.code === 'AUTH') { forceLogout(j.error); }
      else if (j.code === 'MUST_CHANGE') { openPwModal(true); }
      const err = new Error(j.error || 'エラーが発生しました'); err.code = j.code; throw err;
    }
    return j;
  } catch (e) {
    if (e instanceof TypeError) throw new Error('サーバーに接続できませんでした（通信状態・GAS URLを確認してください）');
    throw e;
  } finally {
    if (!opt.silent) loading(false);
  }
}

function setGasVersion(v) {
  S.gasVersion = v;
  renderVersions();
}
function versionText() {
  return 'アプリ v' + APP_VERSION + '（' + APP_UPDATED + '）／ サーバー ' +
    (S.gasVersion ? 'v' + S.gasVersion : (GAS_READY ? '確認中…' : '未設定'));
}
function renderVersions() {
  ['login-version', 'menu-version', 'help-version'].forEach(id => { const el = $(id); if (el) el.textContent = versionText(); });
}
async function fetchGasVersion() {
  if (!GAS_READY) {
    $('login-version').innerHTML = esc(versionText()) + '<br><span style="color:#e05555">⚠️ config.js の GAS_URL を設定してください</span>';
    return;
  }
  try {
    const r = await fetch(GAS_URL + '?v=' + Date.now(), { redirect: 'follow' });
    const j = await r.json();
    if (j.version) setGasVersion(j.version);
  } catch (e) { $('login-version').textContent = versionText().replace('確認中…', '接続できません'); }
}

// ============================================================
//  認証
// ============================================================
function setSession(token, member) {
  S.token = token || ''; S.member = member || null;
  if (token) localStorage.setItem(LS.token, token); else localStorage.removeItem(LS.token);
  if (member) localStorage.setItem(LS.member, JSON.stringify(member)); else localStorage.removeItem(LS.member);
}

function forceLogout(msg) {
  setSession('', null);
  document.querySelectorAll('.modal-overlay.open').forEach(m => m.classList.remove('open'));
  showScreen('auth');
  if (msg) toast(msg, 4000);
}

function switchAuth(name) {
  document.querySelectorAll('.seg-btn').forEach(b => b.classList.toggle('active', b.dataset.auth === name));
  ['login', 'register', 'forgot'].forEach(n => $('form-' + n).hidden = n !== name);
}

async function doLogin(e) {
  e.preventDefault();
  try {
    const j = await api('login', { email: $('li-email').value.trim(), password: $('li-pw').value }, { msg: 'ログイン中…' });
    setSession(j.token, j.member);
    $('li-pw').value = '';
    if (j.mustChange) { openPwModal(true); return; }
    enterApp();
  } catch (err) { toast('⚠️ ' + err.message, 4500); }
}

async function doRegister(e) {
  e.preventDefault();
  const agree = {};
  document.querySelectorAll('[data-agree]').forEach(c => agree[c.dataset.agree] = c.checked);
  try {
    const j = await api('register', { nickname: $('rg-nick').value.trim(), email: $('rg-email').value.trim(), agree: agree }, { msg: '登録中…' });
    toast('📧 ' + j.message, 6000);
    $('li-email').value = $('rg-email').value.trim();
    $('form-register').reset(); updateAgree();
    switchAuth('login');
  } catch (err) { toast('⚠️ ' + err.message, 4500); }
}

async function doForgot(e) {
  e.preventDefault();
  try {
    const j = await api('forgotPassword', { email: $('fg-email').value.trim() }, { msg: '送信中…' });
    toast('📧 ' + j.message, 6000);
    $('li-email').value = $('fg-email').value.trim();
    switchAuth('login');
  } catch (err) { toast('⚠️ ' + err.message, 4500); }
}

function updateAgree() {
  const all = [...document.querySelectorAll('[data-agree]')].every(c => c.checked);
  $('rg-submit').disabled = !all;
}

function openPwModal(force) {
  $('pw-force-note').hidden = !force;
  $('pw-close').hidden = !!force;
  $('pw-logout').hidden = !force;
  $('pw-modal-title').textContent = force ? '🔑 新しいパスワードの設定' : '🔑 パスワード変更';
  $('pw-cur-label').textContent = force ? '仮パスワード（メールに記載）' : '現在のパスワード';
  ['pw-cur', 'pw-new', 'pw-new2'].forEach(id => { $(id).value = ''; $(id).type = 'password'; });
  $('pw-modal').dataset.force = force ? '1' : '';
  showScreen(force ? 'auth' : (S.trip && !$('trip-screen').hidden ? 'trip' : 'app'));
  closeModal('user-modal');
  openModal('pw-modal');
}

async function doChangePw() {
  const cur = $('pw-cur').value, n1 = $('pw-new').value, n2 = $('pw-new2').value;
  if (n1 !== n2) { toast('⚠️ 新しいパスワードが一致しません'); return; }
  if (n1.length < 8 || !/[A-Za-z]/.test(n1) || !/\d/.test(n1)) { toast('⚠️ 8文字以上で、英字と数字を両方含めてください'); return; }
  try {
    const j = await api('changePassword', { currentPassword: cur, newPassword: n1 }, { msg: '変更中…' });
    const force = $('pw-modal').dataset.force === '1';
    closeModal('pw-modal');
    toast('✅ ' + j.message);
    if (j.member) setSession(S.token, j.member);
    if (force) enterApp();
  } catch (err) { toast('⚠️ ' + err.message, 4500); }
}

async function logout() {
  try { await api('logout', {}, { silent: true }); } catch (e) {}
  closeModal('user-modal');
  forceLogout('ログアウトしました');
}

// ============================================================
//  メイン画面
// ============================================================
function deepLinkTripId() { return new URLSearchParams(location.search).get('trip'); }

async function enterApp() {
  $('user-nick').textContent = S.member ? S.member.nickname : '';
  $('user-modal-name').textContent = '👤 ' + (S.member ? S.member.nickname + ' さん' : '');
  showScreen('app');
  await refreshLists();
  const tid = deepLinkTripId();
  if (tid) {
    history.replaceState(null, '', location.pathname);
    openTrip(tid);
  }
}

async function refreshLists() {
  try {
    const [a, b] = await Promise.all([api('listTrips', {}, { silent: true }), api('sharedTrips', {}, { silent: true })]);
    S.trips = a.trips || []; S.shared = b.trips || [];
  } catch (e) { toast('⚠️ ' + e.message); }
  renderMine(); renderShared(); renderPublish();
}

function navTo(name) {
  document.querySelectorAll('#app-screen .nav-btn').forEach(b => b.classList.toggle('active', b.dataset.nav === name));
  document.querySelectorAll('#app-screen .panel').forEach(p => p.classList.toggle('active', p.id === 'panel-' + name));
  document.querySelector('#app-screen .app-main').scrollTop = 0;
}

function dateRange(t) {
  if (!t.startDate) return '日付未定';
  return t.startDate === t.endDate || !t.endDate ? t.startDate : t.startDate + ' 〜 ' + t.endDate.slice(5);
}

function tripCardHtml(t, shared) {
  const pub = t.isPublic ? '<span class="badge pub">公開中</span>' : '<span class="badge priv">非公開</span>';
  return `<div class="trip-card" data-open-trip="${esc(t.id)}">
    <div class="t-title">${esc(t.title)}</div>
    <div class="t-meta">${t.style ? `<span class="badge style">${esc(t.style)}</span>` : ''}${shared ? '' : pub}
      ${esc(dateRange(t))}${shared ? ' ／ 作成：' + esc(t.ownerName) : (t.isPublic ? ' ／ 公開相手 ' + t.sharedWith.length + '人' : '')}</div>
  </div>`;
}

function renderMine() {
  $('mine-list').innerHTML = S.trips.length ? S.trips.map(t => tripCardHtml(t, false)).join('')
    : '<div class="empty"><div class="icon">🌲</div><p>まだしおりがありません。<br>「＋ 新しいしおり」か「✨ AIで作る」から始めましょう。</p></div>';
}
function renderShared() {
  $('shared-list').innerHTML = S.shared.length ? S.shared.map(t => tripCardHtml(t, true)).join('')
    : '<div class="empty"><div class="icon">👥</div><p>あなたに公開されているしおりはまだありません。</p></div>';
}
function renderPublish() {
  const pubN = S.trips.filter(t => t.isPublic).length;
  $('pub-summary').innerHTML = `<div><b>${pubN}</b>公開中</div><div><b>${S.trips.length - pubN}</b>非公開</div>`;
  $('publish-list').innerHTML = S.trips.length ? S.trips.map(t => `
    <div class="pub-row">
      <div class="pub-head">
        <div class="t-title">${esc(t.title)}</div>
        <span class="switch-label">${t.isPublic ? '公開' : '非公開'}</span>
        <label class="switch"><input type="checkbox" data-pub-toggle="${esc(t.id)}" ${t.isPublic ? 'checked' : ''}><span></span></label>
      </div>
      <div class="t-meta muted">${esc(dateRange(t))}</div>
      <div class="chips">${t.sharedWith.length ? t.sharedWith.map(m => `<span class="chip">👤 ${esc(m.nickname)}</span>`).join('')
        : '<span class="muted">公開相手が未指定です（公開にしても誰も見られません）</span>'}</div>
      <div class="pub-actions">
        <button data-edit-recip="${esc(t.id)}">👥 公開相手を編集</button>
        <button data-share-trip="${esc(t.id)}">📤 LINEなどで送る</button>
        <button data-open-trip="${esc(t.id)}">📖 開く</button>
      </div>
    </div>`).join('') : '<div class="empty"><div class="icon">🔐</div><p>しおりを作るとここで公開を管理できます。</p></div>';
}

async function togglePublic(id, checked) {
  const t = S.trips.find(x => x.id === id);
  if (checked && t && !t.sharedWith.length) {
    toast('👥 公開相手も指定してください（未指定だと誰も見られません）', 4000);
  }
  try {
    await api('setPublic', { id: id, isPublic: checked }, { msg: checked ? '公開にしています…' : '非公開にしています…' });
    if (t) t.isPublic = checked;
    if (S.trip && S.trip.id === id) { S.trip.isPublic = checked; renderTripSub(); }
    toast(checked ? '🔓 公開にしました' : '🔒 非公開にしました');
  } catch (e) { toast('⚠️ ' + e.message); }
  renderMine(); renderPublish();
}

// ============================================================
//  公開相手の編集
// ============================================================
function openRecip(tripId) {
  const t = S.trips.find(x => x.id === tripId) || (S.trip && S.trip.id === tripId ? S.trip : null);
  if (!t) return;
  S.recip = { tripId: tripId, selected: (t.sharedWith || []).map(m => ({ id: m.id, nickname: m.nickname })) };
  $('recip-q').value = ''; $('recip-results').innerHTML = '';
  renderRecip(); openModal('recip-modal');
}
function renderRecip() {
  const sel = S.recip.selected;
  $('recip-selected').innerHTML = sel.length ? sel.map(m =>
    `<span class="chip">👤 ${esc(m.nickname)}<button data-recip-del="${esc(m.id)}" aria-label="外す">✕</button></span>`).join('')
    : '<span class="muted">まだ誰もいません</span>';
  const recent = {};
  S.trips.forEach(t => t.sharedWith.forEach(m => recent[m.id] = m.nickname));
  const list = Object.keys(recent).filter(id => !sel.some(s => s.id === id));
  $('recip-recent').innerHTML = list.length ? list.map(id =>
    `<span class="chip add" data-recip-add="${esc(id)}" data-nick="${esc(recent[id])}">＋ ${esc(recent[id])}</span>`).join('')
    : '<span class="muted">なし</span>';
}
async function searchRecip() {
  const q = $('recip-q').value.trim();
  if (q.length < 2) { toast('2文字以上で検索してください'); return; }
  try {
    const j = await api('searchMembers', { q: q }, { msg: '検索中…' });
    const list = (j.members || []).filter(m => !S.recip.selected.some(s => s.id === m.id));
    $('recip-results').innerHTML = list.length ? list.map(m =>
      `<span class="chip add" data-recip-add="${esc(m.id)}" data-nick="${esc(m.nickname)}">＋ ${esc(m.nickname)}</span>`).join('')
      : '<span class="muted">見つかりませんでした（相手が会員登録済みか確認してください）</span>';
  } catch (e) { toast('⚠️ ' + e.message); }
}
async function saveRecip() {
  try {
    const j = await api('setShares', { id: S.recip.tripId, memberIds: S.recip.selected.map(m => m.id) }, { msg: '保存中…' });
    const t = S.trips.find(x => x.id === S.recip.tripId);
    if (t) t.sharedWith = j.sharedWith;
    if (S.trip && S.trip.id === S.recip.tripId) { S.trip.sharedWith = j.sharedWith; renderTripSub(); }
    closeModal('recip-modal');
    renderMine(); renderPublish();
    toast('✅ 公開相手を保存しました' + (t && !t.isPublic ? '（今は非公開です）' : ''));
  } catch (e) { toast('⚠️ ' + e.message); }
}

// ============================================================
//  共有（LINE など）
// ============================================================
function tripUrl(id) { return APP_URL + '?trip=' + encodeURIComponent(id); }
function shareText(t) { return '🏕️「' + t.title + '」の旅のしおりを共有します。\nログインして見てね👇\n' + tripUrl(t.id); }

function openShare(tripId) {
  const t = S.trips.find(x => x.id === tripId) || (S.trip && S.trip.id === tripId ? S.trip : null);
  if (!t) return;
  S.shareTrip = t;
  const mine = S.member && t.ownerId === S.member.id;
  let html = `<b>${esc(t.title)}</b><br>`;
  if (mine) {
    html += t.isPublic ? '状態：<span class="badge pub">公開中</span>' : '状態：<span class="badge priv">非公開</span>';
    html += '／ 公開相手：' + (t.sharedWith.length ? t.sharedWith.map(m => esc(m.nickname)).join('、') : '<span style="color:#e05555">未指定</span>');
    if (!t.isPublic || !t.sharedWith.length) {
      html += `<div class="hint" style="color:#e8784a">⚠️ このままでは相手は見られません。</div>
        <div class="pub-actions">${!t.isPublic ? `<button data-share-publish="${esc(t.id)}">🔓 公開にする</button>` : ''}
        <button data-edit-recip="${esc(t.id)}">👥 公開相手を選ぶ</button></div>`;
    }
  } else {
    html += '作成：' + esc(t.ownerName) + '（リンクを受け取った人も、作成者が公開相手に指定した会員だけが見られます）';
  }
  $('share-status').innerHTML = html;
  $('share-native').hidden = !navigator.share;
  openModal('share-modal');
}
function shareLine() {
  const text = shareText(S.shareTrip);
  const mobile = /iPhone|iPad|Android/i.test(navigator.userAgent);
  const url = mobile ? 'https://line.me/R/msg/text/?' + encodeURIComponent(text)
    : 'https://social-plugins.line.me/lineit/share?url=' + encodeURIComponent(tripUrl(S.shareTrip.id)) + '&text=' + encodeURIComponent(text);
  window.open(url, '_blank', 'noopener');
}
async function shareNative() {
  try { await navigator.share({ title: S.shareTrip.title, text: shareText(S.shareTrip) }); } catch (e) {}
}
async function shareCopy() {
  const text = shareText(S.shareTrip);
  try { await navigator.clipboard.writeText(text); toast('📋 リンクをコピーしました'); }
  catch (e) { prompt('このテキストをコピーしてください', text); }
}

// ============================================================
//  しおり画面
// ============================================================
function blankData(title, style, note) {
  return { title: title, style: style || '', note: note || '', schedule: [], spots: [], checklist: [] };
}

async function openTrip(id) {
  try {
    const j = await api('getTrip', { id: id }, { msg: 'しおりを開いています…' });
    S.trip = j.trip; S.role = j.role;
    const d = S.trip.data = Object.assign(blankData(S.trip.title), S.trip.data || {});
    d.schedule.forEach(s => { if (!s._id) s._id = genId(); });
    d.spots.forEach(s => { if (!s._id) s._id = genId(); });
    $('narr-text').value = ''; $('narr-audio').hidden = true; $('narr-save-btn').hidden = true; S.narrBlob = null;
    $('advice-result').innerHTML = ''; $('earth-result').innerHTML = '';
    showScreen('trip');
    document.body.classList.toggle('viewer', S.role !== 'owner');
    document.querySelectorAll('.owner-only').forEach(el => el.hidden = S.role !== 'owner');
    tripNav('schedule');
    renderTrip();
    loadFiles();
  } catch (e) {
    toast('⚠️ ' + e.message, 5000);
    showScreen('app');
  }
}

function closeTrip() {
  S.trip = null; S.role = '';
  showScreen('app');
  refreshLists();
}

function tripNav(name) {
  document.querySelectorAll('#trip-screen .nav-btn').forEach(b => b.classList.toggle('active', b.dataset.tnav === name));
  document.querySelectorAll('#trip-screen .panel').forEach(p => p.classList.toggle('active', p.id === 'tp-' + name));
  document.querySelector('#trip-screen .app-main').scrollTop = 0;
}

function renderTripSub() {
  const t = S.trip;
  $('trip-title').textContent = t.title;
  document.title = t.title + '｜キャンプしおり';
  $('trip-sub').textContent = S.role === 'owner'
    ? (t.isPublic ? '🔓 公開中' : '🔒 非公開') + '　公開相手：' + (t.sharedWith.length ? t.sharedWith.map(m => m.nickname).join('、') : 'なし') + (t.style ? '　／ ' + t.style : '')
    : '👀 閲覧のみ　作成：' + t.ownerName + (t.style ? '　／ ' + t.style : '');
}

function renderTrip() { renderTripSub(); renderSchedule(); renderSpots(); renderChecklist(); }

let saveTimer = null;
function persistTrip(delay) {
  if (S.role !== 'owner') return Promise.resolve();
  clearTimeout(saveTimer);
  return new Promise(res => {
    saveTimer = setTimeout(async () => {
      try {
        const d = S.trip.data;
        const j = await api('saveTrip', { id: S.trip.id, title: d.title, data: d }, { silent: true });
        S.trip.updatedAt = j.updatedAt;
        toast('💾 保存しました', 1200);
      } catch (e) { toast('⚠️ 保存できませんでした：' + e.message, 5000); }
      res();
    }, delay || 0);
  });
}

// ---- 日程 ----
function parseDt(dt) {
  const m = String(dt || '').match(/(\d{4})[\/\-](\d{1,2})[\/\-](\d{1,2})(?:\s+(\d{1,2}):(\d{2}))?/);
  if (!m) return null;
  return { y: +m[1], mo: +m[2], d: +m[3], time: m[4] ? m[4].padStart(2, '0') + ':' + m[5] : '' };
}
function mapUrl(s) { return s.map_url || ('https://www.google.com/maps/search/?api=1&query=' + encodeURIComponent(s.spot_name)); }

function renderSchedule() {
  const list = [...S.trip.data.schedule].sort((a, b) => String(a.datetime).localeCompare(String(b.datetime)));
  if (!list.length) { $('schedule-content').innerHTML = '<div class="empty"><div class="icon">🗓️</div><p>予定はまだありません</p></div>'; return; }
  const days = ['日', '月', '火', '水', '木', '金', '土'];
  let html = '', last = null;
  list.forEach(s => {
    const p = parseDt(s.datetime);
    const key = p ? `${p.mo}/${p.d}(${days[new Date(p.y, p.mo - 1, p.d).getDay()]})` : '日付未定';
    if (key !== last) { html += `<div class="date-label">${esc(key)}</div>`; last = key; }
    html += `<div class="schedule-card">
      <div class="s-time">${esc(p ? p.time : '')}</div>
      <div><div class="s-name">${esc(s.spot_name)}</div>
        ${s.memo ? `<div class="s-memo">${esc(s.memo)}</div>` : ''}
        ${s.status ? `<span class="s-status">${esc(s.status)}</span>` : ''}
        <a class="map-btn" href="${esc(mapUrl(s))}" target="_blank" rel="noopener">📍 地図</a></div>
      <div>${S.role === 'owner' ? `<button class="icon-btn" data-edit-schedule="${esc(s._id)}" aria-label="編集">✏️</button>` : ''}</div>
    </div>`;
  });
  $('schedule-content').innerHTML = html;
}

let editSchedule = null;
function openScheduleModal(id) {
  const s = id ? S.trip.data.schedule.find(x => x._id === id) : null;
  editSchedule = s ? id : null;
  const p = s ? parseDt(s.datetime) : null;
  $('s-modal-title').textContent = s ? '予定を編集' : '予定を追加';
  $('s-date').value = p ? `${p.y}-${String(p.mo).padStart(2, '0')}-${String(p.d).padStart(2, '0')}` : '';
  $('s-time').value = p ? p.time : '';
  $('s-spotname').value = s ? s.spot_name : '';
  $('s-mapurl').value = s ? (s.map_url || '') : '';
  $('s-memo').value = s ? (s.memo || '') : '';
  $('s-status').value = s ? (s.status || '') : '';
  $('s-delete').hidden = !s;
  openModal('schedule-modal');
}
function saveSchedule() {
  const name = $('s-spotname').value.trim();
  if (!name) { toast('場所・予定を入力してください'); return; }
  const date = $('s-date').value, time = $('s-time').value;
  const entry = {
    _id: editSchedule || genId(),
    datetime: date ? date.replace(/-/g, '/') + (time ? ' ' + time : '') : '',
    spot_name: name, map_url: $('s-mapurl').value.trim(), memo: $('s-memo').value.trim(), status: $('s-status').value,
  };
  const arr = S.trip.data.schedule, i = arr.findIndex(x => x._id === editSchedule);
  if (i >= 0) arr[i] = entry; else arr.push(entry);
  closeModal('schedule-modal'); renderSchedule(); persistTrip();
}

// ---- スポット ----
function renderSpots() {
  const list = S.trip.data.spots;
  if (!list.length) { $('spots-content').innerHTML = '<div class="empty"><div class="icon">🗺️</div><p>スポットはまだありません</p></div>'; return; }
  $('spots-content').innerHTML = list.map(s => {
    const tags = String(s.facilities || '').split(/[,、，\s]+/).filter(Boolean).map(f => `<span class="tag">${esc(f)}</span>`).join('');
    const item = (l, v) => v ? `<div class="spot-item"><div class="label">${l}</div><div class="value">${esc(v)}</div></div>` : '';
    return `<div class="spot-card">
      <div class="spot-name"><span>${esc(s.spot_name)}</span>
        ${S.role === 'owner' ? `<button class="icon-btn" data-edit-spot="${esc(s._id)}" aria-label="編集">✏️</button>` : ''}</div>
      <div class="spot-grid">${item('住所', s.address)}${item('料金', s.fee)}${item('IN', s.check_in)}${item('OUT', s.check_out)}</div>
      ${tags ? `<div class="tags">${tags}</div>` : ''}
      ${s.reservation ? `<div class="resv">📋 ${esc(s.reservation)}</div>` : ''}
      <div style="margin-top:8px"><a class="map-btn" target="_blank" rel="noopener"
        href="https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(s.address || s.spot_name)}">📍 地図で見る</a></div>
    </div>`;
  }).join('');
}
let editSpot = null;
function openSpotModal(id) {
  const s = id ? S.trip.data.spots.find(x => x._id === id) : null;
  editSpot = s ? id : null;
  $('p-modal-title').textContent = s ? 'スポットを編集' : 'スポットを追加';
  [['p-name', 'spot_name'], ['p-address', 'address'], ['p-fee', 'fee'], ['p-reservation', 'reservation'],
   ['p-checkin', 'check_in'], ['p-checkout', 'check_out'], ['p-facilities', 'facilities']]
    .forEach(([el, k]) => $(el).value = s ? (s[k] || '') : '');
  $('p-delete').hidden = !s;
  openModal('spot-modal');
}
function saveSpot() {
  const name = $('p-name').value.trim();
  if (!name) { toast('スポット名を入力してください'); return; }
  const entry = { _id: editSpot || genId(), spot_name: name, address: $('p-address').value.trim(), fee: $('p-fee').value.trim(),
    reservation: $('p-reservation').value.trim(), check_in: $('p-checkin').value.trim(), check_out: $('p-checkout').value.trim(),
    facilities: $('p-facilities').value.trim() };
  const arr = S.trip.data.spots, i = arr.findIndex(x => x._id === editSpot);
  if (i >= 0) arr[i] = entry; else arr.push(entry);
  closeModal('spot-modal'); renderSpots(); persistTrip();
}

// ---- 持ち物 ----
function viewerChecks() { return safeJson(localStorage.getItem(LS.checks + S.trip.id)) || {}; }
function isDone(cat, item) {
  if (S.role === 'owner') return item.status === '済' || item.status === 'packed';
  return !!viewerChecks()[cat + '|' + item.item];
}
function renderChecklist() {
  const data = S.trip.data.checklist;
  $('category-list').innerHTML = data.map(g => `<option value="${esc(g.category)}">`).join('');
  let total = 0, done = 0, html = '';
  data.forEach((g, gi) => {
    html += `<div class="check-category">${esc(g.category)}</div>`;
    (g.items || []).forEach((it, ii) => {
      const d = isDone(g.category, it); total++; if (d) done++;
      html += `<div class="check-item ${d ? 'done' : ''}">
        <div class="check-box" data-toggle-check="${gi}_${ii}">${d ? '✓' : ''}</div>
        <span class="check-label" data-toggle-check="${gi}_${ii}">${esc(it.item)}</span>
        ${S.role === 'owner' ? `<button class="icon-btn" data-edit-check="${gi}_${ii}" aria-label="編集">✏️</button>` : ''}
      </div>`;
    });
  });
  $('checklist-content').innerHTML = html || '<div class="empty"><div class="icon">🎒</div><p>持ち物はまだありません</p></div>';
  $('check-done').textContent = done; $('check-total').textContent = ' / ' + total;
  $('progress-fill').style.width = (total ? Math.round(done / total * 100) : 0) + '%';
}
function toggleCheck(key) {
  const [gi, ii] = key.split('_').map(Number);
  const g = S.trip.data.checklist[gi], it = g && g.items[ii];
  if (!it) return;
  if (S.role === 'owner') {
    it.status = isDone(g.category, it) ? '' : '済';
    renderChecklist(); persistTrip(1200);
  } else {
    const c = viewerChecks(), k = g.category + '|' + it.item;
    c[k] = !c[k]; localStorage.setItem(LS.checks + S.trip.id, JSON.stringify(c));
    renderChecklist();
  }
}
let editCheck = null;
function openCheckModal(key) {
  editCheck = key || null;
  let cat = '', item = '';
  if (key) { const [gi, ii] = key.split('_').map(Number); cat = S.trip.data.checklist[gi].category; item = S.trip.data.checklist[gi].items[ii].item; }
  $('c-modal-title').textContent = key ? '持ち物を編集' : '持ち物を追加';
  $('c-category').value = cat; $('c-item').value = item;
  $('c-delete').hidden = !key;
  openModal('check-modal');
}
function addCheckItem(list, cat, item, status) {
  let g = list.find(x => x.category === cat);
  if (!g) { g = { category: cat, items: [] }; list.push(g); }
  if (!g.items.some(i => i.item === item)) g.items.push({ item: item, status: status || '' });
}
function removeCheck(key) {
  const [gi, ii] = key.split('_').map(Number);
  const list = S.trip.data.checklist;
  const removed = list[gi].items.splice(ii, 1)[0];
  if (!list[gi].items.length) list.splice(gi, 1);
  return removed;
}
function saveCheck() {
  const cat = $('c-category').value.trim() || 'その他', item = $('c-item').value.trim();
  if (!item) { toast('アイテム名を入力してください'); return; }
  let status = '';
  if (editCheck) status = removeCheck(editCheck).status;
  addCheckItem(S.trip.data.checklist, cat, item, status);
  closeModal('check-modal'); renderChecklist(); persistTrip();
}

// ---- しおり情報（新規/編集） ----
let metaMode = 'new';
function openMeta(mode) {
  metaMode = mode;
  const d = mode === 'edit' ? S.trip.data : blankData('', 'ソロキャンプ', '');
  $('meta-title-label').textContent = mode === 'edit' ? 'しおり情報' : '新しいしおり';
  $('m-title').value = d.title; $('m-style').value = d.style || 'ソロキャンプ'; $('m-note').value = d.note || '';
  $('trip-delete-btn').hidden = mode !== 'edit';
  openModal('meta-modal');
}
async function saveMeta() {
  const title = $('m-title').value.trim();
  if (!title) { toast('タイトルを入力してください'); return; }
  if (metaMode === 'edit') {
    Object.assign(S.trip.data, { title: title, style: $('m-style').value, note: $('m-note').value.trim() });
    S.trip.title = title; S.trip.style = $('m-style').value;
    closeModal('meta-modal'); renderTripSub(); persistTrip();
  } else {
    try {
      const j = await api('saveTrip', { title: title, data: blankData(title, $('m-style').value, $('m-note').value.trim()) }, { msg: '作成中…' });
      closeModal('meta-modal');
      toast('🏕️ しおりを作りました（非公開）');
      openTrip(j.id);
    } catch (e) { toast('⚠️ ' + e.message); }
  }
}
async function deleteTrip() {
  if (!await confirmBox('🗑️ しおりを削除', '「' + S.trip.title + '」と写真・音声をすべて削除します。元に戻せません。', '削除する')) return;
  try {
    await api('deleteTrip', { id: S.trip.id }, { msg: '削除中…' });
    closeModal('meta-modal'); toast('削除しました'); closeTrip();
  } catch (e) { toast('⚠️ ' + e.message); }
}

// ============================================================
//  AI（Gemini）
// ============================================================
function aiSettings() { return { mode: $('ai-mode').value, thinking: $('ai-thinking').value }; }
function saveAiSettings() { localStorage.setItem(LS.ai, JSON.stringify(aiSettings())); }
function loadAiSettings() {
  const a = safeJson(localStorage.getItem(LS.ai));
  if (a) { if (a.mode) $('ai-mode').value = a.mode; if (a.thinking) $('ai-thinking').value = a.thinking; }
}
function modelNote(j) { return `<div class="model-used">使用：${esc(j.modelLabel || j.model)}（APIキー${j.keySlot}）</div>`; }
async function ai(task, extra, msg) {
  return api('ai', Object.assign({ task: task }, aiSettings(), extra), { msg: msg || 'AIが考えています…' });
}

let planDraft = null;
async function aiPlan() {
  const cond = $('ai-cond').value.trim();
  if (!cond) { toast('行き先や希望を入力してください'); return; }
  try {
    const j = await ai('plan', { input: cond }, 'AIがしおりを作っています…（少し時間がかかります）');
    planDraft = Object.assign(blankData('AIのしおり'), j.result || {});
    const p = planDraft;
    $('ai-plan-result').innerHTML = `<div class="plan-preview">
      <b>${esc(p.title)}</b> <span class="badge style">${esc(p.style || '')}</span>
      ${p.note ? `<p class="hint">${esc(p.note)}</p>` : ''}
      <div class="section-label" style="margin-top:8px">日程 ${p.schedule.length}件</div>
      <ul>${p.schedule.slice(0, 12).map(s => `<li>${esc(s.datetime)} ${esc(s.spot_name)}</li>`).join('')}</ul>
      <div class="section-label" style="margin-top:8px">スポット ${p.spots.length}件 ／ 持ち物 ${p.checklist.reduce((n, g) => n + (g.items || []).length, 0)}点</div>
      ${modelNote(j)}
      <button class="btn-primary" id="ai-plan-save">このしおりを保存する（非公開）</button>
      <p class="hint">⚠️ 施設名・料金・営業状況は必ず公式情報で確認してください。</p></div>`;
  } catch (e) { toast('⚠️ ' + e.message, 5000); }
}
async function aiPlanSave() {
  if (!planDraft) return;
  try {
    const j = await api('saveTrip', { title: planDraft.title, data: planDraft }, { msg: '保存中…' });
    planDraft = null; $('ai-plan-result').innerHTML = ''; $('ai-cond').value = '';
    openTrip(j.id);
  } catch (e) { toast('⚠️ ' + e.message); }
}

async function aiChecklist() {
  try {
    const j = await ai('checklist', { tripId: S.trip.id, input: '' }, 'AIが持ち物を考えています…');
    const list = (j.result && j.result.checklist) || [];
    let n = 0;
    list.forEach(g => (g.items || []).forEach(it => {
      const before = JSON.stringify(S.trip.data.checklist);
      addCheckItem(S.trip.data.checklist, g.category || 'その他', it.item, '');
      if (JSON.stringify(S.trip.data.checklist) !== before) n++;
    }));
    renderChecklist(); persistTrip();
    toast('✨ 持ち物を' + n + '点追加しました（' + (j.modelLabel || j.model) + '）', 4000);
  } catch (e) { toast('⚠️ ' + e.message, 5000); }
}

async function aiAdvice() {
  try {
    const j = await ai('advice', { tripId: S.trip.id, input: $('advice-q').value.trim() }, 'AIが旅程を分析しています…');
    $('advice-result').innerHTML = esc(String(j.result).replace(/[*#]/g, '')) + modelNote(j);
  } catch (e) { toast('⚠️ ' + e.message, 5000); }
}

async function aiNarration() {
  try {
    const j = await ai('narration', { tripId: S.trip.id, input: $('narr-mood').value.trim() }, 'ナレーション原稿を作っています…');
    $('narr-text').value = cleanNarration(j.result);
    toast('✍️ 原稿ができました（' + (j.modelLabel || j.model) + '）');
  } catch (e) { toast('⚠️ ' + e.message, 5000); }
}

// 冒頭・末尾の「〜で読み上げてください」などの指示文を取り除く
function cleanNarration(text) {
  const META = /(読み上げ(て|ます|る|を)|ナレーション(を|します|原稿|：|:)|朗読(して|します)|承知しました|かしこまりました|以下(は|が)(原稿|本文|ナレーション)|(声|トーン|口調|調子)で(読|話|お願い))/;
  let lines = String(text || '').split('\n');
  while (lines.length && (!lines[0].trim() || (META.test(lines[0]) && lines[0].length < 80))) lines.shift();
  while (lines.length && (!lines[lines.length - 1].trim() || (META.test(lines[lines.length - 1]) && lines[lines.length - 1].length < 80))) lines.pop();
  return lines.join('\n').replace(/^[（(【\[][^）)】\]]{0,30}[）)】\]]\s*/gm, '').replace(/^(ナレーション|ナレーター|本文)\s*[：:]\s*/gm, '').replace(/[*#＃]/g, '').trim();
}

// ---- TTS ----
function splitForTts(text, max) {
  const parts = [], sentences = text.replace(/\n+/g, '\n').split(/(?<=[。！？!?\n])/);
  let cur = '';
  sentences.forEach(s => {
    if ((cur + s).length > max && cur) { parts.push(cur.trim()); cur = ''; }
    cur += s;
  });
  if (cur.trim()) parts.push(cur.trim());
  return parts.filter(Boolean);
}
function b64ToBytes(b64) { const bin = atob(b64); const u = new Uint8Array(bin.length); for (let i = 0; i < bin.length; i++) u[i] = bin.charCodeAt(i); return u; }
function pcmToWav(chunks, rate) {
  const len = chunks.reduce((n, c) => n + c.length, 0);
  const buf = new ArrayBuffer(44 + len), v = new DataView(buf);
  const w = (o, s) => [...s].forEach((c, i) => v.setUint8(o + i, c.charCodeAt(0)));
  w(0, 'RIFF'); v.setUint32(4, 36 + len, true); w(8, 'WAVE'); w(12, 'fmt ');
  v.setUint32(16, 16, true); v.setUint16(20, 1, true); v.setUint16(22, 1, true);
  v.setUint32(24, rate, true); v.setUint32(28, rate * 2, true); v.setUint16(32, 2, true); v.setUint16(34, 16, true);
  w(36, 'data'); v.setUint32(40, len, true);
  let o = 44; chunks.forEach(c => { new Uint8Array(buf, o, c.length).set(c); o += c.length; });
  return new Blob([buf], { type: 'audio/wav' });
}
async function playNarration() {
  const text = cleanNarration($('narr-text').value);
  if (!text) { toast('読み上げる文章を入力するか、AIで原稿を作ってください'); return; }
  $('narr-text').value = text;
  const parts = splitForTts(text, 500), chunks = [];
  let rate = 24000, model = '';
  try {
    for (let i = 0; i < parts.length; i++) {
      const j = await api('tts', { text: parts[i], voice: $('narr-voice').value }, { msg: '音声を作っています… ' + (i + 1) + ' / ' + parts.length });
      const m = String(j.mimeType || '').match(/rate=(\d+)/); if (m) rate = +m[1];
      chunks.push(b64ToBytes(j.audio)); model = j.model;
    }
    S.narrBlob = pcmToWav(chunks, rate);
    const a = $('narr-audio');
    if (a.src) URL.revokeObjectURL(a.src);
    a.src = URL.createObjectURL(S.narrBlob); a.hidden = false; a.play().catch(() => {});
    $('narr-save-btn').hidden = S.role !== 'owner';
    toast('🔊 音声ができました（' + model + '）');
  } catch (e) { toast('⚠️ ' + e.message, 5000); }
}
function blobToB64(blob) {
  return new Promise((res, rej) => { const r = new FileReader(); r.onload = () => res(String(r.result).split(',')[1]); r.onerror = rej; r.readAsDataURL(blob); });
}
async function saveNarration() {
  if (!S.narrBlob) return;
  try {
    const b64 = await blobToB64(S.narrBlob);
    const j = await api('saveAudio', { tripId: S.trip.id, base64: b64, name: 'ナレーション_' + S.trip.title, caption: $('narr-text').value.slice(0, 80) }, { msg: 'Googleドライブに保存中…' });
    S.files.push(j.file); renderFiles(); toast('💾 Googleドライブに保存しました');
  } catch (e) { toast('⚠️ ' + e.message); }
}

// ============================================================
//  写真・音声ファイル（Google Drive）
// ============================================================
async function loadFiles() {
  S.files = [];
  renderFiles();
  try { const j = await api('listFiles', { tripId: S.trip.id }, { silent: true }); S.files = j.files || []; } catch (e) {}
  renderFiles();
}
const fileCache = {};
function renderFiles() {
  const photos = S.files.filter(f => f.kind === 'photo'), audios = S.files.filter(f => f.kind === 'audio');
  const owner = S.role === 'owner';
  $('photo-grid').innerHTML = photos.length ? photos.map(f => `<div class="photo">
      <div class="img" data-photo="${esc(f.id)}" ${fileCache[f.id] ? `style="background-image:url('${fileCache[f.id]}')"` : ''}>${fileCache[f.id] ? '' : '読み込み中…'}</div>
      <div class="cap"><span>${esc(f.caption || '')}</span>${owner ? `<button class="icon-btn" data-del-file="${esc(f.id)}" aria-label="削除">🗑️</button>` : ''}</div>
    </div>`).join('') : '<div class="empty"><div class="icon">📷</div><p>写真はまだありません</p></div>';
  photos.filter(f => !fileCache[f.id]).forEach(loadPhoto);
  $('audio-list').innerHTML = audios.length ? audios.map(f => `<div class="audio-row"><span>🎧 ${esc(f.name)}</span>
      <button class="btn-sub small" data-play-file="${esc(f.id)}">再生</button>
      ${owner ? `<button class="icon-btn" data-del-file="${esc(f.id)}" aria-label="削除">🗑️</button>` : ''}</div>`).join('')
    : '<span class="muted">まだありません</span>';
}
const photoLoading = {};
async function loadPhoto(f) {
  if (photoLoading[f.id]) return; photoLoading[f.id] = true;
  try {
    const j = await api('getFile', { id: f.id }, { silent: true });
    fileCache[f.id] = 'data:' + j.mimeType + ';base64,' + j.base64;
    const el = document.querySelector(`[data-photo="${CSS.escape(f.id)}"]`);
    if (el) { el.style.backgroundImage = `url('${fileCache[f.id]}')`; el.textContent = ''; }
  } catch (e) {}
}
async function playFile(id) {
  try {
    const j = await api('getFile', { id: id }, { msg: '音声を読み込み中…' });
    const a = $('narr-audio'); a.src = 'data:' + j.mimeType + ';base64,' + j.base64; a.hidden = false; a.play().catch(() => {});
  } catch (e) { toast('⚠️ ' + e.message); }
}
async function deleteFile(id) {
  if (!await confirmBox('🗑️ 削除', 'このファイルをGoogleドライブから削除します。', '削除する')) return;
  try { await api('deleteFile', { id: id }, { msg: '削除中…' }); S.files = S.files.filter(f => f.id !== id); renderFiles(); }
  catch (e) { toast('⚠️ ' + e.message); }
}
function resizeImage(file, max) {
  return new Promise((res, rej) => {
    const img = new Image(), url = URL.createObjectURL(file);
    img.onload = () => {
      const sc = Math.min(1, max / Math.max(img.width, img.height));
      const c = document.createElement('canvas'); c.width = Math.round(img.width * sc); c.height = Math.round(img.height * sc);
      c.getContext('2d').drawImage(img, 0, 0, c.width, c.height);
      URL.revokeObjectURL(url); res(c.toDataURL('image/jpeg', 0.85).split(',')[1]);
    };
    img.onerror = () => { URL.revokeObjectURL(url); rej(new Error('画像を読み込めませんでした')); };
    img.src = url;
  });
}
async function uploadPhoto() {
  const file = $('photo-input').files[0];
  if (!file) { toast('写真を選んでください'); return; }
  try {
    const b64 = await resizeImage(file, 1600);
    const j = await api('uploadPhoto', { tripId: S.trip.id, base64: b64, name: '写真', caption: $('photo-caption').value.trim() }, { msg: 'Googleドライブに保存中…' });
    S.files.push(j.file); $('photo-input').value = ''; $('photo-caption').value = '';
    renderFiles(); toast('📷 写真を保存しました');
  } catch (e) { toast('⚠️ ' + e.message); }
}

// ============================================================
//  Google Earth Studio / KML 書き出し
// ============================================================
function xmlEsc(s) { return String(s).replace(/[<>&'"]/g, c => ({ '<': '&lt;', '>': '&gt;', '&': '&amp;', "'": '&apos;', '"': '&quot;' }[c])); }
async function exportEarth() {
  const d = S.trip.data;
  const sched = [...d.schedule].sort((a, b) => String(a.datetime).localeCompare(String(b.datetime)));
  const pts = [];
  sched.forEach(s => {
    const spot = d.spots.find(p => p.spot_name === s.spot_name);
    let q = spot && spot.address ? spot.address : '';
    if (!q && s.map_url) { try { q = new URL(s.map_url).searchParams.get('q') || ''; } catch (e) {} }
    pts.push({ name: s.spot_name, when: s.datetime, q: (q || s.spot_name).replace(/\+/g, ' ') });
  });
  d.spots.forEach(p => { if (!pts.some(x => x.name === p.spot_name)) pts.push({ name: p.spot_name, when: '', q: p.address || p.spot_name }); });
  if (!pts.length) { toast('日程かスポットを登録してください'); return; }
  try {
    const j = await api('geocode', { addresses: pts.map(p => p.q) }, { msg: '場所の座標を調べています…' });
    j.results.forEach((r, i) => { pts[i].lat = r.lat; pts[i].lng = r.lng; });
  } catch (e) { toast('⚠️ ' + e.message); return; }
  const ok = pts.filter(p => p.lat != null);
  if (!ok.length) { toast('座標が見つかりませんでした（住所を入れると精度が上がります）'); return; }
  const kml = `<?xml version="1.0" encoding="UTF-8"?>
<kml xmlns="http://www.opengis.net/kml/2.2"><Document><name>${xmlEsc(d.title)}</name>
<Style id="pin"><IconStyle><color>ff4a78e8</color></IconStyle></Style>
<Style id="route"><LineStyle><color>ff4a78e8</color><width>4</width></LineStyle></Style>
${ok.map((p, i) => `<Placemark><name>${i + 1}. ${xmlEsc(p.name)}</name><description>${xmlEsc(p.when)}</description><styleUrl>#pin</styleUrl><Point><coordinates>${p.lng},${p.lat},0</coordinates></Point></Placemark>`).join('\n')}
<Placemark><name>ルート</name><styleUrl>#route</styleUrl><LineString><tessellate>1</tessellate><coordinates>${ok.map(p => p.lng + ',' + p.lat + ',0').join(' ')}</coordinates></LineString></Placemark>
</Document></kml>`;
  const blob = new Blob([kml], { type: 'application/vnd.google-earth.kml+xml' });
  const url = URL.createObjectURL(blob);
  const csv = 'name,latitude,longitude\n' + ok.map(p => `"${p.name.replace(/"/g, '""')}",${p.lat},${p.lng}`).join('\n');
  $('earth-result').innerHTML = `
    <a class="btn-primary" style="display:block;text-align:center;text-decoration:none" href="${url}" download="${esc(d.title.replace(/[\\/:*?"<>|]/g, '_'))}.kml">⬇️ KMLをダウンロード</a>
    <table class="coord-table">${pts.map((p, i) => `<tr><td>${i + 1}</td><td>${esc(p.name)}</td><td>${p.lat != null ? p.lat.toFixed(5) + ', ' + p.lng.toFixed(5) : '<span style="color:#e05555">見つからず</span>'}</td></tr>`).join('')}</table>
    <button class="btn-sub" id="earth-copy">📋 座標一覧（CSV）をコピー</button>
    <p class="hint">Earth Studio：新規プロジェクト →「Fly To」などで各地点を順に指定すると、空撮風の旅のプレビュー動画を作れます。書き出した動画は assets に置き、config.js の EARTH_BG_VIDEO に指定するとログイン画面の背景になります。</p>`;
  $('earth-copy').onclick = async () => { try { await navigator.clipboard.writeText(csv); toast('📋 コピーしました'); } catch (e) { prompt('コピーしてください', csv); } };
}

// ============================================================
//  音声入力（間が空いても止まらない）
// ============================================================
const SR = window.SpeechRecognition || window.webkitSpeechRecognition;
let micState = null;
function toggleMic(btn) {
  if (!SR) { toast('このブラウザは音声入力に対応していません（Chrome / Safari をお使いください）'); return; }
  if (micState) { const same = micState.btn === btn; stopMic(); if (same) return; }
  const target = $(btn.dataset.mic);
  const st = micState = { btn: btn, target: target, active: true, base: target.value, finals: '' };
  const start = () => {
    const rec = st.rec = new SR();
    rec.lang = 'ja-JP'; rec.continuous = true; rec.interimResults = true;
    rec.onresult = e => {
      let interim = '';
      for (let i = e.resultIndex; i < e.results.length; i++) {
        if (e.results[i].isFinal) st.finals += e.results[i][0].transcript;
        else interim += e.results[i][0].transcript;
      }
      target.value = st.base + (st.base && !/\s$/.test(st.base) ? ' ' : '') + st.finals + interim;
    };
    rec.onerror = e => {
      if (e.error === 'not-allowed' || e.error === 'service-not-allowed') { toast('🎤 マイクの使用が許可されていません'); stopMic(); }
      // no-speech / network などは onend で自動再開
    };
    rec.onend = () => {
      if (!st.active) return;
      // 無音で止まっても、ボタンを押すまで聞き取りを続ける
      st.base = target.value; st.finals = '';
      setTimeout(() => { if (st.active) { try { start(); } catch (e) {} } }, 250);
    };
    try { rec.start(); } catch (e) {}
  };
  btn.classList.add('on'); btn.textContent = '■';
  toast('🎤 聞き取り中…（終わったらもう一度押してください）');
  start();
}
function stopMic() {
  if (!micState) return;
  micState.active = false;
  try { micState.rec && micState.rec.stop(); } catch (e) {}
  micState.btn.classList.remove('on'); micState.btn.textContent = '🎤';
  micState = null;
}

// ============================================================
//  イベント
// ============================================================
function bindEvents() {
  document.querySelectorAll('.seg-btn').forEach(b => b.onclick = () => switchAuth(b.dataset.auth));
  $('form-login').onsubmit = doLogin;
  $('form-register').onsubmit = doRegister;
  $('form-forgot').onsubmit = doForgot;
  document.querySelectorAll('[data-agree]').forEach(c => c.onchange = updateAgree);
  $('pw-save').onclick = doChangePw;
  $('pw-logout').onclick = logout;
  $('user-btn').onclick = () => openModal('user-modal');
  $('menu-pw').onclick = () => openPwModal(false);
  $('menu-logout').onclick = logout;
  $('new-trip-btn').onclick = () => openMeta('new');
  $('meta-save-btn').onclick = saveMeta;
  $('trip-delete-btn').onclick = deleteTrip;
  $('trip-back').onclick = closeTrip;
  $('trip-meta-btn').onclick = () => openMeta('edit');
  $('trip-share-btn').onclick = () => openShare(S.trip.id);
  $('s-save').onclick = saveSchedule;
  $('s-delete').onclick = async () => {
    if (!await confirmBox('🗑️ 予定を削除', '「' + $('s-spotname').value + '」を削除します。', '削除する')) return;
    S.trip.data.schedule = S.trip.data.schedule.filter(x => x._id !== editSchedule);
    closeModal('schedule-modal'); renderSchedule(); persistTrip();
  };
  $('p-save').onclick = saveSpot;
  $('p-delete').onclick = async () => {
    if (!await confirmBox('🗑️ スポットを削除', '「' + $('p-name').value + '」を削除します。', '削除する')) return;
    S.trip.data.spots = S.trip.data.spots.filter(x => x._id !== editSpot);
    closeModal('spot-modal'); renderSpots(); persistTrip();
  };
  $('c-save').onclick = saveCheck;
  $('c-delete').onclick = () => { removeCheck(editCheck); closeModal('check-modal'); renderChecklist(); persistTrip(); };
  $('ai-check-btn').onclick = aiChecklist;
  $('advice-btn').onclick = aiAdvice;
  $('narr-make-btn').onclick = aiNarration;
  $('narr-play-btn').onclick = playNarration;
  $('narr-save-btn').onclick = saveNarration;
  $('photo-upload-btn').onclick = uploadPhoto;
  $('earth-btn').onclick = exportEarth;
  $('ai-plan-btn').onclick = aiPlan;
  $('ai-mode').onchange = $('ai-thinking').onchange = saveAiSettings;
  $('share-line').onclick = shareLine;
  $('share-native').onclick = shareNative;
  $('share-copy').onclick = shareCopy;
  $('recip-search').onclick = searchRecip;
  $('recip-q').onkeydown = e => { if (e.key === 'Enter') { e.preventDefault(); searchRecip(); } };
  $('recip-save').onclick = saveRecip;
  $('narr-voice').value = CFG.DEFAULT_VOICE || 'Kore';

  // 委譲イベント
  document.addEventListener('click', e => {
    const t = e.target.closest('button, [data-open-trip], [data-toggle-check], [data-recip-add], [data-photo]');
    if (!t) return;
    const d = t.dataset;
    if (t.classList.contains('eye')) {
      const inp = t.parentElement.querySelector('input');
      const show = inp.type === 'password'; inp.type = show ? 'text' : 'password';
      t.textContent = show ? '🙈' : '👁️'; t.setAttribute('aria-label', show ? 'パスワードを隠す' : 'パスワードを表示');
      return;
    }
    if (d.close !== undefined) { const ov = t.closest('.modal-overlay'); if (ov) ov.classList.remove('open'); return; }
    if (d.openHelp !== undefined) { closeModal('user-modal'); renderVersions(); openModal('help-modal'); return; }
    if (d.mic) { toggleMic(t); return; }
    if (d.nav) { navTo(d.nav); return; }
    if (d.tnav) { tripNav(d.tnav); return; }
    if (d.openTrip) { openTrip(d.openTrip); return; }
    if (d.editRecip) { closeModal('share-modal'); openRecip(d.editRecip); return; }
    if (d.shareTrip) { openShare(d.shareTrip); return; }
    if (d.sharePublish) { closeModal('share-modal'); togglePublic(d.sharePublish, true).then(() => openShare(d.sharePublish)); return; }
    if (d.recipDel) { S.recip.selected = S.recip.selected.filter(m => m.id !== d.recipDel); renderRecip(); return; }
    if (d.recipAdd) {
      if (!S.recip.selected.some(m => m.id === d.recipAdd)) S.recip.selected.push({ id: d.recipAdd, nickname: d.nick });
      t.remove(); renderRecip(); return;
    }
    if (d.add === 'schedule') { openScheduleModal(); return; }
    if (d.add === 'spot') { openSpotModal(); return; }
    if (d.add === 'check') { openCheckModal(); return; }
    if (d.editSchedule) { openScheduleModal(d.editSchedule); return; }
    if (d.editSpot) { openSpotModal(d.editSpot); return; }
    if (d.editCheck) { openCheckModal(d.editCheck); return; }
    if (d.toggleCheck) { toggleCheck(d.toggleCheck); return; }
    if (d.playFile) { playFile(d.playFile); return; }
    if (d.delFile) { deleteFile(d.delFile); return; }
    if (d.photo && fileCache[d.photo]) { const w = window.open(); if (w) w.document.write('<img src="' + fileCache[d.photo] + '" style="max-width:100%">'); return; }
    if (t.id === 'ai-plan-save') { aiPlanSave(); return; }
  });
  document.addEventListener('change', e => {
    const t = e.target;
    if (t.dataset && t.dataset.pubToggle) togglePublic(t.dataset.pubToggle, t.checked);
  });
  // モーダル外タップで閉じる（パスワード強制変更は除く）
  document.querySelectorAll('.modal-overlay').forEach(ov => ov.addEventListener('click', e => {
    if (e.target === ov && !(ov.id === 'pw-modal' && ov.dataset.force === '1')) ov.classList.remove('open');
  }));
}

// ============================================================
//  起動
// ============================================================
function setupBackground() {
  if (!CFG.EARTH_BG_VIDEO) return;
  const v = $('bg-video');
  v.src = CFG.EARTH_BG_VIDEO; if (CFG.EARTH_BG_POSTER) v.poster = CFG.EARTH_BG_POSTER;
  v.hidden = false; v.play().catch(() => {});
}

(async function init() {
  bindEvents();
  loadAiSettings();
  setupBackground();
  renderVersions();
  fetchGasVersion();
  showScreen('auth');
  if (S.token && GAS_READY) {
    try {
      const j = await api('me', {}, { msg: 'ログイン状態を確認中…' });
      setSession(S.token, j.member);
      if (j.mustChange) { openPwModal(true); return; }
      enterApp();
    } catch (e) { /* 期限切れ → ログイン画面のまま */ }
  }
})();
