/* PWA：localhost/https 下注册离线缓存（file:// 打开时静默跳过） */
if ('serviceWorker' in navigator && /^https?:$/.test(location.protocol)) {
  navigator.serviceWorker.register('sw.js')
    .then(function () { console.log('SW OK'); })
    .catch(function () {});
  var swRefreshed = sessionStorage.getItem('swRefreshed');
  navigator.serviceWorker.addEventListener('controllerchange', function () {
    if (!swRefreshed) { sessionStorage.setItem('swRefreshed', '1'); location.reload(); }
  });
}

/* 糖果打卡 — 儿童糖果奖励 */
const LS_KEY = 'kidStars.v1';
const EMOJI_ITEMS = ['🔤', '✏️', '📖', '📚', '✍️', '🔢', '📐', '💡', '🧩', '🔬', '🌍', '💻', '🏃', '🤸', '🚴', '🏊', '⚽', '🏀', '🏸', '🎽', '🥗', '🍎', '🥦', '🍚', '🥛', '💧', '🦷', '🚿', '🪥', '🛏️', '⏰', '☀️', '🌙', '🌱', '🌸', '🐕', '🐰', '🐱', '🌈', '🧹', '🧺', '🎒', '💰', '🎹', '🎨', '🎵', '🎤', '🎭', '🎲', '🪁', '🎈'];
const EMOJI_REWARDS = ['🎮', '📺', '🍦', '🍭', '🍪', '🎁', '🎠', '🎡', '🧸', '🚗', '⚽', '🎪', '🍿', '🎵', '🏖️', '🌳', '🍕', '🎈', '🎬', '🍰', '🚲', '🎯'];
const DEFAULT_ITEMS = [
  { id: 'eng', name: '英语课', icon: '🔤', stars: 1 },
  { id: 'enghw', name: '英语作业', icon: '📚', stars: 1 },
  { id: 'think', name: '思维课', icon: '💡', stars: 1 }
];
const DEFAULT_REWARDS = [
  { id: 'game', name: '打游戏', icon: '🎮', cost: 10, mode: 'fixed' }
];

/* ---------- 状态 ---------- */
/* ---------- 日期工具（必须先于状态初始化：todayStr 依赖 pad，避免 TDZ） ---------- */
const pad = n => String(n).padStart(2, '0');
function todayStr() { const t = new Date(); return t.getFullYear() + '-' + pad(t.getMonth() + 1) + '-' + pad(t.getDate()); }
function currentMonth() { const t = new Date(); return { y: t.getFullYear(), m: t.getMonth() + 1 }; }
const $ = s => document.querySelector(s);

let items = [];
let rewards = [];
let days = {}; /* { 'YYYY-MM-DD': { itemId: 1 } } */
let redemptions = []; /* [{ d, r, name, cost }] */
let meta = {};
let sheetOpen = false;
let settingsView = 'list'; /* list | editItem | editReward */
let draft = null;
let fxCtx = null;
let lastToast = '';
let view = currentMonth(); /* 日历当前年月 */
let selDate = todayStr(); /* 选中的打卡日期 */

/* ---------- 存取 ---------- */
function loadState() {
  try {
    const raw = localStorage.getItem(LS_KEY);
    if (raw) {
      const s = JSON.parse(raw);
      if (s && s.v === 1 && Array.isArray(s.items) && s.days) {
        return { items: s.items.map(function (x) {
          var fixed = Object.assign({ stars: 1 }, x);
          if (fixed.name === '英语课' && fixed.icon === '🗣️') fixed.icon = '🔤';
          if (fixed.name === '思维课' && fixed.icon === '🧠') fixed.icon = '💡';
          return fixed;
        }), rewards: (s.rewards || []).map(function (x) { return Object.assign({ mode: 'fixed' }, x); }), days: s.days, redemptions: s.redemptions || [], meta: s.meta || {} };
      }
    }
  } catch (e) { /* 损坏时静默重置 */ }
  return {
    items: DEFAULT_ITEMS.map(x => Object.assign({}, x)),
    rewards: DEFAULT_REWARDS.map(x => Object.assign({}, x)),
    days: {}, redemptions: [], meta: {}
  };
}
function persist() {
  try { localStorage.setItem(LS_KEY, JSON.stringify({ v: 1, items: items, rewards: rewards, days: days, redemptions: redemptions, meta: meta })); } catch (e) { /* 忽略配额错误 */ }
}

