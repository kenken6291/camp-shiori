/**
 * ============================================================
 *  キャンプしおり（camp-shiori）— GAS バックエンド
 *  GitHub Pages（フロント） ⇔ GAS（このファイル） ⇔ スプレッドシート / Google Drive / Gemini API
 * ============================================================
 *
 *  【初回セットアップ】
 *   1. このコードを Apps Script に貼り付けて保存
 *   2. 関数 setup を選んで「実行」→ 権限を許可
 *      （スプレッドシートと Drive フォルダが自動作成され、IDがスクリプトプロパティに保存されます）
 *   3. プロジェクトの設定 → スクリプト プロパティ に以下を追加
 *        GEMINI_API_KEY_1  … 第1優先のAPIキー（必須）
 *        GEMINI_API_KEY_2  … 第2優先（任意）
 *        GEMINI_API_KEY_3  … 第3優先（任意）
 *   4. デプロイ → 新しいデプロイ → 種類「ウェブアプリ」
 *        実行ユーザー：自分 ／ アクセスできるユーザー：全員
 *   5. 発行された URL（…/exec）を GitHub 側の config.js の GAS_URL に貼る
 *
 *  ⚠️ コードを変更したら「デプロイを管理 → 編集 → バージョン：新バージョン」で
 *     再デプロイしないと反映されません。
 */

const GAS_VERSION = '2.0.0';
const GAS_UPDATED = '2026-12-19';
const APP_NAME    = 'キャンプしおり';

const SESSION_SEC   = 6 * 60 * 60;   // セッション有効期間（6時間：CacheService上限）
const MAX_FAIL      = 5;             // ログイン失敗でロックする回数
const LOCK_MINUTES  = 30;            // ロック時間
const MAX_TRIP_CHARS = 45000;        // 1しおりのデータ上限（セル上限50,000文字）

// ---- Gemini モデル（スクリプトプロパティで上書き可） -----------
const MODEL_LABELS = {
  hydrogen: '日々の暮らしをサポート 4 Hydrogen',
  neon    : '詳細な分析（New） 4 Neon',
  carbon  : 'コードと複雑な作業 4 Carbon',
};
const DEFAULT_MODELS = {
  hydrogen: 'gemini-4-hydrogen',
  neon    : 'gemini-4-neon',
  carbon  : 'gemini-4-carbon',
};
// 4系が使えないときの予備（カンマ区切りで MODEL_FALLBACKS プロパティに設定可）
const DEFAULT_FALLBACKS = ['gemini-flash-latest'];
// 音声合成（TTS）モデル（TTS_MODELS プロパティで上書き可、カンマ区切り）
const DEFAULT_TTS_MODELS = ['gemini-3.8-flash-tts', 'gemini-2.5-flash-preview-tts'];

// ---- シート定義 ---------------------------------------------
const SHEETS = {
  Members: ['id', 'email', 'nickname', 'hash', 'salt', 'mustChange', 'failCount',
            'lockedUntil', 'status', 'agreedAt', 'createdAt', 'lastLoginAt'],
  Trips  : ['id', 'ownerId', 'title', 'data', 'isPublic', 'sharedWith', 'createdAt', 'updatedAt'],
  Files  : ['id', 'tripId', 'ownerId', 'kind', 'fileId', 'name', 'caption', 'createdAt'],
};

// ============================================================
//  セットアップ
// ============================================================
function setup() {
  const p = PropertiesService.getScriptProperties();
  if (!p.getProperty('SPREADSHEET_ID')) {
    const ss = SpreadsheetApp.create('キャンプしおり_データ');
    p.setProperty('SPREADSHEET_ID', ss.getId());
  }
  if (!p.getProperty('DRIVE_FOLDER_ID')) {
    const folder = DriveApp.createFolder('キャンプしおり_ファイル');
    p.setProperty('DRIVE_FOLDER_ID', folder.getId());
  }
  if (!p.getProperty('PEPPER')) {
    p.setProperty('PEPPER', Utilities.getUuid() + Utilities.getUuid());
  }
  Object.keys(SHEETS).forEach(sheet_);
  const ss = ss_();
  const def = ss.getSheetByName('シート1') || ss.getSheetByName('Sheet1');
  if (def && ss.getSheets().length > 1) ss.deleteSheet(def);
  Logger.log('✅ セットアップ完了');
  Logger.log('スプレッドシート: ' + ss.getUrl());
  Logger.log('Driveフォルダ: ' + DriveApp.getFolderById(p.getProperty('DRIVE_FOLDER_ID')).getUrl());
  Logger.log('APIキー設定数: ' + apiKeys_().length + '（GEMINI_API_KEY_1〜3）');
}

