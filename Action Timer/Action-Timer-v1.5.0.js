// ==UserScript==
// @name         Action Timer
// @name:ko      액션 타이머
// @version      1.5.0
// @description  지정된 시간, 액션 별 기능키/마우스 동작을 지정 위치에서 실행 (액션 1~5, 필요 시 추가 예정, 개별/전체 일괄 카운트 다운)
// @author       Apious
// @namespace    https://Apious.tistory.com
// @homepageURL  https://Apious.tistory.com
// @supportURL   https://Apious.tistory.com
// @grant        GM_getValue
// @grant        GM_registerMenuCommand
// @grant        GM_setClipboard
// @grant        GM_setValue
// @match        *://*/*
// @run-at       document-idle
// ==/UserScript==

(function () {
  'use strict';
  if (window.top !== window.self) return;

  const COUNT = 5;
  const VER = 4;
  const KEY = 'personalActionConfig_v2';
  const RUN_KEY = 'personalActionRun_v1';   // 새로고침/이동 뒤 카운트다운을 이어가기 위한 임시 상태
  const host = location.hostname.toLowerCase();
  const newAction = () => ({ on: false, min: 0, sec: 0, rep: 1, gapMin: 0, gapSec: 1, x: 0, y: 0, key: '', click: 'none', order: 'key-click', kcGap: 0.1 });
  const defFolded = () => [false, true, true, true, true]; // 액션2~5 기본 접힘
  const defaults = () => ({
    ver: VER,
    widgetX: Math.max(10, window.innerWidth - 80), widgetY: 100,
    color: '#4f7cff', opacity: 0.9,
    open: false, panelX: null, panelY: null, panelW: 340, panelH: null,
    settingsOpen: false, hiddenSites: [],
    folded: defFolded(),
    actions: Array.from({ length: COUNT }, newAction)
  });
  const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));

  function load() {
    let saved = {};
    try { saved = JSON.parse(GM_getValue(KEY, '{}')) || {}; } catch (e) {}
    const c = Object.assign(defaults(), saved);
    c.actions = Array.from({ length: COUNT }, (_, i) => {
      const s = (saved.actions && saved.actions[i]) || {};
      const a = Object.assign(newAction(), s);
      if (s.gap !== undefined && s.gapSec === undefined) a.gapSec = +s.gap || 0;
      delete a.gap;
      return a;
    });
    // 이전 버전에서 올라온 설정은 접힘 상태를 새 기본값(액션2~5 접힘)으로 한 번만 맞춤
    c.folded = (saved.ver || 0) < VER ? defFolded() : Array.from({ length: COUNT }, (_, i) => !!(saved.folded && saved.folded[i]));
    c.hiddenSites = Array.isArray(c.hiddenSites) ? c.hiddenSites.filter(h => typeof h === 'string' && h) : [];
    c.ver = VER;
    return c;
  }
  let cfg = load();
  const save = () => { try { GM_setValue(KEY, JSON.stringify(cfg)); } catch (e) {} };

  let timers = [], sched = [], tick = null;
  const marks = [];
  let status, clock, forceShow = false, lastFocus = null;

  // ---------- 동작 실행 ----------
  // 우리 패널/위젯이 좌표를 가리지 않도록 잠시 투명 처리한 뒤 실제 대상 요소를 찾음 (Shadow DOM / 동일 출처 iframe 포함)
  const activeEl = () => {
    let ae = document.activeElement;
    if (!ae || ae === document.body || root.contains(ae) || ae === widget) {
      return (lastFocus && document.contains(lastFocus)) ? lastFocus : document.body;
    }
    return ae;
  };

  function resolveTarget(a) {
    if (!(a.x || a.y)) return { el: activeEl(), x: 0, y: 0 };
    const prev = [root.style.pointerEvents, widget.style.pointerEvents];
    root.style.pointerEvents = 'none'; widget.style.pointerEvents = 'none';
    let x = a.x, y = a.y, el = document.elementFromPoint(x, y) || document.body;
    for (let n = 0; n < 6; n++) {
      if (el.shadowRoot) {
        const inner = el.shadowRoot.elementFromPoint(x, y);
        if (inner && inner !== el) { el = inner; continue; }
      }
      if (el.tagName === 'IFRAME') {
        try {
          const d = el.contentDocument;
          if (d) {
            const r = el.getBoundingClientRect(), lx = x - r.left, ly = y - r.top;
            const inner = d.elementFromPoint(lx, ly);
            if (inner) { el = inner; x = lx; y = ly; continue; }
          }
        } catch (e) {}
      }
      break;
    }
    root.style.pointerEvents = prev[0]; widget.style.pointerEvents = prev[1];
    return { el, x, y };
  }

  const describe = el => {
    if (!el) return '(없음)';
    let t = el.tagName || '?';
    if (el.id) t += '#' + el.id;
    else if (typeof el.className === 'string' && el.className.trim()) t += '.' + el.className.trim().split(/\s+/)[0];
    t = t.slice(0, 40);
    if (/^(BODY|HTML)$/.test(el.tagName)) t += ' ⚠본문(좌표 확인 필요)';
    return t;
  };

  const KEYNAMES = { enter: 'Enter', esc: 'Escape', escape: 'Escape', space: ' ', tab: 'Tab',
    up: 'ArrowUp', down: 'ArrowDown', left: 'ArrowLeft', right: 'ArrowRight', backspace: 'Backspace',
    delete: 'Delete', del: 'Delete', home: 'Home', end: 'End', pageup: 'PageUp', pagedown: 'PageDown', insert: 'Insert', plus: '+' };
  const PUNCT = { '-': 'Minus', '=': 'Equal', ',': 'Comma', '.': 'Period', '/': 'Slash', ';': 'Semicolon', "'": 'Quote', '[': 'BracketLeft', ']': 'BracketRight', '\\': 'Backslash', '`': 'Backquote' };
  const KEYCODES = { Enter: 13, Escape: 27, Tab: 9, ' ': 32, ArrowLeft: 37, ArrowUp: 38, ArrowRight: 39, ArrowDown: 40,
    Backspace: 8, Delete: 46, Home: 36, End: 35, PageUp: 33, PageDown: 34, Insert: 45 };

  function parseKey(str) {
    const t = str.trim();
    const parts = t === '+' ? ['+'] : t.split('+').map(x => x.trim()).filter(Boolean);
    const mod = { ctrlKey: false, shiftKey: false, altKey: false, metaKey: false };
    let k = parts.pop() || '';
    parts.forEach(m => {
      m = m.toLowerCase();
      if (m === 'ctrl' || m === 'control') mod.ctrlKey = true;
      else if (m === 'shift') mod.shiftKey = true;
      else if (m === 'alt') mod.altKey = true;
      else if (m === 'meta' || m === 'cmd' || m === 'win') mod.metaKey = true;
    });
    const lk = k.toLowerCase();
    let fn = 0;
    if (KEYNAMES[lk] !== undefined) k = KEYNAMES[lk];
    else if (/^f([1-9]|1[0-2])$/i.test(k)) { k = k.toUpperCase(); fn = 111 + parseInt(k.slice(1), 10); }
    else if (k.length === 1 && mod.shiftKey) k = k.toUpperCase();
    let code = '';
    if (k === ' ') code = 'Space';
    else if (fn || KEYCODES[k]) code = k;
    else if (/^[a-z]$/i.test(k)) code = 'Key' + k.toUpperCase();
    else if (/^\d$/.test(k)) code = 'Digit' + k;
    else if (PUNCT[k]) code = PUNCT[k];
    const keyCode = fn || KEYCODES[k] || (k.length === 1 ? k.toUpperCase().charCodeAt(0) : 0);
    return { key: k, code, keyCode, mod, plain: !(mod.ctrlKey || mod.altKey || mod.metaKey) };
  }

  // --- 편집 가능한 요소에 실제로 글자가 들어가도록 보정 ---
  const isEditable = el => !!el && (el.isContentEditable || el.tagName === 'TEXTAREA' ||
    (el.tagName === 'INPUT' && !/^(button|submit|checkbox|radio|file|image|reset|range|color)$/i.test(el.type)));

  function setNativeValue(el, v) {
    const proto = el.tagName === 'TEXTAREA' ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype;
    const d = Object.getOwnPropertyDescriptor(proto, 'value');
    if (d && d.set) d.set.call(el, v); else el.value = v;      // React 등 프레임워크가 감지하도록 네이티브 setter 사용
    el.dispatchEvent(new Event('input', { bubbles: true }));
    el.dispatchEvent(new Event('change', { bubbles: true }));
  }

  function editText(el, cmd, ch) {
    el.focus();
    let ok = false;
    try { ok = el.ownerDocument.execCommand(cmd === 'text' ? 'insertText' : cmd, false, ch); } catch (e) {}
    if (ok) return;
    if (el.isContentEditable) {
      if (cmd === 'text') { el.textContent += ch; el.dispatchEvent(new InputEvent('input', { bubbles: true, data: ch, inputType: 'insertText' })); }
      return;
    }
    const v = el.value || '';
    let s0 = el.selectionStart == null ? v.length : el.selectionStart, e0 = el.selectionEnd == null ? s0 : el.selectionEnd;
    let nv, pos;
    if (cmd === 'text') { nv = v.slice(0, s0) + ch + v.slice(e0); pos = s0 + ch.length; }
    else if (cmd === 'delete') { if (s0 === e0) s0 = Math.max(0, s0 - 1); nv = v.slice(0, s0) + v.slice(e0); pos = s0; }
    else { if (s0 === e0) e0 = Math.min(v.length, e0 + 1); nv = v.slice(0, s0) + v.slice(e0); pos = s0; }
    setNativeValue(el, nv);
    try { el.setSelectionRange(pos, pos); } catch (e) {}
  }

  function moveFocus(el, back) {
    const list = [...document.querySelectorAll('a[href],button,input,select,textarea,[tabindex]')]
      .filter(n => !n.disabled && n.tabIndex >= 0 && !root.contains(n) && n !== widget && n.offsetParent !== null);
    if (!list.length) return;
    const i = list.indexOf(el);
    const n = list[(i + (back ? -1 : 1) + list.length) % list.length];
    n.focus();
  }

  // keydown이 취소(preventDefault)되지 않았을 때 브라우저 기본 동작을 흉내냄
  function applyKeyDefault(el, p) {
    const ed = isEditable(el);
    if (p.plain && p.key.length === 1 && ed) editText(el, 'text', p.key);
    else if (p.plain && p.key === 'Backspace' && ed) editText(el, 'delete');
    else if (p.plain && p.key === 'Delete' && ed) editText(el, 'forwardDelete');
    else if (p.key === 'Enter') {
      if (ed && el.tagName === 'INPUT') { const f = el.form; if (f) { if (f.requestSubmit) f.requestSubmit(); else f.submit(); } }
      else if (ed && el.tagName === 'TEXTAREA') editText(el, 'text', '\n');
      else if (ed) { try { el.ownerDocument.execCommand('insertLineBreak'); } catch (e) {} }
      else if (/^(BUTTON|A|SUMMARY)$/.test(el.tagName) || el.getAttribute('role') === 'button') el.click();
    }
    else if (p.key === ' ' && !ed && (/^(BUTTON|SUMMARY)$/.test(el.tagName) || (el.tagName === 'INPUT' && /^(button|submit|checkbox|radio|reset)$/i.test(el.type)))) el.click();
    else if (p.key === 'Tab') moveFocus(el, p.mod.shiftKey);
    else { const b = browserAction(p, el); if (b) b.run(); }   // 브라우저 자체 기능(F5 등)은 같은 효과의 코드로 대신 실행
  }

  // ---------- 브라우저 기능키 대체 ----------
  // 유저스크립트는 "실제 키 입력"을 만들 수 없어 F5 같은 브라우저 전용 키가 동작하지 않으므로,
  // 같은 결과를 내는 JS/GM 기능을 직접 호출합니다. (지원하는 키만 아래에 정의)
  const getSel = el => {
    if (isEditable(el) && el.selectionStart != null && el.selectionEnd > el.selectionStart) return el.value.slice(el.selectionStart, el.selectionEnd);
    const d = (el && el.ownerDocument) || document;
    return String((d.getSelection && d.getSelection()) || '');
  };
  const copyText = t => {
    if (!t) return false;
    if (typeof GM_setClipboard === 'function') GM_setClipboard(t, 'text');
    else if (navigator.clipboard) navigator.clipboard.writeText(t).catch(() => {});
    return true;
  };
  const scrollerOf = el => {
    for (let n = el; n && n !== document.body && n !== document.documentElement; n = n.parentElement) {
      try { const cs = getComputedStyle(n); if (/(auto|scroll)/.test(cs.overflowY) && n.scrollHeight > n.clientHeight + 1) return n; } catch (e) {}
    }
    return null;
  };
  function doScroll(el, kind) {
    const sc = scrollerOf(el), h = sc ? sc.clientHeight : window.innerHeight;
    const dy = { down: 40, up: -40, pgdn: h * 0.875, pgup: -h * 0.875 }[kind] || 0;
    if (kind === 'home' || kind === 'end') {
      const top = kind === 'home' ? 0 : (sc ? sc.scrollHeight : document.documentElement.scrollHeight);
      if (sc) sc.scrollTo({ top }); else window.scrollTo(0, top);
    } else if (sc) sc.scrollBy(0, dy); else window.scrollBy(0, dy);
  }
  function persistRun(nav) {
    const acts = {};
    sched.forEach((st, i) => { if (st && st.done < st.rep) acts[i] = { times: st.times, done: st.done }; });
    try { GM_setValue(RUN_KEY, JSON.stringify(Object.keys(acts).length ? { origin: location.origin, savedAt: Date.now(), nav: !!nav, acts } : {})); } catch (e) {}
  }

  function browserAction(p, el) {
    const m = p.mod, k = p.key, ctrl = m.ctrlKey, alt = m.altKey, meta = m.metaKey;
    const lk = k.length === 1 ? k.toLowerCase() : k;
    const go = fn => () => { persistRun(true); fn(); };   // 페이지가 바뀌기 전에 카운트다운 상태를 저장
    if (k === 'F5' && !alt && !meta) return { name: '새로고침', nav: true, run: go(() => location.reload()) };
    if (ctrl && !alt && !meta && lk === 'r') return { name: '새로고침', nav: true, run: go(() => location.reload()) };
    if (alt && !ctrl && !meta && k === 'ArrowLeft') return { name: '뒤로', nav: true, run: go(() => history.back()) };
    if (alt && !ctrl && !meta && k === 'ArrowRight') return { name: '앞으로', nav: true, run: go(() => history.forward()) };
    if (!ctrl && !alt && !meta && !m.shiftKey && k === 'Escape') return { name: '로딩중지', run: () => window.stop() };
    if (!ctrl && !alt && !meta && k === 'F11') return { name: '전체화면', run: () => {
      try {
        if (document.fullscreenElement) document.exitFullscreen();
        else document.documentElement.requestFullscreen().catch(() => { if (status) status.textContent = '⚠ F11: 브라우저가 클릭 없이는 전체화면을 막습니다'; });
      } catch (e) {}
    } };
    if (ctrl && !alt && !meta && !m.shiftKey) {
      if (lk === 'a') return { name: '전체선택', run: () => {
        if (isEditable(el) && el.select) { el.focus(); el.select(); return; }
        const d = (el && el.ownerDocument) || document;
        const r = d.createRange(); r.selectNodeContents(d.body);
        if (d === document && widget.parentNode === d.body) r.setEndBefore(widget);   // 액션 타이머 UI는 선택·복사 대상에서 제외
        const s0 = d.getSelection(); s0.removeAllRanges(); s0.addRange(r);
      } };
      if (lk === 'c') return { name: '복사', run: () => copyText(getSel(el)) };
      if (lk === 'x') return { name: '잘라내기', run: () => {
        if (copyText(getSel(el)) && isEditable(el)) editText(el, 'delete');
      } };
      if (lk === 'p') return { name: '인쇄', run: () => window.print() };
      if (lk === 'w') return { name: '탭닫기', run: () => window.close() };
      if (k === 'Home') return { name: '맨위', run: () => doScroll(el, 'home') };
      if (k === 'End') return { name: '맨아래', run: () => doScroll(el, 'end') };
    }
    if (!ctrl && !alt && !meta && !isEditable(el)) {
      const map = { Home: ['맨위', 'home'], End: ['맨아래', 'end'], PageDown: ['스크롤↓', 'pgdn'], PageUp: ['스크롤↑', 'pgup'],
        ArrowDown: ['스크롤↓', 'down'], ArrowUp: ['스크롤↑', 'up'] };
      if (k === ' ') { const kind = m.shiftKey ? 'pgup' : 'pgdn'; return { name: m.shiftKey ? '스크롤↑' : '스크롤↓', run: () => doScroll(el, kind) }; }
      if (map[k]) return { name: map[k][0], run: () => doScroll(el, map[k][1]) };
    }
    return null;
  }
  const isBrowserLevel = p => /^F([1-9]|1[0-2])$/.test(p.key) || p.mod.ctrlKey || p.mod.altKey || p.mod.metaKey;

  const sleep = ms => new Promise(r => setTimeout(r, ms));
  const NAMED = new Set([...Object.keys(KEYNAMES), ...Object.keys(KEYCODES).map(k => k.toLowerCase())]);
  const MODKEYS = [['ctrlKey', 'Control', 'ControlLeft', 17], ['shiftKey', 'Shift', 'ShiftLeft', 16], ['altKey', 'Alt', 'AltLeft', 18], ['metaKey', 'Meta', 'MetaLeft', 91]];

  // "F5 Ctrl+A hello Enter" → [{label, steps:[...]}, ...]  (공백으로 구분, 이름이 아닌 긴 단어는 글자별로 입력)
  function parseSeq(str) {
    const items = [];
    String(str || '').trim().split(/\s+/).filter(Boolean).forEach(tok => {
      if (tok.length === 1 || tok.includes('+') || NAMED.has(tok.toLowerCase()) || /^f([1-9]|1[0-2])$/i.test(tok)) {
        items.push({ label: tok, steps: [parseKey(tok)] });
      } else {
        const steps = [...tok].map(ch => { const p = parseKey(ch); if (/[A-Z]/.test(ch)) p.mod.shiftKey = true; return p; });
        items.push({ label: '"' + tok + '"', steps });
      }
    });
    return items;
  }
  const previewKeys = (str, act) => {
    const it = parseSeq(str);
    if (!it.length) return '키 없음';
    let warn = false, navWarn = false;
    const parts = it.map((x, idx) => {
      if (x.steps.length !== 1) return x.label;
      const p = x.steps[0], b = browserAction(p, null);
      if (b) {
        if (b.nav && (idx < it.length - 1 || (act && act.order === 'key-click' && act.click !== 'none'))) navWarn = true;
        return `${x.label}(${b.name})`;
      }
      if (isBrowserLevel(p)) { warn = true; return `${x.label}⚠`; }
      return x.label;
    });
    let t = '→ ' + parts.join('  ') + `  (총 ${it.reduce((n, x) => n + x.steps.length, 0)}회 입력)`;
    if (navWarn) t += '\n⚠ 새로고침/이동 뒤의 키·클릭은 실행되지 않습니다. 반복은 "회 반복"을 쓰세요 (새로고침 후에도 카운트다운은 이어집니다).';
    if (warn) t += '\n⚠ 표시 키는 브라우저 자체 기능이라 실행할 수 없습니다 (페이지가 직접 처리하는 경우만 반응).';
    return t;
  };

  function keyTargetFor(a) {
    const at = resolveTarget(a).el;
    if (isEditable(at)) { at.focus(); return at; }
    if (a.order === 'click-key' && activeEl() !== document.body) return activeEl();
    if (!(a.x || a.y)) return activeEl();
    return at;
  }

  async function keyStep(a, p) {
    const el = keyTargetFor(a);
    const mk = (type, key, code, kc, mod) => new KeyboardEvent(type, Object.assign({ key, code, keyCode: kc, which: kc, bubbles: true, cancelable: true, composed: true }, mod));
    const mods = MODKEYS.filter(m => p.mod[m[0]]);
    mods.forEach(m => el.dispatchEvent(mk('keydown', m[1], m[2], m[3], p.mod)));
    const ok = el.dispatchEvent(mk('keydown', p.key, p.code, p.keyCode, p.mod));
    let ok2 = true;
    if (p.key.length === 1 || p.key === 'Enter') ok2 = el.dispatchEvent(mk('keypress', p.key, p.code, p.keyCode, p.mod));
    if (ok && ok2) applyKeyDefault(el, p);
    await sleep(30);                                   // 짧게 누르고 있다가 뗌 (일부 사이트/게임은 즉시 keyup을 무시)
    el.dispatchEvent(mk('keyup', p.key, p.code, p.keyCode, p.mod));
    mods.reverse().forEach(m => el.dispatchEvent(mk('keyup', m[1], m[2], m[3], { ctrlKey: false, shiftKey: false, altKey: false, metaKey: false })));
  }

  async function doKey(a) {
    const steps = parseSeq(a.key).flatMap(x => x.steps);
    for (let n = 0; n < steps.length; n++) {
      await keyStep(a, steps[n]);
      if (n < steps.length - 1) await sleep(40);
    }
    return steps.length;
  }

  function doClick(a) {
    if (a.click === 'none') return;
    const t = resolveTarget(a), el = t.el, x = t.x, y = t.y;
    const view = el.ownerDocument.defaultView || window;
    const base = { bubbles: true, cancelable: true, composed: true, view, clientX: x, clientY: y,
      screenX: x + (window.screenX || 0), screenY: y + (window.screenY || 0) };
    const ptr = { pointerId: 1, pointerType: 'mouse', isPrimary: true, width: 1, height: 1 };
    const fire = (type, extra) => {
      const isP = type.startsWith('pointer');
      const E = isP ? PointerEvent : MouseEvent;
      return el.dispatchEvent(new E(type, Object.assign({}, base, isP ? ptr : {}, extra)));
    };
    ['pointerover', 'pointermove', 'mouseover', 'mousemove'].forEach(tp => fire(tp, { button: 0, buttons: 0 }));
    const focusable = el.closest && el.closest('a[href],button,input,select,textarea,[tabindex],[contenteditable]');
    if (a.click === 'left') {
      fire('pointerdown', { button: 0, buttons: 1, detail: 1 });
      fire('mousedown', { button: 0, buttons: 1, detail: 1 });
      if (focusable && focusable.focus) focusable.focus();
      fire('pointerup', { button: 0, buttons: 0, detail: 1 });
      fire('mouseup', { button: 0, buttons: 0, detail: 1 });
      fire('click', { button: 0, buttons: 0, detail: 1 });
    } else {
      fire('pointerdown', { button: 2, buttons: 2, detail: 1 });
      fire('mousedown', { button: 2, buttons: 2, detail: 1 });
      fire('contextmenu', { button: 2, buttons: 2, detail: 1 });
      fire('pointerup', { button: 2, buttons: 0, detail: 1 });
      fire('mouseup', { button: 2, buttons: 0, detail: 1 });
      fire('auxclick', { button: 2, buttons: 0, detail: 1 });
    }
  }

  async function runAction(i) {
    const a = cfg.actions[i];
    const info = describe(resolveTarget(a).el);
    let n = 0;
    const wait = (a.key || '').trim() && a.click !== 'none' ? Math.max(0, +a.kcGap || 0) * 1000 : 0;   // 키 입력 ↔ 마우스 클릭 간격
    if (a.order === 'click-key') { doClick(a); await sleep(wait); n = await doKey(a); }
    else { n = await doKey(a); await sleep(wait); doClick(a); }
    return n ? `${info} · 키 ${n}개` : info;
  }

  // ---------- 카운트다운 (개별 / 전체) ----------
  const isActive = () => sched.some(st => st && st.done < st.rep);

  function scheduleAction(i, times, done) {
    const st = sched[i] = { rep: times.length, done: done || 0, times };
    timers[i] = [];
    for (let r = st.done; r < times.length; r++) {
      const wait = times[r] - Date.now();
      if (wait < -30000) { st.done = r + 1; continue; }     // 새로고침 중 너무 오래 지난 회차는 건너뜀
      timers[i].push(setTimeout(() => {
        st.done = r + 1;
        persistRun(false);
        updateClock();
        runAction(i).then(info => {   // 카운트다운이 0이 되면 기능키 + 마우스 동작 실행
          if (status) status.textContent = isActive() ? `액션${i + 1} 실행 → ${info}` : `✔ 모두 완료 (마지막: 액션${i + 1} → ${info})`;
        });
      }, Math.max(0, wait)));
    }
    if (!tick) tick = setInterval(updateClock, 200);
    updateClock();
  }

  function startAction(i, t0) {
    stopAction(i, true);
    const a = cfg.actions[i];
    const rep = Math.max(1, Math.floor(+a.rep || 1));
    const gap = (Math.max(0, +a.gapMin || 0) * 60 + Math.max(0, +a.gapSec || 0)) * 1000;
    const base = (Math.max(0, +a.min || 0) * 60 + Math.max(0, +a.sec || 0)) * 1000;
    t0 = t0 || Date.now();
    const times = [];
    for (let r = 0; r < rep; r++) times.push(t0 + base + r * gap);
    scheduleAction(i, times, 0);
    persistRun(false);
  }

  // 스크립트가 일으킨 새로고침/이동 직후에만 카운트다운을 이어감 (같은 사이트, 20초 이내)
  function resumeRun() {
    let run; try { run = JSON.parse(GM_getValue(RUN_KEY, '{}')); } catch (e) { return 0; }
    if (!run || !run.nav || run.origin !== location.origin || !run.acts || Date.now() - run.savedAt > 20000) return 0;
    let n = 0;
    Object.keys(run.acts).forEach(k => {
      const i = +k, A = run.acts[k];
      if (i >= 0 && i < COUNT && Array.isArray(A.times)) { scheduleAction(i, A.times, A.done); n++; }
    });
    persistRun(false);
    return n;
  }

  function stopAction(i, silent) {
    (timers[i] || []).forEach(clearTimeout);
    timers[i] = [];
    delete sched[i];
    if (marks[i]) marks[i].textContent = '';
    updateClock();
    persistRun(false);
    if (!silent && status) status.textContent = `■ 액션${i + 1} 중지`;
  }

  function startAll() {
    stopAll(true);
    const t0 = Date.now();
    let n = 0;
    cfg.actions.forEach((a, i) => { if (a.on) { startAction(i, t0); n++; } });
    status.textContent = n ? `▶ 전체 카운트다운 (${n}개 동시)` : '선택된 액션 없음';
  }

  function stopAll(silent) {
    for (let i = 0; i < COUNT; i++) stopAction(i, true);
    if (!silent && status) status.textContent = '■ 전체 중지';
  }

  const fmt = ms => {
    const t = Math.max(0, Math.ceil(ms / 1000));
    return String(Math.floor(t / 60)).padStart(2, '0') + ':' + String(t % 60).padStart(2, '0');
  };

  function updateClock() {
    const now = Date.now();
    let next = Infinity;
    sched.forEach((st, i) => {
      if (!st) return;
      if (st.done >= st.rep) { mark(i, `✔ ${st.rep}/${st.rep}`); return; }
      const left = st.times[st.done] - now;
      next = Math.min(next, left);
      mark(i, `⏳ ${fmt(left)} · ${st.done}/${st.rep}`);
    });
    if (next === Infinity) {
      if (tick) { clearInterval(tick); tick = null; }
      if (clock) clock.textContent = '00:00';
      widget.classList.remove('pa-run'); widget.textContent = '🎯';
      return;
    }
    clock.textContent = '⏳ ' + fmt(next);
    widget.classList.add('pa-run'); widget.textContent = fmt(next);
  }

  function mark(i, t) { if (marks[i]) marks[i].textContent = t; }

  // ---------- 스타일 ----------
  const css = `
  #pa-widget{position:fixed;z-index:2147483646;width:48px;height:48px;border-radius:50%;display:flex;align-items:center;justify-content:center;font-size:22px;cursor:grab;user-select:none;touch-action:none;box-shadow:0 3px 10px rgba(0,0,0,.4);border:2px solid rgba(255,255,255,.7);font-family:system-ui,sans-serif}
  #pa-widget.pa-run{animation:pa-pulse 1s infinite;font-size:13px;font-weight:700;color:#fff}
  @keyframes pa-pulse{0%,100%{box-shadow:0 0 0 0 rgba(255,255,255,.7)}50%{box-shadow:0 0 0 8px rgba(255,255,255,0)}}
  #pa-root,#pa-widget{-webkit-user-select:none;user-select:none}
  #pa-root input,#pa-root select{-webkit-user-select:auto;user-select:auto}
  #pa-root{position:fixed;z-index:2147483647;background:#1e1f26;color:#eee;font:12px/1.4 system-ui,sans-serif;border:1px solid #444;border-radius:10px;box-shadow:0 6px 20px rgba(0,0,0,.45);display:none;flex-direction:column;box-sizing:border-box;overflow:hidden}
  #pa-head{cursor:move;padding:6px 8px;background:#2d2f3a;display:flex;justify-content:space-between;align-items:center;user-select:none;flex:none}
  #pa-ctl{flex:none;display:flex;gap:4px;align-items:center;flex-wrap:wrap;padding:6px 8px;background:#262833;border-bottom:1px solid #3a3c48}
  #pa-body{padding:8px;display:grid;gap:6px;overflow:auto;flex:1;min-height:0;align-content:start}
  .pa-row{border:1px solid #3a3c48;border-radius:6px;padding:6px;display:grid;gap:4px}
  .pa-line{display:flex;gap:4px;align-items:center;flex-wrap:wrap}
  .pa-detail{display:grid;gap:4px}
  .pa-hl{display:flex;justify-content:space-between;align-items:center;gap:4px;padding:1px 2px;border-bottom:1px dashed #333}
  .pa-note{color:#999;font-size:11px;white-space:pre-line}
  #pa-root input[type=number]{width:50px}
  #pa-root input[type=text]{width:78px}
  #pa-root input,#pa-root select,#pa-root button{background:#14151a;color:#eee;border:1px solid #555;border-radius:4px;padding:2px 4px;font-size:12px}
  #pa-root input[type=color]{width:34px;height:22px;padding:0}
  #pa-root button{cursor:pointer}
  .pa-mark{color:#7fdc8a;margin-left:auto}
  .pa-pin{cursor:grab;font-size:18px;user-select:none;touch-action:none;padding:0 2px}
  .pa-foot{text-align:center;color:#999;font-size:11px;border-top:1px solid #333;padding-top:6px}
  .pa-foot a{color:#8ab4ff;text-decoration:none}
  .pa-grip{position:absolute;right:0;bottom:0;width:16px;height:16px;cursor:nwse-resize;color:#888;font-size:12px;line-height:16px;text-align:center;user-select:none;touch-action:none;background:#1e1f26;border-top-left-radius:6px}
  .pa-mk{position:fixed;z-index:2147483647;pointer-events:none;width:0;height:0}
  .pa-mk i{position:absolute;left:-11px;top:-11px;width:22px;height:22px;border:3px solid #ff5470;border-radius:50%;background:rgba(255,84,112,.25);box-sizing:border-box}
  .pa-mk b{position:absolute;left:-34px;top:-1px;width:68px;height:2px;background:#ff5470}
  .pa-mk b::after{content:'';position:absolute;left:33px;top:-33px;width:2px;height:68px;background:#ff5470}
  .pa-mk span{position:absolute;left:16px;top:-28px;background:#ff5470;color:#fff;font:11px system-ui,sans-serif;padding:1px 5px;border-radius:4px;white-space:nowrap}
  `;
  const style = document.createElement('style'); style.textContent = css; document.head.appendChild(style);

  // ---------- 원형 위젯 ----------
  const widget = document.createElement('div');
  widget.id = 'pa-widget'; widget.textContent = '🎯';
  widget.title = '액션 타이머 (클릭: 창 열기 / 드래그: 이동 / 우클릭: 이 사이트에서 숨기기)';
  document.body.appendChild(widget);

  function applyWidgetStyle() {
    widget.style.background = cfg.color;
    widget.style.opacity = cfg.opacity;
    widget.style.left = clamp(cfg.widgetX, 0, window.innerWidth - 48) + 'px';
    widget.style.top = clamp(cfg.widgetY, 0, window.innerHeight - 48) + 'px';
  }
  applyWidgetStyle();

  widget.addEventListener('pointerdown', e => {
    if (e.button !== 0) return;
    widget.setPointerCapture(e.pointerId);
    const sx = e.clientX, sy = e.clientY, ox = widget.offsetLeft, oy = widget.offsetTop;
    let moved = false;
    widget.style.cursor = 'grabbing';
    const mv = ev => {
      const dx = ev.clientX - sx, dy = ev.clientY - sy;
      if (!moved && Math.hypot(dx, dy) < 5) return;
      moved = true;
      widget.style.left = clamp(ox + dx, 0, window.innerWidth - 48) + 'px';
      widget.style.top = clamp(oy + dy, 0, window.innerHeight - 48) + 'px';
    };
    const up = () => {
      widget.removeEventListener('pointermove', mv); widget.removeEventListener('pointerup', up);
      widget.style.cursor = 'grab';
      if (moved) { cfg.widgetX = widget.offsetLeft; cfg.widgetY = widget.offsetTop; save(); }
      else openPanel();
    };
    widget.addEventListener('pointermove', mv); widget.addEventListener('pointerup', up);
  });

  // 위젯 우클릭(모바일은 길게 누르기) → 이 사이트에서 숨기기
  widget.addEventListener('contextmenu', e => {
    e.preventDefault();
    if (window.confirm(`이 사이트(${host})에서 위젯을 숨길까요?\n다시 열려면 Tampermonkey 메뉴의 "액션 타이머 열기"를 사용하세요.`)) addHidden(host);
  });

  // ---------- 패널 뼈대 ----------
  const root = document.createElement('div'); root.id = 'pa-root';
  root.innerHTML = `
    <div id="pa-head"><b>🎯 액션 타이머</b><span><span id="pa-clock">00:00</span> <button id="pa-hide" title="위젯으로 숨기기">숨김</button></span></div>
    <div id="pa-ctl"></div>
    <div id="pa-body"></div>
    <div class="pa-grip" title="드래그해서 창 크기 조절">◢</div>`;
  document.body.appendChild(root);
  const body = root.querySelector('#pa-body');
  const ctlBar = root.querySelector('#pa-ctl');
  clock = root.querySelector('#pa-clock');
  ['keydown', 'keyup', 'keypress'].forEach(t => root.addEventListener(t, e => e.stopPropagation()));  // 패널 입력을 페이지 단축키가 가로채지 않도록
  document.addEventListener('focusin', e => { if (!root.contains(e.target) && e.target !== widget) lastFocus = e.target; }, true);

  function applyPanelSize() {
    root.style.width = clamp(cfg.panelW || 340, 250, window.innerWidth - 8) + 'px';
    if (cfg.panelH) { root.style.height = clamp(cfg.panelH, 150, window.innerHeight - 8) + 'px'; root.style.maxHeight = ''; }
    else { root.style.height = ''; root.style.maxHeight = Math.round(window.innerHeight * 0.8) + 'px'; }
  }

  function placePanel() {
    applyPanelSize();
    const w = root.offsetWidth, h = root.offsetHeight;
    let x = cfg.panelX, y = cfg.panelY;
    if (x == null || y == null) { x = cfg.widgetX - w + 48; y = cfg.widgetY; }
    root.style.left = clamp(x, 4, Math.max(4, window.innerWidth - w - 4)) + 'px';
    root.style.top = clamp(y, 4, Math.max(4, window.innerHeight - h - 4)) + 'px';
  }

  // ---------- 표시/숨김 (사이트별) ----------
  const isHiddenHere = () => cfg.hiddenSites.some(e => host === e || host.endsWith('.' + e));

  function applyVisibility() {
    if (isHiddenHere() && !forceShow) { widget.style.display = 'none'; root.style.display = 'none'; return; }
    if (cfg.open) { root.style.display = 'flex'; widget.style.display = 'none'; placePanel(); }
    else { root.style.display = 'none'; widget.style.display = 'flex'; }
  }
  function openPanel() { cfg.open = true; save(); applyVisibility(); }
  function closePanel() { stopRec(); cfg.open = false; if (isHiddenHere()) forceShow = false; save(); applyVisibility(); }
  root.querySelector('#pa-hide').onclick = closePanel;

  const normHost = raw => String(raw || '').trim().toLowerCase().replace(/^[a-z][a-z0-9+.-]*:\/\//, '').replace(/[\/?#].*$/, '').replace(/:\d+$/, '').replace(/^www\./, '');

  function addHidden(raw) {
    const h = normHost(raw);
    if (!h) { if (status) status.textContent = '도메인을 입력하세요'; return; }
    if (!cfg.hiddenSites.includes(h)) cfg.hiddenSites.push(h);
    forceShow = false; save(); renderHidden(); applyVisibility();
    if (status) status.textContent = `🚫 ${h} 숨김 등록`;
  }
  function removeHidden(idx) {
    const h = cfg.hiddenSites.splice(idx, 1)[0];
    save(); renderHidden(); applyVisibility();
    if (status) status.textContent = `✔ ${h} 숨김 해제`;
  }
  function renderHidden() {
    const box = body.querySelector('#pa-hlist'); if (!box) return;
    box.innerHTML = '';
    if (!cfg.hiddenSites.length) { box.innerHTML = '<div class="pa-note">숨긴 사이트 없음</div>'; return; }
    cfg.hiddenSites.forEach((h, idx) => {
      const r = document.createElement('div'); r.className = 'pa-hl';
      const t = document.createElement('span'); t.textContent = h;
      const b = document.createElement('button'); b.textContent = '✕'; b.title = '숨김 해제';
      b.onclick = () => removeHidden(idx);
      r.append(t, b); box.appendChild(r);
    });
  }

  // 패널 이동
  root.querySelector('#pa-head').addEventListener('mousedown', e => {
    if (e.target.tagName === 'BUTTON') return;
    const dx = e.clientX - root.offsetLeft, dy = e.clientY - root.offsetTop;
    const mv = ev => { root.style.left = ev.clientX - dx + 'px'; root.style.top = ev.clientY - dy + 'px'; };
    const up = () => {
      document.removeEventListener('mousemove', mv); document.removeEventListener('mouseup', up);
      cfg.panelX = root.offsetLeft; cfg.panelY = root.offsetTop; save();
    };
    document.addEventListener('mousemove', mv); document.addEventListener('mouseup', up);
  });

  // 패널 크기 조절
  root.querySelector('.pa-grip').addEventListener('pointerdown', e => {
    e.preventDefault();
    const sx = e.clientX, sy = e.clientY, sw = root.offsetWidth, sh = root.offsetHeight;
    const mv = ev => {
      root.style.maxHeight = '';
      root.style.width = clamp(sw + ev.clientX - sx, 250, window.innerWidth - 8) + 'px';
      root.style.height = clamp(sh + ev.clientY - sy, 150, window.innerHeight - 8) + 'px';
    };
    const up = () => {
      document.removeEventListener('pointermove', mv); document.removeEventListener('pointerup', up);
      cfg.panelW = root.offsetWidth; cfg.panelH = root.offsetHeight; save();
    };
    document.addEventListener('pointermove', mv); document.addEventListener('pointerup', up);
  });

  // ---------- 패널 내용 ----------
  function buildBody() {
    body.innerHTML = ''; marks.length = 0;

    // ⚙ 설정 (위젯 모양 + 숨김 사이트)
    const set = document.createElement('div'); set.className = 'pa-row';
    set.innerHTML = `
      <div class="pa-line"><b>⚙ 설정</b><button data-sfold style="margin-left:auto">${cfg.settingsOpen ? '▾' : '▸'}</button></div>
      <div class="pa-detail" style="display:${cfg.settingsOpen ? 'grid' : 'none'}">
        <div class="pa-line">🎨 색상 <input type="color" id="pa-color" value="${cfg.color}">
          💧 투명도 <input type="range" id="pa-opa" min="0.2" max="1" step="0.05" value="${cfg.opacity}"><span id="pa-opa-v">${Math.round(cfg.opacity * 100)}%</span></div>
        <div class="pa-line">🚫 <b>숨김 사이트</b> <span class="pa-note">(현재: ${host || '-'})</span></div>
        <div id="pa-hlist"></div>
        <div class="pa-line"><input type="text" id="pa-hin" placeholder="example.com" style="width:110px"><button id="pa-hadd">추가</button><button id="pa-hcur">현재 사이트 숨김</button></div>
        <div class="pa-note">※ 유저스크립트가 만든 입력은 브라우저가 "실제 입력"으로 인정하지 않아 일부 사이트에서 무시될 수 있습니다. <b>🧪 지금 실행</b>으로 대상 요소를 확인해 보세요.</div>
        <div class="pa-note">※ F5·Alt+←/→·Esc·F11·Ctrl+A/C/X/P·Home/End/PageUp/PageDown/Space 같은 <b>브라우저 기능키는 같은 효과의 코드로 대신 실행</b>합니다. F12·Ctrl+T 등은 불가능합니다. 키 칸 아래 미리보기에 실행 내용이 표시됩니다.</div>
        <div class="pa-note">숨긴 사이트는 Tampermonkey 메뉴의 "액션 타이머 열기"로 다시 열 수 있습니다. 위젯을 우클릭해도 현재 사이트를 숨길 수 있습니다.</div>
      </div>`;
    body.appendChild(set);
    set.querySelector('[data-sfold]').onclick = e => {
      cfg.settingsOpen = !cfg.settingsOpen;
      set.querySelector('.pa-detail').style.display = cfg.settingsOpen ? 'grid' : 'none';
      e.target.textContent = cfg.settingsOpen ? '▾' : '▸'; save();
    };
    set.querySelector('#pa-color').oninput = e => { cfg.color = e.target.value; applyWidgetStyle(); save(); };
    set.querySelector('#pa-opa').oninput = e => {
      cfg.opacity = +e.target.value; applyWidgetStyle();
      set.querySelector('#pa-opa-v').textContent = Math.round(cfg.opacity * 100) + '%'; save();
    };
    const hin = set.querySelector('#pa-hin');
    set.querySelector('#pa-hadd').onclick = () => { addHidden(hin.value); hin.value = ''; };
    hin.addEventListener('keydown', e => { if (e.key === 'Enter') { addHidden(hin.value); hin.value = ''; } });
    set.querySelector('#pa-hcur').onclick = () => addHidden(host);
    renderHidden();

    // 액션 1~5
    cfg.actions.forEach((a, i) => {
      const row = document.createElement('div'); row.className = 'pa-row';
      row.innerHTML = `
        <div class="pa-line"><label><input type="checkbox" data-k="on" ${a.on ? 'checked' : ''}> <b>액션${i + 1}</b></label>
          <button data-go title="이 액션만 카운트다운 시작">▶</button><button data-end title="이 액션 중지">■</button>
          <span class="pa-mark"></span><button data-fold title="접기/펼치기">${cfg.folded[i] ? '▸' : '▾'}</button></div>
        <div class="pa-detail" style="display:${cfg.folded[i] ? 'none' : 'grid'}">
          <div class="pa-line">⏱ 시작 <input type="number" min="0" data-k="min" value="${a.min}">분 <input type="number" min="0" data-k="sec" value="${a.sec}">초 후</div>
          <div class="pa-line">🔁 <input type="number" min="1" data-k="rep" value="${a.rep}">회 · 간격 <input type="number" min="0" data-k="gapMin" value="${a.gapMin}">분 <input type="number" min="0" step="0.1" data-k="gapSec" value="${a.gapSec}">초</div>
          <div class="pa-line"><span class="pa-pin" title="드래그해서 원하는 위치에 놓으세요">📍</span> X<input type="number" data-k="x" value="${a.x}"> Y<input type="number" data-k="y" value="${a.y}"></div>
          <div class="pa-line"><button data-pick>클릭선택</button><button data-show>👁 위치확인</button><button data-test title="카운트다운 없이 지금 바로 실행해 동작 확인">🧪 지금 실행</button></div>
          <div class="pa-line">⌨ 키 <input type="text" data-k="key" value="${a.key}" placeholder="F5 Ctrl+A hello Enter" style="width:118px"><button data-rec title="눌러서 키를 직접 녹화 (F5 같은 기능키도 기록)">⏺ 녹화</button><button data-clr title="키 지우기">⌫</button></div>
          <div class="pa-note" data-kp></div>
          <div class="pa-line">🖱 클릭 <select data-k="click"><option value="none">없음</option><option value="left">왼쪽</option><option value="right">오른쪽</option></select></div>
          <div class="pa-line">순서 <select data-k="order"><option value="key-click">키→클릭</option><option value="click-key">클릭→키</option></select> ⏱ 키↔클릭 간격 <input type="number" min="0" step="0.1" data-k="kcGap" value="${a.kcGap}">초</div>
        </div>`;
      row.querySelector('[data-k=click]').value = a.click;
      row.querySelector('[data-k=order]').value = a.order;
      row.addEventListener('input', e => {
        const k = e.target.dataset.k; if (!k) return;
        a[k] = e.target.type === 'checkbox' ? e.target.checked : (e.target.type === 'number' ? (+e.target.value || 0) : e.target.value);
        save();
        if (k === 'key' || k === 'click' || k === 'order') updKp();
      });
      const kp = row.querySelector('[data-kp]'), keyIn = row.querySelector('[data-k=key]');
      const updKp = () => { kp.textContent = previewKeys(a.key, a); };
      updKp();
      row.querySelector('[data-rec]').onclick = e => toggleRecord(a, keyIn, e.target, updKp);
      row.querySelector('[data-clr]').onclick = () => { a.key = ''; keyIn.value = ''; updKp(); save(); };
      row.querySelector('[data-go]').onclick = () => { startAction(i); status.textContent = `▶ 액션${i + 1} 카운트다운 시작`; };
      row.querySelector('[data-end]').onclick = () => stopAction(i, false);
      row.querySelector('[data-fold]').onclick = e => {
        cfg.folded[i] = !cfg.folded[i];
        row.querySelector('.pa-detail').style.display = cfg.folded[i] ? 'none' : 'grid';
        e.target.textContent = cfg.folded[i] ? '▸' : '▾'; save();
      };
      const setXY = (x, y) => {
        a.x = Math.round(x); a.y = Math.round(y);
        row.querySelector('[data-k=x]').value = a.x; row.querySelector('[data-k=y]').value = a.y;
        save(); showMarker(a.x, a.y, `액션${i + 1} (${a.x}, ${a.y})`); status.textContent = `좌표 저장 (${a.x}, ${a.y})`;
      };
      row.querySelector('[data-pick]').addEventListener('click', () => pickByClick(setXY));
      row.querySelector('[data-show]').addEventListener('click', () => showOne(i));
      row.querySelector('[data-test]').addEventListener('click', () => { status.textContent = `🧪 액션${i + 1} 실행 중…`; runAction(i).then(info => { status.textContent = `🧪 액션${i + 1} → ${info}`; }); });
      row.querySelector('.pa-pin').addEventListener('pointerdown', e => dragPin(e, setXY));
      marks.push(row.querySelector('.pa-mark'));
      body.appendChild(row);
    });

    const foot = document.createElement('div'); foot.className = 'pa-foot';
    foot.innerHTML = `제작자 <b>Apious</b> · 문의 <a href="https://Apious.tistory.com" target="_blank" rel="noopener">Apious.tistory.com</a>`;
    body.appendChild(foot);

    // 상단 고정 제어 바
    ctlBar.innerHTML = `<button id="pa-start">▶ 전체 시작</button><button id="pa-stop">■ 전체 중지</button><button id="pa-all">👁 전체 위치</button><button id="pa-reset">↺ 전체 초기화</button><span id="pa-status">대기</span>`;
    status = ctlBar.querySelector('#pa-status');
    ctlBar.querySelector('#pa-start').onclick = startAll;
    ctlBar.querySelector('#pa-stop').onclick = () => stopAll(false);
    ctlBar.querySelector('#pa-all').onclick = showAll;
    ctlBar.querySelector('#pa-reset').onclick = resetAll;
  }

  // ---------- 키 녹화: 누른 키(기능키 포함)를 그대로 기록 ----------
  let rec = null;
  function stopRec(msg) {
    if (!rec) return;
    document.removeEventListener('keydown', rec.fn, true);
    rec.btn.textContent = '⏺ 녹화'; rec = null;
    if (status && msg) status.textContent = msg;
  }
  function keyToken(e) {
    const single = e.key.length === 1;
    const mods = [];
    if (e.ctrlKey) mods.push('Ctrl');
    if (e.altKey) mods.push('Alt');
    if (e.metaKey) mods.push('Meta');
    if (e.shiftKey && !(single && !e.ctrlKey && !e.altKey && !e.metaKey)) mods.push('Shift');
    const name = e.key === ' ' ? 'Space' : (e.key === '+' && mods.length ? 'Plus' : e.key);
    return [...mods, name].join('+');
  }
  function toggleRecord(a, input, btn, upd) {
    if (rec && rec.btn === btn) { stopRec('✔ 키 녹화 완료'); return; }
    stopRec();
    const fn = e => {
      if (e.isComposing || ['Control', 'Shift', 'Alt', 'Meta', 'AltGraph', 'Process', 'Dead'].includes(e.key)) return;
      e.preventDefault(); e.stopPropagation(); e.stopImmediatePropagation();   // F5 등이 실제로 동작하지 않도록 막고 기록만 함
      a.key = (a.key.trim() + ' ' + keyToken(e)).trim();
      input.value = a.key; save(); upd();
    };
    rec = { fn, btn };
    document.addEventListener('keydown', fn, true);
    btn.textContent = '⏹ 완료';
    status.textContent = '⏺ 녹화 중: 원하는 키를 누르세요 (F5 등 포함)';
  }

  function resetAll() {
    if (!window.confirm('모든 설정(액션 1~5, 위젯 색상/투명도/위치, 창 크기, 숨김 사이트 목록)을 초기화할까요?')) return;
    stopAll(true); stopRec();
    cfg = defaults(); save(); forceShow = false;
    applyWidgetStyle(); buildBody();
    cfg.open = true; save(); applyVisibility();
    status.textContent = '↺ 초기화 완료';
  }

  // ---------- 좌표 위치 확인 ----------
  function showMarker(x, y, label) {
    const m = document.createElement('div'); m.className = 'pa-mk';
    m.style.left = x + 'px'; m.style.top = y + 'px';
    m.innerHTML = '<i></i><b></b><span></span>';
    m.querySelector('span').textContent = label;
    document.body.appendChild(m);
    setTimeout(() => m.remove(), 3000);
  }
  function showOne(i) {
    const a = cfg.actions[i];
    if (!a.x && !a.y) { status.textContent = `액션${i + 1}: 좌표 미설정`; return; }
    if (a.x > window.innerWidth || a.y > window.innerHeight) status.textContent = `액션${i + 1}: 현재 화면 밖 좌표 (${a.x}, ${a.y})`;
    else status.textContent = `액션${i + 1} 위치 표시 (${a.x}, ${a.y})`;
    showMarker(a.x, a.y, `액션${i + 1} (${a.x}, ${a.y})`);
  }
  function showAll() {
    let n = 0;
    cfg.actions.forEach((a, i) => { if (a.x || a.y) { showMarker(a.x, a.y, `액션${i + 1} (${a.x}, ${a.y})`); n++; } });
    status.textContent = n ? `좌표 ${n}개 표시` : '설정된 좌표 없음';
  }

  // ---------- 좌표 선택: 클릭 방식 ----------
  function pickByClick(done) {
    status.textContent = '📍 화면을 클릭하세요 (Esc 취소)';
    const onClick = e => {
      if (root.contains(e.target)) return;
      e.preventDefault(); e.stopPropagation(); cleanup(); done(e.clientX, e.clientY);
    };
    const onKey = e => { if (e.key === 'Escape') { cleanup(); status.textContent = '취소됨'; } };
    const cleanup = () => { document.removeEventListener('click', onClick, true); document.removeEventListener('keydown', onKey, true); };
    document.addEventListener('click', onClick, true);
    document.addEventListener('keydown', onKey, true);
  }

  // ---------- 좌표 선택: 📍 드래그 방식 ----------
  function dragPin(e, done) {
    e.preventDefault();
    const ghost = document.createElement('div');
    ghost.textContent = '📍';
    ghost.style.cssText = 'position:fixed;z-index:2147483647;pointer-events:none;font-size:26px;transform:translate(-50%,-100%);left:' + e.clientX + 'px;top:' + e.clientY + 'px';
    document.body.appendChild(ghost);
    root.style.opacity = '0.25'; root.style.pointerEvents = 'none';
    document.body.style.userSelect = 'none';
    status.textContent = '📍 원하는 위치에 놓으세요';
    const mv = ev => { ghost.style.left = ev.clientX + 'px'; ghost.style.top = ev.clientY + 'px'; };
    const up = ev => {
      document.removeEventListener('pointermove', mv, true); document.removeEventListener('pointerup', up, true);
      ghost.remove(); root.style.opacity = ''; root.style.pointerEvents = ''; document.body.style.userSelect = '';
      done(ev.clientX, ev.clientY);
    };
    document.addEventListener('pointermove', mv, true);
    document.addEventListener('pointerup', up, true);
  }

  // ---------- 초기 표시 + Tampermonkey 메뉴 ----------
  buildBody();
  applyVisibility();
  { const n = resumeRun(); if (n) status.textContent = `↻ 새로고침/이동 후 카운트다운 이어서 진행 (${n}개)`; }
  window.addEventListener('resize', () => { applyWidgetStyle(); applyVisibility(); });

  if (typeof GM_registerMenuCommand === 'function') {
    GM_registerMenuCommand('액션 타이머 열기 (숨김 사이트 포함)', () => { forceShow = true; cfg.open = true; save(); applyVisibility(); });
    GM_registerMenuCommand('이 사이트에서 위젯 숨기기', () => addHidden(host));
    GM_registerMenuCommand('이 사이트 숨김 해제', () => {
      const h = host, idx = cfg.hiddenSites.findIndex(e => h === e || h.endsWith('.' + e));
      if (idx >= 0) removeHidden(idx);
    });
  }
})();