/* ---------- 计算 ---------- */
function earned() {
  let n = 0;
  for (const k of Object.keys(days)) {
    for (const id of Object.keys(days[k])) n += (Number(days[k][id]) || 1);
  }
  return n;
}
function checkinCount() {
  let n = 0;
  for (const k of Object.keys(days)) n += Object.keys(days[k]).length;
  return n;
}
function spent() { return redemptions.reduce((a, r) => a + (r.cost || 0), 0); }
function balance() { return earned() - spent(); }
function isDone(date, id) { const d = days[date]; return !!(d && d[id]); }
function findItem(id) { return items.find(x => x.id === id); }
function findReward(id) { return rewards.find(x => x.id === id); }

/* ---------- 渲染 ---------- */
function renderAll() {
  renderBalance();
  renderCalendar();
  renderDaySection();
  renderRewards();
  renderFoot();
  if (sheetOpen) renderSettingsBody();
  feedback();
}
function renderBalance() {
  $('#starNum').textContent = balance();
}
function shiftMonth(delta) {
  let y = view.y, m = view.m + delta;
  if (m < 1) { m = 12; y--; } if (m > 12) { m = 1; y++; }
  view = { y: y, m: m };
  renderCalendar();
}
/* ---------- iOS 日历风格：周列表 + 彩色文字标签 ---------- */
const CHIP_COLORS = [
  ['#CFE8FA', '#1B6AA8'], /* 蓝 */
  ['#FCD5CE', '#B03A2E'], /* 红粉 */
  ['#EFD3F7', '#7D3C98'], /* 紫 */
  ['#FFF0A8', '#9A7D0A'], /* 黄 */
  ['#D4F0DC', '#1E8449'], /* 绿 */
  ['#FFE0C7', '#B9770E'], /* 橙 */
  ['#D1F2EB', '#148F77'], /* 青 */
  ['#FADBD8', '#943126']  /* 玫红 */
];
function itemChip(id) {
  const it = findItem(id);
  if (!it) return '';
  const idx = items.findIndex(x => x.id === id);
  const c = CHIP_COLORS[(idx < 0 ? 0 : idx) % CHIP_COLORS.length];
  return '<span class="chip" style="background:' + c[0] + ';color:' + c[1] + '">' + esc(it.name) + '</span>';
}
function renderCalendar() {
  $('#monthLabel').textContent = view.y + '年' + view.m + '月';
  const first = new Date(view.y, view.m - 1, 1);
  const startPad = (first.getDay() + 6) % 7; /* 周一=0 */
  const nDays = new Date(view.y, view.m, 0).getDate();
  const today = todayStr();
  let h = '';
  for (let i = 0; i < startPad; i++) h += '<span class="acell pad"></span>';
  for (let d = 1; d <= nDays; d++) {
    const key = view.y + '-' + pad(view.m) + '-' + pad(d);
    const ids = Object.keys(days[key] || {});
    const cls = ['acell'];
    if (key === today) cls.push('is-today');
    if (key === selDate) cls.push('sel');
    if (key > today) cls.push('future');
    h += '<button type="button" class="' + cls.join(' ') + '" data-date="' + key + '">' +
      '<span class="anum">' + d + '</span>' +
      ids.map(itemChip).join('') +
      '</button>';
  }
  $('#calGrid').innerHTML = h;
  var tb = $('#todayBtn');
  if (tb) { if (selDate === todayStr()) tb.classList.add('active'); else tb.classList.remove('active'); }
}
function renderDaySection() {
  const parts = selDate.split('-');
  const d = new Date(+parts[0], +parts[1] - 1, +parts[2]);
  const isToday = selDate === todayStr();
  $('#dayLabel').textContent = '📅 ' + (+parts[1]) + '月' + (+parts[2]) + '日 周' + '日一二三四五六'[d.getDay()] + (isToday ? ' · 今天' : ' · 补打卡');
  const grid = $('#itemGrid');
  grid.innerHTML = items.map(it => {
    const done = isDone(selDate, it.id);
    return '<button type="button" class="ckbtn' + (done ? ' done' : '') + '" data-id="' + it.id + '">' +
      '<span class="ico">' + it.icon + '</span><span class="nm">' + esc(it.name) + '</span>' +
      '<span class="st">' + '🍭 +' + (it.stars || 1) + '</span></button>';
  }).join('') || '<p class="hint">还没有打卡项，去 ⚙️ 里添加吧</p>';
}
function renderRewards() {
  const b = balance();
  $('#rewardGrid').innerHTML = rewards.map(r => {
    const ok = b >= r.cost;
    return '<button type="button" class="rwbtn' + (ok ? ' ok' : '') + '" data-id="' + r.id + '">' +
      '<span class="ico">' + r.icon + '</span><span class="nm">' + esc(r.name) + '</span>' +
      '<span class="cost">' + (r.mode === 'custom' ? '自定义用量' : '消耗 ' + r.cost + ' 🍭') + '</span></button>';
  }).join('') || '<p class="hint">还没有奖励，去 ⚙️ 里添加吧</p>';
}
function renderFoot() {
  $('#footHint').textContent = '已累计打卡 ' + checkinCount() + ' 次 · 兑换 ' + redemptions.length + ' 次 · ⚙️ 由爸妈编辑';
}
function esc(s) { return String(s == null ? '' : s).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c])); }

