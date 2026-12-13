// ==UserScript==
// @name         Actes per a l'editor de partits
// @namespace    jana-visor-partits
// @version      1.7.1
// @description  Segueix partits en directe amb avisos discrets. Desa l'acta jugada a jugada dels partits que obres a basquetcatala.cat i la passa a l'editor de partits. També desa els resultats dels grups que obres i, en tornar a la web de lliga, els publica per a tothom.
// @match        https://www.basquetcatala.cat/*
// @match        https://user15151515.github.io/basquet/lliga/*
// @match        file:///*editor-partits.html*
// @match        file:///*visor-partits.html*
// @updateURL    https://raw.githubusercontent.com/user15151515/basquet/main/actes-visor.user.js
// @downloadURL  https://raw.githubusercontent.com/user15151515/basquet/main/actes-visor.user.js
// @grant        GM_getValue
// @grant        GM_setValue
// @grant        GM_listValues
// @grant        GM_addValueChangeListener
// @grant        unsafeWindow
// @grant        GM_openInTab
// @grant        GM_deleteValue
// @grant        GM_xmlhttpRequest
// @grant        GM_registerMenuCommand
// @grant        GM_notification
// @connect      api.github.com
// @connect      streaming.optimalwayconsulting.com
// @connect      www.basquetcatala.cat
// @connect      d1wppq8sjja81z.cloudfront.net
// @connect      *
// @run-at       document-start
// ==/UserScript==

