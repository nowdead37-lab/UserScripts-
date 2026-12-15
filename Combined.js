// ==UserScript==
// @name         Combined User Scripts
// @name:ko      통합 사용자 스크립트
// @version      1.0.0
// @description  Price Tracker KR, Webtoon List Helper, and Action Timer in one userscript.
// @author       Apious
// @namespace    https://Apious.tistory.com
// @homepageURL  https://Apious.tistory.com
// @supportURL   https://Apious.tistory.com
// @grant        GM_deleteValue
// @grant        GM_getValue
// @grant        GM_notification
// @grant        GM_openInTab
// @grant        GM_registerMenuCommand
// @grant        GM_setClipboard
// @grant        GM_setValue
// @grant        GM_xmlhttpRequest
// @connect      *
// @match        *://*/*
// @run-at       document-idle
// @noframes
// ==/UserScript==


/* ===== Price-Tracker-KR-v1.1.3.js ===== */

(function () {
  'use strict';
  if (window.top !== window.self) return;

  /* ------------------------------------------------------------------ *
   * 1. 상수 / 저장소
   * ------------------------------------------------------------------ */
  const APP = 'price-tracker-kr';
  const VER = '1.1.3';
  const KEY = 'pt_state_v1';
  const SITE = 'https://apious.tistory.com';
  const COLS = {
    img: '이미지', name: '제품명', list: '정가', price: '할인가',
    rate: '할인율', chg: '변동', site: '쇼핑몰', chk: '최근확인'
  };
  const SWATCHES = ['#ff6b35', '#e91e63', '#7c4dff', '#2196f3', '#009688', '#4caf50', '#607d8b', '#212121'];
  const SEC = 1000, MIN = 60 * SEC, HOUR = 60 * MIN, DAY = 24 * HOUR;
  const UNITS = [['초', SEC], ['분', MIN], ['시', HOUR], ['일', DAY]];
  const MIN_REFRESH = 30 * SEC;

  function defaults() {
    return {
      settings: {
        color: '#ff6b35', opacity: 0.92, winOpacity: 1, firstRun: true,
        refreshMs: 12 * HOUR, lastAuto: 0, bgTabs: true,
        notifyOn: true, notifyDropOnly: false, notifyMs: 30 * MIN, lastNotify: 0,
        pos: { right: 18, bottom: 90 }, win: null, hideHosts: []
      },
      items: [], pending: [], alerts: [],
      cols: Object.keys(COLS)
    };
  }

  function load() {
    let s = null;
    try { s = JSON.parse(GM_getValue(KEY, 'null')); } catch (e) { /* ignore */ }
    const d = defaults();
    if (!s || typeof s !== 'object') return d;
    const st = s.settings || {};
    if (st.refreshMs == null && st.autoHours != null) st.refreshMs = Number(st.autoHours) * HOUR; // v1.0 → v1.1
    delete st.autoHours;
    s.settings = Object.assign(d.settings, st);
    s.items = Array.isArray(s.items) ? s.items : [];
    s.pending = Array.isArray(s.pending) ? s.pending : [];
    s.alerts = Array.isArray(s.alerts) ? s.alerts : [];
    const c = Array.isArray(s.cols) ? s.cols.filter(k => COLS[k]) : [];
    Object.keys(COLS).forEach(k => { if (!c.includes(k)) c.push(k); });
    s.cols = c;
    return s;
  }
  function save(s) { GM_setValue(KEY, JSON.stringify(s)); }
  function mut(fn) { const s = load(); fn(s); save(s); return s; }

  /* ------------------------------------------------------------------ *
   * 2. 유틸
   * ------------------------------------------------------------------ */
  const esc = v => String(v == null ? '' : v).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const pad = n => String(n).padStart(2, '0');
  const fmt = t => { if (!t) return '-'; const d = new Date(t); return `${String(d.getFullYear()).slice(2)}.${pad(d.getMonth() + 1)}.${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}`; };
  const fmtD = t => { const d = new Date(t); return `${pad(d.getMonth() + 1)}.${pad(d.getDate())}`; };
  const won = n => (n == null ? '-' : Number(n).toLocaleString('ko-KR', { maximumFractionDigits: 2 }) + '원');
  const uid = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 7);
  const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
  const abs = (u, base) => { try { return new URL(u, base || location.href).href; } catch (e) { return u; } };
  const sleep = ms => new Promise(r => setTimeout(r, ms));
  const short = (t, n) => { t = String(t || ''); return t.length > (n || 28) ? t.slice(0, n || 28) + '…' : t; };

  function durParts(ms) {
    if (!ms || ms <= 0) return { v: 0, u: MIN };
    for (let i = UNITS.length - 1; i >= 0; i--) { const u = UNITS[i][1]; if (ms % u === 0) return { v: ms / u, u }; }
    return { v: Math.round(ms / SEC), u: SEC };
  }
  function durText(ms) {
    if (!ms) return '끔';
    const p = durParts(ms); const un = UNITS.find(x => x[1] === p.u)[0];
    return p.v + un;
  }

  function normUrl(u) {
    try {
      const x = new URL(u); x.hash = '';
      [...x.searchParams.keys()].forEach(k => { if (/^utm_/i.test(k) || k === 'fbclid' || k === 'gclid') x.searchParams.delete(k); });
      return x.origin + x.pathname + x.search;
    } catch (e) { return u; }
  }

  function parsePrice(t) {
    if (t == null) return null;
    if (typeof t === 'number') return isFinite(t) ? t : null;
    const m = String(t).replace(/\s/g, '').match(/\d{1,3}(?:,\d{3})+(?:\.\d+)?|\d+(?:\.\d+)?/);
    if (!m) return null;
    const n = parseFloat(m[0].replace(/,/g, ''));
    return isFinite(n) ? n : null;
  }

  function isVisible(el) {
    const r = el.getBoundingClientRect();
    if (r.width < 1 || r.height < 1) return false;
    const cs = getComputedStyle(el);
    return cs.visibility !== 'hidden' && cs.display !== 'none' && parseFloat(cs.opacity) > 0;
  }

  function imgSrc(el) {
    const i = el.tagName === 'IMG' ? el : el.querySelector('img');
    if (i) return i.currentSrc || i.getAttribute('src') || i.getAttribute('data-src') || i.getAttribute('data-original') || '';
    const bg = getComputedStyle(el).backgroundImage;
    const m = bg && bg.match(/url\(["']?(.*?)["']?\)/);
    return m ? m[1] : '';
  }

  // 사용자 스크립트 샌드박스에는 CSS.escape가 없는 경우가 있어 직접 구현 (표준 동작과 동일)
  function cssEsc(v) {
    try { if (window.CSS && typeof window.CSS.escape === 'function') return window.CSS.escape(v); } catch (e) { /* fallthrough */ }
    const str = String(v), len = str.length, first = str.charCodeAt(0);
    let out = '';
    for (let i = 0; i < len; i++) {
      const c = str.charCodeAt(i);
      if (c === 0) { out += '\uFFFD'; continue; }
      if ((c >= 1 && c <= 0x1f) || c === 0x7f || (i === 0 && c >= 48 && c <= 57) || (i === 1 && c >= 48 && c <= 57 && first === 45)) { out += '\\' + c.toString(16) + ' '; continue; }
      if (i === 0 && len === 1 && c === 45) { out += '\\' + str.charAt(i); continue; }
      if (c >= 0x80 || c === 45 || c === 95 || (c >= 48 && c <= 57) || (c >= 65 && c <= 90) || (c >= 97 && c <= 122)) { out += str.charAt(i); continue; }
      out += '\\' + str.charAt(i);
    }
    return out;
  }

  function cssPath(el) {
    const uniq = q => { try { return document.querySelectorAll(q).length === 1; } catch (e) { return false; } };
    const okId = id => typeof id === 'string' && id && !/\d{4,}/.test(id);
    if (okId(el.id)) { const q = '#' + cssEsc(el.id); if (uniq(q)) return q; }
    const parts = [];
    let cur = el;
    while (cur && cur.nodeType === 1 && cur !== document.documentElement) {
      let seg = cur.tagName.toLowerCase();
      if (okId(cur.id)) { parts.unshift('#' + cssEsc(cur.id)); break; }
      const cls = [...cur.classList].filter(c => c.length <= 28 && !/\d{3,}/.test(c) && !/^(css|sc|jsx)-/.test(c)).slice(0, 2);
      if (cls.length) seg += '.' + cls.map(c => cssEsc(c)).join('.');
      const sib = cur.parentElement ? [...cur.parentElement.children].filter(x => x.tagName === cur.tagName) : [];
      if (sib.length > 1) seg += `:nth-of-type(${sib.indexOf(cur) + 1})`;
      parts.unshift(seg);
      if (uniq(parts.join(' > '))) return parts.join(' > ');
      cur = cur.parentElement;
    }
    return parts.join(' > ');
  }

  /* ------------------------------------------------------------------ *
   * 3. 상품 정보 읽기 (css / meta / ld+json / title)
   * ------------------------------------------------------------------ */
  function ldProduct(root) {
    const out = {};
    const stack = [];
    root.querySelectorAll('script[type="application/ld+json"]').forEach(sc => {
      try { stack.push(JSON.parse(sc.textContent)); } catch (e) { /* ignore */ }
    });
    while (stack.length) {
      const o = stack.shift();
      if (!o) continue;
      if (Array.isArray(o)) { stack.push(...o); continue; }
      if (typeof o !== 'object') continue;
      if (o['@graph']) stack.push(...[].concat(o['@graph']));
      if ([].concat(o['@type'] || []).includes('Product')) {
        if (!out.name && o.name) out.name = o.name;
        let im = o.image; if (Array.isArray(im)) im = im[0]; if (im && typeof im === 'object') im = im.url;
        if (!out.image && im) out.image = im;
        let of = o.offers; if (Array.isArray(of)) of = of[0];
        if (of && typeof of === 'object' && out.price == null) {
          const p = of.price != null ? of.price : (of.lowPrice != null ? of.lowPrice : (of.priceSpecification && of.priceSpecification.price));
          if (p != null) out.price = p;
        }
      }
    }
    return Object.keys(out).length ? out : null;
  }

  function readSpec(root, spec, kind, base) {
    if (!spec) return null;
    let raw = null;
    try {
      if (spec.type === 'css') {
        const el = root.querySelector(spec.q);
        if (!el) return null;
        raw = kind === 'img' ? imgSrc(el) : el.textContent.replace(/\s+/g, ' ').trim();
      } else if (spec.type === 'meta') {
        const m = root.querySelector(`meta[property="${spec.q}"],meta[name="${spec.q}"]`);
        raw = m && m.content;
      } else if (spec.type === 'ld') {
        const p = ldProduct(root);
        raw = p && p[spec.q];
      } else if (spec.type === 'title') {
        raw = root.title;
      }
    } catch (e) { return null; }
    if (raw == null || raw === '') return null;
    if (kind === 'price') return parsePrice(raw);
    if (kind === 'img') return abs(String(raw).trim(), base);
    return String(raw).trim();
  }

  function extract(root, sel, base) {
    return {
      name: readSpec(root, sel.name, 'text', base),
      img: readSpec(root, sel.img, 'img', base),
      list: readSpec(root, sel.list, 'price', base),
      price: readSpec(root, sel.price, 'price', base)
    };
  }

  /* ---- 방식2: 자동 인식 ---- */
  // 가격이 "₩" "5" "," "800" 처럼 여러 span으로 쪼개진 사이트(예: 알리익스프레스)도 읽도록
  // 요소 하나의 "전체 글자"를 이어 붙여서 가격 모양인지 검사한다.
  const PRICE_RE = /^(?:US\s?\$|KRW|[₩￦$€¥£])?\d{1,3}(?:,\d{3})*(?:\.\d{1,2})?(?:원|KRW)?$|^(?:US\s?\$|KRW|[₩￦$€¥£])?\d+(?:\.\d{1,2})?(?:원|KRW)?$/;
  const ORIG_RE = /orig|before|regular|strike|old-?price|market|consumer|retail|msrp/i;
  const CUR_RE = /current|sale|discount|final|now-?price|price-?now/i;

  function priceOfText(raw) {
    const t = String(raw || '').replace(/\s+/g, '');
    if (!t || t.length > 24 || !PRICE_RE.test(t)) return null;
    const cur = /[₩￦$€¥£]|원|KRW/.test(t), grp = /\d,\d{3}/.test(t);
    if (!cur && !grp) return null;
    const v = parsePrice(t);
    if (v == null) return null;
    if (v < 100 && !/[$€¥£]/.test(t)) return null;
    return v;
  }
  const txtOf = el => { const t = el.textContent; return t.length > 40 ? '' : t; };

  function domPrices() {
    const cands = [];
    const all = document.body ? document.body.querySelectorAll('*') : [];
    let n = 0;
    for (const el of all) {
      if (++n > 7000) break;
      if (el.childElementCount > 8 || /^(SCRIPT|STYLE|NOSCRIPT|SVG|PATH|IMG|INPUT|SELECT|OPTION|TEXTAREA)$/i.test(el.tagName)) continue;
      const v = priceOfText(txtOf(el));
      if (v == null) continue;
      if ([...el.children].some(c => priceOfText(txtOf(c)) != null)) continue; // 가장 안쪽 요소만
      if (!isVisible(el)) continue;
      const r = el.getBoundingClientRect();
      if (r.top > 2400) continue;
      let strike = false, a = el, cls = '';
      for (let i = 0; i < 4 && a && a !== document.body; i++, a = a.parentElement) {
        if (/^(DEL|S|STRIKE)$/.test(a.tagName) || (getComputedStyle(a).textDecorationLine || '').includes('line-through')) strike = true;
        cls += ' ' + (typeof a.className === 'string' ? a.className : '');
      }
      if (ORIG_RE.test(cls)) strike = true;
      const fs = parseFloat(getComputedStyle(el).fontSize) || 12;
      let score = fs - Math.max(0, r.top) / 60;
      if (CUR_RE.test(cls) && !strike) score += 40;
      cands.push({ el, v, strike, score });
    }
    cands.sort((x, y) => y.score - x.score);
    return { sale: cands.find(c => !c.strike) || null, strikes: cands.filter(c => c.strike) };
  }

  function bigImg() {
    let best = null, area = 0;
    document.querySelectorAll('img').forEach(i => {
      if (!isVisible(i)) return;
      const r = i.getBoundingClientRect();
      if (r.top > 1200 || r.width < 150 || r.height < 150) return;
      const a = r.width * r.height;
      if (a > area) { area = a; best = i; }
    });
    return best;
  }

  function autoDetect() {
    const ld = ldProduct(document);
    const meta = n => { const m = document.querySelector(`meta[property="${n}"],meta[name="${n}"]`); return m && m.content ? m.content.trim() : null; };
    const r = { name: '', img: '', list: null, price: null, sel: {} };

    // 제품명: ld → 화면의 h1 → og:title → <title>  (CSR 사이트는 og/title이 늦거나 일반 문구라 h1을 우선)
    const h1 = [...document.querySelectorAll('h1')].find(h => { const t = h.textContent.trim(); return t.length >= 3 && t.length <= 300 && isVisible(h); });
    if (ld && ld.name) { r.name = String(ld.name).trim(); r.sel.name = { type: 'ld', q: 'name' }; }
    else if (h1) { r.name = h1.textContent.replace(/\s+/g, ' ').trim(); r.sel.name = { type: 'css', q: cssPath(h1) }; }
    else if (meta('og:title')) { r.name = meta('og:title'); r.sel.name = { type: 'meta', q: 'og:title' }; }
    else { r.name = document.title.trim(); r.sel.name = { type: 'title', q: '' }; }

    // 이미지: ld → og:image → 화면에서 가장 큰 이미지
    if (ld && ld.image) { r.img = abs(String(ld.image)); r.sel.img = { type: 'ld', q: 'image' }; }
    else if (meta('og:image')) { r.img = abs(meta('og:image')); r.sel.img = { type: 'meta', q: 'og:image' }; }
    else { const b = bigImg(); if (b) { r.img = abs(imgSrc(b)); r.sel.img = { type: 'css', q: cssPath(b) }; } }

    // 가격: ld/meta → 화면 글자 (조각난 가격 포함)
    const dom = domPrices();
    if (ld && parsePrice(ld.price) != null) { r.price = parsePrice(ld.price); r.sel.price = { type: 'ld', q: 'price' }; }
    else if (meta('product:price:amount') || meta('og:price:amount')) {
      const q = meta('product:price:amount') ? 'product:price:amount' : 'og:price:amount';
      r.price = parsePrice(meta(q)); r.sel.price = { type: 'meta', q };
    } else if (dom.sale) { r.price = dom.sale.v; r.sel.price = { type: 'css', q: cssPath(dom.sale.el) }; }

    const ls = dom.strikes.find(c => r.price == null || c.v > r.price);
    if (ls) { r.list = ls.v; r.sel.list = { type: 'css', q: cssPath(ls.el) }; }
    return r;
  }

  /* ---- 방식1: 전체 스캔 ---- */
  function scanPage() {
    const texts = [], imgs = [], seen = new Set();
    // 대표 이미지(메타/ld) 후보를 맨 앞에 — 화면 구조와 상관없이 항상 고를 수 있다
    const mg = n => { const m = document.querySelector(`meta[property="${n}"],meta[name="${n}"]`); return m && m.content ? m.content.trim() : null; };
    const addMeta = (src, spec) => { if (src && !seen.has(src)) { seen.add(src); imgs.push({ el: null, src: abs(src), spec }); } };
    addMeta(mg('og:image'), { type: 'meta', q: 'og:image' });
    addMeta(mg('twitter:image'), { type: 'meta', q: 'twitter:image' });
    try { const ld = ldProduct(document); if (ld && ld.image) addMeta(String(ld.image), { type: 'ld', q: 'image' }); } catch (e) { /* ignore */ }
    const all = document.body ? document.body.querySelectorAll('*') : [];
    let n = 0;
    for (const el of all) {
      if (++n > 8000) break;
      const tag = el.tagName;
      if (/^(SCRIPT|STYLE|NOSCRIPT|SVG|PATH|HEAD|META|LINK|TEMPLATE|IFRAME)$/i.test(tag)) continue;
      if (tag === 'IMG') {
        if (imgs.length < 200) {
          const r = el.getBoundingClientRect();
          if ((r.width >= 40 && r.height >= 40) || el.naturalWidth >= 100) {
            const src = imgSrc(el);
            if (src && !src.startsWith('data:') && !seen.has(src)) { seen.add(src); imgs.push({ el, src: abs(src) }); }
          }
        }
        continue;
      }
      if (imgs.length < 200) {
        const bg = getComputedStyle(el).backgroundImage;
        if (bg && bg !== 'none' && bg.includes('url(')) {
          const r = el.getBoundingClientRect();
          const m = bg.match(/url\(["']?(.*?)["']?\)/);
          if (m && m[1] && !m[1].startsWith('data:') && r.width >= 50 && r.height >= 50 && !seen.has(m[1])) { seen.add(m[1]); imgs.push({ el, src: abs(m[1]) }); }
        }
      }
      if (texts.length >= 1500) continue;
      let own = '';
      for (const nd of el.childNodes) if (nd.nodeType === 3) own += nd.textContent;
      own = own.replace(/\s+/g, ' ').trim();
      // 조각난 가격(₩ + 5,800 등)은 부모 글자 전체가 가격이면 한 항목으로 추가
      if ((!own || own.length < 2) && el.childElementCount <= 8) {
        const joined = txtOf(el).replace(/\s+/g, ' ').trim();
        if (priceOfText(joined) != null && ![...el.children].some(c => priceOfText(txtOf(c)) != null && txtOf(c).trim() === joined) && isVisible(el)) own = joined;
      }
      if (!own || own.length > 120 || !isVisible(el)) continue;
      texts.push({ el, text: own, num: /\d/.test(own) });
    }
    if (imgs.length < 3) { // 거의 못 찾았으면 크기와 상관없이 페이지의 모든 이미지를 후보로
      document.querySelectorAll('img').forEach(i => {
        const src = imgSrc(i);
        if (imgs.length < 100 && src && !src.startsWith('data:') && !seen.has(src)) { seen.add(src); imgs.push({ el: i, src: abs(src) }); }
      });
    }
    return { texts, imgs };
  }

  /* ------------------------------------------------------------------ *
   * 4. 기록 / 갱신 / 알림
   * ------------------------------------------------------------------ */
  function record(id, v) {
    mut(s => {
      const it = s.items.find(x => x.id === id);
      if (!it || v.price == null) return;
      const old = it.price;
      const last = it.hist[it.hist.length - 1];
      const changed = !last || last.p !== v.price || (v.list != null && last.l !== v.list);
      if (changed || Date.now() - last.t > 6 * HOUR) {
        it.hist.push({ t: Date.now(), p: v.price, l: v.list != null ? v.list : (last ? last.l : null) });
        if (it.hist.length > 2000) it.hist.splice(0, it.hist.length - 2000);
      }
      it.price = v.price;
      if (v.list != null) it.list = v.list; else if (it.sel.list) it.list = null;
      if (v.img && !it.img) it.img = v.img;
      it.chk = Date.now();
      // 가격 변동 → 알림 대기열
      if (old != null && old !== v.price && s.settings.notifyOn && (!s.settings.notifyDropOnly || v.price < old)) {
        s.pending.push({ id, name: it.name, old, new: v.price, url: it.url, t: Date.now() });
      }
    });
  }

  function notify(list) {
    const down = list.length === 1 ? list[0].new < list[0].old : null;
    const title = list.length === 1 ? (down ? '📉 가격이 내렸어요' : '📈 가격이 올랐어요') : `🔔 가격 변동 ${list.length}건`;
    const text = list.slice(0, 4).map(x => `${short(x.name)}: ${won(x.old)} → ${won(x.new)}`).join('\n') + (list.length > 4 ? `\n외 ${list.length - 4}건` : '');
    const open = () => { try { if (typeof GM_openInTab === 'function') GM_openInTab(list[0].url, { active: true }); else window.open(list[0].url, '_blank'); } catch (e) { /* ignore */ } };
    try {
      if (typeof GM_notification === 'function') GM_notification({ title, text, timeout: 12000, onclick: open });
      else if ('Notification' in window && Notification.permission === 'granted') { const n = new Notification(title, { body: text }); n.onclick = open; }
    } catch (e) { /* ignore */ }
    toast(title + ' · ' + text.split('\n')[0]);
  }

  function flushPending(force) {
    let send = null;
    mut(s => {
      if (!s.pending.length) return;
      if (!force && Date.now() - s.settings.lastNotify < s.settings.notifyMs) return;
      send = s.pending.slice();
      s.pending = [];
      s.settings.lastNotify = Date.now();
      send.forEach(x => s.alerts.unshift(Object.assign({}, x, { sent: Date.now() })));
      s.alerts = s.alerts.slice(0, 100);
    });
    if (send && send.length) { notify(send); if (ui.open) render(); }
  }

  function fetchDoc(url) {
    return new Promise((res, rej) => {
      GM_xmlhttpRequest({
        method: 'GET', url, timeout: 20000,
        onload: r => { try { res(new DOMParser().parseFromString(r.responseText, 'text/html')); } catch (e) { rej(e); } },
        onerror: () => rej(new Error('요청 실패')),
        ontimeout: () => rej(new Error('시간 초과'))
      });
    });
  }

  // 백그라운드 확인용으로 열린 탭인지 (주소 해시 #pt-bg=<상품id> 또는 탭 세션에 남긴 표식)
  function bgJob() {
    const m = location.hash.match(/pt-bg=([a-z0-9]+)/i);
    try {
      if (m) sessionStorage.setItem('pt-bg', JSON.stringify({ id: m[1], t: Date.now() }));
      const j = JSON.parse(sessionStorage.getItem('pt-bg') || 'null');
      return j && Date.now() - j.t < 180000 ? j : null;
    } catch (e) { return m ? { id: m[1], t: Date.now() } : null; }
  }
  // 확인이 끝난 백그라운드 탭은 스스로 닫는다
  function closeSelf() {
    try { sessionStorage.removeItem('pt-bg'); } catch (e) { /* ignore */ }
    setTimeout(() => {
      try { window.close(); } catch (e) { /* ignore */ }
      setTimeout(() => { try { location.replace('about:blank'); } catch (e) { /* ignore */ } }, 1200); // 닫기가 막힌 브라우저에서는 빈 페이지로
    }, 300);
  }

  // 화면에서 늦게 그려지는(CSR) 사이트: 백그라운드 탭을 잠깐 열어 그 탭에서 기록하게 한 뒤 닫는다
  function viaTab(it) {
    return new Promise((res, rej) => {
      const t0 = Date.now();
      let tab = null;
      let openUrl = it.url;
      try { const u = new URL(it.url); u.hash = 'pt-bg=' + it.id; openUrl = u.href; } catch (e) { /* 원본 주소 사용 */ }
      try { tab = GM_openInTab(openUrl, { active: false, insert: true, setParent: true }); } catch (e) { rej(new Error('백그라운드 탭을 열 수 없어요')); return; }
      const done = ok => {
        clearInterval(iv);
        try { tab && tab.close(); } catch (e) { /* ignore */ }
        ok ? res() : rej(new Error('백그라운드 탭에서도 가격을 읽지 못했어요'));
      };
      const iv = setInterval(() => {
        const cur = load().items.find(x => x.id === it.id);
        if (cur && cur.chk > t0) { mut(s => { const x = s.items.find(y => y.id === it.id); if (x) x.bg = true; }); done(true); }
        else if (Date.now() - t0 > 50000) done(false);
      }, 1500);
    });
  }

  async function refreshItem(id) {
    const s = load();
    const it = s.items.find(x => x.id === id);
    if (!it) return;
    if (normUrl(location.href) === normUrl(it.url)) {
      const v = extract(document, it.sel, location.href);
      if (v.price == null) throw new Error('이 페이지에서 가격을 읽지 못했어요');
      record(id, v); return;
    }
    let v = null;
    if (!it.bg && typeof GM_xmlhttpRequest === 'function') {
      try { v = extract(await fetchDoc(it.url), it.sel, it.url); } catch (e) { v = null; }
    }
    if (v && v.price != null) { record(id, v); return; }
    if (s.settings.bgTabs && typeof GM_openInTab === 'function') { await viaTab(it); return; }
    throw new Error('가격을 읽지 못했어요 (해당 상품 페이지를 열면 자동 기록돼요)');
  }

  function runPageCheck(job) {
    const cur = normUrl(location.href);
    const targets = load().items.filter(it => job ? it.id === job.id : normUrl(it.url) === cur);
    if (!targets.length) { if (job) closeSelf(); return; }
    let left = targets.length;
    const fin = () => { if (--left <= 0 && job) closeSelf(); };
    targets.forEach(it => {
      let tries = 0;
      const tick = () => {
        const v = extract(document, it.sel, location.href);
        if (v.price != null) { record(it.id, v); if (ui.open) render(); fin(); return; }
        if (++tries < 20) setTimeout(tick, 1500); else fin();
      };
      tick();
    });
  }

  async function refreshAll(silent) {
    const items = load().items;
    let ok = 0, ng = 0;
    for (let i = 0; i < items.length; i++) {
      if (!silent) toast(`🔄 갱신 중… ${i + 1}/${items.length}`);
      try { await refreshItem(items[i].id); ok++; } catch (e) { ng++; }
      await sleep(1500);
    }
    return { ok, ng };
  }

  let busy = false;
  async function tick() {
    if (busy) return;
    busy = true;
    try {
      const s = load();
      const ms = Number(s.settings.refreshMs) || 0;
      if (ms > 0 && s.items.length && Date.now() - s.settings.lastAuto >= ms) {
        mut(x => { x.settings.lastAuto = Date.now(); });
        await refreshAll(true);
        if (ui.open) render();
      }
      flushPending(false);
    } catch (e) { /* ignore */ } finally { busy = false; }
  }

  /* ------------------------------------------------------------------ *
   * 5. 내보내기 / 백업
   * ------------------------------------------------------------------ */
  function download(name, text, mime) {
    const a = document.createElement('a');
    a.href = URL.createObjectURL(new Blob([text], { type: mime }));
    a.download = name;
    document.body.appendChild(a); a.click(); a.remove();
    setTimeout(() => URL.revokeObjectURL(a.href), 4000);
  }

  function changeOf(it) {
    const h = it.hist || [];
    if (h.length < 2) return 0;
    const last = h[h.length - 1].p;
    for (let i = h.length - 2; i >= 0; i--) if (h[i].p !== last) return last - h[i].p;
    return 0;
  }
  const rateOf = it => (it.list && it.price && it.list > it.price) ? Math.round((1 - it.price / it.list) * 100) : null;

  function cellText(it, k) {
    switch (k) {
      case 'img': return it.img || '';
      case 'name': return it.name;
      case 'list': return it.list == null ? '' : it.list;
      case 'price': return it.price == null ? '' : it.price;
      case 'rate': { const r = rateOf(it); return r == null ? '' : r + '%'; }
      case 'chg': return changeOf(it);
      case 'site': return it.site;
      case 'chk': return fmt(it.chk);
    }
    return '';
  }

  function makeCsv() {
    const s = load();
    const q = v => '"' + String(v == null ? '' : v).replace(/"/g, '""') + '"';
    const hdr = ['번호', ...s.cols.map(k => COLS[k]), 'URL', '추가일'];
    const rows = s.items.map((it, i) => [i + 1, ...s.cols.map(k => cellText(it, k)), it.url, fmt(it.added)]);
    return '\ufeff' + [hdr, ...rows].map(r => r.map(q).join(',')).join('\r\n');
  }

  /* ------------------------------------------------------------------ *
   * 6. UI 상태 / 스타일
   * ------------------------------------------------------------------ */
  const ui = { open: false, view: 'list', detailId: null, g: 0, add: null, min: false, dlg: null, flash: null };
  const newAdd = () => ({ mode: null, auto: null, scan: null, chosen: {}, role: 'name', filter: 'all', q: '', dirty: false, imgUrl: '' });
  const ROLES = [['name', '제품명'], ['price', '할인가'], ['list', '정가'], ['img', '이미지']];

  let host, shadow, fab, win;
  const $ = id => shadow.getElementById(id);

  const CSS = `
*{box-sizing:border-box;font-family:-apple-system,BlinkMacSystemFont,"Malgun Gothic","Apple SD Gothic Neo","Noto Sans KR",sans-serif}
#fab{position:fixed;width:52px;height:52px;border-radius:50%;border:0;cursor:pointer;background:var(--c);opacity:var(--o);box-shadow:0 4px 14px rgba(0,0,0,.3);display:flex;align-items:center;justify-content:center;padding:0;z-index:2147483646;touch-action:none}
#fab.hidden{display:none}
#fab svg{width:28px;height:28px;fill:none;stroke:#fff;stroke-width:2;stroke-linecap:round;stroke-linejoin:round;pointer-events:none}
#fab.pulse::after{content:"";position:absolute;inset:-6px;border-radius:50%;border:3px solid var(--c);animation:pp 1.4s infinite}
@keyframes pp{0%{transform:scale(.9);opacity:.9}100%{transform:scale(1.5);opacity:0}}
.win{position:fixed;background:#fff;color:#222;border-radius:14px;display:flex;flex-direction:column;overflow:hidden;font-size:14px;box-shadow:0 10px 36px rgba(0,0,0,.35);border:1px solid #d8d8d8;z-index:2147483647;min-width:320px;min-height:44px}
.win.min .bd,.win.min .ftr,.win.min .rz{display:none}
.hd{display:flex;align-items:center;gap:4px;padding:8px 10px;border-bottom:1px solid #eee;background:#fafafa;flex-wrap:wrap;cursor:move;touch-action:none;user-select:none;flex:none}
.hd b{margin-right:2px;font-size:14px}
.by{font-size:11px;color:#999;margin-right:6px}
.sp{flex:1}
.tab{border:0;background:transparent;padding:6px 10px;border-radius:8px;cursor:pointer;font-size:12.5px;color:#444}
.tab.on{background:var(--c);color:#fff}
.x{border:0;background:transparent;font-size:16px;cursor:pointer;color:#666;padding:2px 7px}
.bd{flex:1;overflow:auto;padding:12px 14px;display:flex;flex-direction:column;min-height:0}
.ftr{flex:none;padding:5px 30px 5px 12px;border-top:1px solid #eee;background:#fafafa;font-size:11px;color:#888}
.ftr a{color:var(--c);text-decoration:none}
.rz{position:absolute;right:0;bottom:0;width:22px;height:22px;cursor:nwse-resize;touch-action:none;background:linear-gradient(135deg,transparent 48%,#aaa 48%,#aaa 56%,transparent 56%,transparent 68%,#aaa 68%,#aaa 76%,transparent 76%)}
.dlg{position:absolute;inset:0;background:rgba(0,0,0,.35);display:flex;align-items:center;justify-content:center;z-index:5}
.dbox{background:#fff;padding:18px 20px;border-radius:12px;max-width:85%;text-align:center;line-height:1.6}
.btn{border:1px solid #ddd;background:#fff;padding:7px 12px;border-radius:8px;cursor:pointer;font-size:13px;color:#222}
.btn:hover{background:#f5f5f5}
.btn.pri{background:var(--c);border-color:var(--c);color:#fff}
.btn.dng{color:#d32f2f}
.btn:disabled{opacity:.4;cursor:default}
.bar{display:flex;gap:8px;align-items:center;margin-bottom:10px;flex-wrap:wrap}
.muted{color:#888;font-size:12px}
.empty{margin:auto;text-align:center;color:#777;line-height:2.2;padding:20px}
.tw{overflow:auto}
table{width:100%;border-collapse:collapse}
th,td{padding:8px 6px;border-bottom:1px solid #eee;text-align:left;vertical-align:middle;white-space:nowrap;font-size:13px}
th{background:#fafafa;position:sticky;top:0;font-weight:600}
tr.flash td{background:#fff2ec}
td.name{white-space:normal;min-width:160px;max-width:300px}
td.name a{color:#1a1a1a;cursor:pointer;text-decoration:none}
td.name a:hover{text-decoration:underline}
.no{width:36px;text-align:center;color:#888}
.mvw{display:inline-flex;align-items:center;gap:2px}
.mv{border:0;background:none;cursor:pointer;color:#999;padding:0 3px;font-size:11px}
.mv:hover:not(:disabled){color:var(--c)}
.mv:disabled{opacity:.25;cursor:default}
.th{width:48px;height:48px;object-fit:cover;border-radius:6px;background:#f0f0f0}
.up{color:#e53935}.dn{color:#1e6fe0}
.ico{border:0;background:none;cursor:pointer;font-size:15px;padding:2px 4px}
.cards{display:grid;grid-template-columns:1fr 1fr;gap:14px}
.card{border:2px solid #eee;border-radius:12px;padding:16px;cursor:pointer}
.card:hover{border-color:var(--c)}
.card h3{margin:0 0 8px;font-size:15px}
.card p{margin:0;color:#555;line-height:1.6;font-size:13px}
.roles{display:flex;gap:8px;flex-wrap:wrap;margin-bottom:8px}
.role{border:2px solid #e5e5e5;background:#fff;border-radius:10px;padding:6px 10px;cursor:pointer;font-size:12px;text-align:left;min-width:100px}
.role.on{border-color:var(--c);background:#fff7f3}
.role small{display:block;color:#888;max-width:150px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.fl{display:flex;gap:6px;align-items:center;margin-bottom:8px;flex-wrap:wrap}
.chip{border:1px solid #ddd;background:#fff;border-radius:16px;padding:4px 10px;cursor:pointer;font-size:12px}
.chip.on{background:var(--c);border-color:var(--c);color:#fff}
input[type=text],input[type=number],select{border:1px solid #ddd;border-radius:8px;padding:6px 8px;font-size:13px;background:#fff;color:#222}
input[type=text]{width:100%}
#scanlist{flex:1;min-height:100px;overflow:auto;border:1px solid #eee;border-radius:10px}
.row{display:flex;gap:8px;align-items:center;padding:7px 10px;border-bottom:1px solid #f1f1f1;cursor:pointer}
.row:hover{background:#fafafa}
.row.on{background:#fff2ec}
.tag{font-size:10px;border-radius:4px;padding:2px 5px;background:#eee;color:#555;flex:none}
.tag.n{background:#e3f2fd;color:#1565c0}
.tag.r{background:var(--c);color:#fff}
.tx{flex:1;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.row img{width:40px;height:40px;object-fit:cover;border-radius:6px;flex:none}
.ft{display:flex;gap:8px;justify-content:flex-end;margin-top:10px;flex:none}
.fg{display:grid;grid-template-columns:80px 1fr;gap:8px 10px;align-items:center;max-width:620px}
.fg label{color:#555;font-size:13px}
.sec{border:1px solid #eee;border-radius:12px;padding:14px;margin-bottom:12px}
.sec h4{margin:0 0 10px;font-size:14px}
.sw{display:inline-block;width:26px;height:26px;border-radius:50%;margin-right:6px;cursor:pointer;border:2px solid #fff;box-shadow:0 0 0 1px #ccc;vertical-align:middle}
.stats{display:grid;grid-template-columns:repeat(4,1fr);gap:8px;margin:10px 0}
.stat{background:#fafafa;border-radius:10px;padding:10px}
.stat small{color:#888;display:block;font-size:11px}
.stat b{font-size:15px}
.dh{display:flex;gap:12px;align-items:center}
.dh .th{width:64px;height:64px}
.line{display:flex;gap:8px;align-items:center;flex-wrap:wrap;margin:6px 0}
.gcenter{margin:auto;text-align:center;max-width:560px;line-height:1.8}
.bigfab{width:84px;height:84px;border-radius:50%;background:var(--c);margin:0 auto 16px;display:flex;align-items:center;justify-content:center;box-shadow:0 6px 18px rgba(0,0,0,.25)}
.bigfab svg{width:46px;height:46px;fill:none;stroke:#fff;stroke-width:2;stroke-linecap:round;stroke-linejoin:round}
.dots{text-align:center;margin-top:8px;color:#ccc}.dots .on{color:var(--c)}
#toast{position:fixed;left:50%;bottom:30px;transform:translateX(-50%);background:#222;color:#fff;padding:10px 16px;border-radius:10px;font-size:13px;z-index:2147483647;display:none;max-width:90vw;white-space:pre-line}
@media(max-width:640px){.cards{grid-template-columns:1fr}.stats{grid-template-columns:repeat(2,1fr)}.fg{grid-template-columns:64px 1fr}}
`;

  const CART = '<svg viewBox="0 0 24 24"><circle cx="9" cy="20" r="1.5"/><circle cx="18" cy="20" r="1.5"/><path d="M2 3h3l2.7 12.4a1 1 0 0 0 1 .8h8.7a1 1 0 0 0 1-.8L20 7H6"/></svg>';

  /* ------------------------------------------------------------------ *
   * 7. 화면 구성
   * ------------------------------------------------------------------ */
  function toast(msg) {
    if (!shadow) return;
    const t = $('toast');
    t.textContent = msg; t.style.display = 'block';
    clearTimeout(toast._t);
    toast._t = setTimeout(() => { t.style.display = 'none'; }, 3200);
  }

  function applyStyle() {
    const s = load().settings;
    host.style.setProperty('--c', s.color);
    host.style.setProperty('--o', s.opacity);
    fab.style.right = s.pos.right + 'px';
    fab.style.bottom = s.pos.bottom + 'px';
    fab.classList.toggle('pulse', !!s.firstRun);
    fab.classList.toggle('hidden', s.hideHosts.includes(location.hostname) && !ui.open);
    win.style.opacity = s.winOpacity;
  }

  function placeWin() {
    const st = load().settings.win || {};
    const W = Math.min(st.w || 720, innerWidth - 8), H = Math.min(st.h || 520, innerHeight - 8);
    const X = clamp(st.x != null ? st.x : innerWidth - W - 16, 0, Math.max(0, innerWidth - W));
    const Y = clamp(st.y != null ? st.y : 60, 0, Math.max(0, innerHeight - 60));
    Object.assign(win.style, { left: X + 'px', top: Y + 'px', width: W + 'px', height: ui.min ? 'auto' : H + 'px' });
  }
  function saveWin() {
    const r = win.getBoundingClientRect();
    mut(s => {
      const w = Object.assign({ w: 720, h: 520 }, s.settings.win || {});
      w.x = r.left; w.y = r.top;
      if (!ui.min) { w.w = r.width; w.h = r.height; }
      s.settings.win = w;
    });
  }

  function render() {
    applyStyle();
    if (!ui.open) { win.style.display = 'none'; return; }
    if (win.style.display === 'none') { win.style.display = 'flex'; placeWin(); }
    const v = ui.view === 'detail' ? 'list' : ui.view;
    shadow.querySelectorAll('.tab').forEach(b => b.classList.toggle('on', b.dataset.v === v));
    win.classList.toggle('min', ui.min);
    const bd = $('bd'), keepBd = bd.scrollTop;
    const sl = $('scanlist'), keepSl = sl ? sl.scrollTop : 0;
    let html;
    try { html = body(); } catch (e) { html = `<div class="empty">⚠ 화면을 그리는 중 오류가 났어요<br><span class="muted">${esc(e.message)}</span></div>`; }
    bd.innerHTML = html;
    bd.scrollTop = keepBd;
    const ns = $('scanlist'); if (ns) ns.scrollTop = keepSl;
    $('dlg').innerHTML = ui.dlg ? `<div class="dlg"><div class="dbox"><p>${esc(ui.dlg.msg)}</p><button class="btn pri" data-act="dlg-yes">확인</button> <button class="btn" data-act="dlg-no">취소</button></div></div>` : '';
  }

  function body() {
    switch (ui.view) {
      case 'add': return viewAdd();
      case 'detail': return viewDetail();
      case 'alerts': return viewAlerts();
      case 'settings': return viewSettings();
      case 'guide': return viewGuide();
      default: return viewList();
    }
  }

  function ask(msg, yes) { ui.dlg = { msg, yes }; render(); }

  /* ---- 목록 ---- */
  function cell(it, k) {
    switch (k) {
      case 'img': return it.img ? `<img class="th" src="${esc(it.img)}" referrerpolicy="no-referrer" alt="">` : '<div class="th"></div>';
      case 'name': return `<a data-act="detail" data-id="${it.id}">${esc(it.name)}</a>`;
      case 'list': return it.list ? `<span style="color:#999;text-decoration:line-through">${won(it.list)}</span>` : '-';
      case 'price': return `<b>${won(it.price)}</b>`;
      case 'rate': { const r = rateOf(it); return r == null ? '-' : `<span class="up">${r}%</span>`; }
      case 'chg': { const d = changeOf(it); return d > 0 ? `<span class="up">▲ ${won(d)}</span>` : d < 0 ? `<span class="dn">▼ ${won(-d)}</span>` : '-'; }
      case 'site': return esc(it.site);
      case 'chk': return fmt(it.chk);
    }
    return '';
  }

  function viewList() {
    const s = load();
    if (!s.items.length) return `<div class="empty">아직 추적 중인 상품이 없어요.<br><button class="btn pri" data-act="tab" data-v="add">➕ 상품 추가하기</button></div>`;
    const head = `<tr><th class="no">#</th>${s.cols.map((k, i) => `<th><span class="mvw"><button class="mv" data-act="colmove" data-k="${k}" data-d="-1" ${i === 0 ? 'disabled' : ''}>◀</button>${COLS[k]}<button class="mv" data-act="colmove" data-k="${k}" data-d="1" ${i === s.cols.length - 1 ? 'disabled' : ''}>▶</button></span></th>`).join('')}<th>관리</th></tr>`;
    const rows = s.items.map((it, i) => `<tr class="${ui.flash === it.id ? 'flash' : ''}"><td class="no">${i + 1}</td>${s.cols.map(k => `<td class="${k === 'name' ? 'name' : ''}">${cell(it, k)}</td>`).join('')}
      <td><button class="ico" title="가격 그래프" data-act="detail" data-id="${it.id}">📈</button><button class="ico" title="지금 갱신" data-act="refresh" data-id="${it.id}">🔄</button><button class="ico" title="상품 페이지 열기" data-act="openurl" data-id="${it.id}">🔗</button><button class="ico" title="삭제" data-act="del" data-id="${it.id}">🗑</button></td></tr>`).join('');
    return `<div class="bar"><button class="btn" data-act="refresh-all">🔄 전체 갱신</button><span class="muted">총 ${s.items.length}개 · 자동 갱신 ${durText(s.settings.refreshMs)}마다 · 열 머리글의 ◀ ▶ 로 순서 변경</span></div><div class="tw">${'<table>'}${head}${rows}</table></div>`;
  }

  /* ---- 상세 + 그래프 ---- */
  function chartSVG(hist) {
    const W = 700, H = 280, L = 70, R = 16, T = 14, B = 32;
    const pts = hist.filter(h => h.p != null);
    if (!pts.length) return '<div class="empty">기록이 없어요</div>';
    const t0 = Math.min(...pts.map(h => h.t)), t1 = Math.max(...pts.map(h => h.t));
    const vals = []; pts.forEach(h => { vals.push(h.p); if (h.l) vals.push(h.l); });
    let lo = Math.min(...vals), hi = Math.max(...vals);
    if (lo === hi) { lo = lo * 0.95; hi = hi * 1.05 || 1; }
    const padv = (hi - lo) * 0.08; lo -= padv; hi += padv;
    const X = t => L + (t1 === t0 ? (W - L - R) / 2 : (t - t0) / (t1 - t0) * (W - L - R));
    const Y = v => T + (1 - (v - lo) / (hi - lo)) * (H - T - B);
    const step = key => {
      const arr = pts.filter(h => h[key] != null);
      if (!arr.length) return '';
      let d = '';
      arr.forEach((h, i) => { d += i === 0 ? `M${X(h.t)},${Y(h[key])}` : `H${X(h.t)}V${Y(h[key])}`; });
      return d + `H${W - R}`;
    };
    let grid = '';
    for (let i = 0; i <= 4; i++) {
      const v = lo + (hi - lo) * i / 4, y = Y(v);
      grid += `<line x1="${L}" x2="${W - R}" y1="${y}" y2="${y}" stroke="#eee"/><text x="${L - 6}" y="${y + 4}" text-anchor="end" font-size="11" fill="#888">${Math.round(v).toLocaleString('ko-KR')}</text>`;
    }
    const dots = pts.map(h => `<circle cx="${X(h.t)}" cy="${Y(h.p)}" r="4" fill="var(--c)" stroke="#fff" stroke-width="1.5"><title>${fmt(h.t)}\n할인가 ${won(h.p)}${h.l ? '\n정가 ' + won(h.l) : ''}</title></circle>`).join('');
    const lp = step('l');
    return `<svg viewBox="0 0 ${W} ${H}" width="100%" style="max-height:320px">${grid}
      <text x="${L}" y="${H - 8}" font-size="11" fill="#888">${fmtD(t0)}</text><text x="${W - R}" y="${H - 8}" font-size="11" fill="#888" text-anchor="end">${fmtD(t1)}</text>
      ${lp ? `<path d="${lp}" fill="none" stroke="#bbb" stroke-width="2" stroke-dasharray="5 4"/>` : ''}
      <path d="${step('p')}" fill="none" stroke="var(--c)" stroke-width="2.5"/>${dots}</svg>
      <div class="muted">━ 할인가 &nbsp; ┅ 정가 &nbsp;· 점에 마우스를 올리면 날짜와 가격이 보여요</div>`;
  }

  function viewDetail() {
    const it = load().items.find(x => x.id === ui.detailId);
    if (!it) { ui.view = 'list'; return viewList(); }
    const pts = it.hist.filter(h => h.p != null);
    const mn = pts.reduce((a, b) => (b.p < a.p ? b : a), pts[0] || { p: null, t: 0 });
    const mx = pts.reduce((a, b) => (b.p > a.p ? b : a), pts[0] || { p: null, t: 0 });
    const hist = it.hist.slice(-30).reverse();
    return `<div class="bar"><button class="btn" data-act="tab" data-v="list">← 목록</button><button class="btn" data-act="refresh" data-id="${it.id}">🔄 지금 갱신</button><button class="btn" data-act="openurl" data-id="${it.id}">🔗 상품 페이지</button><button class="btn dng" data-act="del" data-id="${it.id}">🗑 삭제</button></div>
      <div class="dh">${it.img ? `<img class="th" src="${esc(it.img)}" referrerpolicy="no-referrer" alt="">` : ''}<div><b>${esc(it.name)}</b><div class="muted">${esc(it.site)} · 추가 ${fmt(it.added)} · 최근 확인 ${fmt(it.chk)}</div></div></div>
      <div class="stats"><div class="stat"><small>현재 할인가</small><b>${won(it.price)}</b></div><div class="stat"><small>최저가 (${mn.t ? fmtD(mn.t) : '-'})</small><b>${won(mn.p)}</b></div><div class="stat"><small>최고가 (${mx.t ? fmtD(mx.t) : '-'})</small><b>${won(mx.p)}</b></div><div class="stat"><small>기록 수</small><b>${it.hist.length}회</b></div></div>
      ${chartSVG(it.hist)}
      <h4 style="margin:14px 0 6px">🕘 최근 기록</h4><div class="tw"><table><tr><th>일시</th><th>할인가</th><th>정가</th></tr>${hist.map(h => `<tr><td>${fmt(h.t)}</td><td>${won(h.p)}</td><td>${won(h.l)}</td></tr>`).join('')}</table></div>`;
  }

  /* ---- 추가 (방식1 / 방식2) ---- */
  function viewAdd() {
    const a = ui.add || (ui.add = newAdd());
    if (!a.mode) {
      return `<p style="margin-top:0">지금 보고 있는 <b>상품 페이지</b>를 추적할 방법을 골라 주세요. <span class="muted">(창은 제목줄을 끌어 옮기고, 오른쪽 아래 모서리로 크기를 바꿀 수 있어요)</span></p>
      <div class="cards">
        <div class="card" data-act="mode" data-m="scan"><h3>🔍 방식 1 · 전체 스캔 후 선택</h3><p>페이지의 모든 글자·숫자·이미지를 스캔해서 보여드려요. 목록에서 <b>제품명 / 할인가 / 정가 / 이미지</b>를 직접 눌러 고르면 돼요. 자동 인식이 어긋나는 사이트에 좋아요.</p></div>
        <div class="card" data-act="mode" data-m="auto"><h3>⚡ 방식 2 · 자동 인식</h3><p><b>제품명, 정가·할인가, 이미지</b>를 자동으로 찾아 미리보기로 보여드려요. 확인하고 수정한 뒤 바로 추적을 시작해요.</p></div>
      </div><p class="muted" style="margin-top:14px">현재 페이지: ${esc(location.href.slice(0, 110))}</p>`;
    }
    if (a.mode === 'auto') {
      const r = a.auto;
      return `<div class="bar"><button class="btn" data-act="back">← 방식 선택</button><button class="btn" data-act="redetect">🔄 다시 인식</button><span class="muted">자동 인식 결과예요. 값이 다르면 직접 고치거나 방식 1을 써 보세요.</span></div>
      ${r.price == null ? '<p class="muted">⏳ 아직 가격을 찾지 못했어요. 페이지가 다 열린 뒤 "다시 인식"을 누르거나 방식 1을 사용하세요.</p>' : ''}
      <div class="fg">
        <label>제품명</label><input type="text" data-f="name" value="${esc(r.name)}">
        <label>정가</label><input type="text" data-f="list" value="${r.list == null ? '' : r.list}" placeholder="없으면 비워두세요">
        <label>할인가</label><input type="text" data-f="price" value="${r.price == null ? '' : r.price}">
        <label>이미지</label><input type="text" data-f="img" value="${esc(r.img)}">
        <label></label><div>${r.img ? `<img class="th" style="width:96px;height:96px" src="${esc(r.img)}" referrerpolicy="no-referrer" alt="">` : '<span class="muted">이미지를 찾지 못했어요</span>'}</div>
      </div>
      <div class="ft"><button class="btn pri" data-act="save-auto">추적 시작</button></div>`;
    }
    const sc = a.scan;
    const lab = c => { if (!c) return '선택 안 함'; if (c.kind === 'img') return sc.imgs[c.i].src.split('/').pop().slice(0, 24); return sc.texts[c.i].text; };
    return `<div class="bar"><button class="btn" data-act="back">← 방식 선택</button><span class="muted">① 항목을 고른 뒤 ② 목록에서 해당 값을 눌러요 (📍 = 페이지에서 위치 보기)</span></div>
      <div class="roles">${ROLES.map(([k, l]) => `<button class="role ${a.role === k ? 'on' : ''}" data-act="role" data-r="${k}"><b>${l}</b>${k === 'list' || k === 'img' ? ' <span class="muted">(선택)</span>' : ''}<small>${esc(lab(a.chosen[k]))}</small></button>`).join('')}</div>
      ${a.role === 'img' ? `<div class="fl"><button class="chip" data-act="img-auto">✨ 대표 이미지 자동 선택</button><input type="text" data-act="imgurl" placeholder="또는 이미지 주소(URL) 직접 입력" value="${esc(a.imgUrl)}" style="flex:1;min-width:140px;width:auto"></div><div class="muted" style="margin-bottom:6px">이미지는 <b>선택 사항</b>이에요. 못 찾아도 그냥 \"추적 시작\"을 누르면 돼요.</div>` : `<div class="fl">${[['all', '전체'], ['num', '숫자'], ['txt', '글자']].map(([k, l]) => `<button class="chip ${a.filter === k ? 'on' : ''}" data-act="filter" data-k="${k}">${l}</button>`).join('')}<input type="text" data-act="q" placeholder="🔎 검색" value="${esc(a.q)}" style="flex:1;min-width:120px;width:auto"></div>`}
      <div id="scanlist">${scanListHTML()}</div>
      <div class="ft"><button class="btn pri" data-act="save-scan">추적 시작</button></div>`;
  }

  function scanListHTML() {
    const a = ui.add, sc = a.scan, q = a.q.trim().toLowerCase();
    const assigned = i => ROLES.filter(([k]) => a.chosen[k] && a.chosen[k].kind === (a.role === 'img' ? 'img' : 'text') && a.chosen[k].i === i).map(([, l]) => `<span class="tag r">${l}</span>`).join('');
    if (a.role === 'img') {
      const rows = sc.imgs.map((m, i) => ({ m, i }));
      if (!rows.length) return '<div class="empty">스캔된 이미지가 없어요<br><span class="muted">위의 "대표 이미지 자동 선택"이나 URL 직접 입력을 쓰거나, 이미지 없이 추적 시작을 눌러도 돼요</span></div>';
      return rows.map(({ m, i }) => `<div class="row ${a.chosen.img && a.chosen.img.i === i ? 'on' : ''}" data-act="pick" data-i="${i}"><img src="${esc(m.src)}" referrerpolicy="no-referrer" alt="">${m.spec ? '<span class="tag n">대표</span>' : ''}<span class="tx">${esc(m.src)}</span>${assigned(i)}${m.el ? `<button class="ico" data-act="locate" data-i="${i}" title="페이지에서 위치 보기">📍</button>` : ''}</div>`).join('');
    }
    let rows = sc.texts.map((m, i) => ({ m, i })).filter(({ m }) => (a.filter === 'all' || (a.filter === 'num') === m.num) && (!q || m.text.toLowerCase().includes(q)));
    const total = rows.length; rows = rows.slice(0, 300);
    if (!rows.length) return '<div class="empty">조건에 맞는 항목이 없어요</div>';
    return rows.map(({ m, i }) => `<div class="row ${a.chosen[a.role] && a.chosen[a.role].i === i ? 'on' : ''}" data-act="pick" data-i="${i}"><span class="tag ${m.num ? 'n' : ''}">${m.num ? '숫자' : '글자'}</span><span class="tx">${esc(m.text)}</span>${assigned(i)}<button class="ico" data-act="locate" data-i="${i}" title="페이지에서 위치 보기">📍</button></div>`).join('')
      + (total > 300 ? `<div class="muted" style="padding:8px 10px">상위 300개만 표시 중 (전체 ${total}개) · 검색으로 좁혀 보세요</div>` : '');
  }

  /* ---- 알림 ---- */
  function durHTML(k, ms) {
    const p = durParts(ms);
    return `<input type="number" min="0" value="${p.v}" data-act="dur" data-k="${k}" style="width:84px"> <select data-act="durunit" data-k="${k}">${UNITS.map(([n, m]) => `<option value="${m}" ${m === p.u ? 'selected' : ''}>${n}</option>`).join('')}</select>`;
  }

  function viewAlerts() {
    const s = load(), st = s.settings;
    const log = s.alerts.slice(0, 30);
    return `<div class="sec"><h4>🔔 가격 변동 알림</h4>
        <div class="line"><label><input type="checkbox" data-act="chk" data-k="notifyOn" ${st.notifyOn ? 'checked' : ''}> 가격이 바뀌면 알림 받기</label></div>
        <div class="line"><label><input type="checkbox" data-act="chk" data-k="notifyDropOnly" ${st.notifyDropOnly ? 'checked' : ''}> 가격이 <b>내려갈 때만</b> 알림</label></div>
        <div class="line">알림 주기 ${durHTML('notifyMs', st.notifyMs)} <span class="muted">변동이 여러 번 생겨도 이 간격마다 한 번에 모아서 알려요 (0 = 즉시)</span></div>
        <div class="line"><button class="btn" data-act="test-notify">🔔 테스트 알림</button><button class="btn" data-act="send-now" ${s.pending.length ? '' : 'disabled'}>📨 대기 중 ${s.pending.length}건 지금 보내기</button><button class="btn" data-act="perm">✅ 브라우저 알림 권한 요청</button></div>
        <p class="muted" style="margin-bottom:0">※ 사이트를 열어두지 않아도 되지만, 브라우저가 켜져 있고 이 스크립트가 켜진 탭이 하나라도 있어야 확인해요. 자동 갱신 주기는 ⚙ 설정에서 바꿔요.</p></div>
      <div class="sec"><h4>🕘 최근 알림</h4>${log.length ? `<div class="tw"><table><tr><th>시각</th><th>제품명</th><th>이전</th><th>현재</th></tr>${log.map(x => `<tr><td>${fmt(x.sent || x.t)}</td><td style="white-space:normal">${esc(short(x.name, 40))}</td><td>${won(x.old)}</td><td><b class="${x.new < x.old ? 'dn' : 'up'}">${won(x.new)}</b></td></tr>`).join('')}</table></div><div class="ft"><button class="btn" data-act="clear-alerts">기록 지우기</button></div>` : '<div class="muted">아직 알림이 없어요</div>'}</div>`;
  }

  /* ---- 설정 ---- */
  function viewSettings() {
    const s = load().settings;
    const hidden = s.hideHosts.includes(location.hostname);
    return `<div class="sec"><h4>🎨 아이콘 · 창 모양</h4>
        <div style="margin-bottom:10px">${SWATCHES.map(c => `<span class="sw" style="background:${c}" data-act="swatch" data-c="${c}"></span>`).join('')}<input type="color" value="${esc(s.color)}" data-act="color" style="vertical-align:middle;width:36px;height:30px;border:0;padding:0;background:none"></div>
        <div class="line">아이콘 투명도 <input type="range" min="20" max="100" value="${Math.round(s.opacity * 100)}" data-act="opacity" style="flex:1;max-width:260px"><span id="opv">${Math.round(s.opacity * 100)}%</span></div>
        <div class="line">창 투명도 <input type="range" min="40" max="100" value="${Math.round(s.winOpacity * 100)}" data-act="winop" style="flex:1;max-width:260px"><span id="wov">${Math.round(s.winOpacity * 100)}%</span></div>
        <div class="line"><button class="btn" data-act="reset-win">↺ 창 위치·크기 초기화</button><button class="btn" data-act="toggle-hide">${hidden ? '👁 이 사이트에서 아이콘 다시 보이기' : '🙈 이 사이트에서 아이콘 숨기기'}</button></div></div>
      <div class="sec"><h4>⏱ 자동 갱신</h4>
        <div class="line">갱신 주기 ${durHTML('refreshMs', s.refreshMs)} <span class="muted">(0 = 끄기 · 최소 30초)</span></div>
        <div class="line"><label><input type="checkbox" data-act="chk" data-k="bgTabs" ${s.bgTabs ? 'checked' : ''}> 가격이 늦게 뜨는 사이트는 백그라운드 탭을 잠깐 열어 확인하고 <b>자동으로 닫기</b> (알리익스프레스 등)</label></div>
        <p class="muted" style="margin-bottom:0">상품 사이트를 열지 않아도 갱신하지만, 브라우저가 켜져 있고 이 스크립트가 동작하는 탭이 하나라도 있어야 해요.</p></div>
      <div class="sec"><h4>💾 백업 · 복원 · 내보내기</h4><div class="bar"><button class="btn" data-act="backup">📦 현재 상태 백업 (JSON)</button><button class="btn" data-act="restore-click">♻ 복원</button><button class="btn" data-act="csv">📄 리스트 CSV 내보내기</button></div><input type="file" id="rf" accept=".json,application/json" hidden></div>
      <div class="sec"><h4>🧹 기타</h4><div class="bar"><button class="btn" data-act="tab" data-v="guide">❓ 첫 사용자 가이드 다시 보기</button><button class="btn dng" data-act="reset">⚠ 모든 데이터 초기화</button></div>
        <p class="muted" style="margin-bottom:0">가격 추적기 v${VER} · 만든이 <b>Apious</b> · 문의 <a href="${SITE}" target="_blank" rel="noopener" style="color:var(--c)">Apious.tistory.com</a></p></div>`;
  }

  /* ---- 가이드 ---- */
  function viewGuide() {
    const g = ui.g;
    const steps = [
      `<div class="gcenter"><div class="bigfab">${CART}</div><h2>처음 오셨네요! 👋</h2><p>이 <b>원형 장바구니 아이콘</b>이 가격 추적기의 입구예요.<br>쇼핑몰 어디서든 화면 모서리에 떠 있고, <b>끌어서 위치를 옮길 수</b> 있어요.<br>아이콘을 누르면 목록·추가·알림·설정 창이 열려요. 창도 끌어서 옮기고 크기를 바꿀 수 있어요.</p></div>`,
      `<div class="gcenter"><h2>상품 추가는 두 가지 방식 🧭</h2><div class="cards" style="text-align:left;margin-top:12px"><div class="card" style="cursor:default"><h3>🔍 방식 1</h3><p>전체 스캔 후 <b>직접 선택</b><br>페이지의 글자·숫자·이미지를 전부 보여드리면 제품명/가격/이미지를 눌러서 지정해요.</p></div><div class="card" style="cursor:default"><h3>⚡ 방식 2</h3><p><b>자동 인식</b><br>제품명, 정가·할인가, 이미지를 알아서 찾고 가격 변동은 <b>그래프</b>로 기록해요.</p></div></div></div>`,
      `<div class="gcenter"><h2>준비 끝! 🚀</h2><p>추적할 상품 페이지에서 시작하세요.<br>가격은 설정한 주기마다 자동으로 확인하고, <b>변동이 생기면 알림</b>으로 알려드려요.</p><div style="display:flex;gap:10px;justify-content:center;margin-top:14px;flex-wrap:wrap"><button class="btn pri" data-act="gstart" data-m="scan">🔍 방식 1로 시작</button><button class="btn pri" data-act="gstart" data-m="auto">⚡ 방식 2로 시작</button><button class="btn" data-act="gstart" data-m="">나중에 할게요</button></div></div>`
    ];
    return `<div style="flex:1;display:flex;flex-direction:column;justify-content:center">${steps[g]}</div>
      <div class="dots">${steps.map((_, i) => `<span class="${i === g ? 'on' : ''}">●</span>`).join(' ')}</div>
      <div class="ft" style="justify-content:space-between"><button class="btn" data-act="gprev" ${g === 0 ? 'disabled' : ''}>← 이전</button><button class="btn pri" data-act="gnext" ${g === steps.length - 1 ? 'disabled' : ''}>다음 →</button></div>`;
  }

  /* ------------------------------------------------------------------ *
   * 8. 동작
   * ------------------------------------------------------------------ */
  function setView(v) {
    ui.view = v; ui.flash = null; ui.dlg = null;
    if (v === 'add') ui.add = newAdd();
    if (v === 'guide') ui.g = 0;
    render();
    $('bd').scrollTop = 0;
  }
  function openPanel(v) { ui.open = true; ui.min = false; setView(v || 'list'); }
  function finishGuide() { if (load().settings.firstRun) mut(s => { s.settings.firstRun = false; }); }
  function closePanel() { if (ui.view === 'guide') finishGuide(); ui.open = false; ui.dlg = null; stopRetry(); render(); }

  function locate(el) {
    if (!el || !el.isConnected) { toast('페이지에서 요소를 찾을 수 없어요'); return; }
    el.scrollIntoView({ block: 'center', behavior: 'smooth' });
    setTimeout(() => {
      const r = el.getBoundingClientRect();
      const b = document.createElement('div');
      b.style.cssText = `position:fixed;left:${r.left - 4}px;top:${r.top - 4}px;width:${r.width + 8}px;height:${r.height + 8}px;border:3px solid #ff2d9a;border-radius:6px;pointer-events:none;z-index:2147483645;box-shadow:0 0 0 4px rgba(255,45,154,.25)`;
      document.documentElement.appendChild(b);
      setTimeout(() => b.remove(), 2500);
    }, 450);
  }

  function addItem(vals, sel, force) {
    const cur = normUrl(location.href);
    if (!force && load().items.some(x => normUrl(x.url) === cur)) {
      ask('이 주소는 이미 추적 중이에요. 그래도 새 항목으로 또 추가할까요?', () => addItem(vals, sel, true));
      return;
    }
    const now = Date.now(), id = uid();
    try {
      mut(s => {
        s.items.push({
          id, url: location.href, site: location.hostname, name: vals.name, img: vals.img || '',
          list: vals.list, price: vals.price, sel, added: now, chk: now,
          hist: [{ t: now, p: vals.price, l: vals.list }]
        });
      });
    } catch (e) { toast('⚠ 저장에 실패했어요: ' + e.message); return; }
    const s = load();
    const idx = s.items.findIndex(x => x.id === id);
    if (idx < 0) { toast('⚠ 저장되지 않았어요. 스크립트 관리자의 저장소 권한을 확인해 주세요'); return; }
    ui.add = newAdd(); ui.view = 'list'; ui.flash = id; ui.dlg = null;
    render();
    const bd = $('bd'); bd.scrollTop = bd.scrollHeight;
    toast(`✅ 목록 ${idx + 1}번에 추가했어요`);
  }

  let retryTimer = null;
  function stopRetry() { clearInterval(retryTimer); retryTimer = null; }
  function startRetry() {
    stopRetry();
    let n = 0;
    retryTimer = setInterval(() => {
      const a = ui.add;
      if (!(ui.open && ui.view === 'add' && a && a.mode === 'auto') || a.dirty) { stopRetry(); return; }
      a.auto = autoDetect();
      if (a.auto.price != null || ++n >= 8) { stopRetry(); }
      render();
    }, 1500);
  }

  const A = {
    close() { closePanel(); },
    minimize() { ui.min = !ui.min; placeWin(); render(); },
    tab(t) { setView(t.dataset.v); },
    detail(t) { ui.detailId = t.dataset.id; ui.view = 'detail'; render(); $('bd').scrollTop = 0; },
    mode(t) {
      const a = ui.add; a.mode = t.dataset.m;
      if (a.mode === 'auto') { a.auto = autoDetect(); a.dirty = false; if (a.auto.price == null) startRetry(); }
      else { a.scan = scanPage(); a.chosen = {}; a.role = 'name'; a.filter = 'all'; a.q = ''; }
      render();
    },
    redetect() { const a = ui.add; a.dirty = false; a.auto = autoDetect(); if (a.auto.price == null) startRetry(); render(); toast('다시 인식했어요'); },
    back() { stopRetry(); ui.add = newAdd(); render(); },
    role(t) { ui.add.role = t.dataset.r; render(); },
    filter(t) { ui.add.filter = t.dataset.k; render(); },
    pick(t) {
      const a = ui.add, i = +t.dataset.i;
      a.chosen[a.role] = { kind: a.role === 'img' ? 'img' : 'text', i };
      const next = ['name', 'price', 'list', 'img'].find(k => !a.chosen[k]);
      if (next && next !== a.role && a.role !== 'list') a.role = next;
      render();
    },
    locate(t, e) { e.stopPropagation(); const a = ui.add, i = +t.dataset.i; locate(a.role === 'img' ? a.scan.imgs[i].el : a.scan.texts[i].el); },
    'img-auto'() {
      const a = ui.add;
      if (!a.scan.imgs.length) { toast('자동으로 고를 이미지가 없어요. URL을 직접 넣거나 이미지 없이 진행하세요'); return; }
      a.imgUrl = ''; a.chosen.img = { kind: 'img', i: 0 }; render(); toast('✅ 대표 이미지를 선택했어요');
    },
    'save-scan'() {
      const a = ui.add, sc = a.scan, c = a.chosen;
      if (!c.name || !c.price) { toast('제품명과 할인가는 꼭 골라 주세요'); return; }
      const price = parsePrice(sc.texts[c.price.i].text);
      if (price == null) { toast('할인가로 고른 값에서 숫자를 읽지 못했어요'); return; }
      const sel = { name: { type: 'css', q: cssPath(sc.texts[c.name.i].el) }, price: { type: 'css', q: cssPath(sc.texts[c.price.i].el) } };
      const vals = { name: sc.texts[c.name.i].text, price, list: null, img: '' };
      if (c.list) { vals.list = parsePrice(sc.texts[c.list.i].text); sel.list = { type: 'css', q: cssPath(sc.texts[c.list.i].el) }; }
      if (a.imgUrl && a.imgUrl.trim()) vals.img = abs(a.imgUrl.trim());
      else if (c.img) {
        const m = sc.imgs[c.img.i];
        vals.img = m.src;
        try { sel.img = m.spec || { type: 'css', q: cssPath(m.el) }; } catch (e) { /* 이미지 위치 기록 실패는 무시 */ }
      }
      addItem(vals, sel);
    },
    'save-auto'() {
      const g = f => shadow.querySelector(`[data-f="${f}"]`).value.trim();
      const price = parsePrice(g('price'));
      if (!g('name') || price == null) { toast('제품명과 할인가를 확인해 주세요'); return; }
      const sel = Object.assign({}, ui.add.auto.sel);
      const list = g('list') ? parsePrice(g('list')) : null;
      if (list == null) delete sel.list;
      stopRetry();
      addItem({ name: g('name'), price, list, img: g('img') }, sel);
    },
    async refresh(t, e) {
      e.stopPropagation(); toast('🔄 갱신 중…');
      try { await refreshItem(t.dataset.id); toast('✅ 갱신했어요'); } catch (err) { toast('⚠ ' + err.message); }
      flushPending(false); render();
    },
    async 'refresh-all'() {
      const r = await refreshAll(false);
      toast(`✅ ${r.ok}개 갱신${r.ng ? ` · ⚠ ${r.ng}개는 읽지 못했어요` : ''}`);
      flushPending(false); render();
    },
    openurl(t) { const it = load().items.find(x => x.id === t.dataset.id); if (it) window.open(it.url, '_blank', 'noopener'); },
    del(t) {
      const id = t.dataset.id;
      ask('이 상품과 가격 기록을 삭제할까요?', () => { mut(s => { s.items = s.items.filter(x => x.id !== id); }); ui.view = 'list'; render(); toast('🗑 삭제했어요'); });
    },
    colmove(t) {
      const k = t.dataset.k, d = +t.dataset.d;
      mut(s => { const i = s.cols.indexOf(k), j = i + d; if (j >= 0 && j < s.cols.length) { [s.cols[i], s.cols[j]] = [s.cols[j], s.cols[i]]; } });
      render();
    },
    swatch(t) { mut(s => { s.settings.color = t.dataset.c; }); render(); },
    'reset-win'() { mut(s => { s.settings.win = null; }); ui.min = false; placeWin(); render(); toast('창 위치·크기를 초기화했어요'); },
    'toggle-hide'() {
      mut(s => { const h = s.settings.hideHosts, i = h.indexOf(location.hostname); if (i >= 0) h.splice(i, 1); else h.push(location.hostname); });
      render(); toast('설정했어요');
    },
    'test-notify'() { notify([{ name: '테스트 상품', old: 12900, new: 9900, url: location.href }]); },
    'send-now'() { flushPending(true); render(); },
    perm() {
      if (!('Notification' in window)) { toast('이 브라우저는 알림을 지원하지 않아요'); return; }
      Notification.requestPermission().then(p => toast(p === 'granted' ? '✅ 알림 권한이 허용됐어요' : '⚠ 알림 권한: ' + p));
    },
    'clear-alerts'() { mut(s => { s.alerts = []; }); render(); },
    backup() {
      download(`price-tracker-backup-${Date.now()}.json`, JSON.stringify({ app: APP, v: 2, exported: Date.now(), state: load() }, null, 1), 'application/json');
    },
    'restore-click'() { $('rf').click(); },
    csv() { download(`price-tracker-${Date.now()}.csv`, makeCsv(), 'text/csv;charset=utf-8'); },
    reset() { ask('모든 상품·기록·설정을 지울까요? (되돌릴 수 없어요)', () => { save(defaults()); ui.view = 'list'; render(); toast('초기화했어요'); }); },
    'dlg-yes'() { const f = ui.dlg && ui.dlg.yes; ui.dlg = null; render(); if (f) f(); },
    'dlg-no'() { ui.dlg = null; render(); },
    gprev() { ui.g = Math.max(0, ui.g - 1); render(); },
    gnext() { ui.g = Math.min(2, ui.g + 1); render(); },
    gstart(t) {
      finishGuide();
      const m = t.dataset.m;
      if (m) { setView('add'); A.mode({ dataset: { m } }); } else { setView('list'); }
    }
  };

  function onClick(e) {
    const t = e.target.closest('[data-act]');
    if (!t) return;
    const fn = A[t.dataset.act];
    if (!fn) return;
    try {
      const r = fn(t, e);
      if (r && typeof r.catch === 'function') r.catch(err => { console.error('[가격 추적기]', err); toast('⚠ 오류: ' + err.message); });
    } catch (err) { console.error('[가격 추적기]', err); toast('⚠ 오류: ' + err.message); }
  }

  function onInput(e) {
    const t = e.target, act = t.dataset && t.dataset.act;
    if (t.dataset && t.dataset.f && ui.add) ui.add.dirty = true;
    if (act === 'imgurl') { ui.add.imgUrl = t.value; }
    else if (act === 'q') { ui.add.q = t.value; $('scanlist').innerHTML = scanListHTML(); }
    else if (act === 'opacity') { const v = clamp(+t.value, 20, 100) / 100; mut(s => { s.settings.opacity = v; }); host.style.setProperty('--o', v); const o = $('opv'); if (o) o.textContent = Math.round(v * 100) + '%'; }
    else if (act === 'winop') { const v = clamp(+t.value, 40, 100) / 100; mut(s => { s.settings.winOpacity = v; }); win.style.opacity = v; const o = $('wov'); if (o) o.textContent = Math.round(v * 100) + '%'; }
    else if (act === 'color') { mut(s => { s.settings.color = t.value; }); host.style.setProperty('--c', t.value); }
  }

  function onChange(e) {
    const t = e.target, act = t.dataset && t.dataset.act;
    if (act === 'dur' || act === 'durunit') {
      const k = t.dataset.k;
      const num = shadow.querySelector(`[data-act="dur"][data-k="${k}"]`), un = shadow.querySelector(`[data-act="durunit"][data-k="${k}"]`);
      let ms = Math.max(0, Math.round(parseFloat(num.value) || 0)) * parseInt(un.value, 10);
      if (k === 'refreshMs' && ms > 0 && ms < MIN_REFRESH) { ms = MIN_REFRESH; toast('자동 갱신은 최소 30초예요'); }
      mut(s => { s.settings[k] = ms; if (k === 'refreshMs') s.settings.lastAuto = Date.now(); });
      render();
    } else if (act === 'chk') {
      const k = t.dataset.k, v = t.checked;
      mut(s => { s.settings[k] = v; });
    } else if (t.id === 'rf' && t.files && t.files[0]) {
      const fr = new FileReader();
      fr.onload = () => {
        try {
          const o = JSON.parse(fr.result);
          if (!o || o.app !== APP || !o.state || !Array.isArray(o.state.items)) throw new Error('형식 불일치');
          ask(`백업 파일(상품 ${o.state.items.length}개)로 현재 데이터를 덮어쓸까요?`, () => { save(o.state); ui.view = 'list'; render(); toast('♻ 복원했어요'); });
        } catch (err) { toast('⚠ 올바른 백업 파일이 아니에요'); }
      };
      fr.readAsText(t.files[0]);
      t.value = '';
    }
  }

  /* ------------------------------------------------------------------ *
   * 9. 초기화
   * ------------------------------------------------------------------ */
  function init() {
    const job = bgJob();
    if (job) { runPageCheck(job); return; } // 확인용 탭: 화면(아이콘/가이드) 없이 가격만 기록하고 스스로 닫음
    if (document.getElementById('pt-host')) return;
    host = document.createElement('div');
    host.id = 'pt-host';
    host.style.cssText = 'position:static;display:block;width:0;height:0';
    shadow = host.attachShadow({ mode: 'open' });
    shadow.innerHTML = `<style>${CSS}</style>
      <button id="fab" title="가격 추적기">${CART}</button>
      <div class="win" id="win" style="display:none">
        <div class="hd" id="hd"><b>🛒 가격 추적기</b><span class="by">by Apious</span>
          <button class="tab" data-act="tab" data-v="list">📋 목록</button><button class="tab" data-act="tab" data-v="add">➕ 추가</button><button class="tab" data-act="tab" data-v="alerts">🔔 알림</button><button class="tab" data-act="tab" data-v="settings">⚙ 설정</button><button class="tab" data-act="tab" data-v="guide">❓ 가이드</button>
          <span class="sp"></span><button class="x" data-act="minimize" title="접기/펴기">－</button><button class="x" data-act="close" title="닫기">✕</button></div>
        <div class="bd" id="bd"></div>
        <div class="ftr">만든이 <b>Apious</b> · 문의 <a href="${SITE}" target="_blank" rel="noopener">Apious.tistory.com</a> · v${VER}</div>
        <div id="dlg"></div>
        <div class="rz" id="rz" title="크기 조절"></div>
      </div>
      <div id="toast"></div>`;
    document.documentElement.appendChild(host);
    fab = $('fab'); win = $('win');

    shadow.addEventListener('click', onClick);
    shadow.addEventListener('input', onInput);
    shadow.addEventListener('change', onChange);
    document.addEventListener('keydown', e => { if (e.key === 'Escape' && ui.open) closePanel(); });
    window.addEventListener('resize', () => { if (ui.open) placeWin(); });

    /* 창 이동 */
    const hd = $('hd');
    let dg = null;
    hd.addEventListener('pointerdown', e => {
      if (e.target.closest('button,a')) return;
      const r = win.getBoundingClientRect();
      dg = { x: e.clientX, y: e.clientY, l: r.left, t: r.top };
      hd.setPointerCapture(e.pointerId);
    });
    hd.addEventListener('pointermove', e => {
      if (!dg) return;
      win.style.left = clamp(dg.l + e.clientX - dg.x, 80 - win.offsetWidth, innerWidth - 80) + 'px';
      win.style.top = clamp(dg.t + e.clientY - dg.y, 0, innerHeight - 40) + 'px';
    });
    hd.addEventListener('pointerup', () => { if (dg) { dg = null; saveWin(); } });
    hd.addEventListener('dblclick', e => { if (!e.target.closest('button,a')) A.minimize(); });

    /* 창 크기 조절 */
    const rz = $('rz');
    let rs = null;
    rz.addEventListener('pointerdown', e => {
      const r = win.getBoundingClientRect();
      rs = { x: e.clientX, y: e.clientY, w: r.width, h: r.height, l: r.left, t: r.top };
      rz.setPointerCapture(e.pointerId); e.stopPropagation();
    });
    rz.addEventListener('pointermove', e => {
      if (!rs) return;
      win.style.width = clamp(rs.w + e.clientX - rs.x, 320, innerWidth - Math.max(0, rs.l)) + 'px';
      win.style.height = clamp(rs.h + e.clientY - rs.y, 160, innerHeight - Math.max(0, rs.t)) + 'px';
    });
    rz.addEventListener('pointerup', () => { if (rs) { rs = null; saveWin(); } });

    /* 아이콘 이동 / 클릭 */
    let drag = null;
    fab.addEventListener('pointerdown', e => {
      drag = { x: e.clientX, y: e.clientY, r: parseFloat(fab.style.right) || 18, b: parseFloat(fab.style.bottom) || 90, moved: false };
      fab.setPointerCapture(e.pointerId);
    });
    fab.addEventListener('pointermove', e => {
      if (!drag) return;
      const dx = e.clientX - drag.x, dy = e.clientY - drag.y;
      if (Math.abs(dx) + Math.abs(dy) > 6) drag.moved = true;
      if (drag.moved) {
        fab.style.right = clamp(drag.r - dx, 4, innerWidth - 56) + 'px';
        fab.style.bottom = clamp(drag.b - dy, 4, innerHeight - 56) + 'px';
      }
    });
    fab.addEventListener('pointerup', () => {
      if (!drag) return;
      const mv = drag.moved; drag = null;
      if (mv) mut(s => { s.settings.pos = { right: parseFloat(fab.style.right), bottom: parseFloat(fab.style.bottom) }; });
      else if (ui.open) closePanel(); else openPanel('list');
    });

    applyStyle();
    if (load().settings.firstRun && !document.hidden) setTimeout(() => { if (!ui.open) openPanel('guide'); }, 700);

    if (typeof GM_registerMenuCommand === 'function') {
      GM_registerMenuCommand('🛒 가격 추적기 열기', () => openPanel('list'));
      GM_registerMenuCommand('🙈 이 사이트에서 아이콘 숨김/표시', () => { A['toggle-hide'](); });
    }

    runPageCheck();
    setTimeout(tick, 3000);
    setInterval(tick, 5000);
  }

  if (document.body) init(); else window.addEventListener('DOMContentLoaded', init);
})();

/* ===== Webtoon-List-Helper-v0.3.16.js ===== */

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

/* ===== Action-Timer-v1.5.0.js ===== */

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
