// ==UserScript==
// @name         Price Tracker KR
// @name:ko      가격 추적기 KR
// @version      1.1.3
// @description  국내 쇼핑몰 상품의 가격(정가/할인가)을 추적하고 변동 그래프와 알림으로 알려주는 사용자 스크립트
// @author       Apious
// @namespace    https://Apious.tistory.com
// @homepageURL  https://Apious.tistory.com
// @supportURL   https://Apious.tistory.com
// @grant        GM_getValue
// @grant        GM_notification
// @grant        GM_openInTab
// @grant        GM_registerMenuCommand
// @grant        GM_setValue
// @grant        GM_xmlhttpRequest
// @connect      *
// @match        *://*/*
// @run-at       document-idle
// @noframes
// ==/UserScript==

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