/* ---------- 反馈 ---------- */
function toast(msg) {
  const el = $('#toast');
  el.textContent = msg;
  el.classList.add('show');
  clearTimeout(lastToast);
  lastToast = setTimeout(function () { el.classList.remove('show'); }, 2200);
}
function feedback() {
  const ctx = fxCtx;
  fxCtx = null;
  if (ctx && ctx.kind === 'checkin') {
    starFly('🍭');
    toast('🍭 +' + ctx.stars + '，太棒啦！');
  } else if (ctx && ctx.kind === 'cancel') {
    toast('已取消，糖果退回啦');
  } else if (ctx === 'redeem') {
    confetti();
    toast('🎉 兑换成功，开心去吧！');
  } else if (ctx === 'config') {
    toast('设置已保存');
  }
}
function starFly(emo) {
  const box = $('#fx');
  const b = document.createElement('b');
  b.textContent = emo;
  b.style.left = (30 + Math.random() * 40) + '%';
  b.style.top = '55%';
  b.style.fontSize = '30px';
  b.addEventListener('animationend', function () { b.remove(); });
  box.append(b);
}
function confetti() {
  const box = $('#fx');
  const emos = ['🎉', '🍭', '🍭', '✨', '🎊'];
  for (let i = 0; i < 14; i++) {
    const b = document.createElement('b');
    b.className = 'confetti';
    b.textContent = emos[i % emos.length];
    b.style.left = (8 + Math.random() * 84) + '%';
    b.style.top = '30%';
    b.style.fontSize = (18 + Math.random() * 14) + 'px';
    b.style.setProperty('--dx', (Math.random() * 180 - 90) + 'px');
    b.style.setProperty('--rt', (Math.random() * 360 - 180) + 'deg');
    b.addEventListener('animationend', function () { b.remove(); });
    box.append(b);
  }
}