// 動作確認用：Gemini接続テスト（エディタから実行）
function testGemini() {
  const r = callGemini_({ mode: 'hydrogen', thinking: 'auto' },
    { contents: [{ role: 'user', parts: [{ text: '「こんにちは」とだけ返してください。' }] }] });
  Logger.log(JSON.stringify(r));
}

// ============================================================
//  エントリポイント
// ============================================================
function doGet(e) {
  return json_({ ok: true, app: APP_NAME, version: GAS_VERSION, updated: GAS_UPDATED });
}

function doPost(e) {
  let req = {};
  try {
    req = JSON.parse((e && e.postData && e.postData.contents) || '{}');
  } catch (err) {
    return json_({ ok: false, error: 'リクエストの形式が正しくありません' });
  }
  const routes = {
    version       : () => ({ version: GAS_VERSION, updated: GAS_UPDATED, models: MODEL_LABELS }),
    register      : register_,
    login         : login_,
    forgotPassword: forgotPassword_,
    changePassword: changePassword_,
    logout        : logout_,
    me            : me_,
    listTrips     : listTrips_,
    sharedTrips   : sharedTrips_,
    getTrip       : getTrip_,
    saveTrip      : saveTrip_,
    deleteTrip    : deleteTrip_,
    setPublic     : setPublic_,
    setShares     : setShares_,
    searchMembers : searchMembers_,
    ai            : ai_,
    tts           : tts_,
    saveAudio     : saveAudio_,
    uploadPhoto   : uploadPhoto_,
    listFiles     : listFiles_,
    getFile       : getFile_,
    deleteFile    : deleteFile_,
    geocode       : geocode_,
  };
  const fn = routes[req.action];
  if (!fn) return json_({ ok: false, error: '不明な操作です: ' + req.action });
  try {
    const result = fn(req) || {};
    return json_(Object.assign({ ok: true, gasVersion: GAS_VERSION }, result));
  } catch (err) {
    const msg = String(err && err.message || err);
    const code = /^(AUTH|MUST_CHANGE|FORBIDDEN)/.test(msg) ? msg.split(':')[0] : '';
    return json_({ ok: false, code: code, error: msg.replace(/^(AUTH|MUST_CHANGE|FORBIDDEN):\s*/, '') });
  }
}

function json_(obj) {
  return ContentService.createTextOutput(JSON.stringify(obj)).setMimeType(ContentService.MimeType.JSON);
}

// ============================================================
//  シート操作ユーティリティ
// ============================================================
function prop_(k, d) { const v = PropertiesService.getScriptProperties().getProperty(k); return v == null || v === '' ? d : v; }

function ss_() {
  const id = prop_('SPREADSHEET_ID');
  if (!id) throw new Error('初期設定がされていません。GASエディタで setup を実行してください。');
  return SpreadsheetApp.openById(id);
}

function sheet_(name) {
  const ss = ss_();
  let sh = ss.getSheetByName(name);
  if (!sh) {
    sh = ss.insertSheet(name);
    sh.getRange(1, 1, 1, SHEETS[name].length).setValues([SHEETS[name]]).setFontWeight('bold');
    sh.setFrozenRows(1);
  }
  return sh;
}

function rows_(name) {
  const sh = sheet_(name);
  const vals = sh.getDataRange().getValues();
  const head = vals.shift() || SHEETS[name];
  return vals.map((r, i) => {
    const o = { _row: i + 2 };
    head.forEach((h, j) => o[h] = r[j]);
    return o;
  });
}

function writeRow_(name, obj) {
  const sh = sheet_(name);
  const vals = SHEETS[name].map(h => obj[h] === undefined ? '' : obj[h]);
  if (obj._row) sh.getRange(obj._row, 1, 1, vals.length).setValues([vals]);
  else sh.appendRow(vals);
}

function deleteRow_(name, row) { sheet_(name).deleteRow(row); }

function now_() { return new Date().toISOString(); }
function bool_(v) { return v === true || String(v).toUpperCase() === 'TRUE'; }
function parseArr_(v) { try { const a = JSON.parse(v || '[]'); return Array.isArray(a) ? a : []; } catch (e) { return []; } }

function withLock_(fn) {
  const lock = LockService.getScriptLock();
  lock.waitLock(20000);
  try { return fn(); } finally { lock.releaseLock(); }
}

// ============================================================
//  会員認証
// ============================================================
function hash_(pw, salt) {
  const raw = Utilities.computeDigest(Utilities.DigestAlgorithm.SHA_256,
    salt + ':' + pw + ':' + prop_('PEPPER', ''), Utilities.Charset.UTF_8);
  return raw.map(b => ('0' + (b & 0xff).toString(16)).slice(-2)).join('');
}