(function () {
  'use strict';
  const SRC = 'actes-visor';

  /* ================= Lliga: resultats per a tothom ================= */
  // A basquetcatala.cat/competicions/resultats/... es desa el que ja s'ha carregat (cap petició).
  // A la web de lliga es passa la còpia i es publica a lliga/dades.json amb el token de GitHub de l'editor.
  const REPO = 'user15151515/basquet', LFILE = 'lliga/dades.json', MAX_CAPS = 12;
  const setToken = () => {
    const t = prompt('Token de GitHub (el mateix de l\'editor de partits):', '');
    if (t == null) return;
    if (t.trim()) GM_setValue('gh', t.trim()); else GM_deleteValue('gh');
    if (location.hostname === 'user15151515.github.io') location.reload();
  };
  if (typeof GM_registerMenuCommand === 'function') GM_registerMenuCommand('Token de GitHub per a la lliga…', setToken);
  const onReady = f => { if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', f); else f(); };
  function pill(id, text, ok, onclick) {
    let el = document.getElementById(id);
    if (!el) {
      el = document.createElement('div'); el.id = id;
      el.style.cssText = 'position:fixed;left:14px;bottom:14px;z-index:2147483647;font:12px/1.3 system-ui,sans-serif;color:#fff;padding:7px 11px;border-radius:6px;opacity:.92;max-width:300px;transition:opacity .5s';
      document.body.appendChild(el);
    }
    el.textContent = text; el.style.background = ok ? '#1d7a3a' : '#8a3b17';
    el.style.cursor = onclick ? 'pointer' : ''; el.onclick = onclick || null;
    clearTimeout(el.__t); el.style.opacity = '.92';
    if (ok) el.__t = setTimeout(() => { el.style.opacity = '0'; }, 4000);
  }

  if (location.hostname === 'www.basquetcatala.cat' && /^\/competicions\/resultats\//.test(location.pathname)) {
    const grab = () => {
      if (!document.body || !document.querySelector('.rowsJornada')) return false;
      const doc = document.documentElement.cloneNode(true);
      doc.querySelectorAll('script,style,link,noscript,iframe,svg,img,#lliga-badge').forEach(e => e.remove());
      const g = (location.pathname.match(/resultats\/(\d+)/) || [])[1] || '';
      GM_setValue('cap:' + location.pathname.replace(/\/+$/, ''), { g, url: location.href, at: Date.now(), html: doc.outerHTML });
      const all = GM_listValues().filter(k => k.startsWith('cap:')).map(k => [k, (GM_getValue(k) || {}).at || 0]).sort((a, b) => b[1] - a[1]);
      all.slice(MAX_CAPS).forEach(([k]) => GM_deleteValue(k));
      const n = document.querySelectorAll('.rowsJornada').length;
      pill('lliga-badge', `✓ Partits desats per a la lliga (${n} ${n === 1 ? 'jornada' : 'jornades'})`, true);
      return true;
    };
    onReady(() => { if (!grab()) { let n = 0; const t = setInterval(() => { if (grab() || ++n > 20) clearInterval(t); }, 500); } });
  }

  if (location.hostname === 'user15151515.github.io') {
    const send = (type, data) => document.dispatchEvent(new CustomEvent(type, { detail: JSON.stringify(data) }));
    const caps = () => GM_listValues().filter(k => k.startsWith('cap:')).map(k => GM_getValue(k)).filter(Boolean).sort((a, b) => a.at - b.at);
    const hello = () => send('lliga-pong', { caps: caps(), token: !!GM_getValue('gh', '') });
    document.addEventListener('lliga-ping', hello);
    document.addEventListener('lliga-token', setToken);
    // La web avisa de com ha anat: aquí es mostra el senyal
    document.addEventListener('lliga-estat', e => {
      let q; try { q = JSON.parse(e.detail); } catch (_) { return; }
      onReady(() => pill('lliga-badge', q.text, q.ok, q.token ? setToken : null));
    });
    const b64e = t => { const b = new TextEncoder().encode(t); let x = ''; for (let i = 0; i < b.length; i += 0x8000) x += String.fromCharCode.apply(null, b.subarray(i, i + 0x8000)); return btoa(x); };
    const b64d = t => new TextDecoder().decode(Uint8Array.from(atob(t.replace(/\s/g, '')), c => c.charCodeAt(0)));
    const api = (method, body) => new Promise((res, rej) => GM_xmlhttpRequest({
      method, url: `https://api.github.com/repos/${REPO}/contents/${LFILE}` + (method === 'GET' ? '?ref=main&t=' + Date.now() : ''),
      headers: { Authorization: 'Bearer ' + GM_getValue('gh', ''), Accept: 'application/vnd.github+json', 'X-GitHub-Api-Version': '2022-11-28', 'Content-Type': 'application/json' },
      data: body ? JSON.stringify(body) : undefined, timeout: 20000,
      onload: r => res(r), onerror: () => rej(new Error('sense connexió')), ontimeout: () => rej(new Error('sense connexió'))
    }));
    async function publish(lligues) {
      if (!GM_getValue('gh', '')) throw new Error('falta el token');
      for (let tries = 0; tries < 3; tries++) {
        const g = await api('GET');
        let cur = { v: 1, lligues: {} }, sha;
        if (g.status === 200) { const j = JSON.parse(g.responseText); sha = j.sha; try { cur = JSON.parse(b64d(j.content)); } catch (_) { /* es refà */ } cur.lligues = cur.lligues || {}; }
        else if (g.status === 401) throw new Error('el token no és vàlid');
        else if (g.status !== 404) throw new Error('GitHub ' + g.status);
        let ch = false;
        for (const k in lligues) { const o = cur.lligues[k]; if (!o || (o.at || 0) < (lligues[k].at || 0)) { cur.lligues[k] = lligues[k]; ch = true; } }
        if (!ch) return 'igual';
        const body = { message: 'Lliga: actualitza ' + Object.keys(lligues).join(', '), content: b64e(JSON.stringify(cur)), branch: 'main' };
        if (sha) body.sha = sha;
        const p = await api('PUT', body);
        if (p.status === 200 || p.status === 201) return 'ok';
        if (p.status === 409 || p.status === 422) continue;
        if (p.status === 401) throw new Error('el token no és vàlid');
        if (p.status === 403 || p.status === 404) throw new Error('el token no té permís d\'escriptura');
        throw new Error('GitHub ' + p.status);
      }
      throw new Error('no s\'ha pogut desar');
    }
    document.addEventListener('lliga-publica', e => {
      let q; try { q = JSON.parse(e.detail); } catch (_) { return; }
      publish(q.lligues || {}).then(r => send('lliga-publicat', { ok: true, r }), err => send('lliga-publicat', { ok: false, err: err.message }));
    });
    onReady(hello);
    return;
  }

  /* ================= Visor (fitxer local) ================= */
  if (location.protocol === 'file:') {
    // El token de GitHub de l'editor també serveix per publicar la lliga
    try { const t = (unsafeWindow.localStorage || localStorage).getItem('visor.gh'); if (t && t !== GM_getValue('gh', '')) GM_setValue('gh', t); } catch (_) { /* res */ }
    const all = () => {
      const out = {};
      for (const k of GM_listValues()) if (k.startsWith('acta:')) { const v = GM_getValue(k); if (v) out[v.id] = v; }
      return out;
    };
    const send = actes => window.postMessage({ source: SRC, type: 'actes', actes }, '*');
    window.addEventListener('message', e => { if (e.data && e.data.source === 'visor' && e.data.type === 'hola') send(all()); });
    const start = () => send(all());
    if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', start); else start();
    // Quan es desa una acta nova amb el visor obert, s'hi envia de seguida
    if (typeof GM_addValueChangeListener === 'function') GM_addValueChangeListener('ultima', () => send(all()));
    return;
  }

  /* ================= basquetcatala.cat ================= */
  // Només llegeix les respostes que la mateixa pàgina rep (no fa cap petició ni toca cap credencial).
  const W = unsafeWindow;
  const pageId = () => { const m = location.pathname.match(/\/estadistica\/partit\/([\w-]+)/); return m ? m[1] : null; };
  const buf = {}; // id -> {header, events, seen:Set}

  function isEventList(a) { return Array.isArray(a) && a.length > 0 && a.some(x => x && typeof x === 'object' && 'eventTypeCode' in x && 'period' in x); }
  function findEvents(j) {
    if (!j || typeof j !== 'object') return null;
    if (isEventList(j)) return j;
    for (const k of ['playByPlay', 'content', 'data', 'items', 'events']) if (isEventList(j[k])) return j[k];
    if (j.pbp && isEventList(j.pbp.playByPlay)) return j.pbp.playByPlay;
    return null;
  }
  function findHeader(j) {
    if (!j || typeof j !== 'object') return null;
    const h = j.header && j.header.localTeam ? j.header : (j.localTeam && j.visitorTeam ? j : null);
    return h && h.localTeam && h.localTeam.name ? h : null;
  }
  function uuidFrom(url) { const m = String(url).match(/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/i); return m ? m[0] : null; }

  // Escuts: es busquen adreces d'imatge dins de qualsevol resposta que parli d'un equip
  const IMG_RE = /^(https?:)?\/\/[^\s"']+\.(png|jpe?g|svg|webp|gif)(\?[^\s"']*)?$/i;
  const logoHits = {}; // clau (uuid o nom en majúscules) -> url
  function scanLogos(o, depth) {
    if (!o || typeof o !== 'object' || depth > 6) return;
    if (Array.isArray(o)) { for (const x of o) scanLogos(x, depth + 1); return; }
    let img = null;
    for (const [k, v] of Object.entries(o)) if (typeof v === 'string' && (IMG_RE.test(v) || (/logo|escut|shield|crest|badge|image|img/i.test(k) && /^(https?:)?\/\//.test(v)))) { img = v; break; }
    if (img) for (const k of ['uuid', 'teamUuid', 'clubUuid', 'id', 'name', 'teamName', 'clubName']) if (typeof o[k] === 'string') logoHits[o[k].toUpperCase()] = img;
    for (const v of Object.values(o)) if (v && typeof v === 'object') scanLogos(v, depth + 1);
  }
  function logosFor(h) {
    if (!h) return null;
    const out = {};
    for (const t of [h.localTeam, h.visitorTeam]) {
      if (!t) continue;
      const u = logoHits[(t.uuid || '').toUpperCase()] || logoHits[(t.name || '').toUpperCase()] || domLogo(t.name);
      if (u) out[t.uuid] = u.startsWith('//') ? 'https:' + u : u;
    }
    return Object.keys(out).length ? out : null;
  }
  // A la pàgina: imatge (o fons) a prop del text amb el nom de l'equip
  function domLogo(name) {
    if (!name || !document.body) return null;
    const N = name.trim().toUpperCase();
    const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
    let n;
    while ((n = walker.nextNode())) {
      if (n.nodeValue.trim().toUpperCase() !== N) continue;
      let el = n.parentElement;
      for (let up = 0; up < 4 && el; up++, el = el.parentElement) {
        const img = el.querySelector('img[src]');
        if (img && !/sprite|icon/i.test(img.src)) return img.src;
        for (const d of el.querySelectorAll('[style*="background-image"]')) { const m = d.style.backgroundImage.match(/url\(["']?([^"')]+)/); if (m) return m[1]; }
      }
    }
    return null;
  }
  function handle(url, j, req) {
    if (j && Array.isArray(j.moves) && liveId()) { liveData(liveId(), j); return; }
    try { scanLogos(j, 0); } catch (_) { /* res */ }
    const evs = findEvents(j), head = findHeader(j);
    if (!evs && !head) { const id0 = pageId(); if (id0 && buf[id0]) save(id0, buf[id0]); return; }
    const id = pageId() || uuidFrom(url);
    if (!id) return;
    const b = buf[id] || (buf[id] = Object.assign({ header: null, events: [], seen: new Set() }, load(id)));
    if (head) b.header = head;
    if (evs && req) lastReq[id] = req;
    if (evs) lastPbpAt[id] = Date.now();
    // Jugades noves: no vistes i no anteriors a l'última que ja hi havia (si es carreguen jugades antigues no s'avisa)
    const prevMax = b.events.reduce((m, e) => Math.max(m, gt(e)), -1);
    const fresh = evs ? evs.filter(e => !b.seen.has(evKey(e)) && gt(e) >= prevMax) : [];
    // La llista sencera (comença amb l'inici del 1r quart) substitueix el que hi hagués: així no es perd cap jugada
    if (evs && evs.some(e => e.eventTypeCode === 'INIPER' && e.period === 1)) { b.events = evs.slice(); b.seen = new Set(evs.map(evKey)); }
    else if (evs) for (const e of evs) {
      const key = evKey(e);
      if (b.seen.has(key)) continue;
      b.seen.add(key); b.events.push(e);
    }
    save(id, b);
    if (evs) followEvents(id, fresh, b);
  }
  const lastReq = {}, lastPbpAt = {};
  const evKey = e => e.eventUuid || JSON.stringify([e.period, e.minute, e.second, e.eventTypeCode, e.eventTypeId, e.eventSubTypeId, e.uuid, e.teamUuid, e.localScore, e.visitorScore]);
  function load(id) {
    const v = GM_getValue('acta:' + id);
    if (!v) return {};
    const seen = new Set(v.events.map(evKey));
    return { header: v.header, events: v.events.slice(), seen };
  }
  const gt = e => (e.period <= 4 ? (e.period - 1) * 600 + 600 : 2400 + (e.period - 4) * 300) - ((e.minute || 0) * 60 + (e.second || 0));
  let saveT;
  function save(id, b) {
    clearTimeout(saveT);
    saveT = setTimeout(() => {
      let events = b.events.slice();
      // L'acta es desa de la més antiga a la més nova
      if (events.length > 1 && gt(events[0]) > gt(events[events.length - 1])) events.reverse();
      const complete = events.some(e => e.eventTypeCode === 'INIPER' && e.period === 1);
      const old = GM_getValue('acta:' + id);
      const logos = logosFor(b.header) || (old && old.logos) || null;
      GM_setValue('acta:' + id, { id, v: 2, header: b.header, events, complete, logos, savedAt: new Date().toISOString() });
      GM_setValue('ultima', id + '|' + Date.now());
      badge(events.length, complete, !!b.header);
    }, 400);
  }

  // Hook de fetch i XHR: es llegeix una còpia de la resposta
  try {
    const of = W.fetch;
    if (of && !of.__actesEditorHook) {
      const nf = function () {
        const p = of.apply(this, arguments);
        const a0 = arguments[0], a1 = arguments[1];
        const url = a0 && a0.url ? a0.url : a0;
        let req = null;
        try {
          req = a0 && a0.url ? { url: a0.url, init: { method: a0.method, headers: [...a0.headers], credentials: a0.credentials } }
            : { url: String(a0), init: a1 && typeof a1 === 'object' ? { method: a1.method, headers: a1.headers, credentials: a1.credentials, body: typeof a1.body === 'string' ? a1.body : undefined } : {} };
        } catch (_) { /* res */ }
        p.then(r => { if (r && r.ok && /json/i.test(r.headers.get('content-type') || '')) r.clone().json().then(j => handle(url, j, req)).catch(() => {}); }).catch(() => {});
        return p;
      };
      nf.__actesEditorHook = true; W.fetch = nf;
    }
    const XP = W.XMLHttpRequest && W.XMLHttpRequest.prototype;
    if (XP && !XP.__actesEditorHook) {
      const oo = XP.open, os = XP.send, oh = XP.setRequestHeader;
      XP.open = function (m, url) { this.__visorUrl = url; this.__visorM = m; this.__visorH = []; return oo.apply(this, arguments); };
      XP.setRequestHeader = function (k, v) { try { this.__visorH.push([k, v]); } catch (_) { /* res */ } return oh.apply(this, arguments); };
      XP.send = function (body) {
        const req = { url: String(this.__visorUrl), init: { method: this.__visorM, headers: this.__visorH || [], credentials: this.withCredentials ? 'include' : 'same-origin', body: typeof body === 'string' ? body : undefined } };
        this.addEventListener('load', () => {
          try {
            let j = this.response;
            if (this.responseType === '' || this.responseType === 'text') { const t = this.responseText; if (!t || (t[0] !== '{' && t[0] !== '[')) return; j = JSON.parse(t); }
            if (j && typeof j === 'object') handle(this.__visorUrl, j, req);
          } catch (_) { /* no és JSON */ }
        });
        return os.apply(this, arguments);
      };
      XP.__actesEditorHook = true;
    }
  } catch (_) { /* res */ }

  // Si en uns segons no ha arribat la jugada a jugada, s'avisa
  let lastPath = null;
  setInterval(() => {
    const id = pageId();
    if (!id || location.pathname === lastPath) return;
    lastPath = location.pathname;
    setTimeout(() => {
      if (pageId() !== id) return;
      const b = buf[id] || load(id);
      if (b.events && b.events.length && b.header && !(GM_getValue('acta:' + id) || {}).logos) { buf[id] = buf[id] || Object.assign({ seen: new Set() }, b); save(id, buf[id]); }
      const sv = GM_getValue('acta:' + id);
      if (sv && sv.events && sv.events.length) badge(sv.events.length, !!sv.complete, !!sv.header);
      else if (!b.events || !b.events.length) badge(0, false, false, true);
      else badge(b.events.length, b.events.some(e => e.eventTypeCode === 'INIPER' && e.period === 1), !!b.header);
    }, 4000);
  }, 1000);

  /* ---------- Desar moltes actes de cop ---------- */
  const AUTO = location.hash === '#visor-auto';
  // v2: desada amb la llista sencera (les de versions anteriors podien haver perdut alguna jugada)
  const saved = id => { const v = GM_getValue('acta:' + id); return !!(v && v.v >= 2 && v.complete && v.header); };
  // A la pàgina d'un partit: s'obre la pestanya Jugada a jugada i es baixa fins al final sol
  function autoPbp() {
    const id = pageId(); if (!id) return;
    let tries = 0;
    const iv = setInterval(() => {
      tries++;
      if (saved(id)) { clearInterval(iv); return; }
      if (tries > 90) { clearInterval(iv); return; }
      const tab = [...document.querySelectorAll('a,button,li,[role=tab],span,div')].find(el => el.children.length === 0 && /^\s*jugada a jugada\s*$/i.test(el.textContent || ''));
      if (tab && !tab.__visorClicked) { tab.__visorClicked = true; tab.click(); }
      window.scrollTo(0, document.documentElement.scrollHeight);
      for (const el of document.querySelectorAll('div,ul,section,tbody')) if (el.scrollHeight > el.clientHeight + 40 && /(auto|scroll)/.test(getComputedStyle(el).overflowY)) el.scrollTop = el.scrollHeight;
    }, 1000);
  }
  if (AUTO) { if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', autoPbp); else autoPbp(); }

  /* ---------- Seguir el partit en directe: avisos discrets ---------- */
  // Es fa servir la mateixa jugada a jugada que rep la pàgina. Si la pàgina deixa de demanar-la
  // (pestanya en segon pla), es torna a demanar la mateixa adreça cada 20 s mentre se segueix.
  const TIPUS = [
    ['punts', 'Punts', c => /^D[123]$/.test(c)],
    ['quarts', 'Final de quart', c => c === 'FINPER'],
    ['inici', 'Inici de quart', c => c === 'INIPER'],
    ['tm', 'Temps morts', c => c === 'TM'],
    ['faltes', 'Faltes', c => /^(P\d?|T\d*|U\d*|DI?\d*|C\d+)$/.test(c)],
    ['canvis', 'Canvis', c => c === 'IN' || c === 'OUT']
  ];
  const DEF_FOLLOW = { on: false, tipus: { punts: true, quarts: true }, equip: 'tots', so: false };
  const fcfg = id => Object.assign({}, DEF_FOLLOW, GM_getValue('seguir:' + id) || {});
  const fset = (id, c) => GM_setValue('seguir:' + id, c);
  const primed = {};
  const qName = p => p <= 4 ? p + ['', 'r', 'n', 'r', 't'][p] + ' quart' : (p === 5 ? 'la pròrroga' : (p - 4) + 'a pròrroga');
  const clock = e => String(e.minute || 0).padStart(2, '0') + ':' + String(e.second || 0).padStart(2, '0');
  // Nom curt: la paraula principal del nom de l'equip (CB VALL D'EN BAS 1 → Vall, U.E. CLARET A → Claret)
  const SKIP = new Set(['CB', 'CE', 'UE', 'AE', 'AD', 'CD', 'CN', 'BC', 'CEB', 'AEE', 'UD', 'SAD', 'CLUB', 'BASQUET', 'BÀSQUET', 'BASKET', 'BALONCESTO', 'ESPORTIU', 'ESPORTIVA', 'DEPORTIVO', 'ASSOCIACIÓ', 'ASSOCIACIO', 'FUNDACIÓ', 'FUNDACIO', 'ESCOLA', 'UNIÓ', 'UNIO', 'AGRUPACIÓ', 'AGRUPACIO', 'CENTRE', 'SECCIÓ', 'SECCIO', 'DE', 'DEL', 'D', 'LA', 'EL', 'LES', 'ELS', 'I', 'L']);
  const cap = w => w.charAt(0).toUpperCase() + w.slice(1).toLowerCase();
  function short(t) {
    const n = t ? (t.name || t.shortName || '') : '';
    const words = n.replace(/[’']/g, "' ").replace(/\./g, '').split(/[\s\-–,()]+/).map(w => w.replace(/'$/, '')).filter(Boolean);
    const ok = words.filter(w => !SKIP.has(w.toUpperCase()) && !/^\d+$/.test(w) && w.length > 1);
    if (!ok.length) return cap(words[0] || '');
    const i = words.indexOf(ok[0]);
    // Sant Just, Santa Coloma, Sant Cugat: dues paraules
    if (/^(SANT|SANTA|SAN|LA|EL)$/i.test(ok[0]) && words[i + 1]) return cap(ok[0]) + ' ' + cap(words[i + 1]);
    return cap(ok[0]);
  }
  function describe(e, h) {
    const c = e.eventTypeCode;
    const T = h && e.teamUuid ? (e.teamUuid === (h.localTeam || {}).uuid ? h.localTeam : e.teamUuid === (h.visitorTeam || {}).uuid ? h.visitorTeam : null) : null;
    const team = T ? short(T) : '';
    if (/^D[123]$/.test(c)) return `+${c[1]} ${team}`;
    if (c === 'FINPER') return e.period >= 4 && e.localScore !== e.visitorScore ? `Final del ${qName(e.period)}` : `Final del ${qName(e.period)}`;
    if (c === 'INIPER') return `Comença el ${qName(e.period)}`;
    if (c === 'TM') return `Temps mort ${team}`;
    if (c === 'IN' || c === 'OUT') return `Canvi ${team}`;
    return `Falta ${team}`;
  }
  function followEvents(id, fresh, b) {
    if (id !== curId()) return;
    // La primera càrrega de cada pàgina només marca el punt de partida
    if (!primed[id]) { primed[id] = true; return; }
    const c = fcfg(id);
    if (!c.on || !fresh.length) return;
    const h = b.header;
    const team = e => !h ? '' : e.teamUuid === (h.localTeam || {}).uuid ? 'local' : e.teamUuid === (h.visitorTeam || {}).uuid ? 'visitant' : '';
    fresh = fresh.slice().sort((x, y) => gt(x) - gt(y));
    const okTeam = e => c.equip === 'tots' || !team(e) || team(e) === c.equip; // inici/final de quart no tenen equip
    const hits = fresh.filter(e => TIPUS.some(([k, , f]) => c.tipus[k] && f(e.eventTypeCode || '')) && okTeam(e));
    if (!hits.length) return;
    const last = [...fresh].reverse().find(e => e.localScore != null) || hits[hits.length - 1];
    notify(id, h, last, hits.slice(-3).map(e => describe(e, h)));
  }

  // Escuts: es busquen a la pàgina i es guarden com a imatge (per poder-los dibuixar a l'avís)
  const logoMem = {};
  function blobUrl(src) {
    return new Promise(res => {
      try {
        GM_xmlhttpRequest({ method: 'GET', url: src, responseType: 'blob', timeout: 10000,
          onload: r => { if (r.status !== 200 || !r.response) return res(null); const fr = new FileReader(); fr.onload = () => res(fr.result); fr.onerror = () => res(null); fr.readAsDataURL(r.response); },
          onerror: () => res(null), ontimeout: () => res(null) });
      } catch (_) { res(null); }
    });
  }
  const norm = s => String(s || '').normalize('NFD').replace(/[̀-ͯ]/g, '').toUpperCase().replace(/[^A-Z0-9]+/g, ' ').trim();
  const BAD_IMG = /sprite|icon|banner|patroc|sponsor|publi|fcbq|federaci|avatar|foto|player|jugador|flag|bandera/i;
  const okImg = i => {
    if (!i.src || BAD_IMG.test(i.src + ' ' + (i.alt || '') + ' ' + (i.className || ''))) return false;
    if (i.closest('header,nav,footer')) return false;
    const r = i.getBoundingClientRect();
    return r.width >= 16 && r.width <= 260 && r.height >= 16 && r.height <= 260;
  };
  function findLogo(t, side) {
    if (!document.body) return null;
    const imgs = [...document.images].filter(okImg);
    const key = norm(short(t)), full = norm(t.name);
    // 1) imatge amb el nom de l'equip a l'alt o el títol
    let hit = imgs.find(i => { const a = norm((i.alt || '') + ' ' + (i.title || '')); return a && (a.includes(full) || (key && a.includes(key))); });
    if (hit) return hit.src;
    // 2) imatge al costat del text amb el nom
    const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
    let n;
    while ((n = walker.nextNode())) {
      const v = norm(n.nodeValue);
      if (!v || v.length > full.length + 12 || !(v === full || v.includes(full) || (key.length > 3 && v.split(' ').includes(key)))) continue;
      let el = n.parentElement;
      for (let up = 0; up < 4 && el; up++, el = el.parentElement) {
        const img = [...el.querySelectorAll('img')].find(okImg);
        if (img) return img.src;
      }
    }
    // 3) les dues imatges de la mateixa fila més amunt de la pàgina: esquerra = local, dreta = visitant
    const rows = {};
    for (const i of imgs) { const r = i.getBoundingClientRect(); const k = Math.round((r.top + scrollY) / 40); (rows[k] = rows[k] || []).push([r.left, i]); }
    const row = Object.keys(rows).map(Number).sort((a, b) => a - b).map(k => rows[k]).find(r => r.length >= 2);
    if (row) { row.sort((a, b) => a[0] - b[0]); return (side === 'V' ? row[row.length - 1] : row[0])[1].src; }
    return null;
  }
  async function teamLogo(t, side) {
    if (!t) return null;
    const key = 'logo2:' + (t.uuid || t.name);
    if (logoMem[key]) return logoMem[key];
    const kept = GM_getValue(key);
    if (kept) return (logoMem[key] = kept);
    let src = logoHits[String(t.uuid || '').toUpperCase()] || logoHits[String(t.name || '').toUpperCase()] || findLogo(t, side);
    if (!src) return null; // es torna a provar a la propera jugada
    if (src.startsWith('//')) src = 'https:' + src;
    const d = src.startsWith('data:') ? src : await blobUrl(src);
    if (d) { logoMem[key] = d; if (d.length < 400000) GM_setValue(key, d); }
    return d;
  }
  const loadImg = src => new Promise(res => { if (!src) return res(null); const i = new Image(); i.onload = () => res(i); i.onerror = () => res(null); i.src = src; });
  // Imatge de l'avís (2:1, com la mostra Windows): escut · marcador · escut, i a sota la jugada
  async function banner(h, last, line, lL, lV) {
    const W2 = 720, H2 = 360, cv = document.createElement('canvas'); cv.width = W2; cv.height = H2;
    const g = cv.getContext('2d');
    g.fillStyle = '#fff'; g.fillRect(0, 0, W2, H2);
    const [iL, iV] = await Promise.all([loadImg(lL), loadImg(lV)]);
    g.textAlign = 'center'; g.textBaseline = 'middle';
    const cy = 150, S = 130;
    const drawSide = (img, t, cx) => {
      if (img) { const k = Math.min(S / img.width, S / img.height); g.drawImage(img, cx - img.width * k / 2, cy - img.height * k / 2, img.width * k, img.height * k); }
      else { g.fillStyle = '#333'; g.font = '600 34px system-ui,sans-serif'; g.fillText(short(t), cx, cy, 200); }
    };
    drawSide(iL, h && h.localTeam, 150); drawSide(iV, h && h.visitorTeam, W2 - 150);
    g.fillStyle = '#111'; g.font = 'bold 80px system-ui,sans-serif';
    g.fillText(`${last.localScore ?? '-'} - ${last.visitorScore ?? '-'}`, W2 / 2, cy + 4, 250);
    g.fillStyle = '#1d7a3a'; g.font = '600 40px system-ui,sans-serif'; g.fillText(line, W2 / 2, 285, W2 - 120);
    try { return cv.toDataURL('image/png'); } catch (_) { return null; }
  }
  async function notify(id, h, last, lines) {
    const title = `${short(h && h.localTeam) || 'Local'} ${last.localScore ?? '-'} - ${last.visitorScore ?? '-'} ${short(h && h.visitorTeam) || 'Visitant'}`;
    const text = lines.join('\n');
    const [lL, lV] = await Promise.all([teamLogo(h && h.localTeam, 'L'), teamLogo(h && h.visitorTeam, 'V')]);
    toast(h, last, lines, lL, lV);
    if (document.visibilityState === 'visible' && document.hasFocus()) return;
    const c = fcfg(id);
    try {
      if (window.Notification && Notification.permission === 'granted') {
        // Amb els dos escuts es fa la imatge; si no n'hi ha, només text
        const img = lL && lV ? await banner(h, last, lines[lines.length - 1], lL, lV) : null;
        const n = new Notification(title, { body: text, image: img || undefined, tag: 'basquet-' + id, renotify: true, silent: !c.so });
        n.onclick = () => { window.focus(); n.close(); };
        return;
      }
    } catch (_) { /* res */ }
    try {
      if (typeof GM_notification === 'function') GM_notification({ title, text, tag: 'basquet-' + id, silent: !c.so, timeout: 8000, onclick: () => { try { window.focus(); } catch (_) { /* res */ } } });
    } catch (_) { /* res */ }
  }
  // Avís verd discret a baix a la dreta (dins la pàgina): escut · marcador · escut, i a sota la jugada
  function toast(h, last, lines, lL, lV) {
    if (!document.body) return;
    let box = document.getElementById('seguir-toasts');
    if (!box) {
      box = document.createElement('div'); box.id = 'seguir-toasts';
      box.style.cssText = 'position:fixed;right:14px;bottom:52px;z-index:2147483647;display:flex;flex-direction:column;gap:6px;align-items:flex-end;pointer-events:none';
      document.body.appendChild(box);
    }
    const el = document.createElement('div');
    el.style.cssText = 'all:initial;display:block;font:12px/1.35 system-ui,sans-serif;color:#fff;background:#1d7a3a;padding:8px 12px;border-radius:8px;opacity:.95;min-width:170px;max-width:300px;transition:opacity .6s;box-shadow:0 2px 8px rgba(0,0,0,.2);text-align:center';
    const side = (src, t) => {
      if (!src) { const s = document.createElement('span'); s.style.cssText = 'all:initial;font:600 12px system-ui,sans-serif;color:#fff'; s.textContent = short(t); return s; }
      const s = document.createElement('span');
      s.style.cssText = 'all:initial;display:inline-flex;width:26px;height:26px;align-items:center;justify-content:center;border-radius:50%;background:#fff;overflow:hidden;flex:none';
      const i = document.createElement('img'); i.src = src; i.style.cssText = 'all:initial;width:22px;height:22px;object-fit:contain'; s.appendChild(i);
      return s;
    };
    const top = document.createElement('div');
    top.style.cssText = 'all:initial;display:flex;align-items:center;justify-content:center;gap:10px';
    const sc = document.createElement('b');
    sc.style.cssText = 'all:initial;font:bold 17px system-ui,sans-serif;color:#fff';
    sc.textContent = `${last.localScore ?? '-'} - ${last.visitorScore ?? '-'}`;
    top.append(side(lL, h && h.localTeam), sc, side(lV, h && h.visitorTeam));
    const bot = document.createElement('div');
    bot.style.cssText = 'all:initial;display:block;margin-top:4px;font:12px/1.35 system-ui,sans-serif;color:#fff;white-space:pre-line';
    bot.textContent = lines.join('\n');
    el.append(top, bot);
    box.appendChild(el);
    while (box.children.length > 3) box.firstChild.remove();
    setTimeout(() => { el.style.opacity = '0'; setTimeout(() => el.remove(), 700); }, 7000);
  }
  // Botó i panell per triar què avisar
  function followUI() {
    const id = curId();
    let btn = document.getElementById('seguir-btn');
    if (!id) { if (btn) btn.remove(); const p = document.getElementById('seguir-panel'); if (p) p.remove(); return; }
    if (!document.body) return;
    const c = fcfg(id);
    if (!btn) {
      btn = document.createElement('button'); btn.id = 'seguir-btn';
      btn.style.cssText = 'position:fixed;right:14px;bottom:14px;z-index:2147483647;font:12px/1.3 system-ui,sans-serif;color:#fff;padding:7px 11px;border:0;border-radius:6px;opacity:.9;cursor:pointer';
      btn.onclick = () => { try { if (window.Notification && Notification.permission === 'default') Notification.requestPermission(); } catch (_) { /* res */ } panel(true); };
      document.body.appendChild(btn);
    }
    btn.dataset.id = id;
    btn.textContent = c.on ? '🔔 Seguint el partit' : '🔔 Seguir el partit';
    btn.style.background = c.on ? '#1d7a3a' : '#0b0b0b';
  }
  function panel(toggle) {
    const id = curId(); if (!id) return;
    let p = document.getElementById('seguir-panel');
    if (p && toggle) { p.remove(); return; }
    const c = fcfg(id), h = liveHead[id] || (buf[id] && buf[id].header) || (GM_getValue('acta:' + id) || {}).header;
    if (!p) {
      p = document.createElement('div'); p.id = 'seguir-panel';
      p.style.cssText = 'position:fixed;right:14px;bottom:52px;z-index:2147483647;font:12px/1.5 system-ui,sans-serif;color:#111;background:#fff;padding:10px 12px;border-radius:8px;box-shadow:0 4px 18px rgba(0,0,0,.22);min-width:200px;max-width:260px;max-height:calc(100vh - 70px);overflow-y:auto;box-sizing:border-box;text-align:left';
      // Dins un shadow root perquè els estils de la web no el desmuntin
      p.attachShadow({ mode: 'open' });
      document.body.appendChild(p);
    }
    const r = p.shadowRoot;
    const chk = (k, l, v) => `<label style="display:block;cursor:pointer"><input type="checkbox" data-k="${k}" ${v ? 'checked' : ''} style="margin:0 6px 0 0;vertical-align:-2px">${l}</label>`;
    const opt = (v, l) => `<option value="${v}" ${c.equip === v ? 'selected' : ''}>${l}</option>`;
    const esc = t => String(t || '').replace(/[&<>"]/g, m => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[m]));
    r.innerHTML = `<style>:host{all:initial}*{box-sizing:border-box;font:12px/1.5 system-ui,sans-serif;color:#111}label{display:block;cursor:pointer;margin:0;padding:1px 0}input{width:auto;height:auto;margin:0 6px 0 0;vertical-align:-2px;position:static;opacity:1;appearance:auto}select{display:block;height:auto;padding:2px}</style>`
      + `<div style="font-weight:600;margin-bottom:4px">Avisar quan hi hagi</div>`
      + TIPUS.map(([k, l]) => chk(k, l, c.tipus[k])).join('')
      + `<select data-equip style="margin:6px 0 4px;width:100%;font:inherit">${opt('tots', 'Tots dos equips')}${opt('local', esc(h && h.localTeam ? h.localTeam.name : 'Local'))}${opt('visitant', esc(h && h.visitorTeam ? h.visitorTeam.name : 'Visitant'))}</select>`
      + chk('_so', 'Amb so', c.so)
      + `<button data-go style="margin-top:8px;width:100%;font:inherit;color:#fff;background:${c.on ? '#8a3b17' : '#1d7a3a'};border:0;border-radius:5px;padding:6px;cursor:pointer">${c.on ? 'Deixar de seguir' : 'Seguir'}</button>`;
    const read = () => {
      const n = fcfg(id);
      r.querySelectorAll('input[data-k]').forEach(i => { if (i.dataset.k === '_so') n.so = i.checked; else n.tipus[i.dataset.k] = i.checked; });
      n.equip = r.querySelector('select').value;
      return n;
    };
    r.onchange = () => { fset(id, read()); };
    r.querySelector('[data-go]').onclick = () => {
      const n = read(); n.on = !n.on; fset(id, n);
      p.remove(); followUI();
      if (n.on) {
        if (window.Notification && Notification.permission === 'default') Notification.requestPermission();
        pill('seguir-ok', '✓ Seguint el partit. Deixa aquesta pestanya oberta.', true);
        const el = document.getElementById('seguir-ok'); if (el) { el.style.left = 'auto'; el.style.right = '14px'; el.style.bottom = '52px'; }
      }
    };
  }
  setInterval(followUI, 1500);
  // Si la pàgina no torna a demanar la jugada a jugada, es demana la mateixa adreça
  setInterval(() => {
    const id = pageId();
    if (!id || id !== curId() || !fcfg(id).on || !lastReq[id] || Date.now() - (lastPbpAt[id] || 0) < 18000) return;
    const r = lastReq[id];
    lastPbpAt[id] = Date.now();
    try { W.fetch(r.url, Object.assign({}, r.init, { cache: 'no-store' })).catch(() => {}); } catch (_) { /* res */ }
  }, 20000);


  /* ---------- Partits en directe (/estadistica/directe/ID) ---------- */
  // La Federació dona tot el directe a streaming.optimalwayconsulting.com/fcbq/streaming/match-id/ID
  // (jugades a "moves", de la més antiga a la més nova). Es llegeix cada 10 s mentre la pàgina és oberta.
  const liveId = () => { const m = location.pathname.match(/\/estadistica\/directe\/(\d+)/); return m ? m[1] : null; };
  const curId = () => pageId() || (liveId() ? 'd' + liveId() : null);
  const LIVE_API = 'https://streaming.optimalwayconsulting.com/fcbq/streaming/match-id/';
  const liveHead = {}, liveSeen = {};
  function liveCode(m) {
    const t = m.move || '', k = m.idMove;
    let x;
    if ((x = t.match(/^Cistella de ([123])/i))) return 'D' + x[1];
    if (k === 92 || k === 93 || k === 94) return 'D' + (k - 91);
    if (k === 116 || /final de per[ií]ode/i.test(t)) return 'FINPER';
    if (/inici de per[ií]ode|comen[cç]a/i.test(t)) return 'INIPER';
    if (k === 113 || /temps mort/i.test(t)) return 'TM';
    if (k === 112 || /entra al camp/i.test(t)) return 'IN';
    if (k === 115 || /surt del camp/i.test(t)) return 'OUT';
    if (m.foulNumber != null || /falta|personal|t[eè]cnica|antiesportiva|desqualificant/i.test(t)) return 'P';
    return 'X' + (k || '');
  }
  function liveData(mid, j) {
    if (!j || !Array.isArray(j.moves) || String(j.idMatchIntern) !== String(mid)) return;
    const id = 'd' + mid, T = {};
    try { scanLogos(j.teams, 0); } catch (_) { /* res */ }
    const col = v => { v = String(v || '').trim(); return /^\d+\s*,\s*\d+\s*,\s*\d+$/.test(v) ? 'rgb(' + v + ')' : /^(#|rgb)/i.test(v) ? v : /^[0-9a-f]{6}$/i.test(v) ? '#' + v : null; };
    for (const t of j.teams || []) T[t.teamIdIntern] = { uuid: String(t.teamIdIntern), name: t.name, shortName: t.shortName, color: col(t.colorRgb) };
    const h = liveHead[id] = { localTeam: T[j.localId] || { uuid: String(j.localId), name: 'Local' }, visitorTeam: T[j.visitId] || { uuid: String(j.visitId), name: 'Visitant' } };
    const seen = liveSeen[id] || (liveSeen[id] = new Set());
    const fresh = [];
    for (const m of j.moves) {
      const key = m.eventUuid || [m.idMove, m.period, m.min, m.sec, m.idTeam, m.actorId, m.actorName, m.score, m.timestamp].join('|');
      if (seen.has(key)) continue;
      seen.add(key);
      const sc = String(m.score || '').split('-');
      fresh.push({ eventTypeCode: liveCode(m), period: m.period, minute: m.min, second: m.sec, teamUuid: m.idTeam ? String(m.idTeam) : '',
        actorName: m.actorName, localScore: sc.length === 2 ? +sc[0] : null, visitorScore: sc.length === 2 ? +sc[1] : null });
    }
    followEvents(id, fresh, { header: h });
  }
  let livePolling = false;
  async function livePoll() {
    const mid = liveId();
    if (!mid || livePolling) return;
    livePolling = true;
    try {
      const r = await fetch(LIVE_API + mid + '?t=' + Date.now(), { cache: 'no-store' });
      if (r.ok) liveData(mid, await r.json());
    } catch (_) { /* es torna a provar */ }
    livePolling = false;
  }
  setInterval(livePoll, 10000);
  onReady(livePoll);

  // Indicador discret a la pàgina del partit
  function badge(n, complete, hasHeader, empty) {
    const run = () => {
      let el = document.getElementById('visor-acta-badge');
      if (!el) {
        el = document.createElement('div'); el.id = 'visor-acta-badge';
        el.style.cssText = 'position:fixed;left:14px;bottom:14px;z-index:2147483647;font:12px/1.3 system-ui,sans-serif;background:#0b0b0b;color:#fff;padding:7px 11px;border-radius:6px;opacity:.88;max-width:300px';
        document.body.appendChild(el);
      }
      el.textContent = empty ? 'Encara no s\'ha rebut l\'acta: recarrega la pàgina'
        : complete && hasHeader ? `Acta desada per al visor · ${n} accions`
        : !complete ? `Acta desada en part (${n} accions). Recarrega la pàgina per completar-la.`
        : `Acta desada (${n} accions). Falta la capçalera del partit: recarrega la pàgina.`;
      el.style.background = complete && hasHeader ? '#0b0b0b' : '#8a3b17';
    };
    if (document.body) run(); else document.addEventListener('DOMContentLoaded', run);
  }
})();