/* ---------- 打卡与兑换 ---------- */
function toggleItem(id) {
  const it = findItem(id);
  if (!it) return;
  const t = selDate;
  if (!days[t]) days[t] = {};
  if (days[t][id]) {
    delete days[t][id];
    fxCtx = { kind: 'cancel' };
  } else {
    days[t][id] = it.stars || 1;
    fxCtx = { kind: 'checkin', stars: it.stars || 1 };
  }
  persist();
  renderAll();
}
let redeemTarget = null;
function redeem(id) {
  const r = findReward(id);
  if (!r) return;
  if (r.mode !== 'custom') {
    var cost = r.cost || 10;
    var b = balance();
    if (b < cost) { toast('🍭 糖果不够：余额 ' + b + '，需要 ' + cost); return; }
    redemptions.push({ d: todayStr(), r: r.id, name: r.name, cost: cost });
    fxCtx = 'redeem';
    persist();
    renderAll();
    return;
  }
  redeemTarget = r;
  $('#redeemTitle').textContent = '兑换「' + r.icon + ' ' + r.name + '」';
  $('#redeemBal').textContent = balance();
  var last = null;
  for (var i = redemptions.length - 1; i >= 0; i--) {
    if (redemptions[i].r === id) { last = redemptions[i].cost; break; }
  }
  if (r.mode === 'custom') {
    var last = null;
    for (var i = redemptions.length - 1; i >= 0; i--) {
      if (redemptions[i].r === id) { last = redemptions[i].cost; break; }
    }
    $('#redeemAmount').value = last != null ? last : '';
    $('#redeemAmount').readOnly = false;
    $('#redeemAmount').placeholder = '输入本次糖果数';
  } else {
    $('#redeemAmount').value = r.cost || 10;
    $('#redeemAmount').readOnly = true;
    $('#redeemAmount').placeholder = '';
  }
  $('#backdrop').hidden = false;
  requestAnimationFrame(function () { $('#backdrop').classList.add('open'); });
  $('#redeemSheet').hidden = false;
  requestAnimationFrame(function () { $('#redeemSheet').classList.add('open'); });
  setTimeout(function () { $('#redeemAmount').focus(); }, 300);
}
function closeRedeem() {
  $('#redeemSheet').classList.remove('open');
  $('#backdrop').classList.remove('open');
  setTimeout(function () { $('#redeemSheet').hidden = true; $('#backdrop').hidden = true; }, 260);
}
function confirmRedeem() {
  const r = redeemTarget;
  if (!r) return;
  const amount = parseInt($('#redeemAmount').value, 10);
  if (isNaN(amount) || amount < 1) { toast('请输入兑换数量'); return; }
  const b = balance();
  if (amount > b) { toast('🍭 糖果不够：余额 ' + b + '，需要 ' + amount); return; }
  redemptions.push({ d: todayStr(), r: r.id, name: r.name, cost: amount });
  redeemTarget = null;
  fxCtx = 'redeem';
  closeRedeem();
  persist();
  renderAll();
}

/* ---------- 数据维护：每日滚动备份 + 导出/导入 ---------- */
const BACKUP_PREFIX = 'kidStars.backup.';
const BACKUP_KEEP = 5;
function stateSnapshot() {
  return { v: 1, savedAt: todayStr() + ' ' + new Date().toTimeString().slice(0, 5), items: items, rewards: rewards, days: days, redemptions: redemptions, meta: meta };
}
function dailyBackup() {
  try {
    const k = BACKUP_PREFIX + todayStr();
    if (localStorage.getItem(k)) return;
    localStorage.setItem(k, JSON.stringify(stateSnapshot()));
    const ks = Object.keys(localStorage).filter(x => x.indexOf(BACKUP_PREFIX) === 0).sort();
    while (ks.length > BACKUP_KEEP) localStorage.removeItem(ks.shift());
  } catch (e) { /* 忽略 */ }
}
function exportData() {
  const data = JSON.stringify(Object.assign({ exportedAt: new Date().toISOString() }, stateSnapshot()));
  const name = '小象砺学备份-' + todayStr() + '.json';
  const markDone = function () { meta.lastExport = todayStr(); persist(); toast('📤 已导出，记得存网盘或发给自己'); };
  try {
    const file = new File([data], name, { type: 'application/json' });
    if (navigator.canShare && navigator.canShare({ files: [file] })) {
      navigator.share({ files: [file], title: name }).then(markDone).catch(function () { /* 用户取消分享 */ });
      return;
    }
    const a = document.createElement('a');
    a.href = URL.createObjectURL(new Blob([data], { type: 'application/json' }));
    a.download = name;
    document.body.appendChild(a); a.click(); a.remove();
    markDone();
  } catch (e) { toast('❌ 导出失败'); }
}
function importData(fileOrText) {
  const apply = function (text) {
    try {
      const s = JSON.parse(text);
      if (!s || s.v !== 1 || !Array.isArray(s.items) || !s.days || typeof s.days !== 'object') { toast('❌ 文件格式不对，确认是导出的备份'); return; }
      const nMarked = Object.keys(s.days).filter(k => Object.keys(s.days[k]).length).length;
      if (!confirm('备份里有 ' + nMarked + ' 天打卡记录，导入会覆盖当前数据（当前数据先自动留存一份）。确定导入？')) return;
      try { localStorage.setItem('kidStars.preImport', JSON.stringify(stateSnapshot())); } catch (e) { /* 忽略 */ }
      items = s.items;
      rewards = Array.isArray(s.rewards) ? s.rewards : [];
      days = s.days;
      redemptions = Array.isArray(s.redemptions) ? s.redemptions : [];
      meta = s.meta || {};
      persist();
      settingsView = 'list';
      renderAll();
      toast('✅ 导入完成，数据已恢复');
    } catch (e) { toast('❌ 文件读不出来，确认是备份 JSON'); }
  };
  if (typeof fileOrText === 'string') { apply(fileOrText); return; }
  const rd = new FileReader();
  rd.onload = function () { apply(rd.result); };
  rd.onerror = function () { toast('❌ 文件读不出来'); };
  rd.readAsText(fileOrText);
}
function backupReminder() {
  try {
    const n = earned();
    const last = meta.lastExport;
    if (n >= 7 && (!last || dayDiff(last) > 30)) toast('🍭 已经攒 ' + n + ' 颗糖果啦，记得去 ⚙️ 导出备份～');
  } catch (e) { /* 忽略 */ }
}
function dayDiff(key) {
  const now = new Date();
  const base = new Date(now.getFullYear(), now.getMonth(), now.getDate());
  const d = new Date(+key.slice(0, 4), +key.slice(5, 7) - 1, +key.slice(8, 10));
  return Math.round((base - d) / 86400000);
}