function tempPassword_() {
  const L = 'ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnpqrstuvwxyz', D = '23456789', A = L + D;
  const r = n => Math.floor(Math.random() * n);
  let s = '';
  for (let i = 0; i < 8; i++) s += A.charAt(r(A.length));
  return s + L.charAt(r(L.length)) + D.charAt(r(D.length)); // 英字・数字を必ず含む10文字
}

function validatePassword_(pw) {
  if (!pw || pw.length < 8) throw new Error('パスワードは8文字以上にしてください');
  if (!/[A-Za-z]/.test(pw) || !/\d/.test(pw)) throw new Error('パスワードは英字と数字を両方含めてください');
}

function normEmail_(e) { return String(e || '').trim().toLowerCase(); }

function findMemberByEmail_(email) {
  email = normEmail_(email);
  return rows_('Members').find(m => normEmail_(m.email) === email) || null;
}
function findMemberById_(id) { return rows_('Members').find(m => m.id === id) || null; }

function publicMember_(m) { return { id: m.id, nickname: m.nickname, email: m.email }; }

function sendMail_(to, subject, body) {
  MailApp.sendEmail({ to: to, subject: '【' + APP_NAME + '】' + subject, body: body, name: APP_NAME });
}

function appUrl_() { return prop_('APP_URL', 'https://kenken6291.github.io/camp-shiori/'); }

function register_(req) {
  const email = normEmail_(req.email);
  const nickname = String(req.nickname || '').trim();
  const ag = req.agree || {};
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) throw new Error('メールアドレスの形式が正しくありません');
  if (!nickname || nickname.length > 20) throw new Error('ニックネームは1〜20文字で入力してください');
  if (!(ag.notice && ag.disclaimer && ag.selfResponsibility && ag.parties)) {
    throw new Error('注意事項・免責事項・自己責任・当事者間での解決のすべてに同意してください');
  }
  return withLock_(() => {
    if (findMemberByEmail_(email)) throw new Error('このメールアドレスは登録済みです。パスワードを忘れた場合は再発行してください');
    if (rows_('Members').some(m => String(m.nickname) === nickname)) throw new Error('このニックネームは使われています');
    const temp = tempPassword_();
    const salt = Utilities.getUuid();
    const m = {
      id: 'm_' + Utilities.getUuid().slice(0, 12), email: email, nickname: nickname,
      hash: hash_(temp, salt), salt: salt, mustChange: true, failCount: 0, lockedUntil: '',
      status: 'active', agreedAt: now_(), createdAt: now_(), lastLoginAt: '',
    };
    sendMail_(email, '仮パスワードのお知らせ',
      nickname + ' さん\n\n' + APP_NAME + ' へのご登録ありがとうございます。\n\n' +
      '仮パスワード：' + temp + '\n\n' +
      '下記からログインし、初回ログイン時に新しいパスワードへ変更してください。\n' + appUrl_() + '\n\n' +
      '※このメールに心当たりがない場合は破棄してください。');
    writeRow_('Members', m);
    return { message: '仮パスワードをメールで送信しました。メールを確認してログインしてください。' };
  });
}

function forgotPassword_(req) {
  const email = normEmail_(req.email);
  const generic = { message: '登録されているメールアドレスの場合、仮パスワードを送信しました。' };
  if (!email) throw new Error('メールアドレスを入力してください');
  return withLock_(() => {
    const m = findMemberByEmail_(email);
    if (!m || m.status !== 'active') return generic;
    const temp = tempPassword_();
    m.salt = Utilities.getUuid();
    m.hash = hash_(temp, m.salt);
    m.mustChange = true; m.failCount = 0; m.lockedUntil = '';
    sendMail_(m.email, '仮パスワード再発行のお知らせ',
      m.nickname + ' さん\n\nパスワードの再発行を受け付けました。\n\n' +
      '仮パスワード：' + temp + '\n\n' +
      'ログイン後、新しいパスワードへの変更をお願いします。\n' + appUrl_() + '\n\n' +
      '※心当たりがない場合は、このメールを破棄してください（以前のパスワードは使えなくなっています）。');
    writeRow_('Members', m);
    return generic;
  });
}

function login_(req) {
  const m = findMemberByEmail_(req.email);
  const fail = 'メールアドレスまたはパスワードが違います';
  if (!m || m.status !== 'active') throw new Error(fail);
  if (m.lockedUntil && new Date(m.lockedUntil) > new Date()) {
    throw new Error('ログイン失敗が続いたためロック中です。' + LOCK_MINUTES + '分後に再度お試しいただくか、パスワードを再発行してください');
  }
  if (hash_(String(req.password || ''), m.salt) !== m.hash) {
    m.failCount = Number(m.failCount || 0) + 1;
    if (m.failCount >= MAX_FAIL) {
      m.lockedUntil = new Date(Date.now() + LOCK_MINUTES * 60000).toISOString();
      m.failCount = 0;
    }
    writeRow_('Members', m);
    throw new Error(fail + (m.lockedUntil ? '（アカウントをロックしました）' : '（残り' + (MAX_FAIL - m.failCount) + '回）'));
  }
  m.failCount = 0; m.lockedUntil = ''; m.lastLoginAt = now_();
  writeRow_('Members', m);
  const token = Utilities.getUuid() + Utilities.getUuid().slice(0, 8);
  CacheService.getScriptCache().put('s_' + token, m.id, SESSION_SEC);
  return { token: token, member: publicMember_(m), mustChange: bool_(m.mustChange) };
}

