/* Lovetalk — 화면 동작. 데이터 읽기/쓰기·암호화·AI 실행은 전부 core.js(Core) 로만 */
(function () {
'use strict';

const CHAT = 'data/chat.json', CONFIG = 'data/config.json', THEME = 'data/theme.json';
const FB = () => ({ chat: [], letters: {}, memory: { summary: '', upto: '' } });
const OOC_G = /\*\s*OOC\s*[:：][\s\S]*?\*/gi;
const OOC_1 = /\*\s*OOC\s*[:：][\s\S]*?\*/i;
const PHOTO = /^\(\s*사진\s*[:：]\s*([\s\S]+?)\s*\)$/;
const EMO = /^\(\s*이모티콘\s*[:：]\s*([^()]+?)\s*\)$/;
const isPC = matchMedia('(hover: hover) and (pointer: fine)').matches;
const DEF = {
  ai_name: '비우주', user_name: '차성하', timezone: 'Asia/Seoul', prompt: {},
  models: { main: [], light: [] }, think: { chat: 'high', letter: 'high' },
  temperature: 0.95, max_bubbles: 4, one_sentence: false, max_chat_replies_per_day: 60,
  max_letter_replies: 5, memory_every: 40, memory_chars: 600, history: 30, history_days: 3
};

const S = {
  cfg: null, cfgMissing: false, chat: FB(), shown: 200, busy: false, again: false, timer: null,
  saving: Promise.resolve(), pending: new Set(), failed: new Set(), ai: Promise.resolve(),
  letterBusy: null, replyBusy: null, memBusy: false, openLetter: null,
  draft: null, dirty: new Set(), memDraft: null, theme: null, tab: 'chat', emos: []
};

/* ------------------------------------------------------------ 작은 도구 */
const $ = (s, r) => (r || document).querySelector(s);
function h(tag, props, ...kids) {
  const e = document.createElement(tag);
  for (const k in props || {}) {
    const v = props[k];
    if (v == null || v === false) continue;
    if (k === 'class') e.className = v;
    else if (k.startsWith('on')) e.addEventListener(k.slice(2), v);
    else if (['value', 'checked', 'disabled', 'placeholder', 'type', 'accept', 'href', 'target', 'rel', 'min', 'max', 'step', 'rows', 'title'].includes(k)) e[k] = v;
    else e.setAttribute(k, v === true ? '' : v);
  }
  for (const c of kids.flat()) if (c != null && c !== false) e.append(c.nodeType ? c : String(c));
  return e;
}
const clone = o => JSON.parse(JSON.stringify(o));
const getPath = (o, p) => p.split('.').reduce((a, k) => (a == null ? undefined : a[k]), o);
function setPath(o, p, v) {
  const ks = p.split('.'), last = ks.pop();
  const t = ks.reduce((a, k) => (a[k] && typeof a[k] === 'object' ? a[k] : (a[k] = {})), o);
  t[last] = v;
}
function stamp(d = new Date()) {   // 2026-11-28T20:00:05+09:00 (ai.py 와 같은 모양)
  const p = n => String(Math.abs(n)).padStart(2, '0'), o = -d.getTimezoneOffset();
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}T${p(d.getHours())}:${p(d.getMinutes())}:${p(d.getSeconds())}`
       + `${o >= 0 ? '+' : '-'}${p(Math.trunc(o / 60))}:${p(o % 60)}`;
}
const uid = pre => pre + Date.now().toString(16) + Math.random().toString(16).slice(2, 6);
const dayOf = at => (at || '').slice(0, 10);
const minOf = at => (at || '').slice(0, 16);
function dayLabel(d) {
  const [y, m, dd] = d.split('-').map(Number), w = '일월화수목금토'[new Date(y, m - 1, dd).getDay()];
  return `${y}년 ${m}월 ${dd}일 ${w}요일`;
}
function timeLabel(at) {
  const hh = +at.slice(11, 13);
  return `${hh < 12 ? '오전' : '오후'} ${hh % 12 || 12}:${at.slice(14, 16)}`;
}
function letterDay() {   // 새벽 5시 전은 아직 어제 (ai.py letter_day 와 같은 규칙)
  const d = new Date(Date.now() - 5 * 3600e3), p = n => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
}
const stripOOC = t => (t || '').replace(OOC_G, '').trim();
const hasOOC = t => OOC_1.test(t || '');
const cfg = () => Object.assign({}, DEF, S.cfg || {});

function rich(text) {   // 링크만 <a>, 나머지는 글자 그대로 (HTML 해석 안 함)
  const f = document.createDocumentFragment(), re = /https?:\/\/[^\s<>"']+/g;
  let i = 0, m;
  while ((m = re.exec(text))) {
    f.append(text.slice(i, m.index), h('a', { href: m[0], target: '_blank', rel: 'noopener' }, m[0]));
    i = m.index + m[0].length;
  }
  f.append(text.slice(i));
  return f;
}
function marked(text, q) {
  const f = document.createDocumentFragment(), low = text.toLowerCase(), ql = q.toLowerCase();
  let i = 0, j;
  while (ql && (j = low.indexOf(ql, i)) >= 0) { f.append(text.slice(i, j), h('mark', null, text.slice(j, j + q.length))); i = j + q.length; }
  f.append(text.slice(i));
  return f;
}

let toastT;
function toast(msg, ms) {
  const t = $('#toast'); if (!t) return;
  t.textContent = msg; t.classList.add('show');
  clearTimeout(toastT); toastT = setTimeout(() => t.classList.remove('show'), ms || 2000);
}
function ask(msg, ok = '확인', danger) {
  return new Promise(res => {
    const bg = h('div', { class: 'modal-bg', onclick: e => { if (e.target === bg) done(false); } },
      h('div', { class: 'modal' }, h('p', null, msg),
        h('div', { class: 'btns' },
          h('button', { class: 'btn line', onclick: () => done(false) }, '취소'),
          h('button', { class: 'btn' + (danger ? ' danger' : ''), onclick: () => done(true) }, ok))));
    function done(v) { bg.remove(); res(v); }
    $('#app').append(bg);
  });
}
function editText(title, value) {
  return new Promise(res => {
    const ta = h('textarea', { class: 'field big', value });
    const bg = h('div', { class: 'modal-bg' },
      h('div', { class: 'modal' }, h('p', null, title), ta,
        h('div', { class: 'btns' },
          h('button', { class: 'btn line', onclick: () => done(null) }, '취소'),
          h('button', { class: 'btn', onclick: () => done(ta.value) }, '저장'))));
    function done(v) { bg.remove(); res(v); }
    $('#app').append(bg); ta.focus();
  });
}
function menu(items) {
  const bg = h('div', { class: 'menu-bg', onclick: e => { if (e.target === bg) bg.remove(); } },
    h('div', { class: 'menu' }, items.map(([label, fn]) => h('button', { onclick: () => { bg.remove(); fn(); } }, label))));
  $('#app').append(bg);
}
function copy(text) {
  const fallback = () => {
    const t = h('textarea', { value: text }); document.body.append(t); t.select();
    try { document.execCommand('copy'); toast('복사했어요'); } catch (e) { toast('복사하지 못했어요'); }
    t.remove();
  };
  if (navigator.clipboard) navigator.clipboard.writeText(text).then(() => toast('복사했어요'), fallback); else fallback();
}
let pressAt = 0;
function press(el, fn) {   // 꾹 누르기 500ms · PC 오른쪽 클릭
  let t = null, sx = 0, sy = 0;
  const fire = () => { if (Date.now() - pressAt < 800) return; pressAt = Date.now(); if (navigator.vibrate) navigator.vibrate(12); fn(); };
  const cancel = () => { clearTimeout(t); t = null; };
  el.addEventListener('pointerdown', e => { if (e.button > 0) return; sx = e.clientX; sy = e.clientY; cancel(); t = setTimeout(() => { t = null; fire(); }, 500); });
  el.addEventListener('pointermove', e => { if (t && (Math.abs(e.clientX - sx) > 8 || Math.abs(e.clientY - sy) > 8)) cancel(); });
  ['pointerup', 'pointercancel', 'pointerleave'].forEach(n => el.addEventListener(n, cancel));
  el.addEventListener('contextmenu', e => { e.preventDefault(); cancel(); fire(); });
}
function handleErr(e, what) {
  if (!e) return;
  if (e.code === 'notoken') return showSetup('token');
  if (e.code === 'nokey') return showSetup('key');
  if (e.code === 'badkey') return showSetup('key', '열쇠가 맞지 않아요. 처음 만든 열쇠를 다시 넣어 주세요.');
  if ([401, 403, 404].includes(e.status)) return toast('토큰 권한(Contents·Actions 읽기/쓰기)을 확인해 주세요', 3500);
  toast((what ? what + ' · ' : '') + (e.message || '문제가 생겼어요'), 3500);
}
function aiRun(mode, inputs) {   // AI 실행은 한 번에 하나씩 (실행 찾기가 섞이지 않게)
  const p = S.ai.then(() => Core.runAI(mode, inputs));
  S.ai = p.catch(() => {});
  return p;
}
function setChat(d) {
  const local = S.chat.chat || [];
  S.chat = Object.assign(FB(), d || {});
  if (!Array.isArray(S.chat.chat)) S.chat.chat = [];
  if (!S.chat.letters) S.chat.letters = {};
  if (!S.chat.memory) S.chat.memory = { summary: '', upto: '' };
  for (const m of local) if (S.pending.has(m.id) && !S.chat.chat.some(x => x.id === m.id)) S.chat.chat.push(m);
}
function avatarEl() {
  const c = cfg(), a = h('div', { class: 'av' });
  if (S.theme && S.theme.images.avatar) a.style.backgroundImage = `url("${S.theme.images.avatar}")`;
  else a.textContent = (c.ai_name || '?').slice(0, 1);
  if (c.ai_photo) Core.imageURL(c.ai_photo).then(u => { if (u) { a.style.backgroundImage = `url("${u}")`; a.textContent = ''; } }).catch(() => {});
  return a;
}
function viewer(url) {
  const v = h('div', { class: 'viewer', onclick: () => v.remove() }, h('img', { src: url, alt: '' }));
  $('#app').append(v);
}
function overlay(title, extra) {
  const body = h('div', { class: 'scroll' });
  const el = h('div', { class: 'over' },
    h('div', { class: 'top' }, h('button', { class: 'ic', onclick: () => close() }, '‹'), h('h1', null, title), extra || null), body);
  function close() { el.remove(); if (S.openLetter && S.openLetter.el === el) S.openLetter = null; }
  $('#app').append(el);
  return { el, body, close };
}

/* ------------------------------------------------------------ 테마 (data/theme.json · 암호화) */
function applyTheme(t) {
  S.theme = t && t.kind === 'lovetalk-theme' && t.images ? t : null;
  const root = document.documentElement;
  let st = $('#theme-css');
  if (!st) { st = h('style', { id: 'theme-css' }); document.head.append(st); }
  if (!S.theme) { root.classList.remove('themed'); st.textContent = ''; return; }
  root.classList.add('themed');
  const c = t.colors || {}, im = t.images, sc = t.scale || 3;
  let css = `:root.themed{--bg:${c.bg};--head:${c.header};--head-text:${c.headerText};--me:${c.me};--me-text:${c.meBubbleText};`
    + `--you:${c.you};--you-text:${c.youBubbleText};--input-bg:${c.inputBg};--input-text:${c.inputText};--send-bg:${c.sendBg};`
    + `--send-icon:${c.sendIcon};--accent:${c.accent};--bg-img:url("${im.chatBg}")}`;
  const sel = { me2: '.themed .row.me .bub', me1: '.themed .row.me .bub.b1', you2: '.themed .row.ai .bub', you1: '.themed .row.ai .bub.b1' };
  for (const k of ['me2', 'me1', 'you2', 'you1']) {
    const n = (t.nine || {})[k]; if (!n || !im[k]) continue;
    const w = n.slice.map(x => (x / sc).toFixed(2) + 'px').join(' '), p = n.pad.map(x => (x / sc).toFixed(2) + 'px').join(' ');
    css += `${sel[k]}{border-width:0;border-image:url("${im[k]}") ${n.slice.join(' ')} fill / ${w} stretch;padding:${p};`
      + `min-width:${(n.w / sc).toFixed(1)}px;min-height:${(n.h / sc).toFixed(1)}px}`;
    if (n.out) {   // 첫 말풍선 장식(찻잔·주전자)이 삐져나온 만큼 나머지 말풍선을 안쪽으로 밀어 몸통 가장자리를 맞춤
      const o = n.out.map(x => (x / sc).toFixed(2));
      if (k === 'me1' && +o[1]) css += `.themed .row.me .bub:not(.b1){margin-right:${o[1]}px}.themed .row.me .col{max-width:calc(74% + ${o[1]}px)}`;
      if (k === 'you1' && +o[3]) css += `.themed .row.ai .bub:not(.b1){margin-left:${o[3]}px}.themed .row.ai .col{max-width:calc(74% + ${o[3]}px)}`;
    }
  }
  for (const [k, cls] of [['tabChat', 'chat'], ['tabLetter', 'letter'], ['tabSet', 'set']]) {
    if (im[k]) css += `.themed .tab-${cls} i{background-image:url("${im[k]}");font-size:0}`;
    if (im[k + 'On']) css += `.themed .tab-${cls}.on i{background-image:url("${im[k + 'On']}")}`;
  }
  st.textContent = css;
  const meta = $('meta[name=theme-color]'); if (meta && c.header) meta.content = c.header;
}
function themeCache(t) {
  try { if (t === undefined) return JSON.parse(localStorage.getItem('lt_theme') || 'null'); if (t) localStorage.setItem('lt_theme', JSON.stringify(t)); else localStorage.removeItem('lt_theme'); } catch (e) {}
  return null;
}
async function loadTheme() {
  try {
    const r = await Core.readJSON(THEME, null);
    const t = r.data && r.data.kind === 'lovetalk-theme' ? r.data : null;
    const was = S.theme ? S.theme.name : null;
    themeCache(t); applyTheme(t);
    if ((t ? t.name : null) !== was) { renderTop(); renderChat(); }
  } catch (e) {}
}

/* ------------------------------------------------------------ 처음 설정 (설치 마법사) */
async function showSetup(step, msg) {
  const app = $('#app');
  if (!step) step = Core.token() ? 'key' : 'token';
  const body = h('div', { class: 'scroll' });
  app.replaceChildren(h('div', { class: 'page' }, h('div', { class: 'top' }, h('h1', null, '처음 설정')), body), h('div', { id: 'toast' }));
  const err = h('div', { class: 'err' }, msg || '');

  if (step === 'token') {
    const inp = h('input', { class: 'field', type: 'password', placeholder: 'github_pat_…', value: '' });
    const go = h('button', { class: 'btn wide', onclick: async () => {
      const v = inp.value.trim(); if (!v) return;
      go.disabled = true; err.textContent = '';
      Core.token(v);
      try { await Core.api(''); showSetup('key'); }
      catch (e) { Core.token(''); go.disabled = false; err.textContent = e.status === 404 ? `저장소(${Core.repo()})를 못 찾았어요. 토큰이 이 저장소에 권한이 있는지 확인해 주세요.` : '토큰을 확인하지 못했어요. ' + (e.message || ''); }
    } }, '확인');
    body.append(h('div', { class: 'sheet' }, h('h2', null, '1. GitHub 토큰'),
      h('p', { class: 'desc' }, 'GitHub → 프사 → Settings → Developer settings → Personal access tokens → Fine-grained tokens에서 이 저장소만 고르고, Contents·Actions를 Read and write로 해서 만든 토큰을 붙여 넣으세요.'),
      inp, go, err));
    return;
  }

  let res;
  try { res = await Core.api('/contents/data/config.json', { raw: true }); }
  catch (e) { return showSetup('token', '토큰을 다시 넣어 주세요.'); }
  if (res.status !== 200 && res.status !== 404) { body.append(h('div', { class: 'sheet' }, h('p', { class: 'err' }, `GitHub ${res.status} · 토큰 권한(Contents·Actions 읽기/쓰기)을 확인해 주세요`))); return; }

  if (res.status === 404) {
    const box = h('div');
    body.append(h('div', { class: 'sheet' }, h('h2', null, '2. 열쇠 만들기'),
      h('p', { class: 'desc' }, '대화를 잠그는 열쇠예요. 처음 한 번만 만들어요.'), box, err));
    box.append(h('button', { class: 'btn wide', onclick: () => {
      const k = Core.newKey();
      box.replaceChildren(
        h('div', { class: 'keybox' }, k),
        h('button', { class: 'btn line wide', onclick: () => copy(k) }, '열쇠 복사'),
        h('p', { class: 'desc' }, '이 열쇠를 저장소 Settings → Secrets and variables → Actions → New repository secret에 이름 VAULT_KEY로 넣고, 메모장 등에 따로 보관하세요. 잃어버리면 대화를 못 엽니다.'),
        h('button', { class: 'btn wide', onclick: async () => {
          if (!(await ask('VAULT_KEY Secret에 넣고, 따로 보관도 했나요?', '네, 했어요'))) return;
          Core.keyText(k); S.cfgMissing = true; start('set');
        } }, '저장해 뒀어요 → 시작'));
    } }, '새 열쇠 만들기'));
    return;
  }

  const inp = h('input', { class: 'field', type: 'password', placeholder: '열쇠 붙여넣기' });
  const go = h('button', { class: 'btn wide', onclick: async () => {
    const v = inp.value.trim(); if (!v) return;
    go.disabled = true; err.textContent = '';
    Core.keyText(v);
    try { await Core.readJSON(CONFIG, {}); start('chat'); }
    catch (e) { Core.keyText(''); go.disabled = false; err.textContent = e.code === 'badkey' ? '열쇠가 맞지 않아요. 다시 확인해 주세요.' : (e.message || '열쇠를 확인하지 못했어요.'); }
  } }, '확인');
  body.append(h('div', { class: 'sheet' }, h('h2', null, '2. 열쇠 넣기'),
    h('p', { class: 'desc' }, '이미 만든 열쇠가 있어요. 처음 만들 때 보관해 둔 열쇠(VAULT_KEY와 같은 것)를 붙여 넣으세요.'), inp, go, err));
}

/* ------------------------------------------------------------ 뼈대 */
function buildShell() {
  const app = $('#app');
  const ta = h('textarea', { id: 'msg', rows: 1, placeholder: '메시지 입력' });
  const file = h('input', { type: 'file', accept: 'image/*', class: 'hidden', onchange: () => { const f = file.files[0]; file.value = ''; if (f) sendPhoto(f); } });
  ta.addEventListener('input', autosize);
  ta.addEventListener('focus', () => toggleEmo(false));
  ta.addEventListener('keydown', e => { if (isPC && e.key === 'Enter' && !e.shiftKey && !e.isComposing) { e.preventDefault(); send(); } });
  const list = h('div', { id: 'list' });
  list.addEventListener('scroll', () => {
    if (list.scrollTop < 60 && S.shown < S.chat.chat.length) { S.shown += 200; renderChat('top'); }
  });
  app.replaceChildren(
    h('div', { class: 'page', id: 'pg-chat' },
      h('div', { class: 'top' }, h('div', { id: 'top-av' }), h('h1', { id: 'top-name' }, ''),
        h('button', { class: 'ic', title: '검색', onclick: openSearch }, '🔍'),
        h('button', { class: 'ic', title: '하트', onclick: openFavs }, '♡'),
        h('button', { class: 'ic', title: '새로 고침', onclick: () => reload(true) }, '↻')),
      list,
      h('div', { id: 'emo-picker', class: 'emo-picker hidden' }),
      h('div', { class: 'composer' },
        h('button', { class: 'plus', onclick: () => file.click() }, '+'), file,
        h('button', { class: 'plus emo-btn', title: '이모티콘', onpointerdown: e => e.preventDefault(), onclick: toggleEmo }, '☺'),
        ta,
        h('button', { class: 'send', onpointerdown: e => e.preventDefault(), onclick: send }, '➤'))),
    h('div', { class: 'page hidden', id: 'pg-letter' }),
    h('div', { class: 'page hidden', id: 'pg-set' }),
    h('nav', { class: 'tabs' }, [['chat', '채팅', '💬'], ['letter', '편지', '💌'], ['set', '설정', '⚙️']].map(([k, label, ic]) =>
      h('button', { class: 'tab-' + k, onclick: () => showTab(k) }, h('i', null, ic), label))),
    h('div', { id: 'toast' }));
  renderPicker();
}
function autosize() { const ta = $('#msg'); if (!ta) return; ta.style.height = 'auto'; ta.style.height = Math.min(ta.scrollHeight, 120) + 'px'; }
function renderTop() {
  const av = $('#top-av'), nm = $('#top-name'); if (!av) return;
  av.replaceChildren(avatarEl()); nm.textContent = cfg().ai_name;
}
function showTab(k) {
  S.tab = k;
  if (k !== 'chat') toggleEmo(false);
  for (const t of ['chat', 'letter', 'set']) {
    $('#pg-' + t).classList.toggle('hidden', t !== k);
    $('.tab-' + t).classList.toggle('on', t === k);
  }
  if (k === 'chat') { const l = $('#list'); l.scrollTop = l.scrollHeight; }
  if (k === 'letter') renderLetters();
  if (k === 'set') renderSettings();
}
async function start(tab) {
  buildShell();
  applyTheme(themeCache());
  renderTop(); showTab('chat');
  try {
    const [c, ch] = await Promise.all([Core.readJSON(CONFIG, null), Core.readJSON(CHAT, FB()), loadEmos()]);
    S.cfg = c.data || {}; S.cfgMissing = !c.data;
    setChat(ch.data);
    renderTop(); renderChat('bottom');
    if (S.cfgMissing) { showTab('set'); toast('먼저 프로필·프롬프트·모델을 저장해 주세요', 3000); }
    else if (tab && tab !== 'chat') showTab(tab);
    loadTheme();
  } catch (e) { handleErr(e, '불러오지 못했어요'); }
}
async function reload(say) {
  try {
    const [c, ch] = await Promise.all([Core.readJSON(CONFIG, null), Core.readJSON(CHAT, FB())]);
    if (c.data) { S.cfg = c.data; S.cfgMissing = false; }
    setChat(ch.data);
    renderTop(); renderChat();
    if (S.tab === 'letter') renderLetters();
    if (S.openLetter) S.openLetter.draw();
    if (say) toast('새로 고쳤어요');
  } catch (e) { handleErr(e, '불러오지 못했어요'); }
}

/* ------------------------------------------------------------ 이모티콘 (emo/emo.json · 암호화 안 함) */
const emoOf = id => S.emos.find(e => e.id === id);
const emoSrc = e => 'emo/' + e.file;
async function loadEmos() {
  try {
    const r = await fetch('emo/emo.json?t=' + Date.now(), { cache: 'no-store' });
    const list = r.ok ? await r.json() : [];
    S.emos = Array.isArray(list) ? list.filter(e => e && e.id && e.file) : [];
  } catch (e) { S.emos = []; }
  renderPicker();
}
function renderPicker() {
  const p = $('#emo-picker'); if (!p) return;
  p.replaceChildren(...(S.emos.length
    ? S.emos.map(e => h('button', { title: e.desc || e.id, onclick: () => sendEmo(e.id) },
        h('img', { src: emoSrc(e), alt: e.desc || e.id, loading: 'lazy' })))
    : [h('div', { class: 'emo-none' }, 'emo/emo.json에 이모티콘을 넣어 주세요')]));
}
function toggleEmo(force) {
  const p = $('#emo-picker'); if (!p) return;
  const open = typeof force === 'boolean' ? force : p.classList.contains('hidden');
  p.classList.toggle('hidden', !open);
  const b = $('.emo-btn'); if (b) b.classList.toggle('on', open);
  const l = $('#list'); if (open && l) l.scrollTop = l.scrollHeight;
}
function sendEmo(id) {
  toggleEmo(false);
  addMine({ id: uid('m'), from: 'me', text: '', emo: id, at: stamp() });
  schedule();
}

/* ------------------------------------------------------------ 채팅 */
function msgContent(m, first, ro) {
  const out = [], txt = stripOOC(m.text);
  const hook = el => { if (!ro) press(el, () => msgMenu(m.id)); return el; };
  if (m.img) {
    const img = h('img', { alt: '' }), box = hook(h('div', { class: 'pic' + (m.land ? ' land' : '') }, img));
    Core.imageURL(m.img).then(u => { if (u) { img.src = u; box.onclick = () => viewer(u); } }).catch(() => {});
    out.push(box);
  }
  const emoId = m.emo || (m.from === 'ai' && (EMO.exec(txt) || [])[1]);
  if (emoId) {
    const e = emoOf(emoId);
    out.push(hook(e ? h('div', { class: 'emo' }, h('img', { src: emoSrc(e), alt: e.desc || e.id }))
                    : h('div', { class: 'bub' + (first ? ' b1' : '') }, `(${emoId})`)));
    return out;
  }
  const ph = m.from === 'ai' && PHOTO.exec(txt);
  if (ph) out.push(hook(h('div', { class: 'card land' }, h('b', null, '📷'), ph[1])));
  else if (txt) out.push(hook(h('div', { class: 'bub' + (first ? ' b1' : '') }, rich(txt))));
  else if (!m.img && hasOOC(m.text)) {
    const chip = hook(h('div', { class: 'chip', title: '두 번 누르면 원문' }, 'OOC'));
    if (!ro) chip.addEventListener('dblclick', () => editMsg(m.id));
    out.push(chip);
  }
  return out;
}
function msgRows(arr, from, ro) {
  const out = [];
  for (let i = from; i < arr.length; i++) {
    const m = arr[i], p = arr[i - 1], n = arr[i + 1], day = dayOf(m.at);
    const newDay = !p || dayOf(p.at) !== day;
    if (newDay) out.push(h('div', { class: 'day' }, h('span', null, dayLabel(day))));
    const first = newDay || p.from !== m.from || minOf(p.at) !== minOf(m.at);
    const aiHead = m.from === 'ai' && (newDay || p.from !== 'ai');
    const showTime = !n || n.from !== m.from || minOf(n.at) !== minOf(m.at);
    const mine = m.from === 'me';
    const col = h('div', { class: 'col' });
    if (aiHead) col.append(h('div', { class: 'name' }, cfg().ai_name));
    const parts = msgContent(m, first, ro);
    parts.forEach((el, j) => {
      const line = h('div', { class: 'line' }, el);
      if (j === parts.length - 1) {
        const t = (m.fav ? '♥ ' : '') + (showTime ? timeLabel(m.at) : '');
        if (t.trim()) line.append(h('span', { class: 'time' }, t));
        if (mine && !ro && S.failed.has(m.id)) line.append(h('button', { class: 'retry', title: '다시 요청', onclick: () => fire() }, '↻'));
      }
      col.append(line);
    });
    out.push(h('div', { class: `row ${mine ? 'me' : 'ai'}${first ? ' first' : ''}`, 'data-id': m.id },
      mine ? null : (aiHead ? h('div', { class: 'side' }, avatarEl()) : h('div', { class: 'side' })), col));
  }
  return out;
}
function renderChat(pos) {
  const list = $('#list'); if (!list) return;
  const oldH = list.scrollHeight, oldTop = list.scrollTop;
  const atBottom = list.scrollHeight - list.scrollTop - list.clientHeight < 120;
  const arr = S.chat.chat, from = Math.max(0, arr.length - S.shown);
  const rows = msgRows(arr, from, false);
  if (S.busy) {
    const last = arr[arr.length - 1], head = !last || last.from !== 'ai';
    rows.push(h('div', { class: 'row ai typing first' }, h('div', { class: 'side' }, head ? avatarEl() : null),
      h('div', { class: 'col' }, h('div', { class: 'line' }, h('div', { class: 'bub' }, '•••')))));
  }
  if (!arr.length && !S.busy) rows.push(h('div', { class: 'empty' }, `${cfg().ai_name}에게 첫 메시지를 보내 보세요`));
  list.replaceChildren(...rows);
  if (pos === 'top') list.scrollTop = list.scrollHeight - oldH + oldTop;
  else if (pos === 'keep') list.scrollTop = oldTop;
  else if (pos === 'bottom' || atBottom) list.scrollTop = list.scrollHeight;
}
function jump(id) {
  const arr = S.chat.chat, i = arr.findIndex(x => x.id === id); if (i < 0) return;
  if (i < arr.length - S.shown) S.shown = arr.length - i + 20;
  showTab('chat'); renderChat('keep');
  const el = $(`#list [data-id="${CSS.escape(id)}"]`); if (!el) return;
  el.scrollIntoView({ block: 'center' });
  el.classList.add('flash'); setTimeout(() => el.classList.remove('flash'), 1700);
}

function addMine(m, restore) {
  S.chat.chat.push(m); S.pending.add(m.id); renderChat('bottom');
  const job = Core.modifyJSON(CHAT, FB(), d => {
    if (!Array.isArray(d.chat)) d.chat = [];
    if (!d.chat.some(x => x.id === m.id)) d.chat.push(m);
  }, '메시지');
  S.saving = S.saving.then(() => job).catch(() => {});
  job.then(() => S.pending.delete(m.id), e => {
    S.pending.delete(m.id);
    S.chat.chat = S.chat.chat.filter(x => x.id !== m.id); renderChat();
    if (restore) { const ta = $('#msg'); ta.value = restore + (ta.value ? '\n' + ta.value : ''); autosize(); }
    handleErr(e, '저장하지 못했어요');
  });
  return job;
}
function send() {
  const ta = $('#msg'), text = ta.value.trim(); if (!text) return;
  ta.value = ''; autosize();
  const m = { id: uid('m'), from: 'me', text, at: stamp() };
  const job = addMine(m, text);
  if (!stripOOC(text) && hasOOC(text)) { job.then(() => toast('다음 답부터 반영돼요')).catch(() => {}); return; }
  schedule();
}
async function sendPhoto(f) {
  toast('사진 올리는 중…', 8000);
  try {
    const r = await Core.uploadImage(f, 'chat');
    toast('사진을 보냈어요');
    addMine({ id: uid('m'), from: 'me', text: '', img: r.path, land: !!r.land, at: stamp() });
    schedule();
  } catch (e) { handleErr(e, '사진을 올리지 못했어요'); }
}
function schedule() { clearTimeout(S.timer); S.timer = setTimeout(fire, 4000); }
async function fire() {
  clearTimeout(S.timer);
  if (S.busy) { S.again = true; return; }
  S.busy = true; renderChat();
  const upto = S.chat.answered_upto || '';
  const pend = S.chat.chat.filter(m => m.from === 'me' && (m.at > upto || S.failed.has(m.id))).map(m => m.id);
  try {
    await S.saving;
    const old = S.chat.updated_at;
    const r = await aiRun('chat');
    if (r === 'success') { setChat(await Core.reloadUntilChanged(CHAT, FB(), old)); pend.forEach(id => S.failed.delete(id)); }
    else { pend.forEach(id => S.failed.add(id)); toast('답장을 못 받았어요. GitHub → Actions → ai 기록을 확인해 주세요', 4000); }
  } catch (e) { pend.forEach(id => S.failed.add(id)); handleErr(e, '답장을 못 받았어요'); }
  S.busy = false; renderChat('bottom');
  if (S.again) { S.again = false; fire(); }
}

function patchMsg(id, fn, msg) {
  const x = S.chat.chat.find(y => y.id === id); if (x) fn(x);
  renderChat('keep');
  return Core.modifyJSON(CHAT, FB(), d => { const y = (d.chat || []).find(z => z.id === id); if (y) fn(y); }, msg || '수정')
    .catch(e => { handleErr(e, '저장하지 못했어요'); reload(); });
}
async function editMsg(id) {
  const m = S.chat.chat.find(y => y.id === id); if (!m) return;
  const v = await editText('메시지 수정', m.text || '');
  if (v == null || v === m.text) return;
  patchMsg(id, x => { x.text = v; }, '수정');
}
function msgMenu(id) {
  const m = S.chat.chat.find(y => y.id === id); if (!m) return;
  const items = [[m.fav ? '♡ 하트 빼기' : '♥ 하트', () => patchMsg(id, x => { if (x.fav) delete x.fav; else x.fav = true; }, '하트')]];
  if (!m.emo) items.push(['수정', () => editMsg(id)], ['복사', () => copy(stripOOC(m.text) || m.text || '')]);
  items.push(['삭제', async () => {
    if (!(await ask('이 메시지를 지울까요?', '삭제', true))) return;
    S.chat.chat = S.chat.chat.filter(y => y.id !== id); renderChat('keep');
    Core.modifyJSON(CHAT, FB(), d => { d.chat = (d.chat || []).filter(y => y.id !== id); }, '삭제')
      .catch(e => { handleErr(e, '지우지 못했어요'); reload(); });
  }]);
  menu(items);
}
function preview(m) { return m.img ? '[사진]' : m.emo ? '[이모티콘]' : (stripOOC(m.text) || (hasOOC(m.text) ? '[OOC]' : '')); }
function openFavs() {
  const o = overlay('하트 모아 보기');
  const favs = S.chat.chat.filter(m => m.fav).reverse();
  if (!favs.length) o.body.append(h('div', { class: 'empty' }, '하트한 말풍선이 없어요'));
  favs.forEach(m => o.body.append(h('button', { class: 'item', onclick: () => { o.close(); jump(m.id); } },
    h('small', null, `${dayLabel(dayOf(m.at))} ${timeLabel(m.at)} · ${m.from === 'me' ? cfg().user_name : cfg().ai_name}`), preview(m))));
}
function openSearch() {
  const inp = h('input', { class: 'field', placeholder: '찾을 글자' });
  const res = h('div');
  const o = overlay('검색');
  o.body.append(inp, h('div', { style: 'height:10px' }), res);
  let t;
  inp.addEventListener('input', () => { clearTimeout(t); t = setTimeout(run, 200); });
  function run() {
    const q = inp.value.trim(); res.replaceChildren();
    if (!q) return;
    const hits = S.chat.chat.filter(m => stripOOC(m.text).toLowerCase().includes(q.toLowerCase())).reverse().slice(0, 100);
    if (!hits.length) return res.append(h('div', { class: 'empty' }, '찾은 게 없어요'));
    hits.forEach(m => res.append(h('button', { class: 'item', onclick: () => { o.close(); jump(m.id); } },
      h('small', null, `${dayLabel(dayOf(m.at))} ${timeLabel(m.at)} · ${m.from === 'me' ? cfg().user_name : cfg().ai_name}`), marked(stripOOC(m.text), q))));
  }
  inp.focus();
}

/* ------------------------------------------------------------ 편지 */
function renderLetters() {
  const pg = $('#pg-letter'), L = S.chat.letters || {}, today = letterDay();
  const body = h('div', { class: 'scroll' });
  pg.replaceChildren(h('div', { class: 'top' }, h('h1', null, '편지'), h('button', { class: 'ic', onclick: () => reload(true) }, '↻')), body);
  if (S.letterBusy) body.append(h('div', { class: 'busy' }, '편지 쓰는 중… (1~2분)'));
  else if (!L[today]) body.append(h('button', { class: 'btn wide', style: 'margin:0 0 14px', onclick: () => writeLetter(null) }, `💌 오늘 편지 받기`));
  const days = Object.keys(L).sort().reverse();
  if (!days.length && !S.letterBusy) body.append(h('div', { class: 'empty' }, '아직 받은 편지가 없어요'));
  days.forEach(d => {
    const card = h('div', { class: 'lt-card', onclick: () => openLetter(d) },
      h('b', null, dayLabel(d)), h('p', null, (L[d].body || '').replace(/\s+/g, ' ')));
    press(card, () => letterMenu(d));
    body.append(card);
  });
}
async function writeLetter(date, force) {
  if (S.letterBusy) return;
  S.letterBusy = date || letterDay(); renderLetters(); if (S.openLetter) S.openLetter.draw();
  try {
    await S.saving;
    const old = S.chat.updated_at;
    const r = await aiRun('letter', force ? { date, force: 'true' } : (date ? { date } : {}));
    if (r === 'success') setChat(await Core.reloadUntilChanged(CHAT, FB(), old));
    else toast('편지를 못 받았어요. GitHub → Actions → ai 기록을 확인해 주세요', 4000);
  } catch (e) { handleErr(e, '편지를 못 받았어요'); }
  S.letterBusy = null;
  if (S.tab === 'letter') renderLetters();
  if (S.openLetter) S.openLetter.draw();
}
function letterMenu(d) {
  const l = (S.chat.letters || {})[d]; if (!l) return;
  menu([
    ['다시 쓰기', async () => { if (await ask(`${dayLabel(d)} 편지를 다시 쓸까요?\n지금 편지는 새 편지로 바뀌어요.`, '다시 쓰기')) writeLetter(d, true); }],
    ['복사', () => copy(l.body || '')],
    ['삭제', async () => {
      if (!(await ask('이 편지를 지울까요? 답장도 같이 지워져요.', '삭제', true))) return;
      delete S.chat.letters[d]; renderLetters();
      Core.modifyJSON(CHAT, FB(), x => { if (x.letters) delete x.letters[d]; }, '편지 삭제').catch(e => { handleErr(e, '지우지 못했어요'); reload(); });
    }]
  ]);
}
function openLetter(d) {
  const o = overlay(dayLabel(d));
  S.openLetter = { el: o.el, date: d, draw };
  draw();
  function draw() {
    const l = (S.chat.letters || {})[d];
    const keep = o.body.scrollTop;
    o.body.replaceChildren();
    if (!l) { o.body.append(h('div', { class: S.letterBusy === d ? 'busy' : 'empty' }, S.letterBusy === d ? '편지 쓰는 중…' : '편지가 없어요')); return; }
    o.body.append(h('div', { class: 'paper' }, h('span', { class: 'date' }, dayLabel(d)), l.body || ''));
    if (S.letterBusy === d) o.body.append(h('div', { class: 'busy' }, '다시 쓰는 중…'));
    const replies = l.replies || [], thread = h('div', { class: 'thread' });
    replies.forEach((r, i) => {
      const mine = r.from === 'me', p = replies[i - 1];
      thread.append(h('div', { class: `row ${mine ? 'me' : 'ai'} first` },
        mine ? null : h('div', { class: 'side' }, !p || p.from !== 'ai' ? avatarEl() : null),
        h('div', { class: 'col' }, h('div', { class: 'line' }, h('div', { class: 'bub b1' }, rich(r.text || '')), h('span', { class: 'time' }, r.at ? timeLabel(r.at) : '')))));
    });
    if (S.replyBusy === d) thread.append(h('div', { class: 'row ai typing first' }, h('div', { class: 'side' }, avatarEl()), h('div', { class: 'col' }, h('div', { class: 'line' }, h('div', { class: 'bub b1' }, '•••')))));
    o.body.append(thread);
    const aiCount = replies.filter(r => r.from === 'ai').length, max = +cfg().max_letter_replies || 5;
    if (aiCount >= max) o.body.append(h('p', { class: 'hint', style: 'text-align:center;color:var(--side-text)' }, `이 편지의 답글은 여기까지예요 (최대 ${max}개)`));
    else if (S.replyBusy !== d && S.letterBusy !== d) {
      const ta = h('textarea', { class: 'field', placeholder: '답장 쓰기', rows: 3 });
      o.body.append(h('div', { class: 'sheet', style: 'margin-top:14px' }, ta,
        h('button', { class: 'btn wide', onclick: () => sendReply(d, ta) }, '답장 보내기')));
    }
    o.body.scrollTop = keep;
  }
}
async function sendReply(d, ta) {
  const text = ta.value.trim(); if (!text) return;
  const r = { id: uid('r'), from: 'me', text, at: stamp() }, l = S.chat.letters[d];
  l.replies = l.replies || []; l.replies.push(r);
  S.replyBusy = d; S.openLetter && S.openLetter.draw();
  try {
    await Core.modifyJSON(CHAT, FB(), x => {
      const y = x.letters && x.letters[d]; if (!y) return;
      y.replies = y.replies || []; if (!y.replies.some(z => z.id === r.id)) y.replies.push(r);
    }, '편지 답장');
  } catch (e) {
    l.replies = l.replies.filter(z => z.id !== r.id); S.replyBusy = null;
    if (S.openLetter) { S.openLetter.draw(); const t2 = $('.over textarea'); if (t2) t2.value = text; }
    return handleErr(e, '답장을 저장하지 못했어요');
  }
  try {
    const old = S.chat.updated_at;
    const res = await aiRun('reply', { date: d });
    if (res === 'success') setChat(await Core.reloadUntilChanged(CHAT, FB(), old));
    else toast('답글을 못 받았어요. GitHub → Actions → ai 기록을 확인해 주세요', 4000);
  } catch (e) { handleErr(e, '답글을 못 받았어요'); }
  S.replyBusy = null;
  if (S.openLetter) S.openLetter.draw();
}

/* ------------------------------------------------------------ 설정 */
const PROMPTS = [
  ['character', '캐릭터 프롬프트', '성격·관계·말투·배경 등 전부 여기에 통째로', '', true],
  ['user', '나에 대해', '{ai}이(가) 알고 있을 나에 대한 정보 (선택)', ''],
  ['examples', '말투 예시', '이런 식으로 말한다는 예시 대사 (선택)', ''],
  ['rules', '절대 규칙', '무슨 일이 있어도 지킬 것 (선택)', ''],
  ['chat', '메시지 쓰는 법', '채팅 답장을 쓰는 방식', '짧은 말풍선 1~3개. 메신저처럼 자연스럽게.'],
  ['letter', '편지 쓰는 법', '하루 한 통 편지를 쓰는 방식', '손편지. 500~900자. 오늘 나눈 이야기를 떠올리며.'],
  ['reply', '답글 쓰는 법', '편지에 단 내 답장에 다는 답글', '짧은 추신. 2~5문장.'],
  ['photo', '사진 규칙', '{ai}이(가) 가끔 보내는 (사진: 설명) 카드 규칙. 안 보내게 하려면 "사진은 보내지 마."', '비우면 기본 규칙'],
  ['emo', '이모티콘 규칙', '{ai}이(가) 이모티콘을 보내는 규칙. 안 보내게 하려면 "이모티콘은 보내지 마."', '비우면 기본 규칙']
];
function markDirty(p) { S.dirty.add(p); savebar(); }
function fText(p, label, ph) {
  return [h('label', { class: 'lab' }, label),
    h('input', { class: 'field', value: getPath(S.draft, p) == null ? '' : String(getPath(S.draft, p)), placeholder: ph || '', oninput: e => { setPath(S.draft, p, e.target.value); markDirty(p); } })];
}
function grow(ta) { ta.style.height = 'auto'; ta.style.height = ta.scrollHeight + 2 + 'px'; }
function fArea(p, title, desc, ph, big, lines) {
  const val = getPath(S.draft, p);
  const cnt = h('div', { class: 'count' });
  const ta = h('textarea', { class: 'field' + (big ? ' big' : ''), placeholder: ph || '', value: lines ? (val || []).join('\n') : (val || '') });
  const upd = () => { cnt.textContent = ta.value.length.toLocaleString() + '자'; grow(ta); };
  ta.addEventListener('input', () => {
    setPath(S.draft, p, lines ? ta.value.split('\n').map(s => s.trim()).filter(Boolean) : ta.value); markDirty(p); upd();
  });
  requestAnimationFrame(upd);
  return [h('h3', null, title), desc ? h('p', { class: 'desc' }, desc) : null, ta, lines ? null : cnt];
}
function fNum(p, label, min, max, step) {
  return h('div', null, h('label', { class: 'lab' }, label),
    h('input', { class: 'field', type: 'number', min, max, step: step || 1, value: getPath(S.draft, p),
      oninput: e => { const v = e.target.value === '' ? null : Number(e.target.value); setPath(S.draft, p, v); markDirty(p); } }));
}
function fSel(p, label, opts) {
  const s = h('select', { class: 'field', onchange: e => { setPath(S.draft, p, e.target.value); markDirty(p); } },
    opts.map(([v, t]) => h('option', { value: v }, t)));
  s.value = getPath(S.draft, p) || opts[opts.length - 1][0];
  return h('div', null, h('label', { class: 'lab' }, label), s);
}
function fToggle(p, label) {
  return h('label', { class: 'toggle' }, label,
    h('input', { type: 'checkbox', checked: !!getPath(S.draft, p), onchange: e => { setPath(S.draft, p, e.target.checked); markDirty(p); } }));
}
function savebar() {
  const pg = $('#pg-set'); let bar = $('.savebar', pg);
  const show = S.dirty.size > 0 || S.cfgMissing;
  if (!show) { if (bar) bar.remove(); return; }
  if (bar) return;
  pg.append(h('div', { class: 'savebar' },
    h('button', { class: 'btn line', onclick: () => { S.draft = null; S.dirty.clear(); renderSettings(); } }, '되돌리기'),
    h('button', { class: 'btn', id: 'save-btn', onclick: saveConfig }, '저장')));
}
async function saveConfig() {
  const b = $('#save-btn'); if (b) b.disabled = true;
  const paths = [...S.dirty], whole = S.cfgMissing, draft = clone(S.draft);
  try {
    const d = await Core.modifyJSON(CONFIG, {}, x => {
      if (whole) return Object.assign(x, draft);
      paths.forEach(p => setPath(x, p, getPath(draft, p)));
    }, '설정');
    S.cfg = d; S.cfgMissing = false; S.dirty.clear(); S.draft = null;
    renderSettings(); renderTop(); renderChat(); toast('저장했어요');
  } catch (e) { if (b) b.disabled = false; handleErr(e, '저장하지 못했어요'); }
}
function renderSettings() {
  const pg = $('#pg-set');
  const oldBody = $('.scroll', pg), keep = oldBody ? oldBody.scrollTop : 0;
  if (!S.draft) S.draft = clone(cfg());
  const c = S.draft, body = h('div', { class: 'scroll' });
  pg.replaceChildren(h('div', { class: 'top' }, h('h1', null, '설정')), body);

  // 1. 프로필
  const pav = h('div', { class: 'av', style: 'width:64px;height:64px;border-radius:22px;font-size:22px' });
  const showPav = () => {
    pav.style.backgroundImage = ''; pav.textContent = (c.ai_name || '?').slice(0, 1);
    if (c.ai_photo) Core.imageURL(c.ai_photo).then(u => { if (u) { pav.style.backgroundImage = `url("${u}")`; pav.textContent = ''; } }).catch(() => {});
    else if (S.theme && S.theme.images.avatar) { pav.style.backgroundImage = `url("${S.theme.images.avatar}")`; pav.textContent = ''; }
  };
  showPav();
  const pf = h('input', { type: 'file', accept: 'image/*', class: 'hidden', onchange: async () => {
    const f = pf.files[0]; pf.value = ''; if (!f) return;
    toast('사진 올리는 중…', 8000);
    try { const r = await Core.uploadImage(f, 'profile'); c.ai_photo = r.path; markDirty('ai_photo'); showPav(); toast('저장을 눌러야 바뀌어요'); }
    catch (e) { handleErr(e, '사진을 올리지 못했어요'); }
  } });
  body.append(h('div', { class: 'sheet' }, h('h2', null, '프로필'),
    h('div', { style: 'display:flex;align-items:center;gap:12px' }, pav, pf,
      h('button', { class: 'btn line', onclick: () => pf.click() }, '프사 고르기'),
      c.ai_photo ? h('button', { class: 'btn line', onclick: () => { c.ai_photo = ''; markDirty('ai_photo'); showPav(); } }, '지우기') : null),
    fText('ai_name', 'AI 이름'), fText('user_name', 'AI가 나를 부를 이름'), fText('timezone', '시간대', 'Asia/Seoul'),
    h('p', { class: 'desc' }, '시간대는 이 기기 시간대와 같아야 해요.')));

  // 2. 프롬프트
  const ps = h('div', { class: 'sheet' }, h('h2', null, '프롬프트'), h('p', { class: 'desc' }, '{ai} {user}는 이름으로 바뀌어요. {user}이(가)처럼 쓰면 조사도 받침에 맞게 바뀌어요.'));
  PROMPTS.forEach(([k, t, d, ph, big]) => ps.append(...fArea('prompt.' + k, t, d, ph, big)));
  body.append(ps);

  // 3. AI
  body.append(h('div', { class: 'sheet' }, h('h2', null, 'AI'),
    ...fArea('models.main', '편지용 모델', '한 줄에 하나, 위에서부터 시도해요.', '', false, true),
    ...fArea('models.light', '메시지용 모델', '메시지·답글·기억 정리에 써요. 한 줄에 하나.', '', false, true),
    h('p', { class: 'desc' }, 'Google AI Studio의 모델 목록에서 이름을 복사해 넣으세요.'),
    h('h3', null, '생각 단계'), h('p', { class: 'desc' }, '높을수록 깊지만 느리고 무료 한도를 빨리 써요.'),
    h('div', { class: 'grid2' },
      fSel('think.chat', '메시지', [['off', '끄기'], ['low', '낮음'], ['medium', '보통'], ['high', '높음']]),
      fSel('think.letter', '편지', [['off', '끄기'], ['low', '낮음'], ['medium', '보통'], ['high', '높음']])),
    h('div', { class: 'grid2' },
      fNum('temperature', '창의성 (0~2)', 0, 2, 0.05), fNum('max_bubbles', '말풍선 최대 (1~8)', 1, 8),
      fNum('max_chat_replies_per_day', '하루 답장 한도', 1, 999), fNum('max_letter_replies', '편지 답글 한도', 0, 50),
      fNum('memory_every', '기억 정리 (메시지 N개마다)', 5, 500), fNum('memory_chars', '기억 길이 (자)', 100, 5000, 50),
      fNum('history', '읽을 대화 (최근 N개)', 5, 300), fNum('history_days', '읽을 대화 (N일)', 1, 60)),
    fToggle('one_sentence', '말풍선 하나에 한 문장씩 끊기')));

  // 4. 기억
  const mem = S.chat.memory || {}, every = +cfg().memory_every || 40;
  const since = S.chat.chat.filter(m => !mem.upto || m.at > mem.upto).length;
  if (S.memDraft == null) S.memDraft = mem.summary || '';
  const mta = h('textarea', { class: 'field big', value: S.memDraft, placeholder: '아직 정리된 기억이 없어요' });
  mta.addEventListener('input', () => { S.memDraft = mta.value; grow(mta); });
  requestAnimationFrame(() => grow(mta));
  const log = (S.chat.memory_log || []).slice().reverse();
  body.append(h('div', { class: 'sheet' }, h('h2', null, '기억'),
    h('p', { class: 'desc' }, `다음 정리까지 메시지 ${Math.max(0, every - since)}개` + (mem.edited ? ' · 직접 고친 기억' : '')),
    mta,
    h('div', { class: 'grid2', style: 'margin-top:8px' },
      h('button', { class: 'btn', onclick: saveMemory }, '기억 저장'),
      h('button', { class: 'btn line', disabled: S.memBusy, onclick: rebuildMemory }, S.memBusy ? '정리 중…' : '지금 다시 정리')),
    log.length ? h('details', { style: 'margin-top:10px' }, h('summary', null, `지난 기억 (${log.length})`),
      log.map(x => h('div', { class: 'mem-old' }, h('small', null, (x.at || '').slice(0, 16).replace('T', ' ')), x.summary || ''))) : null));

  // 5. 테마
  const tf = h('input', { type: 'file', accept: '.json,application/json', class: 'hidden', onchange: () => { const f = tf.files[0]; tf.value = ''; if (f) loadThemeFile(f); } });
  body.append(h('div', { class: 'sheet' }, h('h2', null, '테마'),
    h('p', { class: 'desc' }, S.theme ? `지금 테마: ${S.theme.name}` : '지금 테마: 기본'),
    h('p', { class: 'desc' }, '테마 그림은 암호화해서 저장소에 올라가요.'), tf,
    h('div', { class: 'grid2' },
      h('button', { class: 'btn', onclick: () => tf.click() }, '테마 파일 불러오기'),
      h('button', { class: 'btn line', disabled: !S.theme, onclick: resetTheme }, '기본으로'))));

  // 6. 보관함
  const arc = h('div');
  body.append(h('div', { class: 'sheet' }, h('h2', null, '보관함'), h('p', { class: 'desc' }, '지난달까지의 대화가 달마다 보관돼요.'), arc,
    h('button', { class: 'btn line wide', onclick: () => loadArchive(arc) }, '월 목록 불러오기')));

  // 7. 이 기기
  const keyBox = h('div', { class: 'keybox', onclick: () => { keyBox.textContent = keyBox.textContent.startsWith('•') ? Core.keyText() : '•••••••• (누르면 보여요)'; } }, '•••••••• (누르면 보여요)');
  body.append(h('div', { class: 'sheet' }, h('h2', null, '이 기기'),
    h('p', { class: 'desc' }, '저장소: ' + Core.repo()),
    h('h3', null, 'GitHub 토큰'),
    h('div', { class: 'grid2' },
      h('button', { class: 'btn line', onclick: changeToken }, '토큰 바꾸기'),
      h('button', { class: 'btn danger', onclick: async () => { if (await ask('이 기기에서 토큰을 지울까요?', '지우기', true)) { Core.token(''); showSetup('token'); } } }, '토큰 지우기')),
    h('h3', null, '열쇠'), keyBox,
    h('div', { class: 'grid2' },
      h('button', { class: 'btn line', onclick: () => copy(Core.keyText() || '') }, '열쇠 복사'),
      h('button', { class: 'btn line', onclick: changeKey }, '열쇠 바꾸기')),
    h('a', { class: 'btn line wide', href: `https://github.com/${Core.repo()}/actions`, target: '_blank', rel: 'noopener', style: 'text-decoration:none' }, 'Actions 기록 열기')));

  savebar();
  pg.querySelector('.scroll').scrollTop = keep;
}
async function saveMemory() {
  const v = S.memDraft || '';
  try {
    await Core.modifyJSON(CHAT, FB(), d => { d.memory = Object.assign(d.memory || {}, { summary: v, edited: true }); }, '기억 수정');
    S.chat.memory = Object.assign(S.chat.memory || {}, { summary: v, edited: true });
    toast('기억을 저장했어요'); renderSettings();
  } catch (e) { handleErr(e, '기억을 저장하지 못했어요'); }
}
async function rebuildMemory() {
  if (S.memBusy) return;
  S.memBusy = true; renderSettings();
  try {
    await S.saving;
    const old = S.chat.updated_at;
    const r = await aiRun('memory');
    if (r === 'success') { setChat(await Core.reloadUntilChanged(CHAT, FB(), old)); S.memDraft = null; toast('기억을 다시 정리했어요'); }
    else toast('정리하지 못했어요. GitHub → Actions → ai 기록을 확인해 주세요', 4000);
  } catch (e) { handleErr(e, '정리하지 못했어요'); }
  S.memBusy = false;
  if (S.tab === 'set') renderSettings();
}
async function loadThemeFile(f) {
  let t;
  try { t = JSON.parse(await f.text()); } catch (e) { return toast('테마 파일을 읽지 못했어요'); }
  if (!t || t.kind !== 'lovetalk-theme' || !t.images) return toast('Lovetalk 테마 파일이 아니에요');
  toast('테마 올리는 중…', 10000);
  try {
    await Core.modifyJSON(THEME, {}, () => t, '테마');
    themeCache(t); applyTheme(t); renderTop(); renderChat(); renderSettings();
    toast('테마를 바꿨어요');
  } catch (e) { handleErr(e, '테마를 올리지 못했어요'); }
}
async function resetTheme() {
  if (!(await ask('기본 테마로 되돌릴까요?'))) return;
  try {
    await Core.modifyJSON(THEME, {}, () => ({ kind: 'none' }), '테마');
    themeCache(null); applyTheme(null); renderTop(); renderChat(); renderSettings();
  } catch (e) { handleErr(e, '바꾸지 못했어요'); }
}
async function loadArchive(box) {
  box.replaceChildren(h('p', { class: 'desc' }, '불러오는 중…'));
  try {
    const r = await Core.api('/contents/data/archive', { raw: true });
    if (r.status === 404) return box.replaceChildren(h('p', { class: 'desc' }, '아직 보관된 달이 없어요'));
    if (!r.ok) throw Object.assign(new Error('GitHub ' + r.status), { status: r.status });
    const files = (await r.json()).filter(f => /^chat-\d{4}-\d{2}\.json$/.test(f.name)).sort((a, b) => b.name.localeCompare(a.name));
    box.replaceChildren(...(files.length ? files.map(f => {
      const ym = f.name.slice(5, 12);
      return h('button', { class: 'item', onclick: () => openArchive(f.path, ym) }, `${ym.slice(0, 4)}년 ${+ym.slice(5)}월`);
    }) : [h('p', { class: 'desc' }, '아직 보관된 달이 없어요')]));
  } catch (e) { box.replaceChildren(); handleErr(e, '보관함을 열지 못했어요'); }
}
async function openArchive(path, ym) {
  const o = overlay(`${ym.slice(0, 4)}년 ${+ym.slice(5)}월 (읽기 전용)`);
  o.body.style.background = 'var(--bg) var(--bg-img) center top / 100% auto repeat-y';
  o.body.append(h('div', { class: 'busy' }, '불러오는 중…'));
  try {
    const r = await Core.readJSON(path, { chat: [] });
    const arr = (r.data && r.data.chat) || [];
    o.body.replaceChildren(...(arr.length ? msgRows(arr, 0, true) : [h('div', { class: 'empty' }, '대화가 없어요')]));
  } catch (e) { o.close(); handleErr(e, '열지 못했어요'); }
}
async function changeToken() {
  const v = await editText('새 GitHub 토큰', ''); if (!v || !v.trim()) return;
  const old = Core.token(); Core.token(v.trim());
  try { await Core.api(''); toast('토큰을 바꿨어요'); } catch (e) { Core.token(old); toast('토큰을 확인하지 못했어요. 그대로 둘게요', 3000); }
}
async function changeKey() {
  if (!(await ask('열쇠를 바꾸면 이 기기는 새 열쇠로 대화를 열어요. 저장소의 VAULT_KEY와 같은 열쇠여야 해요. 계속할까요?', '계속'))) return;
  const v = await editText('열쇠 붙여넣기', ''); if (!v || !v.trim()) return;
  const old = Core.keyText(); Core.keyText(v.trim());
  try { await Core.readJSON(CONFIG, {}); toast('열쇠를 바꿨어요'); renderSettings(); }
  catch (e) { Core.keyText(old); toast(e.code === 'badkey' ? '열쇠가 맞지 않아요. 그대로 둘게요' : '확인하지 못했어요. 그대로 둘게요', 3000); }
}

/* ------------------------------------------------------------ 시작 */
document.addEventListener('visibilitychange', () => {
  if (document.visibilityState === 'visible' && $('#list') && Core.token() && Core.keyText() && !S.busy) reload();
});
if (!Core.token() || !Core.keyText()) showSetup();
else start('chat');
})();