/* ---------- 设置 ---------- */
function clampCost(v) { v = parseInt(v, 10); if (isNaN(v)) return 10; return Math.min(99, Math.max(1, v)); }
function clampStars(v) { v = parseInt(v, 10); if (isNaN(v)) return 1; return Math.min(10, Math.max(1, v)); }
function renderSettingsBody() {
  const box = $('#settingsBody');
  const doneBtn = $('#settingsDoneBtn');
  if (doneBtn) doneBtn.style.display = settingsView === 'list' ? '' : 'none';
  if (settingsView === 'list') {
    let h = '<p class="group-cap">打卡项（每项每天得糖果）</p>';
    h += items.map(it => '<button type="button" class="item-li" data-act="editItem" data-id="' + it.id + '"><span class="il-ico">' + it.icon + '</span><span class="il-name">' + esc(it.name) + '</span><span class="il-sum">🍭 ' + (it.stars || 1) + '</span></button>').join('');
    h += '<button type="button" class="item-li add" data-act="add"><span class="il-ico">＋</span><span class="il-name">添加打卡项</span></button>';
    h += '<p class="group-cap">兑换奖励</p>';
    h += rewards.map(r => '<button type="button" class="item-li" data-act="editReward" data-id="' + r.id + '"><span class="il-ico">' + r.icon + '</span><span class="il-name">' + esc(r.name) + '</span><span class="il-sum">' + (r.mode === 'custom' ? '自定义' : r.cost + ' 🍭') + '</span></button>').join('');
    h += '<button type="button" class="item-li add is-reward" data-act="addReward"><span class="il-ico">＋</span><span class="il-name">添加奖励</span></button>';
    h += '<p class="hint">删除项目后，历史打卡记录会保留但不计入糖果。</p>';
    h += '<div class="row2"><button type="button" class="mini-btn" data-act="export">📤 导出数据</button>' +
      '<button type="button" class="mini-btn" data-act="import">📥 导入数据</button></div>' +
      '<input type="file" id="importFile" accept=".json,application/json" hidden>' +
      '<p class="hint">数据只存在本机：换手机/清缓存前记得导出。每天自动留 5 份本机快照。</p>';
    box.innerHTML = h;
    const f = $('#importFile');
    if (f) f.addEventListener('change', function () { if (this.files && this.files[0]) importData(this.files[0]); this.value = ''; });
    return;
  }
  /* 编辑视图（打卡项 / 奖励项） */
  const isReward = settingsView === 'editReward';
  const d = draft;
  let h = '<button type="button" class="back-li" data-act="back">← 返回列表</button>';
  const icons = isReward ? EMOJI_REWARDS : EMOJI_ITEMS;
  h += '<div class="ic-grid">';
  for (const e of icons) h += '<button type="button" class="ic' + (e === d.icon ? ' sel' : '') + '" data-act="icon" data-icon="' + e + '">' + e + '</button>';
  h += '</div>';
  h += '<div class="field"><label for="itemNameInput">名称</label><input id="itemNameInput" type="text" maxlength="8" value="' + esc(d.name) + '" placeholder="如：英语课"></div>';
  if (!isReward) {
    h += '<div class="stepper-row"><span class="sr-label">打卡一次得糖果</span><div class="stepper">' +
      '<button type="button" data-act="star-dec">−</button><input id="starVal" class="step-val" type="number" inputmode="numeric" min="1" max="10" value="' + (d.stars || 1) + '"><button type="button" data-act="star-inc">＋</button></div></div>';
  }
  if (isReward) {
    h += '<div class="mode-seg">' +
      '<button type="button" data-act="mode-fixed"' + (d.mode !== 'custom' ? ' class="active"' : '') + '>固定数量</button>' +
      '<button type="button" data-act="mode-custom"' + (d.mode === 'custom' ? ' class="active"' : '') + '>每次自定义</button></div>';
    if (d.mode !== 'custom') {
      h += '<div class="stepper-row"><span class="sr-label">兑换需要糖果</span><div class="stepper">' +
        '<button type="button" data-act="cost-dec">−</button><input id="costVal" class="step-val" type="number" inputmode="numeric" min="1" max="99" value="' + (d.cost || 10) + '"><button type="button" data-act="cost-inc">＋</button></div></div>';
    }
  }
  h += '<div class="row2 full"><button type="button" class="done-btn" data-act="save">保存</button>';
  if (!d.isNew) h += '<button type="button" class="danger-btn" data-act="del">删除</button>';
  else h += '<span></span>';
  h += '</div>';
  box.innerHTML = h;
  const nameInput = $('#itemNameInput');
  if (nameInput) nameInput.addEventListener('input', function () { draft.name = this.value; });
  const sv = $('#starVal');
  if (sv) sv.addEventListener('change', function () {
    const n = parseInt(this.value, 10);
    if (!isNaN(n)) draft.stars = clampStars(n); else renderSettingsBody();
  });
  const cv = $('#costVal');
  if (cv) cv.addEventListener('change', function () {
    const n = parseInt(this.value, 10);
    if (!isNaN(n)) draft.cost = clampCost(n); else renderSettingsBody();
  });
}
function openEditor(kind, id) {
  const isReward = kind === 'editReward';
  if (id) {
    const src = isReward ? findReward(id) : findItem(id);
    if (!src) return;
    draft = Object.assign({ isNew: false, mode: 'fixed', cost: 10 }, src);
  } else {
    draft = isReward
      ? { id: 'r' + Date.now().toString(36), name: '', icon: '🎁', cost: 10, isNew: true }
      : { id: 'i' + Date.now().toString(36), name: '', icon: '🍭', stars: 1, isNew: true };
  }
  settingsView = isReward ? 'editReward' : 'editItem';
  renderSettingsBody();
}
function saveDraft() {
  if (!draft.name.trim()) draft.name = draft.isNew ? (settingsView === 'editReward' ? '新奖励' : '新打卡项') : draft.name;
  const base = settingsView === 'editReward'
    ? { id: draft.id, name: draft.name.trim(), icon: draft.icon, mode: draft.mode || 'fixed', cost: clampCost(draft.cost || 10) }
    : { id: draft.id, name: draft.name.trim(), icon: draft.icon, stars: clampStars(draft.stars || 1) };
  if (draft.isNew) {
    if (settingsView === 'editReward') rewards.push(base); else items.push(base);
  } else {
    const list = settingsView === 'editReward' ? rewards : items;
    const it = list.find(x => x.id === draft.id);
    if (it) {
      it.name = base.name; it.icon = base.icon;
      if (settingsView === 'editReward') { it.mode = base.mode; it.cost = base.cost; }
      else it.stars = base.stars;
    }
  }
  settingsView = 'list';
  fxCtx = 'config';
  persist();
  renderAll();
}
function deleteDraft() {
  if (!confirm('删除「' + draft.name + '」？历史打卡会保留但不再显示。')) return;
  if (settingsView === 'editReward') rewards = rewards.filter(x => x.id !== draft.id);
  else items = items.filter(x => x.id !== draft.id);
  settingsView = 'list';
  fxCtx = 'config';
  persist();
  renderAll();
}
function changeCost(delta) { draft.cost = clampCost((draft.cost || 10) + delta); renderSettingsBody(); }