function auth_(req, allowMustChange) {
  const id = req.token && CacheService.getScriptCache().get('s_' + req.token);
  if (!id) throw new Error('AUTH: ログインの有効期限が切れました。もう一度ログインしてください');
  const m = findMemberById_(id);
  if (!m || m.status !== 'active') throw new Error('AUTH: アカウントが無効です');
  if (bool_(m.mustChange) && !allowMustChange) throw new Error('MUST_CHANGE: パスワードを変更してください');
  CacheService.getScriptCache().put('s_' + req.token, m.id, SESSION_SEC); // 延長
  return m;
}

function changePassword_(req) {
  const m = auth_(req, true);
  if (hash_(String(req.currentPassword || ''), m.salt) !== m.hash) throw new Error('現在のパスワード（仮パスワード）が違います');
  validatePassword_(req.newPassword);
  if (req.newPassword === req.currentPassword) throw new Error('現在と異なるパスワードにしてください');
  m.salt = Utilities.getUuid();
  m.hash = hash_(req.newPassword, m.salt);
  m.mustChange = false;
  writeRow_('Members', m);
  return { message: 'パスワードを変更しました', member: publicMember_(m) };
}

function logout_(req) {
  if (req.token) CacheService.getScriptCache().remove('s_' + req.token);
  return {};
}

function me_(req) {
  const m = auth_(req, true);
  return { member: publicMember_(m), mustChange: bool_(m.mustChange) };
}

// ============================================================
//  しおり（旅程）
// ============================================================
function memberNameMap_() {
  const map = {};
  rows_('Members').forEach(m => map[m.id] = m.nickname);
  return map;
}

function tripSummary_(t, names) {
  let data = {};
  try { data = JSON.parse(t.data || '{}'); } catch (e) {}
  const dates = (data.schedule || []).map(s => String(s.datetime || '').slice(0, 10)).filter(Boolean).sort();
  return {
    id: t.id, title: t.title, ownerId: t.ownerId, ownerName: names[t.ownerId] || '',
    isPublic: bool_(t.isPublic),
    sharedWith: parseArr_(t.sharedWith).map(id => ({ id: id, nickname: names[id] || '(退会済み)' })),
    startDate: dates[0] || '', endDate: dates[dates.length - 1] || '',
    style: data.style || '', updatedAt: t.updatedAt,
  };
}

function canView_(t, m) {
  if (t.ownerId === m.id) return 'owner';
  if (bool_(t.isPublic) && parseArr_(t.sharedWith).indexOf(m.id) >= 0) return 'viewer';
  return '';
}

function listTrips_(req) {
  const m = auth_(req);
  const names = memberNameMap_();
  const trips = rows_('Trips').filter(t => t.ownerId === m.id)
    .map(t => tripSummary_(t, names))
    .sort((a, b) => String(b.updatedAt).localeCompare(String(a.updatedAt)));
  return { trips: trips };
}

function sharedTrips_(req) {
  const m = auth_(req);
  const names = memberNameMap_();
  const trips = rows_('Trips').filter(t => t.ownerId !== m.id && canView_(t, m))
    .map(t => tripSummary_(t, names))
    .sort((a, b) => String(b.updatedAt).localeCompare(String(a.updatedAt)));
  return { trips: trips };
}

function getTrip_(req) {
  const m = auth_(req);
  const t = rows_('Trips').find(x => x.id === req.id);
  if (!t) throw new Error('しおりが見つかりません（削除された可能性があります）');
  const role = canView_(t, m);
  if (!role) throw new Error('FORBIDDEN: このしおりは公開されていないか、あなたは公開相手に指定されていません');
  let data = {};
  try { data = JSON.parse(t.data || '{}'); } catch (e) {}
  return { trip: Object.assign(tripSummary_(t, memberNameMap_()), { data: data }), role: role };
}

