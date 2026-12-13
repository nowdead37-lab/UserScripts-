// ==UserScript==
// @name         Webtoon List Helper
// @name:ko      웹툰 목록 관리 도우미
// @version      0.3.16
// @description  페이지의 표시된 (제목/총화/본화/이미지/링크 등)를 리스트로 표시 합니다. 모두 스캔 후 사용자 선택으로 정리, 내보내기.
// @author       Apious
// @namespace    https://Apious.tistory.com
// @homepageURL  https://Apious.tistory.com
// @supportURL   https://Apious.tistory.com
// @grant        GM_deleteValue
// @grant        GM_getValue
// @grant        GM_registerMenuCommand
// @grant        GM_setValue
// @match        *://*/*
// @run-at       document-idle
// @noframes
// ==/UserScript==

(function () {
  'use strict';
  if (window.top !== window.self) return;

  /* ===================== 상수 ===================== */
  const VERSION = '0.3.16';
  const KEYWORD = '웹툰 목록 관리';
  const KEYWORD_NS = KEYWORD.replace(/\s/g, '');
  const HOST_ID = 'wtm-helper-host';
  const EPI_RE = /^\D{0,6}\d[\d,]*\s*(화|회|話|ep\.?)\D{0,4}$/i; // 391화, 총 391화
  const BG_RE = /url\((['"]?)(.*?)\1\)/;
  const WORD_RE = /[A-Za-z0-9가-힣\u3040-\u30ff\u4e00-\u9fff]/;
  const IGNORE_TAGS = new Set(['SCRIPT', 'STYLE', 'NOSCRIPT', 'SVG', 'PATH', 'TEMPLATE', 'HEAD', 'META', 'LINK']);
  const BAD_CLASS = /^(on|off|active|selected|current|hover|focus|open|opened|show|hide|hidden|disabled|checked|is-.+|has-.+|ng-.+|js-.+|css-.+|sc-.+|jsx-.+)$/i;

  const KINDS = {
    text: { icon: '🔤', name: '텍스트' },
    episode: { icon: '🔢', name: 'N화' },
    number: { icon: '#️⃣', name: '숫자' },
    img: { icon: '🖼', name: '이미지' },
    link: { icon: '🔗', name: '링크' },
    bg: { icon: '🎨', name: '배경이미지' },
  };
  const ROLES = { title: '제목', total: '총', watched: '봄', extra: '기타1', extra2: '기타2', extra3: '기타3', extra4: '기타4', extra5: '기타5' };
  const UNIQUE_ROLES = ['title', 'total', 'watched']; // 이 역할은 항목 하나에만 지정
  const ROLE_COLORS = { title: '#2563eb', total: '#16a34a', watched: '#ea580c', extra: '#9333ea', extra2: '#db2777', extra3: '#0891b2', extra4: '#ca8a04', extra5: '#65a30d' };
  const ROLE_ORDER = { title: 0, total: 1, watched: 2, extra: 3, extra2: 4, extra3: 5, extra4: 6, extra5: 7 };
  const PICK_STEPS = ['title', 'total', 'watched'];
  const PICK_LABELS = { title: '웹툰 이름', total: '총 화수', watched: '본 화수' };
  const MAX_EXTRAS = 8;
  const CATEGORY_MAX = 12; // 서로 다른 값이 이 개수 이하이면 카테고리로 보고 값을 모두 표시
  const DEFAULT_SCAN = { text: true, img: true, link: false, bg: false, hidden: false, min: 3 };

  /* ===================== 저장소 ===================== */
  const store = {
    get(k, d) {
      try {
        if (typeof GM_getValue === 'function') return GM_getValue(k, d);
        const v = localStorage.getItem('wtm:' + k);
        return v === null ? d : JSON.parse(v);
      } catch (e) { return d; }
    },
    set(k, v) {
      try {
        if (typeof GM_setValue === 'function') GM_setValue(k, v);
        else localStorage.setItem('wtm:' + k, JSON.stringify(v));
      } catch (e) { /* noop */ }
    },
    del(k) {
      try {
        if (typeof GM_deleteValue === 'function') GM_deleteValue(k);
        else localStorage.removeItem('wtm:' + k);
      } catch (e) { /* noop */ }
    },
  };
  const cfgKey = (d) => `cfg:${location.hostname}:${d}`;
  const histKey = (d) => `hist:${location.hostname}:${d}`;

  /* ===================== 유틸 ===================== */
  const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const norm = (s) => (s || '').replace(/\s+/g, ' ').trim();
  const toNum = (s) => { const m = /\d[\d,]*/.exec(s || ''); return m ? parseInt(m[0].replace(/,/g, ''), 10) : null; };
  const ownText = (el) => norm(Array.from(el.childNodes).filter((n) => n.nodeType === 3).map((n) => n.textContent).join(' '));
  const isVisible = (el) => el.getClientRects().length > 0 && getComputedStyle(el).visibility !== 'hidden';
  const short = (s, n) => { n = n || 40; return s.length > n ? (/^https?:/i.test(s) ? '…' + s.slice(-(n - 2)) : s.slice(0, n - 1) + '…') : s; };
  const pad = (n) => String(n).padStart(2, '0');
  const stamp = () => { const d = new Date(); return `${d.getFullYear()}${pad(d.getMonth() + 1)}${pad(d.getDate())}-${pad(d.getHours())}${pad(d.getMinutes())}${pad(d.getSeconds())}`; };

  function detectDevice() {
    const mobileUA = /Android|iPhone|iPad|iPod|Mobile/i.test(navigator.userAgent);
    return mobileUA || window.innerWidth <= 768 ? 'mobile' : 'desktop';
  }

  function findPageTitle() {
    const nodes = document.querySelectorAll('h1,h2,h3,h4,h5,h6,[role="heading"],[class*="title" i],[class*="heading" i]');
    for (const el of nodes) {
      const t = norm(el.textContent);
      if (t.length && t.length <= 60 && t.replace(/\s/g, '').includes(KEYWORD_NS)) return t;
    }
    const dt = norm(document.title);
    return dt.replace(/\s/g, '').includes(KEYWORD_NS) ? dt : null;
  }

  /* ===================== 선택자 생성 ===================== */
  const cls = (el) => Array.from(el.classList).filter((c) => c.length <= 30 && !BAD_CLASS.test(c) && !/\d{4,}/.test(c));

  function seg(el, withIndex) {
    let s = el.tagName.toLowerCase() + cls(el).map((c) => '.' + CSS.escape(c)).join('');
    if (withIndex && el.parentElement) s += ':nth-child(' + (Array.prototype.indexOf.call(el.parentElement.children, el) + 1) + ')';
    return s;
  }

  function sigOf(el) {
    const p = el.parentElement;
    const g = p && p.parentElement;
    return seg(el) + ' ‹ ' + (p ? seg(p) : '') + ' ‹ ' + (g ? seg(g) : '');
  }

  function relPath(el, root) {
    const unique = (sel) => {
      try { const m = root.querySelectorAll(sel); return m.length === 1 && m[0] === el; } catch (e) { return false; }
    };
    let chain = [];
    for (let cur = el; cur && cur !== root; cur = cur.parentElement) {
      chain.unshift(seg(cur));
      const sel = chain.join(' > ');
      if (unique(sel)) return sel;
    }
    chain = [];
    for (let cur = el; cur && cur !== root; cur = cur.parentElement) chain.unshift(seg(cur, true));
    return ':scope > ' + chain.join(' > ');
  }

  function buildCardSelector(card, titleSel, expected) {
    let best = null;
    let node = card;
    const chain = [];
    for (let depth = 0; depth < 4 && node && node !== document.body; depth++, node = node.parentElement) {
      chain.unshift(seg(node));
      const sel = chain.join(' > ');
      let n = 0;
      try { n = Array.from(document.querySelectorAll(sel)).filter((c) => c.querySelector(titleSel)).length; } catch (e) { /* noop */ }
      if (n === expected) return sel;
      const diff = Math.abs(n - expected);
      if (!best || diff < best.diff) best = { sel, diff };
    }
    return best ? best.sel : seg(card);
  }

  /* ===================== 값 읽기 / 스캔 ===================== */
  // 요소 하나에서 kind(text|img|link|bg)에 해당하는 값을 읽는다. 없으면 null.
  function valOf(el, kind) {
    switch (kind) {
      case 'text': { const t = ownText(el); return t && t.length <= 120 ? t : null; }
      case 'img': {
        if (el.tagName !== 'IMG') return null;
        return el.currentSrc || el.src || el.getAttribute('data-src') || null;
      }
      case 'link': return el.tagName === 'A' && el.getAttribute('href') ? el.href : null;
      case 'bg': { const m = BG_RE.exec(getComputedStyle(el).backgroundImage || ''); return m ? m[2] : null; }
      default: return null;
    }
  }

  function makeGroup(kind, sig, items) {
    const vals = items.map((i) => i.val);
    let type = kind;
    if (kind === 'text') {
      const epi = vals.filter((t) => EPI_RE.test(t)).length / vals.length;
      const num = vals.filter((t) => /^\d[\d,.]*$/.test(t)).length / vals.length;
      type = epi >= 0.7 ? 'episode' : num >= 0.7 ? 'number' : 'text';
    }
    const uniq = Array.from(new Set(vals));
    return {
      kind, type, sig, label: sig.split(' ‹ ')[0],
      els: items.map((i) => i.el), vals,
      // 종류가 12개 이하(장르 같은 카테고리)면 모든 값을 보여주고, 아니면 3개만 예시로 보여준다
      samples: uniq.length <= CATEGORY_MAX ? uniq : uniq.slice(0, 3),
      count: items.length, distinct: uniq.length,
    };
  }

  function scanAll(opts) {
    const kinds = ['text', 'img', 'link', 'bg'].filter((k) => opts[k]);
    const map = new Map();
    document.body.querySelectorAll('*').forEach((el) => {
      if (IGNORE_TAGS.has(el.tagName.toUpperCase())) return;
      if (!opts.hidden && !isVisible(el)) return;
      const sig = sigOf(el);
      kinds.forEach((kind) => {
        const val = valOf(el, kind);
        if (val == null) return;
        if (kind === 'text' && !WORD_RE.test(val)) return;
        const key = kind + '§' + sig;
        if (!map.has(key)) map.set(key, { kind, sig, items: [] });
        map.get(key).items.push({ el, val });
      });
    });
    const groups = [];
    map.forEach((v) => { if (v.items.length >= opts.min) groups.push(makeGroup(v.kind, v.sig, v.items)); });
    const order = { text: 0, episode: 1, number: 2, img: 3, link: 4, bg: 5 };
    groups.sort((a, b) => (order[a.type] - order[b.type]) || (b.distinct / b.count - a.distinct / a.count) || (b.count - a.count));
    return groups.slice(0, 80);
  }

  function groupFromEl(el, kind) {
    const sig = sigOf(el);
    const items = [];
    document.body.querySelectorAll('*').forEach((x) => {
      if (IGNORE_TAGS.has(x.tagName.toUpperCase()) || sigOf(x) !== sig || !isVisible(x)) return;
      const v = valOf(x, kind);
      if (v != null) items.push({ el: x, val: v });
    });
    return makeGroup(kind, sig, items);
  }

  /* ===================== 설정 생성 / 추출 ===================== */
  // fieldsIn: [{ group, label, role }]
  function buildConfig(fieldsIn) {
    const tf = fieldsIn.find((f) => f.role === 'title');
    if (!tf) return { error: '“제목” 역할의 항목이 필요해요.' };
    if (tf.group.kind !== 'text') return { error: '제목은 텍스트 항목이어야 해요.' };

    const titleEls = tf.group.els;
    let card = null;
    let cur = titleEls[0];
    while (cur.parentElement && cur.parentElement !== document.body) {
      const p = cur.parentElement;
      if (titleEls.filter((t) => p.contains(t)).length !== 1) break;
      card = p;
      cur = p;
    }
    card = card || titleEls[0].parentElement;

    const fields = [];
    for (let i = 0; i < fieldsIn.length; i++) {
      const f = fieldsIn[i];
      const el = f.group.els.find((e) => e !== card && card.contains(e));
      if (!el) return { error: `“${f.label}” 항목이 같은 작품 카드 안에 없어요. 다른 후보를 선택해 보세요.` };
      fields.push({ id: 'f' + (i + 1), label: f.label, role: f.role, kind: f.group.kind, sel: relPath(el, card), next: !!f.next });
    }
    const titleSel = fields.find((f) => f.role === 'title').sel;
    return { cfg: { v: 3, card: buildCardSelector(card, titleSel, titleEls.length), fields } };
  }

  function migrate(cfg) {
    if (cfg && cfg.fields) {
      cfg.fields.forEach((f) => { if (f.role === 'total' && f.next === undefined) f.next = true; }); // 기존 설정의 총 열도 다음 칸 포함
      return cfg;
    }
    if (!cfg) return cfg;
    const fields = [
      { id: 'f1', label: '웹툰 이름', role: 'title', kind: 'text', sel: cfg.title },
      { id: 'f2', label: '총 화수', role: 'total', kind: 'text', sel: cfg.total, next: true },
    ];
    if (cfg.watched) fields.push({ id: 'f3', label: '본 화수', role: 'watched', kind: 'text', sel: cfg.watched });
    return { v: 3, card: cfg.card, fields, savedAt: cfg.savedAt };
  }

  function valueOf(card, f) {
    let e = null;
    try { e = card.querySelector(f.sel); } catch (err) { /* noop */ }
    if (!e) return null;
    switch (f.kind) {
      case 'img': { const i = e.tagName === 'IMG' ? e : e.querySelector('img'); return i ? (i.currentSrc || i.src || null) : null; }
      case 'link': { const a = e.closest('a') || e.querySelector('a'); return a ? a.href : null; }
      case 'bg': { const m = BG_RE.exec(getComputedStyle(e).backgroundImage || ''); return m ? m[2] : null; }
      default: {
        let t = norm(e.textContent);
        if (f.next) { // 다음 칸 포함: 선택한 요소 뒤에 오는 같은 단계의 요소 내용을 모두 이어 붙인다
          const nx = nextCells(e, card);
          if (nx.length) t = [t].concat(nx).join(f.role === 'total' ? ' ' : ' · ');
        }
        return t;
      }
    }
  }

  function nextCells(e, card) {
    let cur = e;
    while (cur && cur !== card && !cur.nextElementSibling) cur = cur.parentElement;
    const out = [];
    if (!cur || cur === card) return out;
    for (let sib = cur.nextElementSibling; sib; sib = sib.nextElementSibling) {
      const t = norm(sib.textContent);
      if (t) out.push(t);
    }
    return out;
  }

  // 총/봄 열: 칸 안에 장르 같은 다른 글자가 섞여 있어도 "N화" 부분만 뽑아 보여준다 (예: "판타지/스토리/액 209화" → "209화")
  const EPI_TOKEN = /\d[\d,]*\s*(?:화|회|話)/g;
  function epiOf(text, last) {
    const m = String(text || '').match(EPI_TOKEN);
    return m ? m[last ? m.length - 1 : 0].replace(/\s+/g, '') : null;
  }

  // 총 열 표시용: 마지막 N화를 따로 떼어 낸다 (나머지 글자는 prefix)
  function splitEpi(t) {
    const text = String(t || '');
    const ms = Array.from(text.matchAll(EPI_TOKEN));
    if (!ms.length) return null;
    const m = ms[ms.length - 1];
    return { prefix: norm(text.slice(0, m.index) + ' ' + text.slice(m.index + m[0].length)), token: m[0].replace(/\s+/g, '') };
  }

  function extract(cfg) {
    let cards = [];
    try { cards = Array.from(document.querySelectorAll(cfg.card)); } catch (e) { /* noop */ }
    const tid = (cfg.fields.find((f) => f.role === 'title') || {}).id;
    return cards.filter((c) => c.getClientRects().length > 0).map((c) => {
      const v = {};
      const n = {};
      cfg.fields.forEach((f) => {
        let x = valueOf(c, f);
        if (f.role === 'total') {
          n[f.id] = toNum(epiOf(x, true) || x); // 총: 내용은 전부 보존하고, 계산용 숫자는 마지막 N화에서 뽑는다
        } else if (f.role === 'watched') {
          const e = epiOf(x, false); // 봄: 첫 N화만 사용
          if (e) x = e;
          n[f.id] = toNum(x);
        }
        v[f.id] = x;
      });
      return { v, n };
    }).filter((r) => r.v[tid]);
  }

  /* ===================== 페이지 하이라이트 ===================== */
  let painted = [];
  function clearPaint() {
    painted.reverse().forEach(([el, o, off]) => { el.style.outline = o; el.style.outlineOffset = off; });
    painted = [];
  }
  function paint(layers) {
    clearPaint();
    layers.forEach(({ els, color }) => els.forEach((el) => {
      painted.push([el, el.style.outline, el.style.outlineOffset]);
      el.style.outline = '2px solid ' + color;
      el.style.outlineOffset = '1px';
    }));
  }

  /* ===================== 상태 ===================== */
  const state = {
    active: false, forced: false, open: false, view: 'list', device: null, pageTitle: null,
    cfg: null, rows: [], groups: [], sel: {}, scanOpts: Object.assign({}, DEFAULT_SCAN, store.get('scanOpts', {})),
    q: '', sort: { key: null, dir: 1 }, pick: null, swapSel: null,
    totalLines: Math.min(8, Math.max(1, Number(store.get('totalLines', 3)) || 3)),
    listFont: Math.min(50, Math.max(5, Math.round(Number(store.get('listFont', 13)) || 13))), size: store.get('panelSize', null),
  };

  const defaultLabel = (g, i) => `${KINDS[g.type].name} ${i + 1}`;
  const fieldOf = (role) => (state.cfg ? state.cfg.fields.find((f) => f.role === role) : null);
  const remainOf = (r) => {
    const t = fieldOf('total');
    const w = fieldOf('watched');
    if (!t || !w) return null;
    const a = r.n[t.id];
    const b = r.n[w.id];
    return a != null && b != null ? a - b : null;
  };
  const selectedLayers = () => Object.keys(state.sel).map((i) => ({ els: state.groups[i].els, color: ROLE_COLORS[state.sel[i].role] }));

  function pushHistory(action, cfg) {
    const h = store.get(histKey(state.device), []);
    h.push({ at: new Date().toISOString(), action, cfg });
    store.set(histKey(state.device), h.slice(-20));
  }

  function applyConfig(cfg, action) {
    state.cfg = Object.assign({}, cfg, { savedAt: Date.now() });
    store.set(cfgKey(state.device), state.cfg);
    pushHistory(action, state.cfg);
    state.rows = extract(state.cfg);
    state.q = '';
    state.sort = { key: null, dir: 1 };
    state.view = 'list';
  }

  function init() {
    state.device = detectDevice();
    state.pageTitle = findPageTitle();
    state.cfg = migrate(store.get(cfgKey(state.device), null));
    state.view = state.cfg ? 'list' : (store.get('guideDone', false) ? 'choose' : 'guide');
    state.rows = state.cfg ? extract(state.cfg) : [];
  }

  function refreshList(force) {
    const next = state.cfg ? extract(state.cfg) : [];
    if (!force && JSON.stringify(next) === JSON.stringify(state.rows)) return;
    state.rows = next;
    if (state.open && state.view === 'list') render();
  }

  function makeConfigFromSel() {
    const idxs = Object.keys(state.sel).map(Number);
    if (!idxs.length) return { error: '항목을 하나 이상 선택해 주세요.' };
    const list = idxs.map((i) => ({ i, group: state.groups[i], label: norm(state.sel[i].label) || defaultLabel(state.groups[i], i), role: state.sel[i].role, next: !!state.sel[i].next }));
    if (!list.some((f) => f.role === 'title')) return { error: '“제목” 역할의 항목을 하나 지정해 주세요.' };
    list.sort((a, b) => (ROLE_ORDER[a.role] - ROLE_ORDER[b.role]) || (a.i - b.i));
    return buildConfig(list);
  }

  /* ===================== 표 / CSV ===================== */
  function sortVal(r, key) {
    if (key === 'remain') return remainOf(r);
    const f = state.cfg.fields.find((x) => x.id === key);
    if (!f) return null;
    return f.role === 'total' || f.role === 'watched' ? r.n[f.id] : r.v[f.id];
  }

  function visibleRows() {
    const kw = state.q.toLowerCase();
    let rows = state.rows;
    if (kw) {
      const tf = state.cfg.fields.filter((f) => f.kind === 'text');
      rows = rows.filter((r) => tf.some((f) => (r.v[f.id] || '').toLowerCase().includes(kw)));
    }
    const { key, dir } = state.sort;
    if (key) {
      rows = rows.slice().sort((a, b) => {
        const x = sortVal(a, key);
        const y = sortVal(b, key);
        if (x == null || x === '') return 1;
        if (y == null || y === '') return -1;
        return (typeof x === 'string' ? x.localeCompare(y, 'ko') : x - y) * dir;
      });
    }
    return rows;
  }

  function cellHtml(r, f) {
    const v = r.v[f.id];
    if (v == null || v === '') return '-';
    if (f.role === 'total' && f.kind === 'text') { // 총: 장르 등 앞부분 + 마지막 줄에 N화(굵게)
      const sp = splitEpi(v);
      if (sp) return (sp.prefix ? esc(sp.prefix) + '<br>' : '') + `<b class="epi">${esc(sp.token)}</b>`;
    }
    if (f.kind === 'img' || f.kind === 'bg') return /^(https?:|data:image\/)/i.test(v) ? `<img class="th" src="${esc(v)}" loading="lazy" referrerpolicy="no-referrer" alt="">` : esc(v);
    if (f.kind === 'link') return /^https?:/i.test(v) ? `<a href="${esc(v)}" target="_blank" rel="noopener noreferrer">🔗</a>` : esc(v);
    return catIds.has(f.id) ? esc(v).replace(/\//g, '/<wbr>') : esc(v);
  }

  const isNumCol = (f) => f.role === 'total' || f.role === 'watched';

  // 제목/총 열: 가장 긴 내용이 최대 2줄에 모두 들어가도록 열 너비(em)를 자동 계산
  const CJK_RE = /[\u1100-\u11ff\u3130-\u318f\uac00-\ud7af\u3040-\u30ff\u4e00-\u9fff\uff00-\uffef]/;
  // 열별 최대 줄 수: 카테고리 열(장르 등, 값 종류가 적은 기타 열)은 3줄, 나머지 텍스트 열은 2줄에 내용이 모두 들어가도록 너비를 계산
  // 총 열은 "세로 N줄"(기본 3줄)로 쌓아서 표시: 가장 긴 값이 N줄 이내가 되는 가장 좁은 너비를 찾는다
  const CAT_LINES = 3;
  let catIds = new Set(); // 카테고리로 판정된 열 id (fitWidths가 갱신)
  let stackIds = new Set(); // 세로로 쌓아 표시하는 열 id (총 열)
  const charW = (ch) => (CJK_RE.test(ch) ? 1 : 0.58);
  const textW = (t) => Array.from(t || '').reduce((a, ch) => a + charW(ch), 0);
  function linesAt(t, w) {
    let lines = 1;
    let cur = 0;
    Array.from(t).forEach((ch) => {
      const c = charW(ch);
      if (cur + c > w && cur > 0) { lines++; cur = c; } else cur += c;
    });
    return lines;
  }
  function stackWidth(vals, n) {
    const uniq = Array.from(new Set(vals));
    let w = 0.58;
    uniq.forEach((t) => Array.from(t).forEach((ch) => { w = Math.max(w, charW(ch)); }));
    for (; w < 28; w += 0.05) if (uniq.every((t) => linesAt(t, w) <= n)) break;
    return w;
  }
  function fitWidths(fields) {
    const out = {};
    catIds = new Set();
    stackIds = new Set();
    fields.forEach((f) => {
      if (f.kind !== 'text') return;
      const vals = state.rows.map((r) => r.v[f.id] || '');
      if (f.role === 'total') { // 총: 세로 N줄
        stackIds.add(f.id);
        // 제목 열 규칙과 별개로 계산: 내용 전체가 N줄 안에 보이도록 (앞부분 N-1줄 + N화 1줄), 헤더(정렬 화살표 포함)도 N줄
        const N = state.totalLines;
        const parts = vals.map((t) => (N >= 2 ? splitEpi(t) : null));
        const plain = vals.filter((t, i) => !parts[i] && t);
        const prefixes = parts.filter((p) => p && p.prefix).map((p) => p.prefix);
        let w = stackWidth([f.label + '▲'], N);
        if (plain.length) w = Math.max(w, stackWidth(plain, N));
        if (prefixes.length) w = Math.max(w, stackWidth(prefixes, Math.max(1, N - 1)));
        parts.forEach((p) => { if (p) w = Math.max(w, textW(p.token)); });
        out[f.id] = Math.round(Math.min(28, w + 0.25) * 100) / 100;
        return;
      }
      const isCat = !UNIQUE_ROLES.includes(f.role) && new Set(vals).size <= CATEGORY_MAX;
      if (isCat) catIds.add(f.id);
      const lines = isCat ? CAT_LINES : 2;
      let longest = 0;
      let token = 0; // 카테고리의 / 사이 단어는 중간에서 끊기지 않도록 최소 너비 확보
      vals.forEach((t) => {
        longest = Math.max(longest, textW(t));
        if (isCat) t.split(/[\s/]+/).forEach((tk) => { token = Math.max(token, textW(tk)); });
      });
      out[f.id] = Math.min(28, Math.max(3, Math.ceil(longest / lines) + 0.6, token + 0.6));
    });
    return out;
  }
  const colCls = (f) => [f.role === 'title' ? 'name' : '', isNumCol(f) ? 'num' : '', f.kind === 'text' ? 'fit' : '', catIds.has(f.id) ? 'keep' : ''].filter(Boolean).join(' ');
  const fitAttr = (fit, f) => (fit[f.id] && !stackIds.has(f.id) ? ` style="min-width:${fit[f.id]}em"` : '');
  const stackWrap = (fit, f, html) => (stackIds.has(f.id) && fit[f.id] ? `<div class="stk" style="width:${fit[f.id]}em">${html}</div>` : html);

  // 열 순서: cfg.order(필드 id + 'remain') 기준. 없거나 빠진 열은 기본 순서로 뒤에 붙인다
  function orderedCols(cfg) {
    const hasRemain = cfg.fields.some((f) => f.role === 'total') && cfg.fields.some((f) => f.role === 'watched');
    const base = cfg.fields.map((f) => f.id).concat(hasRemain ? ['remain'] : []);
    const ord = (cfg.order || []).filter((k) => base.includes(k));
    base.forEach((k) => { if (!ord.includes(k)) ord.push(k); });
    return ord.map((k) => (k === 'remain' ? { key: 'remain', field: null } : { key: k, field: cfg.fields.find((f) => f.id === k) }));
  }
  const colName = (c) => (c.field ? c.field.label : '남음');

  function saveOrder(ord) {
    if (ord) state.cfg.order = ord;
    state.swapSel = null;
    store.set(cfgKey(state.device), state.cfg);
    pushHistory('열 순서 변경', state.cfg);
    render();
  }
  function moveCol(key, target, after) { // key 열을 target 열의 앞/뒤로 이동
    const ord = orderedCols(state.cfg).map((c) => c.key);
    const from = ord.indexOf(key);
    if (from < 0 || key === target) return;
    ord.splice(from, 1);
    let to = ord.indexOf(target);
    if (to < 0) return;
    if (after) to++;
    ord.splice(to, 0, key);
    saveOrder(ord);
  }
  function swapCols(a, b) { // 두 열을 서로 자리 교환
    const ord = orderedCols(state.cfg).map((c) => c.key);
    const i = ord.indexOf(a);
    const j = ord.indexOf(b);
    if (i < 0 || j < 0 || i === j) return;
    [ord[i], ord[j]] = [ord[j], ord[i]];
    saveOrder(ord);
  }
  function stepCol(key, dir) { // ▲▼ 한 칸 이동
    const ord = orderedCols(state.cfg).map((c) => c.key);
    const i = ord.indexOf(key);
    const j = i + dir;
    if (i < 0 || j < 0 || j >= ord.length) return;
    [ord[i], ord[j]] = [ord[j], ord[i]];
    saveOrder(ord);
  }

  function tbodyHtml() {
    const fit = fitWidths(state.cfg.fields);
    const cols = orderedCols(state.cfg);
    return visibleRows().map((r, n) => `<tr><td class="num no">${n + 1}</td>` + cols.map((c) => (c.field
      ? `<td class="${colCls(c.field)}"${fitAttr(fit, c.field)}>${stackWrap(fit, c.field, cellHtml(r, c.field))}</td>`
      : `<td class="num">${remainOf(r) ?? '-'}</td>`)).join('') + '</tr>').join('');
  }

  const countHtml = () => `📖 <b>${visibleRows().length}</b> / ${state.rows.length}개 작품`;

  function csvOf(rows, cfg) {
    const q = (s) => '"' + String(s == null ? '' : s).replace(/"/g, '""') + '"';
    const t = cfg.fields.find((f) => f.role === 'total');
    const w = cfg.fields.find((f) => f.role === 'watched');
    const cols = orderedCols(cfg); // 화면에 보이는 열 순서와 동일
    const head = [q('번호')].concat(cols.map((c) => q(c.field ? c.field.label : '남은 화수'))).join(',');
    const lines = rows.map((r, n) => [q(n + 1)].concat(cols.map((c) => q(c.field ? r.v[c.field.id] : remainOfCfg(r, t, w)))).join(','));
    return [head].concat(lines).join('\n');
  }
  function remainOfCfg(r, t, w) {
    const a = r.n[t.id];
    const b = r.n[w.id];
    return a != null && b != null ? a - b : '';
  }

  function uniqueLabels(fields) {
    const seen = {};
    return fields.map((f) => { seen[f.label] = (seen[f.label] || 0) + 1; return seen[f.label] > 1 ? `${f.label}#${seen[f.label]}` : f.label; });
  }

  /* ===================== ZIP (무압축, 외부 라이브러리 없음) ===================== */
  const CRC_T = (() => {
    const t = new Uint32Array(256);
    for (let n = 0; n < 256; n++) { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xEDB88320 ^ (c >>> 1) : c >>> 1; t[n] = c >>> 0; }
    return t;
  })();
  const crc32 = (u8) => { let c = 0xFFFFFFFF; for (let i = 0; i < u8.length; i++) c = CRC_T[(c ^ u8[i]) & 0xFF] ^ (c >>> 8); return (c ^ 0xFFFFFFFF) >>> 0; };

  function makeZip(files) {
    const enc = new TextEncoder();
    const now = new Date();
    const dosTime = (now.getHours() << 11) | (now.getMinutes() << 5) | (now.getSeconds() >> 1);
    const dosDate = ((now.getFullYear() - 1980) << 9) | ((now.getMonth() + 1) << 5) | now.getDate();
    const chunks = [];
    const central = [];
    let offset = 0;
    files.forEach((f) => {
      const name = enc.encode(f.name);
      const crc = crc32(f.data);
      const size = f.data.length;
      const lh = new DataView(new ArrayBuffer(30));
      lh.setUint32(0, 0x04034b50, true); lh.setUint16(4, 20, true); lh.setUint16(6, 0x0800, true); lh.setUint16(8, 0, true);
      lh.setUint16(10, dosTime, true); lh.setUint16(12, dosDate, true); lh.setUint32(14, crc, true);
      lh.setUint32(18, size, true); lh.setUint32(22, size, true); lh.setUint16(26, name.length, true); lh.setUint16(28, 0, true);
      chunks.push(new Uint8Array(lh.buffer), name, f.data);
      const ch = new DataView(new ArrayBuffer(46));
      ch.setUint32(0, 0x02014b50, true); ch.setUint16(4, 20, true); ch.setUint16(6, 20, true); ch.setUint16(8, 0x0800, true); ch.setUint16(10, 0, true);
      ch.setUint16(12, dosTime, true); ch.setUint16(14, dosDate, true); ch.setUint32(16, crc, true);
      ch.setUint32(20, size, true); ch.setUint32(24, size, true); ch.setUint16(28, name.length, true);
      ch.setUint16(30, 0, true); ch.setUint16(32, 0, true); ch.setUint16(34, 0, true); ch.setUint16(36, 0, true);
      ch.setUint32(38, 0, true); ch.setUint32(42, offset, true);
      central.push(new Uint8Array(ch.buffer), name);
      offset += 30 + name.length + size;
    });
    const cdSize = central.reduce((s, c) => s + c.length, 0);
    const end = new DataView(new ArrayBuffer(22));
    end.setUint32(0, 0x06054b50, true); end.setUint16(4, 0, true); end.setUint16(6, 0, true);
    end.setUint16(8, files.length, true); end.setUint16(10, files.length, true);
    end.setUint32(12, cdSize, true); end.setUint32(16, offset, true); end.setUint16(20, 0, true);
    return new Blob(chunks.concat(central, [new Uint8Array(end.buffer)]), { type: 'application/zip' });
  }

  function download(blob, name) {
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url; a.download = name; a.style.display = 'none';
    document.body.appendChild(a);
    a.click();
    setTimeout(() => { a.remove(); URL.revokeObjectURL(url); }, 1500);
  }

  /* ----- 백업 / 복원 ----- */
  function backupData() {
    const both = (fn) => ({ desktop: fn('desktop'), mobile: fn('mobile') });
    return {
      app: 'webtoon-list-helper',
      version: VERSION,
      exportedAt: new Date().toISOString(),
      host: location.hostname,
      data: {
        cfg: both((d) => store.get(cfgKey(d), null)),
        hist: both((d) => store.get(histKey(d), [])),
        prefs: {
          scanOpts: state.scanOpts,
          panelSize: state.size,
          btnPos: btnPos || store.get('btnPos', null),
          btnAlways: store.get('btnAlways', true),
          totalLines: state.totalLines,
          listFont: state.listFont,
          btnHidden: store.get('btnHidden', false),
          btnColor: store.get('btnColor', '#4f46e5'),
          btnOpacity: Number(store.get('btnOpacity', 100)) || 100,
          guideDone: store.get('guideDone', false),
        },
      },
    };
  }

  function pickFile(accept, cb) {
    const inp = document.createElement('input');
    inp.type = 'file';
    inp.accept = accept;
    inp.style.display = 'none';
    inp.onchange = () => { const f = inp.files && inp.files[0]; inp.remove(); if (f) cb(f); };
    document.body.appendChild(inp);
    inp.click();
  }

  // ZIP(무압축/deflate)에서 파일 하나를 문자열로 읽는다
  async function unzipText(buf, want) {
    const dv = new DataView(buf);
    const u8 = new Uint8Array(buf);
    let e = -1;
    for (let i = buf.byteLength - 22; i >= Math.max(0, buf.byteLength - 65557); i--) {
      if (dv.getUint32(i, true) === 0x06054b50) { e = i; break; }
    }
    if (e < 0) throw new Error('ZIP 파일이 아니에요.');
    const n = dv.getUint16(e + 10, true);
    let p = dv.getUint32(e + 16, true);
    const dec = new TextDecoder();
    for (let k = 0; k < n; k++) {
      if (dv.getUint32(p, true) !== 0x02014b50) break;
      const method = dv.getUint16(p + 10, true);
      const csize = dv.getUint32(p + 20, true);
      const nlen = dv.getUint16(p + 28, true);
      const xlen = dv.getUint16(p + 30, true);
      const clen = dv.getUint16(p + 32, true);
      const off = dv.getUint32(p + 42, true);
      const name = dec.decode(u8.subarray(p + 46, p + 46 + nlen));
      p += 46 + nlen + xlen + clen;
      if (name.split('/').pop() !== want) continue;
      const start = off + 30 + dv.getUint16(off + 26, true) + dv.getUint16(off + 28, true);
      const data = u8.subarray(start, start + csize);
      if (method === 0) return dec.decode(data);
      if (method === 8 && typeof DecompressionStream === 'function') {
        const out = await new Response(new Blob([data]).stream().pipeThrough(new DecompressionStream('deflate-raw'))).arrayBuffer();
        return dec.decode(out);
      }
      throw new Error('지원하지 않는 ZIP 압축 방식이에요.');
    }
    return null;
  }

  function applyBackup(b) {
    const d = b.data;
    ['desktop', 'mobile'].forEach((dev) => {
      const c = d.cfg && migrate(d.cfg[dev]);
      if (c && Array.isArray(c.fields)) store.set(cfgKey(dev), c);
      if (d.hist && Array.isArray(d.hist[dev])) store.set(histKey(dev), d.hist[dev]);
    });
    const pr = d.prefs || {};
    if (pr.scanOpts) { Object.assign(state.scanOpts, DEFAULT_SCAN, pr.scanOpts); store.set('scanOpts', state.scanOpts); }
    if (pr.panelSize !== undefined) { state.size = pr.panelSize; if (pr.panelSize) store.set('panelSize', pr.panelSize); else store.del('panelSize'); }
    if (pr.btnPos) { btnPos = pr.btnPos; store.set('btnPos', pr.btnPos); }
    if (typeof pr.btnAlways === 'boolean') store.set('btnAlways', pr.btnAlways);
    if (pr.listFont) { state.listFont = Math.min(50, Math.max(5, Math.round(Number(pr.listFont)) || 13)); store.set('listFont', state.listFont); }
    if (typeof pr.btnHidden === 'boolean') store.set('btnHidden', pr.btnHidden);
    if (HEX_RE.test(pr.btnColor || '')) store.set('btnColor', pr.btnColor);
    if (Number(pr.btnOpacity) >= 10) store.set('btnOpacity', Math.min(100, Number(pr.btnOpacity)));
    if (pr.totalLines) { state.totalLines = Math.min(8, Math.max(1, Number(pr.totalLines) || 3)); store.set('totalLines', state.totalLines); }
    if (typeof pr.guideDone === 'boolean') store.set('guideDone', pr.guideDone);
  }

  function restoreFromFile(file) {
    const rd = new FileReader();
    rd.onload = async () => {
      try {
        const head = new Uint8Array(rd.result.slice(0, 2));
        const isZip = head[0] === 0x50 && head[1] === 0x4b;
        const text = isZip ? await unzipText(rd.result, 'backup.json') : new TextDecoder().decode(rd.result);
        if (!text) throw new Error('ZIP 안에 backup.json이 없어요.');
        const b = JSON.parse(text);
        if (b.app !== 'webtoon-list-helper' || !b.data) throw new Error('이 스크립트의 백업 파일이 아니에요.');
        if (!window.confirm(`백업을 복원할까요?\n(백업 시각: ${String(b.exportedAt || '').slice(0, 19).replace('T', ' ')}, 원본 사이트: ${b.host})\n현재 설정이 덮어써져요.`)) return;
        applyBackup(b);
        if (!state.active) { state.forced = true; state.active = true; }
        state.open = true;
        init();
        pushHistory('백업 복원', state.cfg);
        state.view = state.cfg ? 'list' : 'choose';
        render();
      } catch (err) {
        window.alert('복원 실패: ' + err.message);
      }
    };
    rd.readAsArrayBuffer(file);
  }

  // 현재 목록 + 설정 + 설정 변경 이력 + (있다면) 전체 스캔 결과를 ZIP으로 저장
  function exportZip() {
    const enc = new TextEncoder();
    const files = [];
    const add = (name, text) => files.push({ name, data: enc.encode(text) });
    const cfg = state.cfg;
    add('backup.json', JSON.stringify(backupData(), null, 2)); // 복원용
    if (cfg) {
      add('list.csv', '\uFEFF' + csvOf(state.rows, cfg));
      const tF = cfg.fields.find((f) => f.role === 'total');
      const wF = cfg.fields.find((f) => f.role === 'watched');
      const items = orderedCols(cfg).map((c) => c.field || { id: 'remain', label: '남은 화수', role: 'remain', kind: 'calc' });
      const labels = uniqueLabels(items);
      add('list.json', JSON.stringify({
        fields: items.map((f, i) => ({ id: f.id, label: labels[i], role: f.role, kind: f.kind })),
        rows: state.rows.map((r, n) => {
          const o = { 번호: n + 1 };
          items.forEach((f, i) => { o[labels[i]] = f.id === 'remain' ? remainOfCfg(r, tF, wF) : r.v[f.id]; });
          return o;
        }),
      }, null, 2));
      add('config.json', JSON.stringify(cfg, null, 2));
    }
    add('config-history.json', JSON.stringify(store.get(histKey(state.device), []), null, 2));
    if (state.groups.length) {
      add('scan-all.json', JSON.stringify(state.groups.map((g, i) => ({
        index: i, kind: g.kind, type: g.type, selector: g.label, count: g.count, distinct: g.distinct, values: g.vals.slice(0, 500),
      })), null, 2));
    }
    add('README.txt', [
      '웹툰 목록 관리 도우미 v' + VERSION,
      '제작자: Apious / 문의: Apious.tistory.com',
      'page: ' + location.href,
      'device: ' + state.device,
      'exported: ' + new Date().toISOString(),
      '',
      'backup.json          : 복원용 데이터(설정 > 복원에서 이 ZIP 또는 backup.json 선택)',
      'list.csv / list.json : 현재 목록',
      'config.json          : 현재 설정(선택자)',
      'config-history.json  : 설정 저장/초기화 이력(최근 20건)',
      'scan-all.json        : 마지막 전체 스캔 결과(있을 때만)',
    ].join('\n'));
    download(makeZip(files), `webtoon-backup_${location.hostname}_${state.device}_${stamp()}.zip`);
  }

  /* ===================== UI ===================== */
  const CSS_TEXT = `
    :host{all:initial}
    *{box-sizing:border-box;font-family:system-ui,-apple-system,'Malgun Gothic','Apple SD Gothic Neo',sans-serif}
    #app{--bg:#fff;--fg:#1f2430;--line:#d9dce3;--sub:#6b7280;--head:#f4f5fb;
      position:fixed;right:16px;bottom:68px;z-index:2147483647;color:var(--fg);font-size:13px;line-height:1.45}
    @media (prefers-color-scheme:dark){#app{--bg:#1e2028;--fg:#e8eaf0;--line:#3a3e4c;--sub:#9aa1b2;--head:#262933}}
    #app.mobile{left:8px;right:8px;bottom:60px}
    #fab{position:fixed;left:0;top:0;width:44px;height:44px;padding:0;border-radius:10px;border:2px solid #fff;background:var(--fc,#4f46e5);opacity:var(--fo,1);color:#fff;font-size:22px;line-height:1;cursor:grab;box-shadow:0 4px 14px rgba(0,0,0,.35);touch-action:none;user-select:none;z-index:2147483647}
    #fab:active{cursor:grabbing}
    #fab:hover{opacity:1}
    #fab.on{filter:brightness(.72);box-shadow:0 0 0 3px #a5b4fc,0 4px 14px rgba(0,0,0,.35)}
    .sw{width:20px;height:20px;border-radius:4px;border:1px solid var(--line);padding:0;cursor:pointer}
    input[type=color]{width:34px;height:26px;padding:0;border:1px solid var(--line);border-radius:6px;background:var(--bg)}
    .panel{position:relative;width:440px;max-width:100%;max-height:78vh;display:flex;flex-direction:column;background:var(--bg);border:1px solid var(--line);border-radius:14px;box-shadow:0 10px 30px rgba(0,0,0,.25);overflow:hidden}
    #app.mobile .panel{width:100%;max-height:72vh}
    .head{display:flex;align-items:center;gap:8px;padding:10px 12px;background:var(--head);border-bottom:1px solid var(--line)}
    .head b{flex:1;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
    .chip{font-size:11px;padding:2px 8px;border-radius:99px;background:#4f46e5;color:#fff;white-space:nowrap}
    .info{padding:4px 12px;background:var(--head);border-bottom:1px solid var(--line);font-size:11px;color:var(--sub)}
    .info a{color:#4f46e5;text-decoration:none}.info a:hover{text-decoration:underline}
    .body{padding:12px;overflow:auto;flex:1 1 auto;min-height:0}
    .rz{position:absolute;z-index:3;touch-action:none}
    .rz-l{left:0;top:16px;bottom:0;width:6px;cursor:ew-resize}
    .rz-t{top:0;left:16px;right:0;height:6px;cursor:ns-resize}
    .rz-tl{left:0;top:0;width:16px;height:16px;cursor:nwse-resize;background:linear-gradient(135deg,#4f46e5 0 40%,transparent 40%);opacity:.7}
    #app.mobile .rz-l,#app.mobile .rz-tl{display:none}
    #app.mobile .rz-t{left:0}
    h3{margin:0 0 8px;font-size:15px} h4{margin:12px 0 4px;font-size:13px}
    p,ol{margin:6px 0} ol{padding-left:18px}
    .hint{color:var(--sub);font-size:12px} .err{color:#dc2626}
    .btn{border:1px solid var(--line);background:var(--bg);color:var(--fg);border-radius:8px;padding:6px 10px;cursor:pointer;font-size:12px}
    .btn:hover{border-color:#4f46e5}
    .btn.primary{background:#4f46e5;border-color:#4f46e5;color:#fff}
    .btn.block{display:block;width:100%;margin:6px 0;text-align:left;padding:10px}
    .x{border:0;background:none;color:var(--fg);cursor:pointer;font-size:16px}
    .bar{display:flex;gap:6px;align-items:center;margin-bottom:8px;flex-wrap:wrap}.bar .sp{flex:1}
    .tw{overflow-x:auto;font-size:var(--lf,13px)}
    .fs{display:inline-flex;align-items:center;gap:3px;font-size:12px;color:var(--sub);white-space:nowrap}
    .btn.sm{padding:3px 8px;font-size:13px;line-height:1}
    .fs .num2{width:52px}
    table{width:100%;border-collapse:collapse}
    th,td{padding:6px 4px;border-bottom:1px solid var(--line);text-align:left;vertical-align:top;min-width:44px;white-space:normal;overflow-wrap:anywhere;word-break:break-word}
    th{position:sticky;top:0;background:var(--bg);font-size:.92em;color:var(--sub)}
    th[data-sort]{cursor:pointer;user-select:none}
    td.num,th.num{text-align:right;white-space:nowrap}
    td.fit,th.fit{white-space:normal}
    td.keep,th.keep{word-break:keep-all;overflow-wrap:normal}
    .epi{white-space:nowrap}
    th[data-col]{cursor:grab;touch-action:none;user-select:none}
    #ghost{position:fixed;z-index:2147483647;pointer-events:none;padding:4px 8px;border-radius:6px;background:#4f46e5;color:#fff;font-size:12px;box-shadow:0 4px 12px rgba(0,0,0,.35)}
    th.dragging{opacity:.4}
    th.drop-l{box-shadow:inset 3px 0 0 #4f46e5}
    th.drop-r{box-shadow:inset -3px 0 0 #4f46e5}
    th.drop-s{outline:2px solid #4f46e5;outline-offset:-2px;background:rgba(79,70,229,.14)}
    .cr.sel{background:rgba(79,70,229,.12)}
    .cr{display:flex;align-items:center;gap:6px;padding:3px 0;border-bottom:1px solid var(--line)}
    .stk{overflow-wrap:anywhere;word-break:break-all;text-align:left;line-height:1.3}
    .bar select{padding:4px;border:1px solid var(--line);border-radius:8px;background:var(--bg);color:var(--fg);font-size:12px}
    td.name{min-width:90px}
    th.no,td.no{min-width:28px;color:var(--sub);font-size:.85em}
    .smp{display:inline-block;max-width:100%;margin:0 6px 2px 0;overflow-wrap:anywhere;word-break:break-all}
    .pvrow{margin-top:6px;padding-top:6px;border-top:1px solid var(--line);font-size:12px;color:var(--sub);overflow-wrap:anywhere}
    .th{width:2.8em;height:2.8em;object-fit:cover;border-radius:4px;display:block}
    .q{width:100%;margin:0 0 8px;padding:6px 8px;border:1px solid var(--line);border-radius:8px;background:var(--bg);color:var(--fg);font-size:12px}
    .opt{display:flex;align-items:center;gap:6px;padding:4px 0}
    .num2{width:60px;padding:3px 6px;border:1px solid var(--line);border-radius:6px;background:var(--bg);color:var(--fg)}
    .cand{padding:6px;border:1px solid var(--line);border-radius:8px;margin:4px 0}
    .cand:hover{border-color:#4f46e5}
    .cl{display:flex;gap:6px;align-items:flex-start;cursor:pointer}
    .cand .s{flex:1;word-break:break-all}.cand .n{color:var(--sub);white-space:nowrap}
    .tag{display:inline-block;font-size:11px;padding:0 6px;border-radius:99px;background:var(--head);border:1px solid var(--line);margin-right:4px}
    .ctl{gap:6px;margin-top:6px}
    .ctl{flex-wrap:wrap}
    .nx{display:flex;align-items:center;gap:3px;font-size:11px;color:var(--sub);white-space:nowrap}
    .ctl .lb{flex:1;min-width:0;padding:4px 6px;border:1px solid var(--line);border-radius:6px;background:var(--bg);color:var(--fg);font-size:12px}
    .ctl select{padding:4px;border:1px solid var(--line);border-radius:6px;background:var(--bg);color:var(--fg);font-size:12px}
    code{font-size:11px;color:var(--sub)}
    .pv{margin-top:10px;padding:8px;border:1px dashed var(--line);border-radius:8px}
    .dot{display:inline-block;width:10px;height:10px;border-radius:2px;margin-right:4px}
  `;

  let host = null;
  let root = null;
  let suppressClick = false; // 열 드래그 직후 클릭(정렬) 방지

  function ensureUI() {
    if (host) return;
    host = document.createElement('div');
    host.id = HOST_ID;
    root = host.attachShadow({ mode: 'open' });
    root.innerHTML = '<style>' + CSS_TEXT + '</style><div id="app"></div>'
      + `<button id="fab" title="${KEYWORD} 시작 (누르면 시작 · 드래그하면 이동)">📚</button>`;
    document.documentElement.appendChild(host);
    setupFab();
  }

  /* ----- 이동 가능한 사각 시작 버튼 ----- */
  const BTN = 44;
  let btnPos = null;
  const clampBtn = (p) => ({ x: Math.max(0, Math.min(window.innerWidth - BTN, p.x)), y: Math.max(0, Math.min(window.innerHeight - BTN, p.y)) });
  function placeBtn() {
    const fab = root && root.querySelector('#fab');
    if (!fab) return;
    if (!btnPos) btnPos = store.get('btnPos', null) || { x: window.innerWidth - BTN - 16, y: window.innerHeight - BTN - 16 };
    btnPos = clampBtn(btnPos);
    fab.style.left = btnPos.x + 'px';
    fab.style.top = btnPos.y + 'px';
  }
  const HEX_RE = /^#[0-9a-fA-F]{6}$/;
  function applyFabStyle() {
    const fab = root && root.querySelector('#fab');
    if (!fab) return;
    const c = store.get('btnColor', '#4f46e5');
    const o = Number(store.get('btnOpacity', 100)) || 100;
    fab.style.setProperty('--fc', HEX_RE.test(c) ? c : '#4f46e5');
    fab.style.setProperty('--fo', String(Math.min(100, Math.max(10, o)) / 100)); // 마우스를 올리면 100%
  }

  function togglePanel() {
    if (state.open) {
      stopPick();
      if (state.view === 'pick') state.view = state.cfg ? 'list' : 'choose';
      state.open = false;
    } else state.open = true;
    render();
  }
  function setupFab() {
    const fab = root.querySelector('#fab');
    let drag = null;
    placeBtn();
    fab.onpointerdown = (e) => {
      drag = { sx: e.clientX, sy: e.clientY, ox: btnPos.x, oy: btnPos.y, moved: false };
      try { if (fab.setPointerCapture) fab.setPointerCapture(e.pointerId); } catch (err) { /* noop */ }
    };
    fab.onpointermove = (e) => {
      if (!drag) return;
      const dx = e.clientX - drag.sx;
      const dy = e.clientY - drag.sy;
      if (!drag.moved && Math.hypot(dx, dy) < 5) return; // 5px 미만은 클릭으로 취급
      drag.moved = true;
      btnPos = clampBtn({ x: drag.ox + dx, y: drag.oy + dy });
      fab.style.left = btnPos.x + 'px';
      fab.style.top = btnPos.y + 'px';
    };
    fab.onpointerup = () => {
      if (!drag) return;
      const moved = drag.moved;
      drag = null;
      if (moved) store.set('btnPos', btnPos);
      else togglePanel(); // 누르면 기능 표시 / 다시 누르면 숨기기
    };
    fab.onpointercancel = () => { drag = null; };
    fab.onclick = (e) => { if (e.detail === 0) togglePanel(); }; // 키보드(Enter/Space)
  }
  function teardown() {
    stopPick();
    clearPaint();
    if (host) host.remove();
    host = null; root = null;
  }

  /* ---------- 화면들 ---------- */
  function viewGuide() {
    return `
      <h3>👋 처음 오셨네요!</h3>
      <p>이 스크립트는 <b>${KEYWORD}</b> 페이지의 항목을 읽어 <b>목록</b>으로 정리해 줘요. (제목 · 총 화수 · 본 화수 · 이미지 · 링크 등)</p>
      <ol>
        <li><b>스캔 옵션</b>을 고르고 페이지를 스캔해요. (전부 켜는 “몽땅 스캔”도 가능)</li>
        <li>후보 중 가져올 항목을 <b>직접 체크</b>하고 열 이름/역할(제목·총·봄·기타1~5)을 정해요.</li>
        <li>같은 클래스를 가진 <b>모든 작품</b>에서 값을 가져와 표로 보여줘요.</li>
        <li>📦 <b>ZIP 내보내기</b>로 목록/설정/이력을 언제든 내려받을 수 있어요.</li>
      </ol>
      <p class="hint">💡 모바일과 데스크탑은 구조가 달라서 설정을 따로 저장해요.</p>
      <button class="btn primary" data-act="guideNext">🚀 시작하기</button>`;
  }

  function viewChoose() {
    return `
      <h3>⚙ 설정 방식을 선택하세요</h3>
      <p class="hint">현재 화면 유형: <b>${state.device === 'mobile' ? '📱 모바일' : '🖥 데스크탑'}</b> (이 유형 전용으로 저장돼요)</p>
      <button class="btn block" data-act="scanOpt">🔍 <b>스캔 옵션 고르고 스캔하기</b> (권장)<br><span class="hint">텍스트/이미지/링크/배경이미지 중 가져올 종류를 직접 선택해요.</span></button>
      <button class="btn block" data-act="scanAllNow">🧲 <b>몽땅 스캔 바로 시작</b><br><span class="hint">모든 종류 + 숨겨진 요소까지, 반복되는 모든 항목을 스캔해요.</span></button>
      <button class="btn block" data-act="startPick">🖱 <b>요소를 직접 클릭해서 지정하기</b><br><span class="hint">제목 → 총 화수 → 본 화수(+추가 항목)를 페이지에서 직접 클릭해요.</span></button>
      <button class="btn block" data-act="later">⏭ 나중에 하기</button>
      <button class="btn block" data-act="hideBtn">🙈 <b>시작 버튼 숨기기</b><br><span class="hint">화면의 📚 버튼을 숨겨요. 다시 보려면 Tampermonkey 메뉴 → “🙈 시작 버튼 숨기기/보이기”.</span></button>
      ${state.cfg ? '<button class="btn block" data-act="backToList">↩ 기존 목록으로 돌아가기</button>' : ''}`;
  }

  function viewScanOpt() {
    const o = state.scanOpts;
    const cb = (k, t) => `<label class="opt"><input type="checkbox" data-opt="${k}" ${o[k] ? 'checked' : ''}> ${t}</label>`;
    return `
      <h3>🔍 스캔 옵션</h3>
      <p class="hint">스캔할 내용을 직접 고르세요. 전부 켜면 페이지의 반복 항목을 몽땅 가져와요.</p>
      ${cb('text', '🔤 텍스트 (제목 · N화 · 장르 · 숫자 등)')}
      ${cb('img', '🖼 이미지 주소 (썸네일 등)')}
      ${cb('link', '🔗 링크 주소')}
      ${cb('bg', '🎨 배경 이미지 주소')}
      ${cb('hidden', '👻 숨겨진 요소도 포함')}
      <label class="opt">🔁 최소 반복 개수 <input class="num2" type="number" min="1" max="50" data-opt="min" value="${o.min}"></label>
      <button class="btn block" data-act="allOn">🧲 몽땅 스캔 옵션으로 설정 (전부 켜기)</button>
      <div class="bar"><button class="btn" data-act="reconfig">↩ 뒤로</button><span class="sp"></span><button class="btn primary" data-act="scan">🔍 스캔 시작</button></div>`;
  }

  function roleOpts(cur) {
    return Object.keys(ROLES).map((r) => `<option value="${r}" ${r === cur ? 'selected' : ''}>${ROLES[r]}</option>`).join('');
  }

  function viewSelect() {
    const gs = state.groups;
    if (!gs.length) {
      return `<h3>😢 후보를 찾지 못했어요</h3>
        <p class="hint">목록이 모두 로드된 뒤 다시 스캔하거나, 스캔 옵션(최소 반복 개수 낮추기, 숨겨진 요소 포함 등)을 바꿔 보세요.</p>
        <div class="bar"><button class="btn primary" data-act="scanOpt">⚙ 스캔 옵션</button></div>`;
    }
    const rows = gs.map((g, i) => {
      const s = state.sel[i];
      const k = KINDS[g.type];
      return `<div class="cand" data-idx="${i}">
        <label class="cl"><input type="checkbox" data-pick="${i}" ${s ? 'checked' : ''}>
          <span class="s"><span class="tag">${k.icon} ${k.name}</span>${g.samples.map((x) => '<span class="smp">“' + esc(short(x, 160)) + '”</span>').join('')}<br><code>${esc(g.label)}</code></span>
          <span class="n">${g.count}개${g.distinct <= CATEGORY_MAX ? `<br>${g.distinct}종` : ''}</span></label>
        <div class="ctl" style="display:${s ? 'flex' : 'none'}">
          <input class="lb" data-lb="${i}" value="${esc(s ? s.label : defaultLabel(g, i))}" placeholder="열 이름">
          <select data-role="${i}">${roleOpts(s ? s.role : 'extra')}</select>
          <label class="nx" title="선택한 칸 뒤에 이어지는 칸의 내용도 함께 가져와요"><input type="checkbox" data-next="${i}" ${s && s.next ? 'checked' : ''}> 다음 칸 포함</label>
        </div></div>`;
    }).join('');
    return `
      <h3>🧭 가져올 항목을 선택하세요</h3>
      <p class="hint">체크한 항목이 열이 돼요. 열 이름과 역할을 정하세요. <b>“제목” 역할은 1개 필수</b>, 총/봄은 선택, 기타1~5는 자유롭게 쓸 수 있어요. 후보에 마우스를 올리면 페이지에 색 테두리로 표시돼요.</p>
      <div class="bar"><button class="btn" data-act="selectAll">☑ 전체 선택(몽땅)</button><button class="btn" data-act="clearAll">☐ 전체 해제</button>
        <span class="sp"></span><span class="hint">후보 ${gs.length}개</span></div>
      ${rows}
      <div class="pv" id="pv"></div>
      <div class="bar" style="margin-top:10px"><button class="btn" data-act="scanOpt">⚙ 스캔 옵션</button><button class="btn" data-act="exportZip">📦 스캔 ZIP</button>
        <span class="sp"></span><button class="btn primary" data-act="save">💾 저장하고 목록 보기</button></div>`;
  }

  function viewList() {
    const cfg = state.cfg;
    if (!state.rows.length) {
      return `<div class="bar"><span class="sp"></span><button class="btn" data-act="refresh">🔄 새로고침</button><button class="btn" data-act="reconfig">⚙ 재설정</button></div>
        <p class="hint">😢 읽어온 항목이 없어요. 목록이 로드된 뒤 🔄 새로고침 하거나 ⚙ 재설정을 눌러 주세요.</p>`;
    }
    const ar = (k) => (state.sort.key === k ? (state.sort.dir > 0 ? ' ▲' : ' ▼') : '');
    const fit0 = fitWidths(cfg.fields);
    const dnd = 'title="클릭: 정렬 · 끌어서 다른 열 가운데에 놓으면 서로 교환, 가장자리에 놓으면 그 앞/뒤로 이동"';
    const ths = '<th class="num no">#</th>' + orderedCols(cfg).map((c) => (c.field
      ? `<th data-sort="${c.key}" data-col="${c.key}" ${dnd} class="${colCls(c.field)}"${fitAttr(fit0, c.field)}>${stackWrap(fit0, c.field, esc(c.field.label) + ar(c.key))}</th>`
      : `<th data-sort="remain" data-col="remain" ${dnd} class="num">남음${ar('remain')}</th>`)).join('');
    return `
      <div class="bar"><span id="cnt">${countHtml()}</span><span class="sp"></span>
        <button class="btn" data-act="refresh" title="새로고침">🔄</button>
        <select data-lines title="총 열을 세로 몇 줄로 쌓을지">${[1, 2, 3, 4, 5, 6, 7, 8].map((n) => `<option value="${n}" ${n === state.totalLines ? 'selected' : ''}>총 ${n}줄</option>`).join('')}</select>
        <span class="fs" title="리스트 글자 크기 (5~50)">Aa
          <button class="btn sm" data-act="fontDown" title="작게">−</button>
          <input class="num2" type="number" min="5" max="50" step="1" data-font value="${state.listFont}">
          <button class="btn sm" data-act="fontUp" title="크게">+</button></span>
        <button class="btn" data-act="settings" title="설정 (백업·복원·CSV)">⚙ 설정</button></div>
      <input class="q" id="q" placeholder="🔎 검색" value="${esc(state.q)}">
      <div class="tw" style="--lf:${state.listFont}px"><table><thead><tr>${ths}</tr></thead><tbody id="tb">${tbodyHtml()}</tbody></table></div>`;
  }

  function colOrderHtml() {
    const cols = orderedCols(state.cfg);
    return `<h4>↔ 열 순서</h4>
      <p class="hint">머리글을 끌어서 다른 머리글 <b>가운데</b>에 놓으면 서로 자리를 바꾸고, <b>가장자리</b>에 놓으면 그 앞/뒤로 이동해요. 아래에서는 ▲▼로 한 칸씩 옮기거나, ⇄를 두 번 눌러(처음 열 → 바꿀 열) 서로 교환해요.</p>`
      + cols.map((c, i) => `<div class="cr${state.swapSel === c.key ? ' sel' : ''}"><span>${i + 1}. ${esc(colName(c))}</span><span class="sp"></span>
        <button class="btn sm" data-sw="${esc(c.key)}" title="서로 교환">${state.swapSel === c.key ? '✓ 선택됨' : '⇄'}</button>
        <button class="btn sm" data-mv="${esc(c.key)}|-1" ${i === 0 ? 'disabled' : ''}>▲</button>
        <button class="btn sm" data-mv="${esc(c.key)}|1" ${i === cols.length - 1 ? 'disabled' : ''}>▼</button></div>`).join('')
      + '<button class="btn" data-act="resetOrder" style="margin-top:6px">↺ 열 순서 초기화</button>';
  }

  function viewSettings() {
    const always = store.get('btnAlways', true);
    const dis = state.cfg ? '' : 'disabled';
    return `
      <h3>⚙ 설정</h3>
      <h4>🗄 백업</h4>
      <button class="btn block" data-act="csvSave" ${dis}>📄 <b>리스트 CSV 저장</b><br><span class="hint">현재 목록(검색·정렬 결과 기준)을 CSV 파일로 저장해요.</span></button>
      <button class="btn block" data-act="copy" ${dis}>📋 <b>리스트 CSV 복사</b><br><span class="hint">클립보드로 복사해요. 엑셀·시트에 바로 붙여넣을 수 있어요.</span></button>
      <button class="btn block" data-act="backup">💾 <b>백업</b><br><span class="hint">설정·이력·목록을 ZIP(backup.json 포함)으로 저장해요.</span></button>
      <button class="btn block" data-act="restore">♻ <b>복원</b><br><span class="hint">백업 ZIP 또는 backup.json을 선택하면 설정을 되돌려요.</span></button>
      <h4>🔘 시작 버튼</h4>
      <label class="opt"><input type="checkbox" data-btn="always" ${always ? 'checked' : ''}> 모든 페이지에 시작 버튼 표시 (끄면 “웹툰 목록 관리” 페이지에서만 표시)</label>
      <label class="opt"><input type="checkbox" data-btn="hidden" ${store.get('btnHidden', false) ? 'checked' : ''}> 시작 버튼 숨기기 (메뉴에서 다시 표시)</label>
      <div class="opt">🎨 색상 <input type="color" data-fab="color" value="${esc(store.get('btnColor', '#4f46e5'))}">
        ${['#4f46e5', '#16a34a', '#dc2626', '#ea580c', '#0891b2', '#374151'].map((c) => `<button class="sw" data-fabc="${c}" style="background:${c}" title="${c}"></button>`).join('')}</div>
      <div class="opt">👻 투명도 <input type="range" min="10" max="100" step="5" data-fab="opacity" value="${Number(store.get('btnOpacity', 100)) || 100}"> <span id="fabPct">${Number(store.get('btnOpacity', 100)) || 100}%</span></div>
      <p class="hint">투명하게 해도 마우스를 올리면 선명해져요.</p>
      <button class="btn" data-act="fabReset">↺ 색상·투명도 초기화</button>
      <button class="btn" data-act="resetBtn">↺ 버튼 위치 초기화</button>
      ${state.cfg ? colOrderHtml() : ''}
      <h4>🧭 목록 설정</h4>
      <button class="btn block" data-act="reconfig">🔁 항목 다시 설정 (스캔 / 직접 클릭)</button>
      <button class="btn block" data-act="guideAgain">📖 가이드 다시 보기</button>
      <div class="bar" style="margin-top:10px"><button class="btn" data-act="backToList">↩ ${state.cfg ? '목록으로' : '뒤로'}</button></div>`;
  }

  function viewPick() {
    const p = state.pick;
    const role = PICK_STEPS[p.step];
    const done = PICK_STEPS.filter((r) => p.groups[r]).map((r) =>
      `<div class="hint"><span class="dot" style="background:${ROLE_COLORS[r]}"></span>${PICK_LABELS[r]}: “${esc(short(p.groups[r].samples[0] || ''))}” 외 ${p.groups[r].count}개 일치</div>`).join('')
      + p.extras.map((g, i) =>
        `<div class="hint"><span class="dot" style="background:${ROLE_COLORS.extra}"></span>추가 ${i + 1} (${KINDS[g.type].icon} ${KINDS[g.type].name}): “${esc(short(g.samples[0] || ''))}” 외 ${g.count}개</div>`).join('');
    const ask = role
      ? `👉 페이지에서 <b>${PICK_LABELS[role]}</b> 하나를 클릭하세요. (${p.step + 1}/3)`
      : `➕ 더 가져올 항목(장르·썸네일·링크 등)을 클릭하세요. (선택 ${p.extras.length}/${MAX_EXTRAS}) 끝났으면 <b>✅ 완료</b>를 누르세요.`;
    return `
      <h3>🖱 직접 클릭해서 지정</h3>
      ${p.error ? `<p class="err">⚠ ${esc(p.error)}</p>` : ''}
      <p>${ask}</p>${done}
      <div class="bar" style="margin-top:10px">
        ${role === 'watched' ? '<button class="btn" data-act="skipWatched">⏭ 본 화수 사용 안 함</button>' : ''}
        <span class="sp"></span><button class="btn" data-act="cancelPick">✖ 취소</button>
        ${role ? '' : '<button class="btn primary" data-act="finishPick">✅ 완료</button>'}</div>`;
  }

  const clampW = (v) => Math.max(300, Math.min(window.innerWidth - 16, v));
  const clampH = (v) => Math.max(220, Math.min(window.innerHeight - 16, v));
  function sizeStyle(device) {
    const z = state.size;
    if (!z) return '';
    let st = '';
    if (z.w && device !== 'mobile') st += `width:${clampW(z.w)}px;`;
    if (z.h) st += `height:${clampH(z.h)}px;max-height:none;`;
    return st ? ` style="${st}"` : '';
  }

  function bindResize() {
    root.querySelectorAll('.rz').forEach((h) => {
      h.ondblclick = () => { state.size = null; store.del('panelSize'); render(); };
      h.onpointerdown = (e) => {
        const panel = root.querySelector('.panel');
        if (!panel) return;
        e.preventDefault();
        try { if (h.setPointerCapture) h.setPointerCapture(e.pointerId); } catch (err) { /* noop */ }
        const r = panel.getBoundingClientRect();
        const sx = e.clientX;
        const sy = e.clientY;
        const mode = h.dataset.rz;
        const mobile = detectDevice() === 'mobile';
        const size = Object.assign({ w: Math.round(r.width), h: Math.round(r.height) }, state.size || {});
        const move = (ev) => {
          if (mode.includes('l') && !mobile) { size.w = Math.round(clampW(r.width + (sx - ev.clientX))); panel.style.width = size.w + 'px'; }
          if (mode.includes('t')) { size.h = Math.round(clampH(r.height + (sy - ev.clientY))); panel.style.height = size.h + 'px'; panel.style.maxHeight = 'none'; }
          state.size = size;
        };
        const up = () => {
          h.removeEventListener('pointermove', move);
          h.removeEventListener('pointerup', up);
          h.removeEventListener('pointercancel', up);
          if (state.size) store.set('panelSize', state.size);
        };
        h.addEventListener('pointermove', move);
        h.addEventListener('pointerup', up);
        h.addEventListener('pointercancel', up);
      };
    });
  }

  function render() {
    ensureUI();
    const app = root.querySelector('#app');
    const device = detectDevice();
    app.className = device;
    const prevBody = root.querySelector('.body');
    const prevScroll = prevBody ? prevBody.scrollTop : 0;
    const same = app.dataset.view === state.view && app.dataset.open === String(state.open);
    app.dataset.view = state.view;
    app.dataset.open = String(state.open);
    const fabEl = root.querySelector('#fab');
    applyFabStyle();
    if (fabEl) { fabEl.style.display = store.get('btnHidden', false) ? 'none' : 'block'; fabEl.classList.toggle('on', state.open); fabEl.title = state.open ? `${KEYWORD} 숨기기 (누르면 숨김)` : `${KEYWORD} 시작 (누르면 표시 · 드래그하면 이동)`; }
    placeBtn();

    if (!state.open) {
      app.innerHTML = '';
    } else {
      const views = { guide: viewGuide, choose: viewChoose, scanopt: viewScanOpt, select: viewSelect, list: viewList, pick: viewPick, settings: viewSettings };
      app.innerHTML = `
        <div class="panel"${sizeStyle(device)}>
          <div class="rz rz-l" data-rz="l" title="드래그: 가로 크기 조절 / 더블클릭: 크기 초기화"></div>
          <div class="rz rz-t" data-rz="t" title="드래그: 세로 크기 조절 / 더블클릭: 크기 초기화"></div>
          <div class="rz rz-tl" data-rz="tl" title="드래그: 가로·세로 크기 조절 / 더블클릭: 크기 초기화"></div>
          <div class="head"><b>📚 ${esc(state.pageTitle || KEYWORD)}</b>
            <span class="chip">${device === 'mobile' ? '📱 모바일' : '🖥 데스크탑'}</span>
            <button class="x" data-act="close" title="닫기">✕</button></div>
          <div class="info">👤 제작자 <b>Apious</b> · 💬 문의 <a href="https://apious.tistory.com" target="_blank" rel="noopener noreferrer">Apious.tistory.com</a> · v${VERSION}</div>
          <div class="body">${views[state.view]()}</div>
        </div>`;
      const body = root.querySelector('.body');
      if (body && same) body.scrollTop = prevScroll;
    }
    bind();
    if (state.open && state.view === 'select') { paint(selectedLayers()); updatePreview(); }
    else if (state.open && state.view === 'pick') paint(pickLayers());
    else clearPaint();
  }

  function bind() {
    bindResize();
    root.querySelectorAll('[data-act]').forEach((b) => { b.onclick = () => actions[b.dataset.act] && actions[b.dataset.act](); });

    // 스캔 옵션
    root.querySelectorAll('[data-opt]').forEach((i) => {
      i.onchange = () => {
        const k = i.dataset.opt;
        state.scanOpts[k] = k === 'min' ? Math.max(1, Math.min(50, Number(i.value) || 3)) : i.checked;
        store.set('scanOpts', state.scanOpts);
      };
    });

    // 후보 선택
    root.querySelectorAll('input[data-pick]').forEach((cb) => {
      cb.onchange = () => {
        const i = cb.dataset.pick;
        if (cb.checked) {
          const lb = root.querySelector(`input[data-lb="${i}"]`).value;
          const role = root.querySelector(`select[data-role="${i}"]`).value;
          state.sel[i] = { label: lb || defaultLabel(state.groups[i], Number(i)), role, next: root.querySelector(`input[data-next="${i}"]`).checked };
        } else delete state.sel[i];
        root.querySelector(`.cand[data-idx="${i}"] .ctl`).style.display = cb.checked ? 'flex' : 'none';
        paint(selectedLayers());
        updatePreview();
      };
    });
    root.querySelectorAll('input[data-lb]').forEach((inp) => {
      inp.oninput = () => { const s = state.sel[inp.dataset.lb]; if (s) { s.label = inp.value; updatePreview(); } };
    });
    root.querySelectorAll('input[data-next]').forEach((nb) => {
      nb.onchange = () => { const s = state.sel[nb.dataset.next]; if (s) { s.next = nb.checked; paint(selectedLayers()); updatePreview(); } };
    });
    root.querySelectorAll('select[data-role]').forEach((sel) => {
      sel.onchange = () => {
        const i = sel.dataset.role;
        const s = state.sel[i];
        if (!s) return;
        s.role = sel.value;
        if (s.role === 'total') { // 총 화수는 다음 칸(N화)까지 함께 가져오는 것을 기본으로
          s.next = true;
          const nb = root.querySelector(`input[data-next="${i}"]`);
          if (nb) nb.checked = true;
        }
        if (UNIQUE_ROLES.includes(s.role)) { // 제목/총/봄 역할은 하나만
          Object.keys(state.sel).forEach((j) => {
            if (j !== i && state.sel[j].role === s.role) {
              state.sel[j].role = 'extra';
              const o = root.querySelector(`select[data-role="${j}"]`);
              if (o) o.value = 'extra';
            }
          });
        }
        paint(selectedLayers());
        updatePreview();
      };
    });
    root.querySelectorAll('.cand').forEach((l) => {
      l.onmouseenter = () => {
        const g = state.groups[Number(l.dataset.idx)];
        const s = state.sel[l.dataset.idx];
        if (g) paint(selectedLayers().concat([{ els: g.els, color: ROLE_COLORS[s ? s.role : 'extra'] }]));
      };
      l.onmouseleave = () => paint(selectedLayers());
    });

    // 열 이동: ▲▼ (설정 화면)
    root.querySelectorAll('[data-mv]').forEach((b) => {
      b.onclick = () => { const [k, d] = b.dataset.mv.split('|'); stepCol(k, Number(d)); };
    });
    // 열 교환: ⇄ 두 번 (설정 화면)
    root.querySelectorAll('[data-sw]').forEach((b) => {
      b.onclick = () => {
        const k = b.dataset.sw;
        if (!state.swapSel) { state.swapSel = k; render(); return; }
        if (state.swapSel === k) { state.swapSel = null; render(); return; }
        swapCols(state.swapSel, k);
      };
    });
    // 열 이동: 머리글을 포인터로 끌어서 이동 (마우스·터치 공통)
    // 놓는 위치: 왼쪽 25% = 앞에 끼우기, 오른쪽 25% = 뒤에 끼우기, 가운데 = 서로 자리 바꾸기
    root.querySelectorAll('th[data-col]').forEach((th) => {
      th.onpointerdown = (e) => {
        if (e.button) return; // 주 버튼(왼쪽 클릭/터치)만
        const sx = e.clientX;
        const sy = e.clientY;
        const key = th.dataset.col;
        let dragging = false;
        let tgt = null;
        let zone = 'swap';
        let ghost = null;
        const clearMarks = () => root.querySelectorAll('th[data-col]').forEach((x) => x.classList.remove('drop-l', 'drop-r', 'drop-s', 'dragging'));
        const thAt = (x, y) => {
          const el = root.elementFromPoint ? root.elementFromPoint(x, y) : null;
          const t = el && el.closest ? el.closest('th[data-col]') : null;
          return t && t !== th ? t : null;
        };
        const zoneOf = (t, x) => {
          const r = t.getBoundingClientRect();
          const ratio = r.width ? (x - r.left) / r.width : 0.5;
          return ratio < 0.25 ? 'before' : ratio > 0.75 ? 'after' : 'swap';
        };
        const onMove = (ev) => {
          if (!dragging) {
            if (Math.hypot(ev.clientX - sx, ev.clientY - sy) < 6) return; // 6px 미만은 클릭(정렬)으로 취급
            dragging = true;
            ghost = document.createElement('div');
            ghost.id = 'ghost';
            ghost.textContent = '↔ ' + (th.textContent.replace(/[▲▼]/g, '').trim() || '열');
            root.appendChild(ghost);
          }
          if (ev.cancelable) ev.preventDefault();
          ghost.style.left = ev.clientX + 12 + 'px';
          ghost.style.top = ev.clientY + 12 + 'px';
          clearMarks();
          th.classList.add('dragging');
          tgt = thAt(ev.clientX, ev.clientY);
          if (tgt) {
            zone = zoneOf(tgt, ev.clientX);
            tgt.classList.add(zone === 'before' ? 'drop-l' : zone === 'after' ? 'drop-r' : 'drop-s');
          }
        };
        const onUp = () => {
          document.removeEventListener('pointermove', onMove);
          document.removeEventListener('pointerup', onUp);
          document.removeEventListener('pointercancel', onUp);
          if (ghost) ghost.remove();
          clearMarks();
          if (!dragging) return;
          suppressClick = true;
          setTimeout(() => { suppressClick = false; }, 60);
          if (!tgt) return;
          const to = tgt.dataset.col;
          if (zone === 'swap') swapCols(key, to);
          else moveCol(key, to, zone === 'after');
        };
        document.addEventListener('pointermove', onMove, { passive: false });
        document.addEventListener('pointerup', onUp);
        document.addEventListener('pointercancel', onUp);
      };
    });

    // 설정: 시작 버튼 색상 / 투명도
    root.querySelectorAll('input[data-fab]').forEach((i) => {
      i.oninput = () => {
        if (i.dataset.fab === 'color') store.set('btnColor', i.value);
        else { store.set('btnOpacity', Number(i.value)); const sp = root.querySelector('#fabPct'); if (sp) sp.textContent = i.value + '%'; }
        applyFabStyle();
      };
    });
    root.querySelectorAll('[data-fabc]').forEach((b) => {
      b.onclick = () => {
        store.set('btnColor', b.dataset.fabc);
        const ci = root.querySelector('input[data-fab="color"]');
        if (ci) ci.value = b.dataset.fabc;
        applyFabStyle();
      };
    });

    // 목록: 글자 크기 (5~50)
    const setFont = (v) => {
      state.listFont = Math.min(50, Math.max(5, Math.round(Number(v)) || 13));
      store.set('listFont', state.listFont);
      render();
    };
    root.querySelectorAll('input[data-font]').forEach((i) => { i.onchange = () => setFont(i.value); });

    // 설정: 시작 버튼 항상 표시
    root.querySelectorAll('input[data-btn]').forEach((i) => {
      i.onchange = () => {
        if (i.dataset.btn === 'hidden') { store.set('btnHidden', i.checked); render(); return; }
        store.set('btnAlways', i.checked);
        if (!i.checked && !findPageTitle()) { state.open = false; render(); }
        tick();
      };
    });

    // 목록: 총 열 줄 수
    root.querySelectorAll('select[data-lines]').forEach((sel) => {
      sel.onchange = () => { state.totalLines = Number(sel.value) || 3; store.set('totalLines', state.totalLines); render(); };
    });

    // 목록: 정렬 / 검색
    root.querySelectorAll('th[data-sort]').forEach((th) => {
      th.onclick = () => {
        if (suppressClick) return; // 열을 끌어 놓은 직후의 클릭은 정렬로 처리하지 않음
        const k = th.dataset.sort;
        state.sort = state.sort.key === k ? { key: k, dir: -state.sort.dir } : { key: k, dir: 1 };
        render();
      };
    });
    const qi = root.querySelector('#q');
    if (qi) {
      qi.oninput = () => {
        state.q = qi.value;
        root.querySelector('#tb').innerHTML = tbodyHtml();
        root.querySelector('#cnt').innerHTML = countHtml();
      };
    }
  }

  function updatePreview() {
    const pv = root && root.querySelector('#pv');
    if (!pv) return;
    if (!Object.keys(state.sel).length) { pv.innerHTML = '<span class="hint">👀 항목을 체크하면 미리보기가 나와요.</span>'; return; }
    const r = makeConfigFromSel();
    if (r.error) { pv.innerHTML = `<span class="err">⚠ ${esc(r.error)}</span>`; return; }
    const rows = extract(r.cfg);
    pv.innerHTML = `<b>👀 미리보기 (${rows.length}개 인식)</b>` + rows.slice(0, 3).map((row) =>
      `<div class="pvrow">${r.cfg.fields.map((f) => `<div><b>${esc(f.label)}</b>: ${esc(short(String(row.v[f.id] == null ? '-' : row.v[f.id]), 160))}</div>`).join('')}</div>`).join('');
  }

  /* ---------- 동작 ---------- */
  const actions = {
    open() { state.open = true; render(); },
    close() { stopPick(); state.open = false; render(); },
    later() { state.open = false; render(); },
    hideBtn() {
      if (!window.confirm('시작 버튼을 숨길까요?\n다시 표시하려면 Tampermonkey 메뉴 → “🙈 시작 버튼 숨기기/보이기”를 누르세요.')) return;
      store.set('btnHidden', true);
      stopPick();
      state.open = false;
      render();
    },
    guideNext() { store.set('guideDone', true); state.view = 'choose'; render(); },
    reconfig() { stopPick(); state.view = 'choose'; render(); },
    backToList() { state.swapSel = null; state.view = state.cfg ? 'list' : 'choose'; render(); },
    settings() { state.view = 'settings'; render(); },
    fabReset() { store.del('btnColor'); store.del('btnOpacity'); render(); },
    resetBtn() { store.del('btnPos'); btnPos = null; placeBtn(); },
    guideAgain() { store.del('guideDone'); state.view = 'guide'; render(); },
    csvSave() {
      if (!state.cfg) return;
      download(new Blob(['\uFEFF' + csvOf(visibleRows(), state.cfg)], { type: 'text/csv;charset=utf-8' }), `webtoon-list_${location.hostname}_${state.device}_${stamp()}.csv`);
    },
    backup() { exportZip(); },
    restore() { pickFile('.zip,.json,application/zip,application/json', restoreFromFile); },
    refresh() { refreshList(true); },
    resetOrder() { if (state.cfg) { delete state.cfg.order; saveOrder(undefined); } },
    fontUp() { state.listFont = Math.min(50, state.listFont + 1); store.set('listFont', state.listFont); render(); },
    fontDown() { state.listFont = Math.max(5, state.listFont - 1); store.set('listFont', state.listFont); render(); },
    scanOpt() { state.view = 'scanopt'; render(); },
    allOn() { Object.assign(state.scanOpts, { text: true, img: true, link: true, bg: true, hidden: true, min: 2 }); store.set('scanOpts', state.scanOpts); render(); },
    scanAllNow() { actions.allOn(); actions.scan(); },
    scan() {
      const o = state.scanOpts;
      if (!(o.text || o.img || o.link || o.bg)) { alert('스캔할 종류를 하나 이상 선택해 주세요.'); return; }
      state.groups = scanAll(o);
      state.sel = {};
      state.view = 'select';
      render();
    },
    selectAll() {
      state.groups.forEach((g, i) => { if (!state.sel[i]) state.sel[i] = { label: defaultLabel(g, i), role: 'extra', next: false }; });
      render();
    },
    clearAll() { state.sel = {}; render(); },
    save() {
      const pv = root.querySelector('#pv');
      const r = makeConfigFromSel();
      if (r.error) { pv.innerHTML = `<span class="err">⚠ ${esc(r.error)}</span>`; return; }
      applyConfig(r.cfg, '설정 저장(스캔 선택)');
      render();
    },
    copy() {
      const csv = csvOf(visibleRows(), state.cfg);
      const done = () => {
        const b = root && root.querySelector('[data-act=copy]');
        if (b) { const orig = b.innerHTML; b.textContent = '✅ 복사됨'; setTimeout(() => { if (b.isConnected) b.innerHTML = orig; }, 1200); }
      };
      (navigator.clipboard ? navigator.clipboard.writeText(csv) : Promise.reject(new Error('no clipboard'))).then(done).catch(() => {
        const ta = document.createElement('textarea');
        ta.value = csv; document.body.appendChild(ta); ta.select();
        try { document.execCommand('copy'); done(); } catch (e) { /* noop */ }
        ta.remove();
      });
    },
    exportZip() { exportZip(); },
    startPick() { startPick(); },
    cancelPick() { stopPick(); state.view = 'choose'; render(); },
    skipWatched() { state.pick.groups.watched = null; state.pick.step = 3; state.pick.error = null; render(); },
    finishPick() { finishPick(); },
  };

  /* ===================== 직접 클릭 지정 ===================== */
  const pickLayers = () => {
    const p = state.pick;
    if (!p) return [];
    return PICK_STEPS.filter((r) => p.groups[r]).map((r) => ({ els: p.groups[r].els, color: ROLE_COLORS[r] }))
      .concat(p.extras.map((g) => ({ els: g.els, color: ROLE_COLORS.extra })));
  };

  function startPick() {
    stopPick();
    state.pick = { step: 0, groups: {}, extras: [], error: null };
    state.view = 'pick';
    document.addEventListener('click', pickHandler, true);
    render();
  }
  function stopPick() { document.removeEventListener('click', pickHandler, true); }

  function resolveClick(target, textOnly) {
    const firstText = (el) => (valOf(el, 'text') != null ? el : Array.from(el.querySelectorAll('*')).find((x) => valOf(x, 'text') != null && isVisible(x)));
    if (textOnly) { const t = firstText(target); return t ? { el: t, kind: 'text' } : null; }
    if (valOf(target, 'text') != null) return { el: target, kind: 'text' };
    if (valOf(target, 'img') != null) return { el: target, kind: 'img' };
    const img = target.querySelector('img');
    if (img && valOf(img, 'img') != null) return { el: img, kind: 'img' };
    if (valOf(target, 'bg') != null) return { el: target, kind: 'bg' };
    const a = target.closest('a');
    if (a && valOf(a, 'link') != null) return { el: a, kind: 'link' };
    const t = firstText(target);
    return t ? { el: t, kind: 'text' } : null;
  }

  function pickHandler(e) {
    if (host && e.composedPath().includes(host)) return; // 우리 패널 클릭은 통과
    e.preventDefault(); e.stopPropagation(); e.stopImmediatePropagation();
    const p = state.pick;
    const role = PICK_STEPS[p.step];
    if (!role && p.extras.length >= MAX_EXTRAS) { p.error = `추가 항목은 최대 ${MAX_EXTRAS}개예요.`; render(); return; }
    const hit = resolveClick(e.target, !!role);
    if (!hit) { p.error = '읽을 수 있는 요소(글자/이미지/링크)를 클릭해 주세요.'; render(); return; }
    const g = groupFromEl(hit.el, hit.kind);
    if (g.count < 2) { p.error = '같은 모양의 항목이 1개뿐이에요. 다른 요소를 클릭해 주세요.'; render(); return; }
    p.error = null;
    if (role) { p.groups[role] = g; p.step++; } else p.extras.push(g);
    render();
  }

  function finishPick() {
    const p = state.pick;
    const g = p.groups;
    if (g.watched && g.watched.sig === g.total.sig && g.watched.kind === g.total.kind) {
      state.pick = { step: 0, groups: {}, extras: [], error: '총 화수와 본 화수에 같은 항목을 골랐어요. 처음부터 다시 지정해 주세요.' };
      render(); return;
    }
    const list = PICK_STEPS.filter((r) => g[r]).map((r) => ({ group: g[r], label: PICK_LABELS[r], role: r, next: r === 'total' }))
      .concat(p.extras.map((x, i) => ({ group: x, label: `추가 ${i + 1}`, role: 'extra' })));
    const r = buildConfig(list);
    if (r.error) { state.pick = { step: 0, groups: {}, extras: [], error: r.error }; render(); return; }
    stopPick();
    applyConfig(r.cfg, '설정 저장(직접 클릭)');
    render();
  }

  /* ===================== 감시 / 시작 ===================== */
  function tick() {
    const t = findPageTitle();
    const always = store.get('btnAlways', true); // 기본: 모든 페이지에 시작 버튼 표시 (설정에서 끌 수 있음)
    if ((t || always) && !state.active) {
      state.active = true; init(); state.open = false; render(); // 버튼만 표시, 누르면 시작
    } else if (!t && !always && state.active && !state.forced) {
      state.active = false; teardown();
    } else if (t) {
      state.pageTitle = t;
    }
  }

  let mt;
  new MutationObserver(() => {
    clearTimeout(mt);
    mt = setTimeout(() => { if (state.active && state.open && state.view === 'list') refreshList(false); }, 700);
  }).observe(document.body, { childList: true, subtree: true, characterData: true });

  let rt;
  window.addEventListener('resize', () => {
    clearTimeout(rt);
    rt = setTimeout(() => {
      if (!state.active) return;
      placeBtn();
      if (detectDevice() !== state.device) { init(); render(); } else if (state.size && state.open) render();
    }, 300);
  });

  if (typeof GM_registerMenuCommand === 'function') {
    GM_registerMenuCommand('📚 웹툰 목록 관리 열기', () => {
      state.forced = true;
      if (!state.active) { state.active = true; init(); }
      state.open = true; render();
    });
    GM_registerMenuCommand('💾 백업 저장 (ZIP)', () => { if (!state.active) { state.forced = true; state.active = true; init(); } exportZip(); });
    GM_registerMenuCommand('♻ 백업 복원', () => pickFile('.zip,.json,application/zip,application/json', restoreFromFile));
    GM_registerMenuCommand('🧹 현재 화면 설정 초기화', () => {
      store.del(cfgKey(detectDevice()));
      state.device = detectDevice();
      pushHistory('설정 초기화', null);
      if (state.active) { init(); render(); }
    });
    GM_registerMenuCommand('🔘 시작 버튼 모든 페이지 표시 (켜기/끄기)', () => {
      store.set('btnAlways', !store.get('btnAlways', true));
      tick();
    });
    GM_registerMenuCommand('🙈 시작 버튼 숨기기/보이기', () => {
      store.set('btnHidden', !store.get('btnHidden', false));
      tick();
      if (host) render();
    });
    GM_registerMenuCommand('↺ 시작 버튼 위치 초기화', () => {
      store.del('btnPos'); btnPos = null; placeBtn();
    });
    GM_registerMenuCommand('📖 가이드 다시 보기', () => {
      store.del('guideDone');
      if (state.active) { init(); state.open = true; render(); }
    });
  }

  setInterval(tick, 2000);
  tick();
})();