/* ---------- 事件绑定 ---------- */
$('#itemGrid').addEventListener('click', function (ev) {
  const btn = ev.target.closest('.ckbtn');
  if (btn) toggleItem(btn.dataset.id);
});
$('#calGrid').addEventListener('click', function (ev) {
  const btn = ev.target.closest('.acell');
  if (!btn || btn.classList.contains('pad') || btn.classList.contains('future')) return;
  selDate = btn.dataset.date;
  renderCalendar();
  renderDaySection();
});
$('#prevM').addEventListener('click', function () { shiftMonth(-1); });
$('#nextM').addEventListener('click', function () { shiftMonth(1); });
$('#todayBtn').addEventListener('click', function () {
  view = currentMonth(); selDate = todayStr();
  renderCalendar(); renderDaySection();
});
$('#rewardGrid').addEventListener('click', function (ev) {
  const btn = ev.target.closest('.rwbtn');
  if (btn) redeem(btn.dataset.id);
});
$('#settingsBody').addEventListener('click', function (ev) {
  const btn = ev.target.closest('[data-act]');
  if (!btn) return;
  const act = btn.dataset.act;
  if (act === 'editItem') openEditor('editItem', btn.dataset.id);
  else if (act === 'editReward') openEditor('editReward', btn.dataset.id);
  else if (act === 'add') openEditor('editItem', null);
  else if (act === 'addReward') openEditor('editReward', null);
  else if (act === 'export') exportData();
  else if (act === 'import') { const f = $('#importFile'); if (f) f.click(); }
  else if (act === 'back') { settingsView = 'list'; renderSettingsBody(); }
  else if (act === 'icon') { draft.icon = btn.dataset.icon; renderSettingsBody(); }
  else if (act === 'mode-fixed') { draft.mode = 'fixed'; if (!draft.cost) draft.cost = 10; renderSettingsBody(); }
  else if (act === 'mode-custom') { draft.mode = 'custom'; renderSettingsBody(); }
  else if (act === 'cost-dec') changeCost(-1);
  else if (act === 'cost-inc') changeCost(1);
  else if (act === 'save') saveDraft();
  else if (act === 'del') deleteDraft();
});
$('#settingsBtn').addEventListener('click', function () {
  sheetOpen = true;
  $('#backdrop').hidden = false;
  requestAnimationFrame(function () { $('#backdrop').classList.add('open'); });
  $('#settingsSheet').hidden = false;
  requestAnimationFrame(function () { $('#settingsSheet').classList.add('open'); });
  renderSettingsBody();
});
function closeSheets() {
  $('#settingsSheet').classList.remove('open');
  $('#backdrop').classList.remove('open');
  setTimeout(function () {
    $('#settingsSheet').hidden = true;
    $('#backdrop').hidden = true;
    sheetOpen = false;
    settingsView = 'list';
  }, 260);
}
$('#backdrop').addEventListener('click', function () { closeSheets(); closeRedeem(); });
document.querySelectorAll('.sheet-close').forEach(function (b) { b.addEventListener('click', closeSheets); });
$('#redeemGo').addEventListener('click', confirmRedeem);
$('#redeemAmount').addEventListener('keydown', function (ev) { if (ev.key === 'Enter') confirmRedeem(); });
document.querySelectorAll('.sheet-close2').forEach(function (b) { b.addEventListener('click', closeRedeem); });

/* ---------- 启动 ---------- */
(function init() {
  const s = loadState();
  items = s.items;
  rewards = s.rewards;
  days = s.days;
  redemptions = s.redemptions;
  meta = s.meta || {};
  view = currentMonth();
  selDate = todayStr();
  renderAll();
  try { if (navigator.storage && navigator.storage.persist) navigator.storage.persist(); } catch (e) { /* 忽略 */ }
  dailyBackup();
  setTimeout(backupReminder, 1500);
})();