function saveTrip_(req) {
  const m = auth_(req);
  const data = req.data || {};
  const title = String(req.title || data.title || '').trim() || '無題のしおり';
  data.title = title;
  const str = JSON.stringify(data);
  if (str.length > MAX_TRIP_CHARS) throw new Error('しおりのデータが大きすぎます（メモを短くするか、しおりを分けてください）');
  return withLock_(() => {
    let t;
    if (req.id) {
      t = rows_('Trips').find(x => x.id === req.id);
      if (!t) throw new Error('しおりが見つかりません');
      if (t.ownerId !== m.id) throw new Error('FORBIDDEN: 編集できるのは作成者だけです');
    } else {
      t = { id: 't_' + Utilities.getUuid().slice(0, 12), ownerId: m.id, isPublic: false,
            sharedWith: '[]', createdAt: now_() }; // 既定は非公開
    }
    t.title = title; t.data = str; t.updatedAt = now_();
    writeRow_('Trips', t);
    return { id: t.id, updatedAt: t.updatedAt };
  });
}

function deleteTrip_(req) {
  const m = auth_(req);
  return withLock_(() => {
    const t = rows_('Trips').find(x => x.id === req.id);
    if (!t) throw new Error('しおりが見つかりません');
    if (t.ownerId !== m.id) throw new Error('FORBIDDEN: 削除できるのは作成者だけです');
    rows_('Files').filter(f => f.tripId === t.id).reverse().forEach(f => {
      try { DriveApp.getFileById(f.fileId).setTrashed(true); } catch (e) {}
      deleteRow_('Files', f._row);
    });
    deleteRow_('Trips', rows_('Trips').find(x => x.id === req.id)._row);
    return {};
  });
}

function setPublic_(req) {
  const m = auth_(req);
  return withLock_(() => {
    const t = rows_('Trips').find(x => x.id === req.id);
    if (!t || t.ownerId !== m.id) throw new Error('FORBIDDEN: 変更できるのは作成者だけです');
    t.isPublic = !!req.isPublic; t.updatedAt = now_();
    writeRow_('Trips', t);
    return { isPublic: t.isPublic };
  });
}

function setShares_(req) {
  const m = auth_(req);
  const valid = {};
  rows_('Members').forEach(x => { if (x.status === 'active') valid[x.id] = true; });
  const ids = (req.memberIds || []).filter((id, i, a) => valid[id] && id !== m.id && a.indexOf(id) === i).slice(0, 50);
  return withLock_(() => {
    const t = rows_('Trips').find(x => x.id === req.id);
    if (!t || t.ownerId !== m.id) throw new Error('FORBIDDEN: 変更できるのは作成者だけです');
    t.sharedWith = JSON.stringify(ids); t.updatedAt = now_();
    writeRow_('Trips', t);
    const names = memberNameMap_();
    return { sharedWith: ids.map(id => ({ id: id, nickname: names[id] })) };
  });
}

// ニックネーム部分一致 or メールアドレス完全一致で会員を探す（メールアドレスは返さない）
function searchMembers_(req) {
  const m = auth_(req);
  const q = String(req.q || '').trim();
  if (q.length < 2) throw new Error('2文字以上で検索してください');
  const ql = q.toLowerCase();
  const list = rows_('Members')
    .filter(x => x.id !== m.id && x.status === 'active' &&
      (normEmail_(x.email) === ql || String(x.nickname).toLowerCase().indexOf(ql) >= 0))
    .slice(0, 20).map(x => ({ id: x.id, nickname: x.nickname }));
  return { members: list };
}

// ============================================================
//  Gemini（APIキー3段階フォールバック＋モデル切替）
// ============================================================
function apiKeys_() {
  return ['GEMINI_API_KEY_1', 'GEMINI_API_KEY_2', 'GEMINI_API_KEY_3', 'GEMINI_API_KEY']
    .map(k => prop_(k, '')).filter((v, i, a) => v && a.indexOf(v) === i);
}

function modelId_(mode) {
  const key = 'MODEL_' + String(mode).toUpperCase();
  return prop_(key, DEFAULT_MODELS[mode] || DEFAULT_MODELS.hydrogen);
}

function fallbacks_() {
  const p = prop_('MODEL_FALLBACKS', '');
  return p ? p.split(',').map(s => s.trim()).filter(Boolean) : DEFAULT_FALLBACKS;
}

// 自動モード：作業内容に応じてモデルを選ぶ
const AUTO_MODE = { plan: 'carbon', advice: 'neon', checklist: 'hydrogen', narration: 'hydrogen', memo: 'hydrogen' };

/**
 * opts: { mode: auto|hydrogen|neon|carbon, thinking: auto|low|medium|high, task }
 * 戻り値: { text, model, modelLabel, keySlot }
 */
function callGemini_(opts, body) {
  const keys = apiKeys_();
  if (!keys.length) throw new Error('GeminiのAPIキーが未設定です（スクリプトプロパティ GEMINI_API_KEY_1）');
  const mode = opts.mode && opts.mode !== 'auto' ? opts.mode : (AUTO_MODE[opts.task] || 'hydrogen');
  const models = [modelId_(mode)].concat(fallbacks_()).filter((v, i, a) => a.indexOf(v) === i);
  const errors = [];

  for (let k = 0; k < keys.length; k++) {
    for (let j = 0; j < models.length; j++) {
      const model = models[j];
      const b = JSON.parse(JSON.stringify(body));
      b.generationConfig = b.generationConfig || {};
      if (opts.thinking && opts.thinking !== 'auto') {
        b.generationConfig.thinkingConfig = { thinkingLevel: opts.thinking };
      }
      let res = fetchGemini_(model, keys[k], b);
      // 思考レベル非対応モデルなら外して再試行
      if (res.code === 400 && /thinking/i.test(res.body) && b.generationConfig.thinkingConfig) {
        delete b.generationConfig.thinkingConfig;
        res = fetchGemini_(model, keys[k], b);
      }
      if (res.code === 200) {
        const j2 = JSON.parse(res.body);
        const parts = (((j2.candidates || [])[0] || {}).content || {}).parts || [];
        const text = parts.filter(p => p.text && !p.thought).map(p => p.text).join('');
        if (!text) { errors.push(model + ': 空の応答'); continue; }
        return {
          text: text, model: model, keySlot: k + 1,
          modelLabel: model === modelId_(mode) ? MODEL_LABELS[mode] : '予備モデル（' + model + '）',
        };
      }
      errors.push('キー' + (k + 1) + '/' + model + ': ' + res.code);
      if (res.code === 404) continue;                       // モデルなし → 次のモデル
      if ([401, 403, 429].indexOf(res.code) >= 0) break;     // キー利用不可 → 次のキー
      // 5xx 等 → 次のモデル
    }
  }
  throw new Error('AIが利用できませんでした。しばらくしてから再度お試しください（' + errors.slice(-3).join(' / ') + '）');
}

function fetchGemini_(model, key, body) {
  try {
    const r = UrlFetchApp.fetch(
      'https://generativelanguage.googleapis.com/v1beta/models/' + encodeURIComponent(model) + ':generateContent',
      { method: 'post', contentType: 'application/json', headers: { 'x-goog-api-key': key },
        payload: JSON.stringify(body), muteHttpExceptions: true });
    return { code: r.getResponseCode(), body: r.getContentText() };
  } catch (e) {
    return { code: 599, body: String(e) };
  }
}

function parseJsonText_(text) {
  const t = String(text).replace(/^```(?:json)?\s*/i, '').replace(/```\s*$/, '').trim();
  try { return JSON.parse(t); } catch (e) {}
  const s = t.indexOf('{'), e2 = t.lastIndexOf('}');
  if (s >= 0 && e2 > s) return JSON.parse(t.slice(s, e2 + 1));
  throw new Error('AIの応答を読み取れませんでした。もう一度お試しください');
}

// 読み上げ用：指示文やメタ発言を取り除く
function cleanNarration_(text) {
  const META = /(読み上げ(て|ます|る|を)|ナレーション(を|します|原稿|：|:)|朗読(して|します)|承知しました|かしこまりました|以下(は|が)(原稿|本文|ナレーション)|(声|トーン|口調|調子)で(読|話|お願い))/;
  let lines = String(text || '').replace(/```[a-z]*\n?/gi, '').split('\n');
  // 冒頭・末尾にある指示文／前置きだけを取り除く（本文中の言葉は残す）
  while (lines.length && (!lines[0].trim() || META.test(lines[0]) && lines[0].length < 80)) lines.shift();
  while (lines.length && (!lines[lines.length - 1].trim() || META.test(lines[lines.length - 1]) && lines[lines.length - 1].length < 80)) lines.pop();
  return lines.join('\n')
    .replace(/^[（(【\[][^）)】\]]{0,30}[）)】\]]\s*/gm, '')   // ト書き（明るく）等
    .replace(/^(ナレーション|ナレーター|本文)\s*[：:]\s*/gm, '')
    .replace(/[*#＃]/g, '')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

function tripText_(data) {
  const lines = ['タイトル：' + (data.title || ''), 'スタイル：' + (data.style || '')];
  (data.schedule || []).forEach(s => lines.push('・' + s.datetime + ' ' + s.spot_name + (s.memo ? '（' + s.memo + '）' : '')));
  (data.spots || []).forEach(s => lines.push('スポット：' + s.spot_name + ' / ' + (s.address || '') + ' / 設備:' + (s.facilities || '')));
  const items = [];
  (data.checklist || []).forEach(g => (g.items || []).forEach(i => items.push(i.item)));
  if (items.length) lines.push('持ち物：' + items.join('、'));
  if (data.note) lines.push('メモ：' + data.note);
  return lines.join('\n');
}

function ai_(req) {
  const m = auth_(req);
  const task = req.task;
  const opts = { mode: req.mode || 'auto', thinking: req.thinking || 'auto', task: task };
  const input = String(req.input || '').slice(0, 8000);
  let data = req.data || {};
  if (req.tripId) {
    const t = rows_('Trips').find(x => x.id === req.tripId);
    if (!t || !canView_(t, m)) throw new Error('FORBIDDEN: このしおりは利用できません');
    try { data = JSON.parse(t.data || '{}'); } catch (e) {}
  }
  const sys = 'あなたはソロキャンプ・車中泊に詳しい、日本の旅行アドバイザーです。安全第一で、具体的かつ実用的に答えます。' +
    '実在が不確かな施設名・料金・予約番号は作らず、不確かな情報は「要確認」と書きます。';
  let prompt, json = false;

  if (task === 'plan') {
    json = true;
    prompt = '次の条件で旅のしおりを作ってください。\n条件：\n' + input + '\n\n' +
      '必ず次のJSONだけを出力：{"title":"","style":"ソロキャンプ|車中泊|その他","note":"全体の注意点",' +
      '"schedule":[{"datetime":"YYYY/MM/DD HH:MM","spot_name":"","map_url":"","memo":"","status":"予定"}],' +
      '"spots":[{"spot_name":"","address":"","fee":"要確認など","check_in":"","check_out":"","facilities":"カンマ区切り","reservation":"要予約/予約不要/要確認"}],' +
      '"checklist":[{"category":"絵文字付きカテゴリ名","items":[{"item":"","status":""}]}]}\n' +
      'map_url は https://maps.google.com/?q=スポット名 の形式。日付が不明なら今日以降の近い週末で。';
  } else if (task === 'checklist') {
    json = true;
    prompt = '次の旅に必要な持ち物リストを作ってください。季節・天候・車中泊/キャンプの別を考慮し、忘れやすい物も含めます。\n' +
      tripText_(data) + (input ? '\n追加条件：' + input : '') +
      '\n\n次のJSONだけを出力：{"checklist":[{"category":"絵文字付きカテゴリ名","items":[{"item":"","status":""}]}]}';
  } else if (task === 'advice') {
    prompt = '次の旅程を分析し、①安全面の注意（天候・夜間・野生動物・路面など）②時間配分の無理 ③あると良い準備 ④おすすめの楽しみ方、を見出し付きで簡潔にまとめてください。\n' +
      tripText_(data) + (input ? '\n質問：' + input : '');
  } else if (task === 'narration') {
    prompt = '次の旅程を紹介する、聞いて楽しいナレーション原稿を日本語で書いてください（1〜2分程度、400〜600文字）。\n' +
      '出力は読み上げる本文だけにしてください。「〜で読み上げてください」「ナレーション：」などの前置き・指示・見出し・記号・ト書きは一切書かないでください。\n' +
      tripText_(data) + (input ? '\n雰囲気の希望：' + input : '');
  } else if (task === 'memo') {
    prompt = '次の音声入力の文字起こしを、意味を変えずに読みやすいメモに整えてください。言い直し・フィラーは削除。整えた本文だけを出力。\n' + input;
  } else {
    throw new Error('不明なAI操作です');
  }

  const body = {
    systemInstruction: { parts: [{ text: sys }] },
    contents: [{ role: 'user', parts: [{ text: prompt }] }],
    generationConfig: json ? { responseMimeType: 'application/json', temperature: 0.7 } : { temperature: 0.8 },
  };
  const r = callGemini_(opts, body);
  let out = r.text;
  if (task === 'narration') out = cleanNarration_(out);
  return {
    result: json ? parseJsonText_(out) : out,
    model: r.model, modelLabel: r.modelLabel, keySlot: r.keySlot,
  };
}

// ============================================================
//  Gemini TTS（1回1チャンク。長文はフロントで分割して順に呼ぶ）
// ============================================================
function tts_(req) {
  auth_(req);
  const text = cleanNarration_(req.text).slice(0, 1200);
  if (!text) throw new Error('読み上げる文章がありません');
  const voice = String(req.voice || 'Kore');
  const keys = apiKeys_();
  if (!keys.length) throw new Error('GeminiのAPIキーが未設定です');
  const p = prop_('TTS_MODELS', '');
  const models = p ? p.split(',').map(s => s.trim()) : DEFAULT_TTS_MODELS;
  const body = {
    // 指示文を入れず、本文だけを渡す（冒頭の「〜で読み上げて」を防ぐ）
    contents: [{ role: 'user', parts: [{ text: text }] }],
    generationConfig: {
      responseModalities: ['AUDIO'],
      speechConfig: { voiceConfig: { prebuiltVoiceConfig: { voiceName: voice } } },
    },
  };
  const errors = [];
  for (let k = 0; k < keys.length; k++) {
    for (let j = 0; j < models.length; j++) {
      const res = fetchGemini_(models[j], keys[k], body);
      if (res.code === 200) {
        const parts = ((((JSON.parse(res.body).candidates || [])[0] || {}).content || {}).parts) || [];
        const inline = (parts.find(x => x.inlineData) || {}).inlineData;
        if (inline && inline.data) {
          return { audio: inline.data, mimeType: inline.mimeType || 'audio/L16;rate=24000', model: models[j], keySlot: k + 1 };
        }
        errors.push(models[j] + ': 音声なし');
        continue;
      }
      errors.push('キー' + (k + 1) + '/' + models[j] + ': ' + res.code);
      if (res.code === 404) continue;
      if ([401, 403, 429].indexOf(res.code) >= 0) break;
    }
  }
  throw new Error('音声を作成できませんでした（' + errors.slice(-3).join(' / ') + '）');
}

// ============================================================
//  Google Drive（音声・写真）
// ============================================================
function folder_(sub) {
  const root = DriveApp.getFolderById(prop_('DRIVE_FOLDER_ID'));
  const it = root.getFoldersByName(sub);
  return it.hasNext() ? it.next() : root.createFolder(sub);
}

function ownTrip_(m, tripId) {
  const t = rows_('Trips').find(x => x.id === tripId);
  if (!t || t.ownerId !== m.id) throw new Error('FORBIDDEN: 作成者だけが追加できます');
  return t;
}

function saveBase64_(m, req, kind, mime, ext) {
  const t = ownTrip_(m, req.tripId);
  const bytes = Utilities.base64Decode(String(req.base64 || '').replace(/^data:[^,]+,/, ''));
  if (bytes.length > 8 * 1024 * 1024) throw new Error('ファイルが大きすぎます（8MBまで）');
  const name = (req.name || kind).replace(/[\\/:*?"<>|]/g, '_') + '_' + Utilities.formatDate(new Date(), 'Asia/Tokyo', 'yyyyMMdd_HHmmss') + ext;
  const file = folder_(kind === 'audio' ? '音声' : '写真').createFile(Utilities.newBlob(bytes, mime, name));
  const rec = { id: 'f_' + Utilities.getUuid().slice(0, 12), tripId: t.id, ownerId: m.id, kind: kind,
                fileId: file.getId(), name: name, caption: String(req.caption || '').slice(0, 200), createdAt: now_() };
  writeRow_('Files', rec);
  return { file: { id: rec.id, kind: kind, name: name, caption: rec.caption, createdAt: rec.createdAt } };
}

function saveAudio_(req) { return saveBase64_(auth_(req), req, 'audio', 'audio/wav', '.wav'); }
function uploadPhoto_(req) { return saveBase64_(auth_(req), req, 'photo', 'image/jpeg', '.jpg'); }

function listFiles_(req) {
  const m = auth_(req);
  const t = rows_('Trips').find(x => x.id === req.tripId);
  if (!t || !canView_(t, m)) throw new Error('FORBIDDEN: このしおりは利用できません');
  return {
    files: rows_('Files').filter(f => f.tripId === t.id)
      .map(f => ({ id: f.id, kind: f.kind, name: f.name, caption: f.caption, createdAt: f.createdAt })),
  };
}

function getFile_(req) {
  const m = auth_(req);
  const f = rows_('Files').find(x => x.id === req.id);
  if (!f) throw new Error('ファイルが見つかりません');
  const t = rows_('Trips').find(x => x.id === f.tripId);
  if (!t || !canView_(t, m)) throw new Error('FORBIDDEN: このファイルは利用できません');
  const blob = DriveApp.getFileById(f.fileId).getBlob();
  return { base64: Utilities.base64Encode(blob.getBytes()), mimeType: blob.getContentType(), name: f.name };
}

function deleteFile_(req) {
  const m = auth_(req);
  return withLock_(() => {
    const f = rows_('Files').find(x => x.id === req.id);
    if (!f || f.ownerId !== m.id) throw new Error('FORBIDDEN: 削除できるのは作成者だけです');
    try { DriveApp.getFileById(f.fileId).setTrashed(true); } catch (e) {}
    deleteRow_('Files', f._row);
    return {};
  });
}

// ============================================================
//  住所 → 緯度経度（Google Earth Studio / KML 用）
// ============================================================
function geocode_(req) {
  auth_(req);
  const geo = Maps.newGeocoder().setLanguage('ja').setRegion('jp');
  const out = (req.addresses || []).slice(0, 25).map(a => {
    try {
      const r = geo.geocode(String(a));
      const loc = r.results && r.results[0] && r.results[0].geometry.location;
      return loc ? { address: a, lat: loc.lat, lng: loc.lng } : { address: a };
    } catch (e) { return { address: a }; }
  });
  return { results: out };
}
