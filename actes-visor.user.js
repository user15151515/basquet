// ==UserScript==
// @name         FCBQ Scripts
// @namespace    jana-visor-partits
// @version      2.9.4
// @description  Segueix partits en directe amb avisos discrets. Desa l'acta jugada a jugada dels partits que obres a basquetcatala.cat i la passa a l'editor de partits. També desa els resultats dels grups que obres i, en tornar a la web de lliga, els publica per a tothom. A "Resultats d'altres temporades": un sol cercador de jugadors/es (amb fitxa), clubs i equips. Equips i lligues seguides (pàgina del club i web basquet). Exportar lliga i equip per a IA (⇩ IA a la pàgina de l'equip).
// @match        https://www.basquetcatala.cat/*
// @match        https://user15151515.github.io/basquet/
// @match        https://user15151515.github.io/basquet/index.html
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
// @grant        GM_setClipboard
// @connect      api.github.com
// @connect      streaming.optimalwayconsulting.com
// @connect      esb.optimalwayconsulting.com
// @run-at       document-start
// ==/UserScript==

(function () {
  'use strict';
  const SRC = 'actes-visor';

  // Al menú de Tampermonkey es veu la versió sense obrir el tauler. El @name no pot portar-la: amb un altre nom,
  // Tampermonkey instal·laria una còpia nova en lloc d'actualitzar. En clicar-hi s'obre l'última versió.
  if (window.top === window.self) try {
    // Tampermonkey treu de l'etiqueta el nom de l'script i la versió que el segueix: per això no hi ha el nom,
    // i la versió porta un espai invisible perquè no la reconegui
    GM_registerMenuCommand(`Versió ${GM_info.script.version.replace('.', '.\u200b')} (clica per actualitzar)`, () => {
      // L'enllaç de main pot donar fins a 5 minuts la versió anterior: s'obre el del darrer canvi, que és sempre el bo
      const open = (ref) => GM_openInTab(`https://raw.githubusercontent.com/user15151515/basquet/${ref}/actes-visor.user.js`, { active: true });
      GM_xmlhttpRequest({ method: 'GET', url: 'https://api.github.com/repos/user15151515/basquet/commits/main?t=' + Date.now(), headers: { Accept: 'application/vnd.github.sha' }, timeout: 8000,
        onload: (r) => { const sha = String(r.responseText || '').trim(); open(r.status === 200 && /^[0-9a-f]{40}$/.test(sha) ? sha : 'main'); },
        onerror: () => open('main'), ontimeout: () => open('main') });
    });
  } catch (e) { /* res */ }

  /* ================= Seguint: arrencada i pas de dades de l'script antic ================= */
  const onGH = location.hostname === 'user15151515.github.io';
  const onFCBQ = location.hostname === 'www.basquetcatala.cat';
  if ((onGH && /^\/basquet\/(index\.html)?$/.test(location.pathname)) ||
      (onFCBQ && /^\/(club|equip|competicions\/resultats)\//.test(location.pathname))) {
    (document.readyState === 'loading' ? f => document.addEventListener('DOMContentLoaded', f) : f => f())(seguint);
  }
  if (onFCBQ && /^\/(club|equip)\//.test(location.pathname)) {
    (document.readyState === 'loading' ? f => document.addEventListener('DOMContentLoaded', f) : f => f())(() => setTimeout(exportIA, 300));
  }
  // L'script antic "FCBQ · Seguint" (2.0) envia els equips i lligues seguits; aquí es guarden (sense esborrar res)
  if (onGH || onFCBQ) document.addEventListener('fcbq-seguint-migra', e => {
    let d; try { d = JSON.parse(e.detail); } catch (_) { return; }
    if (!d || typeof d !== 'object') return;
    const obj = v => { try { const o = JSON.parse(v); return o && typeof o === 'object' && !Array.isArray(o) ? o : null; } catch (_) { return null; } };
    for (const k of ['teams', 'leagues']) {
      const inc = obj(d[k]); if (!inc) continue;
      const cur = obj(GM_getValue('sg:' + k, null)) || {};
      for (const [id, v] of Object.entries(inc)) if (!(id in cur) && v && typeof v === 'object') cur[id] = v;
      GM_setValue('sg:' + k, JSON.stringify(cur));
    }
    if ((d.liveCollapsed === 'true' || d.liveCollapsed === 'false') && GM_getValue('sg:liveCollapsed', null) == null) GM_setValue('sg:liveCollapsed', d.liveCollapsed);
    document.dispatchEvent(new CustomEvent('fcbq-seguint-migra-ok'));
  });
  // A la web basquet només hi ha Seguint (la lliga és a /basquet/lliga/)
  if (onGH && !location.pathname.startsWith('/basquet/lliga')) return;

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

  if (location.hostname === 'www.basquetcatala.cat' && /^\/llistatCompeticions\/temporades/.test(location.pathname)) onReady(cercador);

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
    iaCapture(url, j);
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
  const tname = t => t ? (t.shortName && t.shortName.length > 2 ? t.shortName : t.name) : '';
  function scoreLine(h, e) {
    const L = h && h.localTeam, V = h && h.visitorTeam;
    return `${tname(L) || 'Local'} ${e.localScore ?? '-'} - ${e.visitorScore ?? '-'} ${tname(V) || 'Visitant'}`;
  }
  function describe(e, h) {
    const c = e.eventTypeCode, Q = 'Q' + (e.period > 4 ? 'P' + (e.period - 4) : e.period);
    const team = h && e.teamUuid ? (e.teamUuid === (h.localTeam || {}).uuid ? tname(h.localTeam) : e.teamUuid === (h.visitorTeam || {}).uuid ? tname(h.visitorTeam) : '') : '';
    const who = (e.actorName || '').trim();
    const nm = who ? who + (team ? ' (' + team + ')' : '') : team;
    if (/^D[123]$/.test(c)) return `+${c[1]} ${nm} · ${Q} ${clock(e)}`;
    if (c === 'FINPER') return e.period >= 4 && e.localScore !== e.visitorScore ? `Final de ${qName(e.period)} (pot ser el final del partit)` : `Final de ${qName(e.period)}`;
    if (c === 'INIPER') return `Comença ${qName(e.period)}`;
    if (c === 'TM') return `Temps mort ${team} · ${Q} ${clock(e)}`;
    if (c === 'IN' || c === 'OUT') return `${c === 'IN' ? 'Entra' : 'Surt'} ${nm}`;
    return `Falta ${nm} · ${Q} ${clock(e)}`;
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
    const title = scoreLine(h, last);
    const lines = hits.slice(-4).map(e => describe(e, h));
    if (hits.length > 4) lines.unshift(`(${hits.length} jugades noves)`);
    notify(id, title, lines.join('\n'));
  }
  function notify(id, title, text) {
    toast(title, text);
    if (document.visibilityState === 'visible' && document.hasFocus()) return;
    const c = fcfg(id);
    try {
      if (typeof GM_notification === 'function') {
        GM_notification({ title, text, tag: 'basquet-' + id, silent: !c.so, timeout: 8000, onclick: () => { try { window.focus(); } catch (_) { /* res */ } } });
        return;
      }
    } catch (_) { /* res */ }
    try {
      if (window.Notification && Notification.permission === 'granted') {
        const n = new Notification(title, { body: text, tag: 'basquet-' + id, renotify: true, silent: !c.so });
        n.onclick = () => { window.focus(); n.close(); };
      }
    } catch (_) { /* res */ }
  }
  // Avís verd discret a baix a la dreta (dins la pàgina)
  function toast(title, text) {
    if (!document.body) return;
    let box = document.getElementById('seguir-toasts');
    if (!box) {
      box = document.createElement('div'); box.id = 'seguir-toasts';
      box.style.cssText = 'position:fixed;right:14px;bottom:52px;z-index:2147483647;display:flex;flex-direction:column;gap:6px;align-items:flex-end;pointer-events:none';
      document.body.appendChild(box);
    }
    const el = document.createElement('div');
    el.style.cssText = 'font:12px/1.35 system-ui,sans-serif;color:#fff;background:#1d7a3a;padding:7px 11px;border-radius:6px;opacity:.94;max-width:300px;white-space:pre-line;transition:opacity .6s;box-shadow:0 2px 8px rgba(0,0,0,.2)';
    el.innerHTML = '<b></b><div></div>';
    el.firstChild.textContent = title; el.lastChild.textContent = text;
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
      btn.onclick = () => panel(true);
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
        if (typeof GM_notification !== 'function' && window.Notification && Notification.permission === 'default') Notification.requestPermission();
        toast('Seguint el partit', 'T\'avisaré encara que estiguis en una altra pestanya. Deixa aquesta oberta.');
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
    for (const t of j.teams || []) T[t.teamIdIntern] = { uuid: String(t.teamIdIntern), name: t.name, shortName: t.shortName };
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
  /* ================= Cercador de jugadors/es, clubs i equips ================= */
  // A "Resultats d'altres temporades": una sola casella per a jugadors/es (amb fitxa), clubs (equips,
  // rànquings i rècords) i equips (el seu grup). Abans era l'script "FCBQ – Cercador..." (7.7): ara viu aquí.
  function cercador() {
  if (document.getElementById('bq-tools')) return;   // ja hi és (script antic encara actiu)
  // Si l'script antic també està actiu, surten les eines dues vegades: s'avisa
  setTimeout(() => {
    if (document.querySelectorAll('#bq-tools').length > 1) toast('Cercador repetit', "Desactiva l'script antic «FCBQ – Cercador de grup...» a Tampermonkey: ara ja és dins d'aquest.");
  }, 5000);

  const BASE = location.origin;
  const CONCURRENCY = 2;     // peticions simultànies (baix per no disparar el captcha)
  const DELAY_MS = 300;      // pausa entre peticions de cada fil
  const TERRITORIALS = { '1': 'Catalunya', '2': 'Barcelona', '3': 'Girona', '4': 'Lleida', '5': 'Tarragona', '7': 'Tot Bàsquet' };

  // Si la web n'afegeix cap de nou, també es té en compte
  document.querySelectorAll('#territorial option').forEach((o) => { if (o.value && o.value !== '0' && !TERRITORIALS[o.value]) TERRITORIALS[o.value] = o.textContent.trim(); });
  const SEXES = [...new Set(['F', 'M', ...[...document.querySelectorAll('#genere option')].map((o) => o.value).filter((v) => v && v !== '0')])];

  const cache = new Map();   // url del grup -> textos de la pàgina (per no tornar-los a baixar)
  // La cerca en marxa. Una de nova atura l'anterior, que ja no pinta res (job !== J)
  let running = false;
  let job = { stop: true };

  const $ = (id) => document.getElementById(id);
  // Pausa que també va a l'hora amb la pestanya en segon pla (Chrome hi frena setTimeout fins a 1 cop per minut)
  const sleep = (() => {
    const wait = new Map();
    let w = null, n = 0, alive = false;
    const ch = new MessageChannel(), turns = [];
    ch.port1.onmessage = () => { const f = turns.shift(); if (f) f(); };
    try {
      w = new Worker(URL.createObjectURL(new Blob(['onmessage=e=>setTimeout(()=>postMessage(e.data[0]),e.data[1])'], { type: 'text/javascript' })));
      w.onmessage = (e) => { alive = true; const f = wait.get(e.data); wait.delete(e.data); if (f) f(); };
      w.onerror = () => { w = null; };
    } catch (e) { w = null; }
    return (ms) => new Promise((r) => {
      setTimeout(r, ms);
      if (w) { wait.set(++n, r); w.postMessage([n, ms]); }
      // Sense Worker i amb la pestanya amagada: es compta el temps a mà (només pauses curtes)
      if (!alive && document.hidden && ms <= 2000) {
        const end = Date.now() + ms;
        const turn = () => { if (Date.now() >= end) r(); else { turns.push(turn); ch.port2.postMessage(0); } };
        turn();
      }
    });
  })();
  const norm = (s) => s
    .normalize('NFD').replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/[.'’`´·]/g, '')
    .replace(/[^a-z0-9ñç]+/g, ' ')
    .trim();
  // norm amb memòria i espais als costats: els mateixos noms es comparen milers de vegades
  const normMemo = new Map();
  const normC = (s) => { let n = normMemo.get(s); if (n === undefined) normMemo.set(s, n = ' ' + norm(s || '') + ' '); return n; };

  // ---------- UI: una sola casella ----------
  // «Tot · Jugador/a · Club · Equip» (type), filtres plegats i, a sota, els resultats.
  // Tot el que hi havia als quatre quadres d'abans (grup, jugador/a, club i dades locals) surt d'aquí.
  const css = document.createElement('style');
  css.textContent = `
    #bq-tools{clear:both;padding:18px 0;font-size:14px;color:#33475b;--n:#1f4c78;--l:#d9e2ec;--g:#6b7c8d}
    #bq-tools *,#bq-tools *::before{box-sizing:border-box}
    #bq-tools [hidden]{display:none!important}
    #bq-tools a{color:var(--n)}
    #bq-tools button{font:inherit;cursor:pointer}
    #bq-tools h3{margin:0;font-size:16px;font-weight:700;color:var(--n)}
    #bq-tools h3 small{font-size:12px;font-weight:400;color:var(--g);margin-left:4px}
    #bq-tools .bq-box{position:relative}
    #bq-tools .bq-box>svg{position:absolute;left:18px;top:17px;width:22px;height:22px;color:var(--n);pointer-events:none}
    #bq-tools #bqs-q{width:100%;height:56px;margin:0;padding:0 52px;border:1.5px solid var(--l);border-radius:28px;background:#fff;color:#1b2f43;font:inherit;font-size:18px;box-shadow:0 2px 10px rgba(31,76,120,.07);outline:0;transition:border-color .15s,box-shadow .15s}
    #bq-tools #bqs-q:focus{border-color:var(--n);box-shadow:0 4px 18px rgba(31,76,120,.16)}
    #bq-tools #bqs-q::placeholder{color:#93a1af;opacity:1}
    #bq-tools #bqs-x{position:absolute;right:12px;top:12px;width:32px;height:32px;padding:0;border:0;border-radius:50%;background:none;color:var(--g);font-size:16px;line-height:32px}
    #bq-tools #bqs-x:hover{background:#eef3f8}
    #bq-tools #bqs-sug{position:absolute;left:0;right:0;top:62px;z-index:500;padding:8px;border:1px solid var(--l);border-radius:16px;background:#fff;box-shadow:0 12px 34px rgba(20,50,80,.18);max-height:min(560px,70vh);overflow:auto}
    #bqs-sug .h{padding:8px 12px 3px;font-size:11px;font-weight:700;letter-spacing:.5px;text-transform:uppercase;color:var(--g)}
    #bqs-sug .s{display:flex;gap:12px;align-items:baseline;justify-content:space-between;padding:7px 12px;border-radius:9px;cursor:pointer}
    #bqs-sug .s.on{background:#eaf1f8}
    #bqs-sug .s b{color:#1b2f43;font-weight:600}
    #bqs-sug .s span{font-size:12px;color:var(--g);text-align:right}
    #bqs-sug .all{color:var(--n);font-size:13px;border-top:1px solid #edf1f5;border-radius:0 0 9px 9px;margin-top:4px;padding-top:10px}
    #bq-tools .bq-bar{display:flex;gap:6px;flex-wrap:wrap;align-items:center;margin:12px 4px 0}
    #bq-tools .bq-chip{padding:5px 13px;border:1px solid var(--l);border-radius:16px;background:#fff;color:var(--n);font-size:13px;line-height:20px}
    #bq-tools .bq-chip:hover{border-color:var(--n)}
    #bq-tools .bq-chip.on{background:var(--n);border-color:var(--n);color:#fff}
    #bq-tools .bq-chip:focus-visible,#bq-tools summary:focus-visible,#bq-tools a:focus-visible{outline:2px solid #7fb0dd;outline-offset:2px}
    #bq-tools .bq-gap{flex:1}
    #bq-tools .bq-pill{padding:3px 10px;border:0;border-radius:13px;background:#e4edf6;color:var(--n);font-size:12px;line-height:20px}
    #bq-tools .bq-sel,#bq-tools .bq-in{height:34px;margin:0;padding:0 10px;border:1px solid var(--l);border-radius:8px;background:#fff;color:#1b2f43;font:inherit;font-size:13px;max-width:100%}
    #bq-tools .bq-sel{appearance:auto}
    #bqc-out td{overflow-wrap:anywhere}
    #bq-tools #bqs-filters{display:grid;grid-template-columns:repeat(auto-fit,minmax(170px,1fr));gap:8px;margin:10px 4px 0}
    #bq-tools #bqs-filters>*{width:100%;min-width:0}
    #bq-tools .bq-min{display:flex;gap:8px;align-items:center;margin:0;font-size:13px;font-weight:400;color:var(--g);white-space:nowrap}
    #bq-tools .bq-min input{width:64px}
    #bq-tools .bq-status{margin:12px 6px 0;font-size:12px;color:var(--g)}
    #bq-tools #bqs-out{display:flex;flex-direction:column;gap:26px;margin:16px 0 22px}
    #bq-tools #bqs-out:not(:has(>section:not([hidden]))){margin:0 0 18px}
    #bq-tools section{min-width:0}
    #bq-tools .bq-scroll{overflow-x:auto}
    #bq-tools table{width:100%;margin-top:8px;border-collapse:collapse;font-size:13px;background:#fff}
    #bq-tools th{padding:7px 8px;background:none;color:var(--g);font-size:12px;font-weight:600;text-align:left;border-bottom:1.5px solid var(--l)}
    #bq-tools td{padding:7px 8px;border-bottom:1px solid #e8edf2;vertical-align:top}
    #bq-tools td a{text-decoration:none}
    #bq-tools td a:hover{text-decoration:underline}
    #bq-tools #bqc-back{display:block;margin-bottom:4px;text-decoration:none}
    #bq-tools .num{text-align:right;white-space:nowrap}
    #bq-tools .bq-help{color:var(--g);font-size:12px}
    #bq-tools .bq-ext{margin-left:5px;color:#93a1af;text-decoration:none;font-size:12px}
    #bq-tools .bq-ext:hover{color:var(--n)}
    #bq-tools .bq-more{margin-top:10px}
    #bq-tools .bq-row{display:flex;gap:8px;flex-wrap:wrap;align-items:center}
    #bq-tools details.bq-fold{border-top:1px solid var(--l);font-size:13px}
    #bq-tools details.bq-fold>summary{cursor:pointer;padding:11px 6px;color:var(--g);list-style:none;user-select:none}
    #bq-tools details.bq-fold>summary::-webkit-details-marker{display:none}
    #bq-tools details.bq-fold>summary::before{content:'\\203A';display:inline-block;width:14px;transition:transform .15s}
    #bq-tools details.bq-fold[open]>summary::before{transform:rotate(90deg)}
    #bq-tools details.bq-fold>summary:hover{color:var(--n)}
    #bq-tools .bq-body{padding:4px 6px 16px}
    #bq-tools .bq-people{font-size:12px;color:var(--g);margin-top:6px}
    #bq-tools .bq-people [data-uuid],#bq-tools #bqc-clubs [data-club]{cursor:pointer;color:var(--n);text-decoration:underline dotted}
    #bq-tools .bq-people .off,#bq-tools #bqc-clubs .off{color:#aaa!important;text-decoration:line-through!important}
    @media(max-width:600px){#bqs-sug .s{display:block}#bqs-sug .s span{display:block;text-align:left}#bq-tools #bqs-q{font-size:16px}}`;
  document.head.appendChild(css);

  const tools = document.createElement('div');
  tools.id = 'bq-tools';
  const box = document.querySelector('.box-search-advance');

  // Apartat plegable; recorda si estava obert
  function makeTool(id, title, html) {
    const d = document.createElement('details');
    d.id = id;
    d.className = 'bq-fold';
    try { d.open = localStorage.getItem('bq-open-' + id) === '1'; } catch (e) { /* res */ }
    d.innerHTML = `<summary>${title}</summary><div class="bq-body">${html}</div>`;
    d.addEventListener('toggle', () => { try { localStorage.setItem('bq-open-' + id, d.open ? '1' : '0'); } catch (e) { /* res */ } });
    tools.appendChild(d);
    return d;
  }
  // Els selectors de la Fede queden plegats a sota de tot: es mouen els seus mateixos elements, amb el botó de cercar
  if (box) {
    const parent = box.parentNode;
    parent.insertBefore(tools, box);
    const kids = [...parent.children];
    const parts = kids.map((k, i) => (k !== tools && (k === box || k.querySelector('#temporada,#genere,#territorial,#categoria') ||
      [k, ...k.querySelectorAll('button,a,input[type=submit],input[type=button]')].some((b) => /^(BUTTON|A|INPUT)$/.test(b.tagName) && /^cerca$/i.test((b.value || b.textContent || '').trim()))) ? i : -1)).filter((i) => i >= 0);
    const fede = makeTool('bq-tool-fede', 'Selectors de la Fede', '');
    fede.lastChild.append(...kids.slice(parts[0], parts[parts.length - 1] + 1).filter((k) => k !== tools));
  } else document.body.appendChild(tools);

  function esc(s) {
    return String(s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
  }

  // ---------- Dades ----------
  async function getOptions(url) {
    NET.req++;
    const r = await fetchT(url, { credentials: 'same-origin' });
    const html = await r.text();
    if (/recaptcha\/verifica-v2|Verificaci[oó] de seguretat/i.test(html)) throw new CaptchaError(url);
    if (!r.ok) throw new Error('HTTP ' + r.status);
    const doc = new DOMParser().parseFromString(html, 'text/html');
    return [...doc.querySelectorAll('option')]
      .filter((o) => o.value && o.value !== '0')
      .map((o) => ({ value: o.value, label: o.textContent.trim() }));
  }

  class CaptchaError extends Error {}

  async function groupTexts(url) {
    if (cache.has(url)) return { texts: cache.get(url), cached: true };
    const r = await fetch(url, { credentials: 'same-origin' });
    const html = await r.text();
    if (/recaptcha\/verifica-v2|Verificaci[oó] de seguretat/i.test(html) || r.status === 403 || r.status === 429) {
      throw new CaptchaError(url);
    }
    const doc = new DOMParser().parseFromString(html, 'text/html');
    doc.querySelectorAll('script,style,noscript,nav,header,footer,.navbar,select').forEach((n) => n.remove());
    const seen = new Set();
    const texts = [];
    const walker = doc.createTreeWalker(doc.body || doc.documentElement, NodeFilter.SHOW_TEXT);
    while (walker.nextNode()) {
      const raw = walker.currentNode.nodeValue.replace(/\s+/g, ' ').trim();
      if (raw.length < 2 || raw.length > 120 || seen.has(raw)) continue;
      seen.add(raw);
      texts.push({ raw, n: ' ' + norm(raw) + ' ' });
    }
    cache.set(url, texts);
    return { texts, cached: false };
  }

  function matches(n, tokens) {
    // tokens curts (ex: "a", "b") han de ser paraula sencera; els llargs, subcadena
    return tokens.every((t) => (t.length <= 2 ? n.includes(' ' + t + ' ') : n.includes(t)));
  }

  async function pool(items, fn, J, conc = CONCURRENCY) {
    let i = 0;
    const worker = async () => {
      while (!J.stop && i < items.length) {
        const item = items[i++];
        const slow = await fn(item);
        if (slow) await sleep(DELAY_MS);
      }
    };
    await Promise.all(Array.from({ length: conc }, worker));
  }

  // =====================================================================
  //  MOTOR COMÚ (jugador/a i rànquing de club)
  //  Fa servir l'API d'estadístiques (la mateixa que pinta els TOP20 de la web):
  //  per cada grup demana el rànquing complet (totes les jugadores amb estadística
  //  digital, amb equip i id d'equip). Tot es guarda a IndexedDB: les temporades
  //  passades no caduquen, la temporada actual es refresca cada 12 h.
  // =====================================================================
  const MSSTATS = 'https://msstats.optimalwayconsulting.com/v1/fcbq';
  const FIRST_STATS_SEASON = 2019;            // abans no hi ha estadística digital
  const API_CONC = 2;   // 2 grups alhora (per tenir el següent a punt), però a l'API només hi va una petició cada vegada
  const TTL_CURRENT = 7 * 24 * 3600 * 1000;   // la temporada actual es refresca un cop per setmana (en segon pla, d'una en una)
  const SEASONS = [...document.querySelectorAll('#temporada option')]
    .map((o) => parseInt(o.value, 10)).filter((v) => v >= FIRST_STATS_SEASON).sort((a, b) => b - a);
  const CURRENT = SEASONS[0];
  const seasonLabel = (s) => `${s}-${String(s + 1).slice(2)}`;
  const seasonEnd = (s) => Date.UTC(s + 1, 6, 1);   // 1 de juliol: ja no canvia res
  const fmt1 = (x) => x.toFixed(1).replace('.', ',');

  const YOUTH = / sots | u\d\d | junior | cadet | infantil | pre infantil |preinfantil|mini|escol/;
  const AGES = {
    // Sènior: també "Segona Categoria", "Primera Catalana", "Copa Catalunya"... (no porten la paraula "sènior")
    senior: { label: 'Sènior', test: (c) => / senior | categoria | catalana | copa | lliga | territorial /.test(c) && !YOUTH.test(c) },
    sots: { label: 'Sots-20/22/25', test: (c) => / sots | u2\d /.test(c) },
    junior: { label: 'Júnior', test: (c) => / junior /.test(c) },
    cadet: { label: 'Cadet', test: (c) => / cadet /.test(c) },
    infantil: { label: 'Infantil', test: (c) => / infantil /.test(c) && !/ pre infantil |preinfantil/.test(c) },
    preinfantil: { label: 'Pre-infantil', test: (c) => / pre infantil |preinfantil/.test(c) },
  };
  const NO_STATS = (c) => /mini|escol/.test(c);
  // Ordre d'edat de les categories (per revisar primer les més probables d'una persona ja trobada)
  const AGE_RANK = ['preinfantil', 'infantil', 'cadet', 'junior', 'sots', 'senior'];
  const ageIdx = (cat) => { const n = ' ' + norm(cat || '') + ' '; const i = AGE_RANK.findIndex((k) => AGES[k].test(n)); return i < 0 ? null : i; }; // Mini/Pre-mini no tenen estadística: ni s'hi pregunta

  // Fila de filtres comuna (temporada, sexe, edat, territorial)
  const sel = (id, opts) => `<select id="${id}" class="bq-sel">${opts}</select>`;
  const seasonSel = (p) => sel(p + '-season', '<option value="">Totes les temporades</option>' + SEASONS.map((s) => `<option value="${s}">${seasonLabel(s)}</option>`).join(''));
  const sexSel = (p) => sel(p + '-sex', '<option value="">Tots dos sexes</option><option value="F">Femení</option><option value="M">Masculí</option>');
  const ageSel = (p) => sel(p + '-age', '<option value="">Totes les edats</option>' + Object.entries(AGES).map(([k, a]) => `<option value="${k}">${a.label}</option>`).join(''));
  const terrSel = (p) => sel(p + '-terr', '<option value="">Tots els territorials</option>' + Object.entries(TERRITORIALS).map(([k, t]) => `<option value="${k}">${t}</option>`).join(''));
  const filtersHTML = (p) => seasonSel(p) + sexSel(p) + ageSel(p) + terrSel(p);
  const readFilters = (p) => ({
    seasons: $(p + '-season').value ? [parseInt($(p + '-season').value, 10)] : SEASONS,
    sexes: $(p + '-sex').value ? [$(p + '-sex').value] : ['F', 'M'],
    age: AGES[$(p + '-age').value], ageK: $(p + '-age').value,
    terrs: $(p + '-terr').value ? [$(p + '-terr').value] : Object.keys(TERRITORIALS),
  });

  // ---------- Memòria cau (memòria + IndexedDB) ----------
  const mem = new Map();
  const idb = (() => {
    let dbp;
    const open = () => dbp || (dbp = new Promise((res, rej) => {
      const r = indexedDB.open('fcbq-cercador', 1);
      r.onupgradeneeded = () => r.result.createObjectStore('kv');
      r.onsuccess = () => res(r.result);
      r.onerror = () => rej(r.error);
    }));
    const tx = async (mode, fn) => {
      const db = await open();
      return new Promise((res, rej) => {
        const t = db.transaction('kv', mode);
        const req = fn(t.objectStore('kv'));
        t.oncomplete = () => res(req && req.result);
        t.onerror = () => rej(t.error);
      });
    };
    return {
      get: (k) => tx('readonly', (s) => s.get(k)),
      set: (k, v) => tx('readwrite', (s) => s.put(v, k)),
      clear: () => tx('readwrite', (s) => s.clear()),
      // [clau, valor] de totes les claus que comencen per un prefix
      range: async (p) => {
        const R = IDBKeyRange.bound(p, p + '\uffff');
        const [k, v] = await Promise.all([tx('readonly', (s) => s.getAllKeys(R)), tx('readonly', (s) => s.getAll(R))]);
        return k.length === v.length ? k.map((x, i) => [x, v[i]]) : [];
      },
      putSeason: (season, S) => tx('readwrite', (s) => { s.put(S, 'lib:' + season); s.delete(IDBKeyRange.bound(`lj:${season}:`, `lj:${season}:\uffff`)); }),
      // Esborra les claus que comencen per un prefix
      delPrefix: (p) => tx('readwrite', (s) => s.delete(IDBKeyRange.bound(p, p + '\uffff'))),
    };
  })();
  // Neteja única de la memòria cau antiga (rànquings sense minuts, substituïts per "pl2:")
  try {
    if (!localStorage.getItem('bq-clean-pl1')) {
      idb.delPrefix('pl:').then(() => localStorage.setItem('bq-clean-pl1', '1')).catch(() => {});
    }
    if (!localStorage.getItem('bq-clean-ev1')) {
      idb.delPrefix('ev:').then(() => localStorage.setItem('bq-clean-ev1', '1')).catch(() => {});
    }
  } catch (e) { /* res */ }

  let cacheHits = 0;
  // Memòria cau "ràpida": si hi ha dades guardades es retornen a l'instant, encara que siguin d'ahir.
  // Les de la temporada actual que hagin caducat s'actualitzen en segon pla (la propera cerca ja les tindrà noves).
  // Una sola actualització en segon pla alhora i només quan no hi ha cap cerca en marxa (abans se'n
  // disparaven centenars de cop i competien amb la cerca: el servidor tallava).
  const refreshing = new Set();
  const refreshQ = [];
  let refreshBusy = false;
  function refreshLater(key, loader) {
    if (refreshing.has(key)) return;
    refreshing.add(key);
    refreshQ.push([key, loader]);
    pumpRefresh();
  }
  async function pumpRefresh() {
    if (refreshBusy) return;
    refreshBusy = true;
    try {
      while (refreshQ.length) {
        while (running || LIB.on) await sleep(2000);
        const [key, loader] = refreshQ.shift();
        try {
          const d = await loader();
          if (d === undefined) { refreshing.delete(key); await sleep(500); continue; }   // ja s'ha desat pel seu compte
          mem.set(key, d); memT.set(key, Date.now());
          try { await idb.set(key, { t: Date.now(), d }); } catch (e) { /* res */ }
        } catch (e) {   // ja es tornarà a provar; sense accés, no s'insisteix
          if (e instanceof TokenError || e instanceof CaptchaError) { refreshQ.length = 0; refreshing.clear(); }
        }
        refreshing.delete(key);
        await sleep(500);
      }
    } finally { refreshBusy = false; }
  }
  const memT = new Map();   // quan es va desar cada clau que és a memòria
  async function cached(key, season, loader) {
    // Temporades passades: només és definitiu el que es va desar un cop acabades
    const stale = (t) => (season >= CURRENT ? Date.now() - t >= TTL_CURRENT : t < seasonEnd(season));
    if (mem.has(key)) {
      cacheHits++;
      if (stale(memT.get(key) || 0)) refreshLater(key, loader);
      return mem.get(key);
    }
    let v = null;
    try { v = await idb.get(key); } catch (e) { /* sense IndexedDB: només memòria */ }
    if (v) {
      mem.set(key, v.d); memT.set(key, v.t); cacheHits++;
      if (stale(v.t)) refreshLater(key, loader);
      return v.d;
    }
    const d = await loader();                       // si falla, no es desa res
    if (DETAIL.some((p) => key.startsWith(p))) LIB.dirtyF = true;
    mem.set(key, d); memT.set(key, Date.now());
    try { await idb.set(key, { t: Date.now(), d }); } catch (e) { /* res */ }
    return d;
  }

  // ---------- Xarxa ----------
  let token = null;
  // El 18/11/2026 la federació va retirar l'API antiga (respon 410). Les temporades passades només
  // es poden consultar si són a la memòria cau; la temporada actual es llegeix de l'API nova.
  let oldApiGone = false;
  class GoneError extends Error {}
  const ESB = 'https://esb.optimalwayconsulting.com/fcbq/1/RkkW1DfCZdra6ASNgqJkXUhw4l6oVJOh';
  // Estat de la xarxa, per ensenyar en directe què està fent la cerca
  const NET = { req: 0, fail: 0, last: 0, why: '' };
  // fetch amb temps màxim: si el servidor no respon, la cerca no es queda penjada
  async function fetchT(url, opts = {}, ms = 20000) {
    const ac = new AbortController();
    const t = setTimeout(() => ac.abort(), ms);
    try {
      const r = await fetch(url, { ...opts, signal: ac.signal });
      // El cos també ha d'arribar dins del termini: si no, una resposta a mitges ho deixava tot penjat
      const body = [204, 205, 304].includes(r.status) ? null : await r.arrayBuffer();
      NET.last = Date.now();
      return new Response(body, { status: r.status, headers: r.headers });
    } finally { clearTimeout(t); }
  }
  // Sense accés (jwt) no té sentit continuar: s'atura la cerca i es diu per què
  class TokenError extends Error {}
  let tokenP = null;
  function getToken() {
    // Una sola petició de jwt encara que n'hi hagi diverses esperant (com fa la web)
    if (!tokenP) {
      tokenP = (async () => {
        for (let i = 0; i < 3; i++) {
          try {
            const r = await fetchT('/jwt.php', { credentials: 'same-origin', cache: 'no-store', headers: { Accept: 'application/json' } }, 15000);
            if (r.status === 200) { const j = await r.json(); if (j.token) return (token = j.token); }
          } catch (e) { /* torna-hi */ }
          await sleep(1000 * (i + 1));
        }
        throw new TokenError("no s'ha pogut obtenir l'accés a les estadístiques. Recarrega la pàgina (si surt el captcha, fes-lo) i torna a cercar.");
      })().finally(() => { tokenP = null; });
    }
    return tokenP;
  }

  // Com una persona: poques peticions a l'API alhora i una pausa curta entre peticions.
  // Amb 6 alhora el servidor tallava 1 de cada 4 (ERR_EMPTY_RESPONSE) i acabava negant l'accés.
  // Si encara talla, totes s'esperen (cada cop més si continua tallant).
  // Es comença amb 2 alhora; al primer tall, una sola per a la resta de la sessió.
  let pauseUntil = 0, strikes = 0, inflight = 0, lastStart = 0, MAX_INFLIGHT = 2;
  const GAP_MS = 250;
  // info.code: resposta del servidor (per saber per què no hi ha dades). info.ui: consulta de la fitxa, que no s'atura amb la descàrrega
  async function apiGet(url, info) {
    const halt = () => { if (info && !info.ui && LIB.stop) throw new Error('stop'); };
    let same = 0, n401 = 0;
    for (let i = 0; i < 6; i++) {
      halt();
      if (!token) await getToken();   // si falla (TokenError) s'atura la cerca: no es reintenta a cada petició
      while (Date.now() < pauseUntil || inflight >= MAX_INFLIGHT || Date.now() - lastStart < GAP_MS) {
        halt();
        await sleep(Math.min(1000, Math.max(30, pauseUntil - Date.now(), GAP_MS - (Date.now() - lastStart))));
      }
      inflight++; lastStart = Date.now();
      let netFail = false;
      const used = token;
      try {
        NET.req++;
        const r = await fetchT(url, { headers: { Authorization: 'Bearer ' + used } });
        if (info) info.code = r.status;
        // Amb l'accés acabat de renovar i encara 401: és aquesta consulta, no l'accés
        if (r.status === 401 && info && ++n401 > 1) { NET.why = 401; return null; }
        if (r.status === 401) { if (token === used) token = null; continue; }   // si una altra consulta ja l'ha renovat, no es llença
        if (r.status === 410) throw new GoneError('gone');   // servei retirat
        // 404/500: sense estadística. 403: la federació no en deixa veure les dades. No es reintenta:
        // es respon "buit" i així queda guardat a la memòria cau i no es torna a demanar a cada cerca.
        if (r.status === 500 || r.status === 404 || r.status === 403) { strikes = Math.max(0, strikes - 1); return null; }
        if (r.status === 429) netFail = true;
        else if (r.ok) { const j = await r.json(); strikes = Math.max(0, strikes - 1); return j; }
        else netFail = true;
        if (netFail) NET.why = r.status;
        if (netFail && info && r.status !== 429 && ++same >= 2) throw new Error('API');   // el servidor respon, però falla aquesta consulta
      } catch (e) { if (same >= 2) throw e; NET.why = 'sense resposta'; if (e instanceof GoneError) throw e; netFail = true; }
      finally { inflight--; }
      if (netFail) {
        NET.fail++;
        MAX_INFLIGHT = 1;
        strikes = Math.min(strikes + 1, 8);
        pauseUntil = Math.max(pauseUntil, Date.now() + 1500 * strikes);   // el servidor talla: frenem tots
      }
    }
    throw new Error('API');
  }

  // ESB de la federació (públic): respon JSON codificat en base64
  async function esbGet(path) {
    for (let i = 0; i < 3; i++) {
      try {
        NET.req++;
        const r = await fetchT(`${ESB}/${path}`);
        if (r.ok) {
          const txt = (await r.text()).trim();
          let j;
          if (txt.startsWith('{')) j = JSON.parse(txt);
          else {
            const bin = atob(txt);
            const bytes = Uint8Array.from(bin, (c) => c.charCodeAt(0));
            j = JSON.parse(new TextDecoder('utf-8').decode(bytes));
          }
          return j && j.result === 'OK' ? j.messageData : null;
        }
        NET.why = r.status;
      } catch (e) { NET.why = 'sense resposta'; }
      NET.fail++;
      await sleep(700 * (i + 1));
    }
    throw new Error('ESB');
  }

  async function optionsRetry(url) {
    for (let i = 0; i < 3; i++) {
      try { return await getOptions(url); } catch (e) { if (e instanceof CaptchaError) throw e; await sleep(800 * (i + 1)); }
    }
    throw new Error('combo');
  }

  const loadCategories = (season, sex, terr) =>
    cached(`cat:${season}/${sex}/${terr}`, season, () => optionsRetry(`${BASE}/ajax/combo_categories2/${sex}/${terr}/${season}`));

  const loadGroups = (season, sex, terr, cat) =>
    cached(`grp:${season}/${sex}/${terr}/${cat}`, season, async () =>
      (await optionsRetry(`${BASE}/ajax/combo_competicions_ant2/${cat}/${sex}/${terr}/${season}`))
        .map((o) => ({ id: (o.value.match(/resultats\/(\d+)/) || [])[1], url: o.value, label: o.label }))
        .filter((g) => g.id));

  // API nova (des del 25/11/2026 també per a temporades passades, des de 2019-20).
  // ESB (públic) -> uuid del grup; estadístiques del grup -> uuid de cada equip.
  const loadGroupTeams = (season, groupId) =>
    cached(`gt:${groupId}`, season, async () => {
      const md = await esbGet(`FCBQWeb/resultats/${groupId}`);
      const groupUuid = md && md.group && md.group.groupUuid;
      if (!groupUuid) return { groupUuid: null, teams: [] };
      const gs = await apiGet(`${MSSTATS}/groups/${groupUuid}/stats`);
      // Es guarden també els equips sense uuid (n'hi ha a 2019-20): se'n recuperen les jugadores per una altra via
      return { groupUuid, teams: ((gs && gs.teams) || []).filter((t) => t && (t.uuid || t.name)).map((t) => [t.uuid || null, t.name || '']) };
    });

  // Plantilles de tots els equips d'un grup. Mateix format que l'antic, amb l'uuid de l'equip com a id:
  // teams[id] = [nom, club, uuidEquip], p = [nom, uuid, id, PJ, punts, minuts],
  // games[id] = [[data, rival, punts a favor, punts en contra], ...] per als rècords d'equip.
  // Plantilla d'un equip. Les xifres de l'API nova són de tota la temporada de l'equip, i un mateix equip
  // surt a diversos grups (fase prèvia, fase final...): es demana un sol cop per sessió.
  function parseRoster(ts, uuid, name) {
    const club = (ts.header && ts.header.club && ts.header.club.name) || '';
    const p = (ts.roster || []).map((x) => {
      const acc = (x.totals && x.totals.accumulated) || {};
      const sec = (x.totals && x.totals.computed && x.totals.computed.seconds) || 0;
      return [x.name || '', x.uuid, uuid, x.gamesPlayed || 0, acc.pts || 0, Math.round(sec / 60)];
    });
    const games = (ts.games || []).filter((g) => g.teamPoints != null && g.opponentPoints != null)
      .map((g) => [g.date || '', (g.opponent && g.opponent.name) || '', g.teamPoints, g.opponentPoints]);
    return { team: [(ts.header && ts.header.team && ts.header.team.name) || name, club, uuid], p, games };
  }
  const TEAM_ROSTER = new Map();   // uuid -> Promise<{ team, p, games } | null>
  function teamRoster(uuid, name) {
    const L = libTeam(uuid);
    if (L) return Promise.resolve({ team: [L.T.n, L.T.c, uuid], p: L.T.p.map((x) => [x[0], x[1], uuid, x[2], x[3], x[4]]), games: L.T.g || [] });
    if (!TEAM_ROSTER.has(uuid)) {
      const pr = apiGet(`${MSSTATS}/teams/${uuid}/stats`).then((ts) => (ts ? parseRoster(ts, uuid, name) : null));
      pr.catch(() => TEAM_ROSTER.delete(uuid));   // si falla, es podrà tornar a demanar
      TEAM_ROSTER.set(uuid, pr);
    }
    return TEAM_ROSTER.get(uuid);
  }

  // Plantilles de tots els equips d'un grup. Mateix format que l'antic, amb l'uuid de l'equip com a id:
  // teams[id] = [nom, club, uuidEquip], p = [nom, uuid, id, PJ, punts, minuts],
  // games[id] = [[data, rival, punts a favor, punts en contra], ...] per als rècords d'equip.
  const loadPlayersNew = (season, groupId) =>
    cached(`pn2:${groupId}`, season, async () => {
      const gt = await loadGroupTeams(season, groupId);
      const teams = {}, p = [], games = {};
      const list = gt.teams.filter(([uuid]) => uuid && uuid !== 'null');
      let i = 0, ok = 0, empty = 0;
      await Promise.all([0, 1].map(async () => {   // 2 equips alhora per grup (el servidor talla si n'hi ha massa)
        while (i < list.length) {
          // Grup sense estadística pública: si els 4 primers equips no en tenen, no es pregunta per la resta
          if (!ok && empty >= 4) break;
          const [uuid, name] = list[i++];
          const r = await teamRoster(uuid, name);
          if (!r) { empty++; continue; }
          ok++;
          teams[uuid] = r.team;
          p.push(...r.p);
          games[uuid] = r.games;
        }
      }));
      return { teams, p, games, groupUuid: gt.groupUuid };
    });

  // Uuid de cada equip (per als enllaços a les pàgines noves i per a les dades partit a partit)
  const TEAM_UUID = new Map();
  // Dades de l'API nova: l'id de l'equip és un uuid i les xifres ja són de TOTA la temporada de l'equip
  // (no només d'aquell grup). Si un equip surt a diversos grups (fases), no s'han de sumar.
  const isSeasonTotal = (teamId) => typeof teamId === 'string' && teamId.includes('-');
  async function peekCache(key) {
    if (mem.has(key)) return mem.get(key);
    try { const v = await idb.get(key); if (v) { mem.set(key, v.d); return v.d; } } catch (e) { /* res */ }
    return null;
  }
  // Temporades passades: si ja hi ha la versió antiga a la memòria cau, es fa servir (és instantània i
  // porta valoració); si no, API nova. Temporada actual: sempre API nova.
  async function loadPlayers(season, groupId) {
    let d = libData(season, groupId) || (season < CURRENT ? await peekCache(`pl2:${groupId}`) : null);
    if (d) cacheHits++;
    else d = await fillMissingTeams(season, groupId, await loadPlayersNew(season, groupId));
    Object.entries(d.teams || {}).forEach(([id, t]) => {
      if (t[2]) TEAM_UUID.set(String(id), t[2]);
      if (t[1] && t[0]) TEAM_CLUB.set(norm(t[0]), t[1]);
    });
    return d;
  }

  // Equips que l'API no dona per la via normal (uuid buit o fitxa d'equip inexistent; sobretot a 2019-20).
  // Les seves jugadores surten al rànquing del grup, però aquest només torna 50 files per consulta i no té
  // paginació: es combinen ordenacions i llindars de partits fins a tenir-les totes (o gairebé totes).
  const TEAM_CLUB = new Map();   // nom d'equip normalitzat -> club (après d'altres temporades/grups)
  const FB_QUERIES = (() => {
    const out = [];
    for (const s of ['gamesPlayed', 'pts', 'minutes', 'fc', 't3m', 'ftm', 't2m', 'fta', 't3a', 't2a'])
      for (const x of [0, 25, 50, 75]) for (const d of ['asc', 'desc']) out.push(`minTeamGamesPct=${x}&sort=${s}&dir=${d}`);
    return out;
  })();
  // Files del rànquing d'un grup que són dels equips indicats (noms normalitzats)
  async function rankingRows(groupUuid, missing, patience = 5) {
    const rows = new Map(), seenAll = new Set();
    let total = Infinity, idle = 0;
    for (const q of FB_QUERIES) {
      if (seenAll.size >= total || idle >= (rows.size ? 12 : patience)) break;
      const j = await apiGet(`${MSSTATS}/groups/${groupUuid}/stats/players?limit=50&mode=total&${q}`);
      if (!j || !j.rows) { if (q === FB_QUERIES[0]) break; idle++; continue; }
      if (q.startsWith('minTeamGamesPct=0&') && j.totalEligible != null) total = Math.min(total, j.totalEligible);
      let fresh = 0;
      j.rows.forEach((x) => {
        const tn = (x.team && x.team.name) || '', k = x.uuid + '|' + norm(tn);
        seenAll.add(k);   // comptador global per saber quan ja les tenim totes
        if (missing.has(norm(tn)) && !rows.has(k)) { rows.set(k, x); fresh++; }
      });
      idle = fresh ? 0 : idle + 1;
    }
    return { rows: [...rows.values()], seen: seenAll.size, total };
  }
  async function fillMissingTeams(season, groupId, d) {
    if (!d || d.fb) return d;
    const gt = await loadGroupTeams(season, groupId);
    const haveNames = new Set(Object.values(d.teams || {}).map((t) => norm(t[0] || '')));
    const missing = new Set(gt.teams.filter(([u, n]) => !(u && d.teams && d.teams[u]) && !haveNames.has(norm(n))).map(([, n]) => norm(n)));
    let nd = { ...d, fb: 1 };
    if (missing.size && gt.groupUuid) {
      const teams = { ...(d.teams || {}) }, p = [...(d.p || [])];
      for (const x of (await rankingRows(gt.groupUuid, missing)).rows) {
        const tn = (x.team && x.team.name) || '';
        const id = `x${groupId}_${norm(tn).replace(/[^a-z0-9]+/g, '_')}`;   // sense guió: totals del grup, no de temporada
        if (!teams[id]) teams[id] = [tn, '', null];
        p.push([x.name || '', x.uuid, id, x.gamesPlayed || 0, (x.values && x.values.pts) || 0, Math.round(x.minutes || 0)]);
      }
      nd = { ...nd, teams, p };
    }
    const key = `pn2:${groupId}`;
    mem.set(key, nd);
    try { await idb.set(key, { t: memT.get(key) || Date.now(), d: nd }); } catch (e) { /* res */ }
    return nd;
  }
  // Per a les files que vénen de la memòria cau antiga (id d'equip numèric): busca l'uuid per nom dins el grup
  async function ensureTeamUuid(season, groupId, teamId, teamName) {
    if (!groupId || TEAM_UUID.has(String(teamId)) || libData(season, groupId)) return TEAM_UUID.get(String(teamId));
    try {
      const gt = await loadGroupTeams(season, groupId);
      const n = norm(teamName || '');
      const hit = gt.teams.find(([, name]) => norm(name) === n);
      if (hit && hit[0] && hit[0] !== 'null') TEAM_UUID.set(String(teamId), hit[0]);
    } catch (e) { /* res */ }
    return TEAM_UUID.get(String(teamId));
  }

  // =====================================================================
  //  DADES LOCALS
  //  Còpia pròpia de totes les temporades: un fitxer per temporada en una carpeta de l'usuari
  //  (OneDrive, compartida entre ordinadors) i una còpia de treball a IndexedDB. Les cerques la
  //  fan servir primer; a la federació només s'hi demana el que no hi és.
  //  Temporada: { any, llista:{t,ok}, verif, upd, updIni, prova, grups:{id:G}, equips:{clau:T} }
  //  G: { k:[[sexe,terr,codi,categoria]], l:nom, u:url, st:'ok'|'no', t, e:[claus], n:[equips sense dades], part }
  //  T: { n:nom, c:club, uu:uuid, p:[[nom,uuid,PJ,punts,minuts]], g:[partits], t }
  //  Clau d'equip: el seu uuid (totals de temporada) o "grup|id" (totals d'aquell grup).
  // =====================================================================
  const DIR_NAME = 'Dades FCBQ';
  const DETAIL = ['pt2:', 'ev2:', 'tg:', 'res:'];   // detall de fitxes i rècords ja consultats
  const WEEK = 7 * 864e5;
  const LIB = { s: new Map(), parent: null, dir: null, perm: '', on: false, stop: false, first: null, msg: '', now: '', good: null,
    seen: {}, dirty: new Set(), dirtyF: false, bad: new Set(), lastFlush: Date.now(), q: Promise.resolve(), open: new Set(), ready: null };
  // Una temporada passada és definitiva quan s'ha baixat un cop acabada (1 de juliol)
  const minT = (season) => (season < CURRENT ? seasonEnd(season) : 0);
  const newSeason = (any) => ({ v: 1, any, llista: null, prova: {}, grups: {}, equips: {} });
  const libS = (season) => { if (!LIB.s.has(season)) LIB.s.set(season, newSeason(season)); return LIB.s.get(season); };
  const isDone = (season, g) => !!g.st && g.t >= minT(season);
  const pendingOf = (S) => Object.keys(S.grups).filter((id) => !isDone(S.any, S.grups[id]));
  const listed = (S) => !!(S && S.llista && S.llista.ok && S.llista.t >= minT(S.any));
  const isComplete = (S) => listed(S) && !pendingOf(S).length && (S.any < CURRENT ? S.verif >= minT(S.any) : !!S.upd);
  const needsUpdate = (S) => S.any >= CURRENT && isComplete(S) && (!!S.updIni || Date.now() - S.upd > WEEK);

  function register(key, T) {
    const id = key.includes('|') ? key.split('|')[1] : key;
    if (T.uu) TEAM_UUID.set(id, T.uu);
    if (T.c && T.n) TEAM_CLUB.set(norm(T.n), T.c);
  }
  // Dades d'un grup en el format que fan servir les cerques, o null si no és a la còpia local
  function libData(season, id) {
    const S = LIB.s.get(season), g = S && S.grups[id];
    if (!g || !g.st) return null;
    const teams = {}, games = {}, list = [], used = new Set();
    for (const key of g.e || []) {
      let k = key, T = S.equips[key];
      if (T && T.uu && S.equips[T.uu]) { k = T.uu; T = S.equips[k]; }   // si hi ha els totals de temporada, manen
      if (!T || used.has(k)) continue;
      used.add(k);
      const tid = k.includes('|') ? k.split('|')[1] : k;
      teams[tid] = [T.n, T.c, T.uu || null];
      if (T.g) games[tid] = T.g;
      list.push([tid, T]);
    }
    return { teams, games, t: g.t, p: { * [Symbol.iterator]() { for (const [tid, T] of list) for (const x of T.p) yield [x[0], x[1], tid, x[2], x[3], x[4]]; } } };
  }
  const libTeam = (uuid) => {
    for (const S of LIB.s.values()) { const T = S.equips[uuid]; if (T && T.t >= minT(S.any)) return { S, T }; }
    return null;
  };
  // Grups d'una temporada que compleixen els filtres (null si la llista local no és completa)
  function libGroups(season, f) {
    const S = LIB.s.get(season);
    if (!S || !S.llista || !S.llista.ok) return null;
    const out = [];
    for (const [id, g] of Object.entries(S.grups)) {
      const k = g.k.find(([sex, terr, , cat]) => f.sexes.includes(sex) && f.terrs.includes(terr) && (!f.age || f.age.test(normC(cat))));
      if (k) out.push({ id, url: g.u, label: g.l, season, sex: k[0], cat: k[3], terr: TERRITORIALS[k[1]] || '' });
    }
    return out;
  }
  const libNames = (S, g) => [...(g.e || []).map((k) => S.equips[k] && S.equips[k].n), ...(g.n || [])].filter(Boolean);

  // ---------- Desar i ajuntar ----------
  // Ajunta b dins de a: sempre guanya el més nou i no es perd res (dos ordinadors poden baixar alhora)
  function mergeSeason(a, b) {
    for (const [id, g] of Object.entries(b.grups || {})) {
      const o = a.grups[id];
      if (!o) { if (g.st || !a.llista || !a.llista.ok || (b.llista && b.llista.t > a.llista.t)) a.grups[id] = g; }
      else if (g.st && (!o.st || g.t > o.t)) a.grups[id] = g;
    }
    for (const [k, T] of Object.entries(b.equips || {})) if (!a.equips[k] || T.t > a.equips[k].t) { a.equips[k] = T; register(k, T); }
    if (b.llista && (!a.llista || (b.llista.ok && (!a.llista.ok || b.llista.t > a.llista.t)))) a.llista = b.llista;
    for (const k of ['verif', 'upd', 'updIni']) if (b[k] && !(a[k] >= b[k])) a[k] = b[k];
    if (a.updIni && a.upd >= a.updIni) delete a.updIni;
    for (const [c, v] of Object.entries(b.prova || {})) a.prova[c] = Math.max(a.prova[c] || 0, v);
  }
  // Empremta del contingut: si no canvia, no cal tornar a escriure el fitxer
  const sig = (S) => {
    let n = 0, t = (S.llista ? S.llista.t : 0) + (S.verif || 0) + (S.upd || 0) + (S.updIni || 0);
    for (const g of Object.values(S.grups)) { n++; t += g.st ? g.t : 1; }
    for (const T of Object.values(S.equips)) { n++; t += T.t; }
    return n + '/' + t;
  };
  const fileOf = (season) => seasonLabel(season) + '.json';

  async function readJSON(fh) {
    const file = await fh.getFile();
    return { t: file.lastModified, j: JSON.parse(await file.text()) };
  }
  async function writeJSON(name, obj) {
    const fh = await LIB.dir.getFileHandle(name, { create: true });
    const w = await fh.createWritable();   // escriu en un fitxer temporal i el substitueix en tancar: mai queda a mitges
    await w.write(JSON.stringify(obj));
    await w.close();
    LIB.seen[name] = (await fh.getFile()).lastModified;
  }
  // Llegeix els fitxers que han canviat (també les còpies que fa OneDrive si hi ha conflicte)
  async function readFolder(onlySeason) {
    const extra = new Set();   // temporades que a la carpeta no estan al dia
    const sigs = new Map();
    for await (const [name, fh] of LIB.dir.entries()) {
      const m = fh.kind === 'file' && name.match(/^(\d{4})-\d\d.*\.json$/);
      if (!m || (onlySeason && +m[1] !== onlySeason)) continue;
      const season = +m[1];
      // L'ha escrit fa poc un altre ordinador: és que hi descarrega
      const at = (await fh.getFile()).lastModified;
      if (LIB.mine[name] !== at && Date.now() - at < 15 * 60000) LIB.other = Math.max(LIB.other || 0, at);
      if (LIB.seen[name] && Object.keys(libS(season).grups).length && (await fh.getFile()).lastModified === LIB.seen[name]) { if (name === fileOf(season)) sigs.set(season, null); continue; }
      let r;
      try { r = await readJSON(fh); if (!r.j || r.j.any !== season) throw new Error('format'); LIB.bad.delete(season); }
      catch (e) {
        if ((await fh.getFile().catch(() => ({ size: 1 }))).size === 0) continue;   // fitxer buit d'una escriptura tallada
        LIB.bad.add(season); continue;                            // no es toca un fitxer que no s'ha pogut llegir
      }
      mergeSeason(libS(season), r.j);
      LIB.seen[name] = r.t;
      if (name === fileOf(season)) sigs.set(season, sig(r.j));
      LIB.touched.add(season);
    }
    for (const [season, S] of LIB.s) {
      if (onlySeason && season !== onlySeason) continue;
      if (!Object.keys(S.grups).length) continue;
      const s = sigs.get(season);
      if (s === undefined || (s !== null && s !== sig(S))) extra.add(season);
    }
    return extra;
  }
  LIB.touched = new Set(); LIB.mine = {}; LIB.extra = new Set();   // extra: temporades on aquest ordinador té dades que no són a la carpeta
  const saveMeta = () => idb.set('lib:meta', { seen: LIB.seen, mine: LIB.mine, extra: [...LIB.extra], id: LIB.id, good: LIB.good, on: LIB.on || !!LIB.again, first: LIB.first }).catch(() => {});
  const serial = (fn) => (LIB.q = LIB.q.then(fn, fn));   // una sola lectura/escriptura alhora

  // Desa les temporades canviades al navegador i a la carpeta
  const flush = () => serial(async () => {
    LIB.lastFlush = Date.now();
    const seasons = [...LIB.dirty];
    for (const season of seasons) {
      LIB.dirty.delete(season);
      let saved = false;
      try {
        if (LIB.dir && LIB.perm === 'granted') {
          await readFolder(season);                 // l'altre ordinador hi pot haver escrit
          // Només escriu l'ordinador que descarrega: així els dos no trepitgen mai el mateix fitxer
          if (!LIB.on && !LIB.wrote) { saved = true; LIB.extra.add(season); }
          else if (!LIB.bad.has(season)) { await writeJSON(fileOf(season), libS(season)); saved = true; LIB.mine[fileOf(season)] = LIB.seen[fileOf(season)]; LIB.extra.delete(season); }
          LIB.err = LIB.bad.size ? `No puc llegir ${[...LIB.bad].map(fileOf).join(', ')}` : '';
        }
      } catch (e) { LIB.err = 'No s\'ha pogut desar a la carpeta. Ho tornaré a provar.'; LIB.retry = LIB.retry || new Set(); LIB.retry.add(season); }
      if (!saved) delete LIB.seen[fileOf(season)];   // la propera vegada es torna a comparar amb la carpeta
      // Al navegador: la temporada sencera i, dins la mateixa operació, fora el diari dels grups ja inclosos
      await idb.putSeason(season, libS(season)).catch(() => {});
    }
    if (LIB.retry) { for (const s of LIB.retry) LIB.dirty.add(s); LIB.retry = null; }
    if (LIB.dirtyF && LIB.dir && LIB.perm === 'granted') { LIB.dirtyF = false; await syncDetails().catch(() => { LIB.dirtyF = true; }); }
    await saveMeta();
    paintLib();
  });

  // Detall de jugadores i partits ja consultat: també es comparteix entre ordinadors
  // Cada ordinador escriu el seu fitxer i llegeix els de tots
  async function syncDetails(readOnly) {
    const mineName = `fitxes-${LIB.id}.json`, all = {};
    let news = false;
    LIB.det = LIB.det || {};
    for await (const [name, fh] of LIB.dir.entries()) {
      if (fh.kind !== 'file' || !/^fitxes.*\.json$/.test(name)) continue;
      try {
        const t = (await fh.getFile()).lastModified;
        if (!LIB.det[name] || LIB.det[name].t !== t) { LIB.det[name] = { t, j: (await readJSON(fh)).j }; if (name !== mineName) news = true; }
        for (const [k, v] of Object.entries(LIB.det[name].j)) if (!all[k] || v.t > all[k].t) all[k] = v;
      } catch (e) { if (name === mineName) return; }   // encara es sincronitza: a la propera
    }
    if (readOnly && !news) return;
    const mine = {};
    for (const p of DETAIL) for (const [k, v] of await idb.range(p)) mine[k] = v;
    for (const [k, v] of Object.entries(all)) if (!mine[k] || v.t > mine[k].t) { mem.delete(k); await idb.set(k, v); }
    if (readOnly) return;
    const own = { ...((LIB.det[mineName] || {}).j || {}) };
    let extra = false;
    for (const [k, v] of Object.entries(mine)) if (!all[k] || v.t > all[k].t) { own[k] = v; extra = true; }
    if (extra) await writeJSON(mineName, own);
  }

  // La carpeta de dades: la triada, una de dins o, si encara no existeix, una de nova
  async function findDir(root) {
    if (root.name === DIR_NAME) return root;
    const sub = (d) => d.getDirectoryHandle(DIR_NAME).catch((e) => { if (e.name === 'NotFoundError') return null; throw e; });
    let d = await sub(root);
    if (!d) for await (const h of root.values()) if (h.kind === 'directory' && (d = await sub(h))) break;
    return d || root.getDirectoryHandle(DIR_NAME, { create: true });
  }
  async function connect() {
    LIB.dir = await findDir(LIB.parent);
    LIB.perm = 'granted';
    await serial(async () => {
      LIB.now = 'Obrint…'; paintLib();
      LIB.touched.clear();
      const extra = await readFolder();
      extra.forEach((s) => LIB.extra.add(s));   // el que aquest ordinador té de més: s'escriurà quan descarregui
      for (const s of new Set([...extra, ...LIB.touched])) LIB.dirty.add(s);
      for (const s of LIB.touched) if (!extra.has(s)) { LIB.dirty.delete(s); await idb.putSeason(s, libS(s)).catch(() => {}); }
      LIB.err = LIB.bad.size ? `No puc llegir ${[...LIB.bad].map(fileOf).join(', ')}` : '';
      LIB.dirtyF = true;
      LIB.now = '';
    });
    await flush();
  }
  // Agafa el que hi hagi de nou a la carpeta (temporades que va descarregant l'altre ordinador)
  let polling = null;
  function pollFolder() {
    if (LIB.on || LIB.boot || !LIB.dir || LIB.perm !== 'granted') return Promise.resolve();
    return polling || (polling = serial(async () => {
      LIB.touched.clear();
      (await readFolder()).forEach((s) => LIB.extra.add(s));
      LIB.err = LIB.bad.size ? `No puc llegir ${[...LIB.bad].map(fileOf).join(', ')}` : '';
      for (const s of LIB.touched) await idb.putSeason(s, libS(s)).catch(() => {});
      if (LIB.touched.size) await saveMeta();
      await syncDetails(true);
      paintLib();
    }).catch(() => {}).finally(() => { polling = null; }));
  }
  setInterval(() => { if (!document.hidden) pollFolder(); }, 60000);
  document.addEventListener('visibilitychange', () => { if (!document.hidden) pollFolder(); });
  const picker = () => [typeof unsafeWindow === 'undefined' ? null : unsafeWindow, window].find((w) => w && typeof w.showDirectoryPicker === 'function');
  async function chooseFolder() {
    const h = await picker().showDirectoryPicker({ id: 'fcbq', mode: 'readwrite', startIn: 'documents' });
    LIB.parent = h;
    LIB.seen = {};
    await idb.set('lib:dir', h);
    await connect();
  }

  // ---------- Baixada ----------
  class BlockedError extends Error {}
  // Com cached(), però només accepta còpies fetes a partir de "since"
  async function fresh(key, since, loader) {
    let v = null;
    try { v = await idb.get(key); } catch (e) { /* res */ }
    if (v && v.t >= since) return v.d;
    const d = await loader();
    mem.set(key, d); memT.set(key, Date.now());
    try { await idb.set(key, { t: Date.now(), d }); } catch (e) { /* res */ }
    await sleep(DELAY_MS);
    return d;
  }
  // Llista de tots els grups dels desplegables: tots els sexes, territorials i categories (sense cap filtre)
  async function libList(season, since, verb) {
    const S = libS(season), found = new Map();
    let errors = 0, n = 0;
    const step = async (fn) => { try { return await fn(); } catch (e) { if (e instanceof CaptchaError) throw e; errors++; return []; } };
    const cats = [];
    for (const sex of SEXES) for (const terr of Object.keys(TERRITORIALS)) {
      if (LIB.stop) return false;
      LIB.now = `${verb} la llista de grups…`; paintLib();
      for (const c of await step(() => fresh(`cat:${season}/${sex}/${terr}`, since, () => optionsRetry(`${BASE}/ajax/combo_categories2/${sex}/${terr}/${season}`)))) cats.push([sex, terr, c.value, c.label]);
    }
    for (const [sex, terr, code, label] of cats) {
      if (LIB.stop) return false;
      while (running && !LIB.stop) await sleep(1000);
      LIB.now = `${verb} la llista de grups… ${++n}/${cats.length}`; paintLib();
      const gs = await step(() => fresh(`grp:${season}/${sex}/${terr}/${code}`, since, async () =>
        (await optionsRetry(`${BASE}/ajax/combo_competicions_ant2/${code}/${sex}/${terr}/${season}`))
          .map((o) => ({ id: (o.value.match(/resultats\/(\d+)/) || [])[1], url: o.value, label: o.label })).filter((g) => g.id)));
      for (const g of gs) {
        const o = found.get(g.id) || { l: g.label, u: g.url, k: [] };
        o.k.push([sex, terr, code, label]);
        found.set(g.id, o);
      }
    }
    for (const [id, o] of found) S.grups[id] = { ...(S.grups[id] || {}), ...o };
    const good = !errors && (found.size || season === CURRENT);   // la temporada nova pot no tenir grups encara
    if (good) {
      // Grups que la federació ja no llista: si no se'n té res, no compten
      for (const [id, g] of Object.entries(S.grups)) if (!found.has(id) && !g.st) delete S.grups[id];
      S.llista = { t: Date.now(), ok: true };
    } else if (!listed(S)) S.llista = { t: Date.now(), ok: false };
    LIB.dirty.add(season);
    if (!good) throw new Error('llista');
    return true;
  }

  // Un "no" del servidor (403/500) pot voler dir "sense dades" o "t'he tallat". Es distingeix
  // demanant un equip que segur que en té: si tampoc respon, ens han tallat i no es dona res per buit.
  async function assertNotBlocked() {
    if (!LIB.good) return false;
    if (await apiGet(`${MSSTATS}/teams/${LIB.good}/stats`)) return true;
    throw new BlockedError('blocked');
  }

  // Ha fallat un grup: és cosa d'aquell grup o la federació no respon a res?
  async function fedAlive() {
    try {
      if (!(await esbGet(`FCBQWeb/resultats/${LIB.goodG || 20000}`))) return false;
      return LIB.good ? !!(await apiGet(`${MSSTATS}/teams/${LIB.good}/stats`)) : true;
    } catch (e) { if (e instanceof TokenError) throw e; return false; }
  }

  // La federació dona error 500 en alguns grups (3x3 antics): el seu servidor no els sap obrir.
  // L'última opció és la pàgina del grup; si tampoc hi ha equips, no hi ha res per baixar.
  async function brokenGroup(g) {
    const r = await fetchT(g.u, { credentials: 'same-origin' });
    const html = await r.text();
    if (/recaptcha\/verifica-v2|Verificaci[oó] de seguretat/i.test(html) || r.status === 403 || r.status === 429) throw new CaptchaError(g.u);
    if (!r.ok && r.status !== 500 && r.status !== 404) throw new Error('web ' + r.status);
    const teams = new Map();
    if (r.ok) new DOMParser().parseFromString(html, 'text/html').querySelectorAll('a[href*="/equip/"]').forEach((a) => {
      const name = a.textContent.replace(/\s+/g, ' ').trim(), uu = (a.getAttribute('href').match(/estadistica\/equip\/([0-9a-f-]{36})/i) || [])[1];
      if (name && (uu || !teams.has(name))) teams.set(name, uu || null);
    });
    return { group: {}, page: [...teams] };
  }

  // Baixa un grup. since: les dades d'equip anteriors a aquesta data es tornen a demanar.
  // Retorna false si encara no es pot saber si el grup és buit (es repassa al final).
  async function libGroup(season, id, since) {
    const S = libS(season), g = S.grups[id], t0 = Date.now();
    let asOf = t0;   // data de la dada més antiga que s'ha aprofitat
    let md;
    try { md = await esbGet(`FCBQWeb/resultats/${id}`); }
    catch (e) {
      // Només si ja havia fallat abans, és un error del servidor i la resta de la federació respon
      if (!g.err || !(NET.why >= 500) || LIB.stop || !(await fedAlive())) throw e;
      md = await brokenGroup(g);
    }
    const done = (o) => {
      Object.assign(g, { part: undefined, err: undefined, x: undefined }, o, { t: asOf });
      const eq = {}; for (const k of g.e || []) if (S.equips[k]) eq[k] = S.equips[k];
      LIB.dirty.add(season);
      return idb.set(`lj:${season}:${id}`, { g, eq, prova: S.prova }).catch(() => {}).then(() => true);   // diari: si es tanca de cop, no es perd
    };
    if (!md || !md.group) return done({ st: 'no', e: [], n: [] });
    // Actualització: si no hi ha hagut cap jornada des de l'última vegada, no cal demanar els equips
    const rounds = Object.values(md.rounds || {}).map((r) => Date.parse(r.date)).filter(Boolean);
    if (g.st && g.t >= minT(season) && rounds.length && !rounds.some((d) => d > g.t - 4 * 864e5 && d < t0 + 864e5)) return done({ st: g.st });

    // Tots els equips que consten al grup, surtin o no a les estadístiques
    const cand = new Map();
    const addName = (name, uuid) => {
      const n = norm(name || ''); if (!n) return;
      const o = cand.get(n);
      if (!o) cand.set(n, { name, uuid: uuid || null }); else if (uuid && !o.uuid) o.uuid = uuid;
      else if (uuid && o.uuid !== uuid) cand.set(n + '#' + uuid, { name, uuid });   // dos equips amb el mateix nom
    };
    [md.restCurrentRound, md.restNextRound].forEach((r) => r && Object.values(r).forEach((n) => typeof n === 'string' && addName(n)));
    (md.standing || []).forEach((s) => addName(s.teamName));
    (md.page || []).forEach(([name, uu]) => addName(name, uu));
    Object.values(md.rounds || {}).forEach((r) => Object.values(r.matches || {}).forEach((m) => { addName(m.nameLocalTeam); addName(m.nameVisitorTeam); }));

    // La federació diu si el grup té estadístiques públiques de jugadors. Quan diu que no, es comprova
    // amb un grup de cada categoria i, si és cert, no es pregunta equip per equip.
    const cat = g.k[0].slice(0, 1).concat(g.k[0][3]).join('|');
    const open = md.group.dmrVisiblePublicPlayerStats !== '0' || S.prova[cat] === 2;
    const sample = !open && !S.prova[cat];
    const uuid = md.group.groupUuid;
    let doubt = false;
    const known = new Set();   // equips que surten a les estadístiques del grup
    if ((open || sample) && uuid) {
      const info = {};
      let gs = null;
      try { gs = await apiGet(`${MSSTATS}/groups/${uuid}/stats`, info); if (!gs && info.code !== 404) doubt = true; }
      catch (e) {
        // Grup sense cap equip (finals que no es van arribar a omplir): la consulta falla sempre i no hi ha res a baixar
        if (e instanceof TokenError || LIB.stop || cand.size || !(await fedAlive())) throw e;
      }
      ((gs && gs.teams) || []).forEach((t) => { if (!t) return; addName(t.name || t.uuid, t.uuid && t.uuid !== 'null' ? t.uuid : null); known.add(norm(t.name || '')); });
    }

    // El que ja hi ha a la memòria cau del navegador no es torna a baixar
    const old = async (k) => { try { const v = await idb.get(k); return v && v.t >= since ? v : null; } catch (e) { return null; } };
    const pn = await old(`pn2:${id}`), pl = season < CURRENT ? await old(`pl2:${id}`) : null;
    const byName = new Map();
    const take = (d, tid, t) => ({ n: d.teams[tid][0], c: d.teams[tid][1] || '', uu: d.teams[tid][2] || undefined,
      p: d.p.filter((x) => String(x[2]) === String(tid)).map((x) => [x[0], x[1], x[3] || 0, x[4] || 0, x[5] || 0]), g: d.games && d.games[tid], t });
    for (const v of [pl, pn]) if (v) for (const tid of Object.keys(v.d.teams || {})) byName.set(norm(v.d.teams[tid][0] || ''), [v.d, tid, v.t]);
    for (const [n, [d, tid]] of byName) if (![...cand.values()].some((c) => norm(c.name) === n)) addName(d.teams[tid][0], isSeasonTotal(tid) ? tid : null);

    const e = [], missing = [];
    const put = (k, T) => { S.equips[k] = T; register(k, T); e.push(k); };
    let players = 0, tried = 0;
    let nth = 0;
    for (const c of cand.values()) {
      if (LIB.stop) return false;
      LIB.sub = cand.size > 1 ? ` · equip ${++nth} de ${cand.size}` : ''; paintLib();
      const have = c.uuid && S.equips[c.uuid];
      if (have && have.t >= since) { e.push(c.uuid); players += have.p.length; asOf = Math.min(asOf, have.t); continue; }
      const b = byName.get(norm(c.name));
      if (b && (!c.uuid || !isSeasonTotal(b[1]) || b[1] === c.uuid)) {
        const T = take(...b); if (!T.uu && c.uuid) T.uu = c.uuid;
        if (T.p.length) { put(isSeasonTotal(b[1]) ? b[1] : `${id}|${b[1]}`, T); players += T.p.length; asOf = Math.min(asOf, T.t); continue; }
      }
      if (c.uuid && (open || (sample && tried < 2))) {
        tried++;
        const info = {};
        const ts = await apiGet(`${MSSTATS}/teams/${c.uuid}/stats`, info);
        if (ts) {
          const r = parseRoster(ts, c.uuid, c.name);
          put(c.uuid, { n: r.team[0], c: r.team[1], uu: c.uuid, p: r.p.map((x) => [x[0], x[1], x[3], x[4], x[5]]), g: r.games, t: t0 });
          players += r.p.length;
          if (r.p.length) { LIB.good = c.uuid; if (!md.page) LIB.goodG = id; doubt = false; if (sample) { S.prova[cat] = 2; return libGroup(season, id, since); } }
          continue;
        }
        if (info.code !== 404) doubt = true;
      }
      // Actualitzant: si ara no respon però ja se'n tenien dades, es conserven
      if (have) { e.push(c.uuid); players += have.p.length; continue; }
      missing.push(c);
    }
    if (doubt && !(await assertNotBlocked())) return false;
    if (sample) S.prova[cat] = 1;

    // Equips sense fitxa: les seves jugadores es busquen al rànquing del grup
    let part;
    if (open && missing.length && uuid) {
      const r = await rankingRows(uuid, new Set(missing.map((c) => norm(c.name))), missing.some((c) => known.has(norm(c.name))) || !known.size ? 5 : 2);
      for (const x of r.rows) {
        const tn = x.team.name, k = `${id}|x${id}_${norm(tn).replace(/[^a-z0-9]+/g, '_')}`;
        if (!e.includes(k)) put(k, { n: tn, c: '', p: [], t: t0 });
        S.equips[k].p.push([x.name || '', x.uuid, x.gamesPlayed || 0, (x.values && x.values.pts) || 0, Math.round(x.minutes || 0)]);
        players++;
      }
      if (r.rows.length && r.total !== Infinity && r.seen < r.total) part = [r.seen, r.total];
    }
    const haveN = new Set(e.map((k) => norm(S.equips[k].n)));
    return done({ st: players ? 'ok' : 'no', x: md.page && !players ? 1 : undefined, e, n: missing.map((c) => c.name).filter((n) => !haveN.has(norm(n))), part });
  }

  // Baixa el que falta, temporada a temporada. Es pot parar i continuar en qualsevol moment.
  async function libWork(update) {
    let rests = 0;
    const guard = async (fn) => {   // true/false: resultat; null: error passatger
      try { const r = await fn(); rests = 0; return r; }
      catch (e) {
        if (e instanceof CaptchaError || e instanceof TokenError) throw e;
        if (LIB.stop) return null;
        if (!(e instanceof BlockedError) && await fedAlive()) { rests = 0; return null; }   // només falla això: es continua amb la resta
        if (++rests > 6) throw new BlockedError('blocked');
        if (rests > 1 || e instanceof BlockedError) {
          const until = Date.now() + rests * 60000;
          while (!LIB.stop && Date.now() < until) { LIB.now = `La Fede va lenta. Continuo d'aquí ${Math.ceil((until - Date.now()) / 60000)} min`; paintLib(); await sleep(5000); }
        }
        return null;
      }
    };
    const failed = new Map();   // grups que ja han fallat en aquesta tanda: es deixen per a la propera
    const sweep = async (season, ids, since) => {
      const S = libS(season), t0 = Date.now();
      let n = 0;
      for (const id of ids().sort((a, b) => (S.grups[a].err ? 1 : 0) - (S.grups[b].err ? 1 : 0))) {
        while (running && !LIB.stop) { LIB.now = 'En espera mentre cerques'; LIB.sub = ''; paintLib(); await sleep(1000); }
        if (LIB.stop) return;
        const total = ids().length, sec = (Date.now() - t0) / 1000;
        LIB.now = S.grups[id].k[0][3] + (n >= 15 ? ` · queden ~${fmtDur(sec / n * total)}` : '');
        LIB.cur = season; LIB.sub = ''; paintLib();
        NET.why = '';
        if (!(await guard(() => libGroup(season, id, since))) && !LIB.stop) {
          failed.set(id, (failed.get(id) || 0) + 1);
          S.grups[id].err = String(NET.why || 'sense resposta'); LIB.dirty.add(season);
        }
        n++;
        // Si la carpeta tarda (OneDrive), la baixada no s'espera
        if (Date.now() - LIB.lastFlush > 5 * 60000) await Promise.race([flush(), sleep(30000)]);
      }
    };
    const order = [...SEASONS.filter((s) => s !== CURRENT), CURRENT];
    // Al final, les temporades on només queden grups que ja han fallat; davant de tot, la que s'ha triat
    const stuck = (s) => { const S = libS(s), p = pendingOf(S); return listed(S) && p.length && p.every((id) => S.grups[id].err) ? 1 : 0; };
    order.sort((a, b) => (b === LIB.first) - (a === LIB.first) || stuck(a) - stuck(b));
    for (const season of order) {
      const S = libS(season);
      LIB.cur = season;
      if (season === CURRENT && isComplete(S) && (update || needsUpdate(S)) && !S.updIni) S.updIni = Date.now();
      const upd = season === CURRENT && S.updIni;
      if (isComplete(S) && !upd) continue;
      const since = upd ? S.updIni : season === CURRENT ? Date.now() - WEEK : minT(season);
      const start = Date.now();
      const listSince = upd ? S.updIni : season === CURRENT ? Date.now() - WEEK : minT(season);
      for (let i = 0; i < 3 && !LIB.stop && !(listed(S) && S.llista.t >= listSince); i++) await guard(() => libList(season, listSince, 'Fent'));
      if (LIB.stop) return;
      if (!Object.keys(S.grups).length) continue;   // amb la llista a mitges també es baixa el que ja se sap
      const todo = () => Object.keys(S.grups).filter((id) => !isDone(season, S.grups[id]) || (upd && S.grups[id].t < S.updIni));
      const next = () => todo().filter((id) => (failed.get(id) || 0) < 2);
      for (let i = 0; i < 2 && next().length && !LIB.stop; i++) await sweep(season, next, since);
      if (LIB.stop) return;
      if (listed(S) && !todo().length) {
        if (upd) { S.upd = S.updIni; delete S.updIni; }
        else if (season === CURRENT) S.upd = start;
        else if (!(S.verif >= minT(season))) {
          // Comprovació final: es torna a demanar tota la llista a la federació i es compara
          S.verifIni = S.verifIni || Date.now();
          for (let i = 0; i < 4 && !LIB.stop && S.llista.t < S.verifIni; i++) await guard(() => libList(season, S.verifIni, 'Comprovant'));
          if (LIB.stop) return;
          if (S.llista.t >= S.verifIni) {
            for (let i = 0; i < 2 && next().length && !LIB.stop; i++) await sweep(season, next, since);
            if (!LIB.stop && !todo().length) { S.verif = S.verifIni; delete S.verifIni; }
          }
        }
        LIB.dirty.add(season);
      }
      await flush();
    }
  }
  async function libStart(update) {
    if (LIB.on) return;
    const go = async () => {
      LIB.on = LIB.wrote = true; for (const s of LIB.extra) LIB.dirty.add(s); LIB.other = 0; LIB.stop = false; LIB.msg = ''; LIB.sub = ''; NET.last = Date.now(); LIB.now = 'Preparant…'; saveMeta(); paintLib();
      try {
        await libWork(update);
        const left = SEASONS.filter((s) => !isComplete(libS(s)));
        if (!LIB.stop && left.length) LIB.msg = 'Han quedat grups pendents. Prem Continua per reintentar-los.';
      } catch (e) {
        if (e instanceof CaptchaError || e instanceof TokenError) {
          LIB.msg = `La Fede demana verificació. <a href="${esc(e instanceof CaptchaError ? new URL(e.message, BASE).href : location.href)}" target="_blank">Obre-la</a>, passa-la i prem Continua.`;
        } else if (e instanceof BlockedError) LIB.msg = 'La Fede ha deixat de respondre. Tot està desat: continua més tard.';
        else { LIB.msg = 'Error: ' + esc(e.message); }
      }
      LIB.on = false; LIB.stop = false; LIB.now = ''; LIB.sub = ''; LIB.cur = null;
      paintLib();
      await flush();
      LIB.wrote = LIB.dirty.size > 0;   // si no s'ha pogut desar tot, es torna a provar
    };
    // Una sola pestanya baixa alhora (i el navegador no adorm la pestanya mentre té el pany)
    if (navigator.locks) {
      await navigator.locks.request('fcbq-dades', { ifAvailable: true }, async (l) => {
        if (l) return go();
        LIB.msg = 'Ja s\'està descarregant en una altra pestanya.'; paintLib();
      });
    } else await go();
    if (LIB.again) { LIB.again = false; libStart(false); }   // s'ha triat una altra temporada
  }

  // ---------- Quadre ----------
  const libBox = makeTool('bq-tool-local', 'Dades locals <span id="bql-sum"></span>', `
    <div id="bql-rows"></div>
    <div class="bq-row" style="margin:12px 0 0">
      <button id="bql-go" type="button" class="bq-chip on"></button>
      <span id="bql-msg"></span>
      <a href="#" id="bql-dir"></a>
    </div>`);
  if ($('bq-tool-fede')) $('bq-tool-fede').before(libBox);
  const libCss = document.createElement('style');
  libCss.textContent = `
    #bql-sum{margin-left:6px;color:#1f4c78}
    #bql-msg{flex:1;font-size:12px;color:#555;min-width:160px}
    #bql-dir{font-size:12px;color:#888}
    #bql-rows .r{display:grid;grid-template-columns:64px 1fr 110px;gap:12px;align-items:center;padding:6px 0;cursor:pointer;font-size:13px;color:#1f4c78}
    #bql-rows .r+.r,#bql-rows .d+.r{border-top:1px solid #dde4ee}
    #bql-rows .b{height:6px;border-radius:3px;background:#dde4ee;overflow:hidden}
    #bql-rows .b i{display:block;height:100%;background:#1f4c78;transition:width .6s}
    #bql-rows .ok .b i{background:#1d7a3a}
    #bql-rows .ok .c{color:#1d7a3a}
    #bql-rows .c{text-align:right;font-size:12px;white-space:nowrap}
    #bql-rows .on b::after{content:' ●';font-size:9px;vertical-align:middle}
    #bql-rows .d{font-size:12px;color:#555;padding:0 0 10px 76px}
    #bql-rows .d ul{max-height:220px;overflow:auto;margin:4px 0;padding-left:16px}
    #bql-rows .d li,#bql-rows .d summary{font-size:12px}`;
  document.head.appendChild(libCss);
  const num = (n) => String(n).replace(/\B(?=(\d{3})+$)/g, '.');
  const dm = (t) => { const d = new Date(t); return `${d.getDate()}/${d.getMonth() + 1}`; };
  const oldest = (S) => Object.values(S.grups).reduce((m, g) => (g.st ? Math.min(m, g.t) : m), Infinity);
  setInterval(() => { if (LIB.on) paintLib(); }, 5000);
  const quiet = () => { const s = Math.round((Date.now() - NET.last) / 1000); return LIB.on && s > 20 ? ` · última resposta fa ${s < 90 ? s + ' s' : Math.round(s / 60) + ' min'}` : ''; };
  let paintT = 0;
  function paintLib() {
    if (paintT) return;
    paintT = setTimeout(() => { paintT = 0; paintNow(); }, 150);
  }
  function detailHTML(S) {
    const start = isComplete(S) || (LIB.on && LIB.cur === S.any) ? '' : `<a href="#" data-first="${S.any}">Descarrega aquesta</a>`;
    if (!S.llista) return `<div class="d">${start}</div>`;
    const gs = Object.entries(S.grups), pend = pendingOf(S).map((id) => S.grups[id]);
    const ok = gs.filter(([, g]) => g.st === 'ok').length, no = gs.filter(([, g]) => g.st === 'no' && !g.x), broken = gs.filter(([, g]) => g.x);
    const li = (g, x = '') => `<li>${esc(g.k[0][3])} · ${link(g.u, g.l)}${x}</li>`;
    const block = (id, title, rows) => (rows.length ? `<details data-b="${S.any}${id}"${LIB.open.has(S.any + id) ? ' open' : ''}><summary>${title}</summary><ul>${LIB.open.has(S.any + id) ? rows.join('') : ''}</ul></details>` : '');
    const teams = gs.filter(([, g]) => g.st === 'ok' && ((g.n && g.n.length) || g.part));
    return `<div class="d">${num(ok)} grups amb estadístiques${S.verif && S.any < CURRENT ? ` · comprovat amb la Fede el ${dm(S.verif)}` : ''}
      ${S.llista.ok ? '' : '<br>La llista de grups encara no és completa.'}
      ${block('p', `${num(pend.length)} pendents`, pend.map((g) => li(g, g.err ? ` · la Fede falla (${esc(g.err)})` : '')))}
      ${block('n', `${num(no.length)} sense estadístiques a la Fede`, no.map(([, g]) => li(g)))}
      ${block('x', `${num(broken.length)} que la Fede no pot obrir`, broken.map(([, g]) => li(g)))}
      ${block('t', `${num(teams.length)} amb algun equip sense dades`, teams.map(([, g]) => li(g, `: ${esc([...(g.n || []), ...(g.part ? [`${g.part[0]} de ${g.part[1]} jugadors al rànquing`] : [])].join(', '))}`)))}
      ${start}</div>`;
  }
  function paintNow() {
    const done = SEASONS.filter((s) => isComplete(libS(s)));
    $('bql-sum').textContent = LIB.on ? 'Descarregant…' : done.length === SEASONS.length ? '✓' : `${done.length} de ${SEASONS.length} temporades`;
    if (!libBox.open) return;
    const scroll = [...document.querySelectorAll('#bql-rows ul')].map((u) => [u.parentNode.dataset.b, u.scrollTop]);
    $('bql-rows').innerHTML = SEASONS.map((s) => {
      const S = libS(s), all = Object.keys(S.grups).length, d = all - pendingOf(S).length, full = isComplete(S);
      const right = !S.llista ? '' : !S.llista.ok ? '…' : full ? (s === CURRENT ? `fins al ${dm(oldest(S))}` : `✓ ${num(all)} grups`) : `${num(d)} de ${num(all)}`;
      return `<div class="r${full ? ' ok' : ''}${LIB.on && LIB.cur === s ? ' on' : ''}" data-s="${s}"><b>${seasonLabel(s)}</b><span class="b"><i style="width:${all ? 100 * d / all : 0}%"></i></span><span class="c">${right}</span></div>` +
        (LIB.open.has(s) ? detailHTML(S) : '');
    }).join('');
    scroll.forEach(([b, y]) => { const u = document.querySelector(`#bql-rows [data-b="${b}"] ul`); if (u) u.scrollTop = y; });
    const some = SEASONS.some((s) => libS(s).llista);
    $('bql-go').textContent = LIB.boot ? 'Obrint…' : LIB.on ? (LIB.stop ? 'Parant…' : 'Pausa')
      : picker() && !LIB.parent ? 'Tria la carpeta' : LIB.parent && LIB.perm !== 'granted' ? 'Obre la carpeta'
        : done.length === SEASONS.length ? 'Actualitza' : some ? 'Continua' : 'Descarrega';
    $('bql-go').disabled = LIB.stop || !!LIB.busy || !!LIB.boot;
    $('bql-msg').innerHTML = (LIB.err ? `<span style="color:#b00">${esc(LIB.err)}</span> ` : '') + (LIB.msg || (LIB.now ? esc(LIB.now + (LIB.sub || '') + quiet()) : !LIB.on && LIB.other && Date.now() - LIB.other < 15 * 60000 ? 'S\'està descarregant a l\'altre ordinador' : ''));
    $('bql-dir').textContent = LIB.parent && !LIB.on ? 'Canvia la carpeta' : '';
    foot.style.display = LIB.dir ? 'none' : '';
  }
  libBox.addEventListener('toggle', () => paintLib());
  $('bql-rows').addEventListener('click', (e) => {
    const f = e.target.closest('[data-first]');
    if (f) { e.preventDefault(); LIB.first = +f.dataset.first; if (LIB.on) LIB.again = true; $('bql-go').click(); return; }
    const sm = e.target.closest('summary');
    if (sm) { e.preventDefault(); const b = sm.parentNode.dataset.b; LIB.open.has(b) ? LIB.open.delete(b) : LIB.open.add(b); return paintNow(); }
    const r = e.target.closest('.r');
    if (r) { const s = +r.dataset.s; LIB.open.has(s) ? LIB.open.delete(s) : LIB.open.add(s); paintNow(); }
  });
  const folderClick = async (fn) => {
    LIB.busy = true; LIB.msg = ''; paintNow();
    try { await fn(); return true; }
    catch (e) { if (e.name !== 'AbortError') LIB.msg = 'No s\'ha pogut obrir la carpeta: ' + esc(e.message); return false; }
    finally { LIB.busy = false; LIB.now = ''; paintLib(); }
  };
  $('bql-dir').addEventListener('click', (e) => { e.preventDefault(); if (!LIB.on && !LIB.busy) folderClick(chooseFolder); });
  $('bql-go').addEventListener('click', async (e) => {
    if (LIB.busy || LIB.boot) return;
    if (LIB.on) { if (e.isTrusted) LIB.again = false; LIB.stop = true; return paintNow(); }
    if (picker() && !LIB.parent) return folderClick(chooseFolder);
    if (LIB.parent && LIB.perm !== 'granted') {
      const ok = await folderClick(async () => {
        if (await LIB.parent.requestPermission({ mode: 'readwrite' }) !== 'granted') throw Object.assign(new Error(), { name: 'AbortError' });
        await connect();
      });
      if (!ok || SEASONS.every((s) => isComplete(libS(s)))) return;   // oberta la carpeta, continua sola
    }
    LIB.resume = false;
    await LIB.ready;
    libStart(SEASONS.every((s) => isComplete(libS(s))));
  });

  // Arrencada: còpia del navegador, diari de l'última baixada i, si Chrome en recorda el permís, la carpeta
  LIB.boot = true;
  LIB.ready = (async () => {
    try {
      for (const [k, S] of await idb.range('lib:2')) { const s = +k.slice(4); LIB.s.set(s, S); for (const [key, T] of Object.entries(S.equips)) register(key, T); }
      for (const [k, j] of await idb.range('lj:')) {
        const season = +k.split(':')[1], S = libS(season);
        mergeSeason(S, { grups: { [k.split(':')[2]]: j.g }, equips: j.eq, prova: j.prova });
        LIB.dirty.add(season);
      }
      const meta = (await idb.get('lib:meta')) || {};
      LIB.seen = meta.seen || {}; LIB.mine = meta.mine || {}; LIB.extra = new Set(meta.extra || []); LIB.id = meta.id || Math.random().toString(36).slice(2, 8); LIB.good = meta.good || null; LIB.first = meta.first || null; LIB.resume = !!meta.on;
      LIB.parent = (await idb.get('lib:dir')) || null;
    } catch (e) { /* sense IndexedDB: es cerca a la federació, com sempre */ }
    paintLib();
  })();
  LIB.ready.then(async () => {
    if (!LIB.parent) { LIB.boot = false; paintLib(); if (LIB.dirty.size) await flush(); return; }
    try {
      LIB.perm = await LIB.parent.queryPermission({ mode: 'readwrite' });
      if (LIB.perm === 'granted') { await Promise.race([connect(), sleep(60000)]); LIB.boot = false; if (LIB.resume) { LIB.resume = false; libStart(false); } }
      else { LIB.boot = false; paintLib(); if (LIB.dirty.size) await flush(); }
    } catch (e) { LIB.perm = 'prompt'; }
    LIB.boot = false;
    paintLib();
  });
  setInterval(() => { if (!LIB.on && (LIB.dirty.size || LIB.dirtyF)) flush(); }, 60000);

  // Recorre tots els grups que compleixen els filtres, de la temporada més recent a la més antiga.
  // onGroup(g, dades) es crida per cada grup; say(stats, prefix) per informar del progrés
  // (cada segon, encara que no hagi acabat cap grup: així sempre es veu que la cerca avança).
  // rank(g) opcional: com més baix, abans es revisa el grup (es torna a calcular a cada grup)
  // Estat de les dades d'una cerca en local: hi és tot, què falta o si la temporada actual ha quedat enrere.
  // missing: [[temporada, grups que falten (0 = tota)]]; upTo: data del grup més antic de la temporada actual
  function localNote(seasons, missing, upTo) {
    const bad = missing.sort((a, b) => b[0] - a[0]).map(([s, n]) => seasonLabel(s) + (n ? ` (${num(n)} ${n > 1 ? 'grups' : 'grup'})` : ''));
    const unchecked = seasons.filter((s) => s < CURRENT && !missing.some((m) => m[0] === s) && !isComplete(libS(s))).map(seasonLabel);
    const old = upTo && Date.now() - upTo > WEEK;
    const amber = [bad.length && `Falten: ${bad.join(', ')}`, unchecked.length && `Sense la comprovació final: ${unchecked.join(', ')}`,
      old && `${seasonLabel(CURRENT)} desactualitzada, fins al ${dm(upTo)}`].filter(Boolean);
    return (amber.length ? `<span style="color:#a60">${amber.join('. ')}.</span>`
      : `<span style="color:#1d7a3a">✓ Hi ha totes les dades${upTo ? ` · ${seasonLabel(CURRENT)} fins al ${dm(upTo)}` : ''}.</span>`);
  }
  // Sense f.remote només es mira la còpia local (cap petició) i es diu què hi falta; amb f.remote, el que falta es demana a la federació.
  async function scanGroups(f, onGroup, say, rank) {
    const J = f.J;
    await LIB.ready;
    await Promise.race([pollFolder(), sleep(3000)]);
    const inLocal = (s) => (libGroups(s, f) || []).some((g) => libData(s, g.id));
    const has = new Map(f.seasons.map((s) => [s, inLocal(s)]));
    const localOnly = !f.remote;
    const missing = localOnly ? f.seasons.filter((s) => !has.get(s)).map((s) => [s, 0]) : [];
    const asked = f.seasons;
    f = { ...f, seasons: localOnly ? f.seasons.filter((s) => has.get(s)) : [...f.seasons].sort((a, b) => has.get(b) - has.get(a)) };
    const st = { done: 0, total: 0, errors: 0, t0: Date.now(), si: 0, ns: f.seasons.length, sdone: 0, stotal: 0,
      req0: NET.req, fail0: NET.fail, phase: '', missing, asked, localOnly };
    const seenGroups = new Set();
    let lastSay = 0;
    const tick = (force) => { if (force || Date.now() - lastSay > 250) { lastSay = Date.now(); say(st, st.phase); } };
    const timer = setInterval(() => tick(true), 1000);
    const stopWith = (e) => {
      if (e instanceof TokenError) { st.fatal = e.message; J.stop = true; return true; }
      if (e instanceof CaptchaError) { st.captcha = e.message; J.stop = true; return true; }
      return false;
    };

    // Llista de grups d'una temporada (desplegables de la web; queden a la memòria cau)
    const prepare = async (season) => {
      const loc = libGroups(season, f);
      if (loc) return loc.filter((g) => !seenGroups.has(g.id) && seenGroups.add(g.id));
      const lab = seasonLabel(season);
      const combos = [];
      for (const sex of f.sexes) for (const terr of f.terrs) combos.push({ sex, terr });
      const cats = [];
      let k = 0;
      await pool(combos, async ({ sex, terr }) => {
        try {
          (await loadCategories(season, sex, terr)).forEach((c) => {
            const n = ' ' + norm(c.label) + ' ';
            if (NO_STATS(n) || (f.age && !f.age.test(n))) return;
            cats.push({ sex, terr, code: c.value, label: c.label });
          });
        } catch (e) { if (!stopWith(e)) st.errors++; }
        k++;
        if (st.prep === season) { st.phase = `${lab}: carregant categories ${k}/${combos.length}… `; tick(); }
        return false;
      }, J, 4);
      const groups = [];
      k = 0;
      await pool(cats, async (c) => {
        try {
          (await loadGroups(season, c.sex, c.terr, c.code)).forEach((g) => {
            if (seenGroups.has(g.id)) return;
            seenGroups.add(g.id);
            groups.push({ ...g, season, sex: c.sex, cat: c.label, terr: TERRITORIALS[c.terr] });
          });
        } catch (e) { if (!stopWith(e)) st.errors++; }
        k++;
        if (st.prep === season) { st.phase = `${lab}: carregant la llista de grups ${k}/${cats.length}… `; tick(); }
        return false;
      }, J, 4);
      return groups;
    };

    try {
      let next = null, breath = Date.now();
      for (let si = 0; si < f.seasons.length; si++) {
        if (J.stop) break;
        const season = f.seasons[si];
        st.si = si; st.sdone = 0; st.stotal = 0; st.prep = season;
        st.phase = `${seasonLabel(season)}: preparant grups… `;
        tick(true);
        const groups = await (next || prepare(season));
        st.prep = null;
        // Mentre es revisa aquesta temporada, es prepara la llista de la següent (una sola alhora)
        next = si + 1 < f.seasons.length && !J.stop ? prepare(f.seasons[si + 1]) : null;
        if (next) next.catch(() => {});
        st.total += groups.length; st.stotal = groups.length;
        st.phase = `${seasonLabel(season)}: `;
        tick(true);

        // Primer, el que ja és a les dades locals (sense cap petició); després, la resta
        const left = [];
        for (const g of groups) {
          if (J.stop) break;
          const d = libData(season, g.id);
          if (!d) { left.push(g); continue; }
          onGroup(g, d);
          st.done++; st.sdone++; st.local = (st.local || 0) + 1;
          if (season === CURRENT) {
            st.upTo = Math.min(st.upTo || Infinity, d.t);
            // Temporada actual: el que té més d'una setmana s'actualitza després, en segon pla
            if (!localOnly && !LIB.on && Date.now() - d.t > WEEK) refreshLater('~' + g.id, async () => { await libGroup(season, g.id, Date.now() - WEEK); });
          }
          if (Date.now() - breath > 60) { tick(); await new Promise((r) => setTimeout(r)); breath = Date.now(); }
        }
        if (localOnly && left.length) { missing.push([season, left.length]); st.total -= left.length; st.stotal -= left.length; left.length = 0; }
        const pick = () => {
          if (!rank || left.length < 2) return left.shift();
          let bi = 0, bv = Infinity;
          for (let i = 0; i < left.length; i++) { const v = rank(left[i]); if (v < bv) { bv = v; bi = i; } }
          return left.splice(bi, 1)[0];
        };
        await Promise.all(Array.from({ length: API_CONC }, async () => {
          while (!J.stop && left.length) {
            const g = pick();
            try { onGroup(g, await loadPlayers(season, g.id)); }
            catch (e) { if (e instanceof GoneError) st.gone = (st.gone || 0) + 1; else if (!stopWith(e)) st.errors++; }
            st.done++; st.sdone++;
            tick();
          }
        }));
      }
    } finally {
      clearInterval(timer);
    }
    st.secs = Math.round((Date.now() - st.t0) / 1000);
    st.stopped = J.stop;
    return st;
  }

  const fmtDur = (s) => (s < 60 ? `${Math.max(5, Math.round(s / 5) * 5)} s` : s < 3600 ? `${Math.round(s / 60)} min` : `${Math.floor(s / 3600)} h ${Math.round((s % 3600) / 60)} min`);
  const progressText = (st, extra, found) => {
    const secs = (Date.now() - st.t0) / 1000;
    const frac = st.ns ? Math.min(1, (st.si + (st.stotal ? st.sdone / st.stotal : 0)) / st.ns) : 0;
    const eta = secs >= 8 && frac >= 0.03 && frac < 1 ? secs * (1 - frac) / frac : 0;
    const wait = pauseUntil - Date.now();
    const req = NET.req - st.req0;
    return `${extra}Revisats ${st.done}/${st.total} grups · ${found}` +
      (st.errors ? ` · ${st.errors} errors` : '') + ` · ${Math.round(secs)} s` + (eta ? ` · queden ~${fmtDur(eta)}` : '') +
      `<div style="height:4px;background:#dde4ee;border-radius:2px;margin:5px 0 3px;overflow:hidden">` +
      `<div style="width:${Math.max(1, Math.round(frac * 100))}%;height:100%;background:#1f4c78;transition:width .6s"></div></div>` +
      `<span style="font-size:11px;color:#888">` +
      (st.ns > 1 ? `Temporada ${st.si + 1} de ${st.ns} · ` : '') +
      (req ? `${req} consultes a la federació` : 'llegint la memòria cau') +
      (wait > 300 ? ` · <span style="color:#a60">el servidor demana calma: esperant ${Math.ceil(wait / 1000)} s…</span>` : '') +
      `</span>`;
  };
  const doneText = (st, found) => (st.localOnly && !st.stopped ? (found ? cap1(found) + '. ' : '') + localNote(st.asked, st.missing, st.upTo) + askFede(st.missing, st.upTo) :
    (st.fatal ? `<span style="color:#b00">Aturat: ${esc(st.fatal)}</span> El que ja s'ha revisat queda desat: en tornar a cercar continua on s'ha quedat.<br>` : '') +
    (st.captcha ? `<span style="color:#b00">La federació demana verificació: <a href="${esc(st.captcha)}" target="_blank">obre aquesta pàgina</a>, fes el captcha i torna a cercar (el que ja s'ha revisat no es torna a baixar).</span><br>` : '') +
    (st.stopped ? `Aturat. Revisats ${st.done}/${st.total}` : `Fet. ${st.total} grups revisats`) + ` · ${found}` +
    (st.errors ? ` · ${st.errors} errors (torna a cercar per reintentar-los)` : '') +
    ` · ${st.secs} s` + (st.upTo ? ` · temporada actual fins al ${dm(st.upTo)}` : '') + '.' +
    (st.gone ? `<br><span style="color:#a60">${st.gone} grups de temporades passades no s'han pogut llegir: la federació ha retirat ` +
      `les estadístiques antigues i no eren a la memòria cau d'aquest ordinador.</span>` : ''));
  const cap1 = (t) => t[0].toUpperCase() + t.slice(1);

  // Temporada actual: pàgines noves (per uuid). Temporades passades: pàgines antigues.
  const teamUrl = (season, teamId, teamName) => (String(teamId).startsWith('x') ? '' : TEAM_UUID.has(String(teamId))
    ? `${BASE}/estadistica/equip/${TEAM_UUID.get(String(teamId))}`
    : `${BASE}/estadistiques/equip/3/${season}/${teamId}/${encodeURIComponent(teamName)}`);
  const playerUrl = (season, uuid, name, teamId) => (String(teamId).startsWith('x') ? '' : TEAM_UUID.has(String(teamId))
    ? `${BASE}/estadistica/jugador/${uuid}/${TEAM_UUID.get(String(teamId))}`
    : `${BASE}/estadistiques/jugador/${season}/${uuid}/${encodeURIComponent(name)}/${teamId}`);
  const link = (url, text, bold) => !url ? (bold ? `<b>${esc(text)}</b>` : esc(text)) : `<a href="${esc(url)}" target="_blank" rel="noopener">${bold ? '<b>' : ''}${esc(text)}${bold ? '</b>' : ''}</a>`;

  // Engega una cerca; si n'hi havia una en marxa, l'atura i la nova passa davant
  async function runTool(fn) {
    job.stop = true;
    const J = job = { stop: false };
    running = true; cacheHits = 0;
    const slow = setTimeout(() => { if (job === J && running) $('bqs-stop').hidden = false; }, 600);
    try { await fn(J); } catch (e) { if (job === J) setStatus('Error: ' + esc(e.message)); }
    finally { clearTimeout(slow); if (job === J) { running = false; $('bqs-stop').hidden = true; } }
  }

  // =====================================================================
  //  EL CERCADOR
  //  go(o) pinta uns resultats. o.view: 'search' (o.type: '' tot, 'p' jugador/a, 'e' equip), 'person' (una persona, temporada a
  //  temporada), 'club' o 'team' (un equip concret). Sense o.remote només es mira la còpia local, sense cap petició a la Fede.
  // =====================================================================
  const OLD = [...document.querySelectorAll('#temporada option')].map((o) => parseInt(o.value, 10)).filter((v) => v > 1900 && v < FIRST_STATS_SEASON).sort((a, b) => b - a);
  const ui = document.createElement('div');
  ui.innerHTML = `
    <div class="bq-box">
      <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" aria-hidden="true"><circle cx="10.5" cy="10.5" r="7"/><path d="M16 16l5 5"/></svg>
      <input id="bqs-q" type="text" placeholder="Jugador/a, club o equip" aria-label="Jugador/a, club o equip" autocomplete="off" spellcheck="false" role="combobox" aria-expanded="false" aria-controls="bqs-sug">
      <button id="bqs-x" type="button" aria-label="Esborra" hidden>✕</button>
      <div id="bqs-sug" role="listbox" hidden></div>
    </div>
    <div class="bq-bar" id="bqs-bar">
      ${[['', 'Tot'], ['p', 'Jugador/a'], ['c', 'Club'], ['e', 'Equip']].map(([k, l]) => `<button type="button" class="bq-chip" data-type="${k}">${l}</button>`).join('')}
      <span class="bq-gap"></span><span id="bqs-pills" class="bq-row"></span>
      <button type="button" class="bq-chip" id="bqs-fbtn" aria-expanded="false" aria-controls="bqs-filters">Filtres</button>
    </div>
    <div id="bqs-filters" hidden>
      ${filtersHTML('bqs')}
      <select id="bqs-cat" class="bq-sel" aria-label="Categoria" data-for="e"></select>
      <input id="bqs-club" class="bq-in" type="text" placeholder="Del club o equip…" aria-label="Club o equip" data-for="p">
      <label class="bq-min" data-for="p">Mín. partits <input id="bqs-min" class="bq-in" type="number" min="0" value="0"></label>
    </div>
    <div class="bq-status"><span id="bqs-status"></span> <a href="#" id="bqs-stop" hidden>Atura</a></div>
    <div id="bqs-out">
      <section id="bqs-p" hidden><h3>Jugadors/es <small></small></h3><div class="bq-people"></div>
        <div class="bq-scroll"><table><thead><tr><th>Temp.</th><th>Jugador/a</th><th>Equip</th><th>Categoria · Grup</th><th class="num">PJ</th><th class="num">Pts/P</th><th class="num">Min/P</th></tr></thead><tbody></tbody></table></div>
        <button type="button" class="bq-chip bq-more" data-more="p"></button></section>
      <section id="bqs-k" hidden><h3>Clubs <small></small></h3><div class="bq-row" style="margin-top:10px"></div></section>
      <section id="bqs-e" hidden><h3></h3><div id="bqs-ek" class="bq-help"></div>
        <div class="bq-scroll"><table><thead><tr><th>Temp.</th><th>Equip</th><th>Categoria</th><th>Grup</th></tr></thead><tbody></tbody></table></div>
        <button type="button" class="bq-chip bq-more" data-more="e"></button></section>
      <section id="bqs-c" hidden>
        <a href="#" id="bqc-back" class="bq-help">← Resultats</a>
        <h3 id="bqc-name" style="font-size:20px"></h3>
        <div id="bqc-clubs" class="bq-help" style="margin-top:4px"></div>
        <div id="bqc-tabs" class="bq-tabs">
          <button type="button" class="bq-tab" data-tab="teams">Equips</button>
          <button type="button" class="bq-tab" data-tab="season">Millors temporades</button>
          <button type="button" class="bq-tab" data-tab="career">Carrera al club</button>
          <button type="button" class="bq-tab" data-tab="records">Rècords de partit</button>
        </div>
        <div id="bqc-opts" class="bq-opts"></div>
        <div id="bqc-out" class="bq-scroll"></div>
      </section>
    </div>`;
  tools.prepend(ui);

  const qIn = $('bqs-q'), sug = $('bqs-sug');
  const setStatus = (h) => { $('bqs-status').innerHTML = h; };
  const toks = (s) => norm(s).split(' ').filter(Boolean);
  let type = '', last = null;

  // ---------- Filtres: es recorda l'última tria ----------
  const FK = ['season', 'sex', 'age', 'terr'];
  if (OLD.length) $('bqs-season').insertAdjacentHTML('beforeend', `<optgroup label="Només equips">${OLD.map((s) => `<option value="${s}">${seasonLabel(s)}</option>`).join('')}</optgroup>`);
  try {
    const m = JSON.parse(localStorage.getItem('bq-filtres') || '{}');
    for (const k of FK) if (m[k] && [...$('bqs-' + k).options].some((o) => o.value === m[k])) $('bqs-' + k).value = m[k];
    if (['p', 'c', 'e'].includes(m.type)) type = m.type;
  } catch (e) { /* res */ }
  const extraF = () => (type === 'p' ? ['club', 'min'] : type === 'e' ? ['cat'] : []);   // filtres que només tenen sentit en un tipus
  const isSet = (k) => { const v = $('bqs-' + k).value; return k === 'min' ? +v > 0 : !!v.trim(); };
  function paintBar() {
    document.querySelectorAll('#bqs-bar [data-type]').forEach((b) => { const on = b.dataset.type === type; b.classList.toggle('on', on); b.setAttribute('aria-pressed', on); });
    document.querySelectorAll('#bqs-filters [data-for]').forEach((el) => { el.hidden = el.dataset.for !== type; });
    $('bqs-pills').innerHTML = [...FK, ...extraF()].filter(isSet).map((k) => {
      const el = $('bqs-' + k), t = k === 'min' ? `${el.value}+ partits` : k === 'club' ? el.value.trim() : el.options[el.selectedIndex].textContent;
      return `<button type="button" class="bq-pill" data-off="${k}" title="Treu el filtre">${esc(t)} ✕</button>`;
    }).join('');
    try { localStorage.setItem('bq-filtres', JSON.stringify({ type, ...Object.fromEntries(FK.map((k) => [k, $('bqs-' + k).value])) })); } catch (e) { /* res */ }
  }
  const openFilters = (on) => { $('bqs-filters').hidden = !on; $('bqs-fbtn').setAttribute('aria-expanded', on); if (on) fillCats(); };
  // Categories dels grups que hi ha en local amb els altres filtres (o, si la temporada no hi és, les de la Fede)
  let catsN = 0;
  async function fillCats() {
    if (type !== 'e') return;
    const n = ++catsN, f = readFilters('bqs'), out = new Set(), cur = $('bqs-cat').value;
    await LIB.ready;
    for (const s of f.seasons) {
      const S = LIB.s.get(s);
      if (S && S.llista && S.llista.ok) for (const g of Object.values(S.grups)) for (const k of g.k) if (f.sexes.includes(k[0]) && f.terrs.includes(k[1]) && (!f.age || f.age.test(normC(k[3])))) out.add(k[3]);
      else if (f.seasons.length === 1 && f.sexes.length === 1 && f.terrs.length === 1) {
        try { for (const c of await loadCategories(s, f.sexes[0], f.terrs[0])) if (!f.age || f.age.test(normC(c.label))) out.add(c.label); } catch (e) { /* res */ }
      }
    }
    if (n !== catsN) return;
    if (cur) out.add(cur);
    $('bqs-cat').innerHTML = '<option value="">Totes les categories</option>' + [...out].sort((a, b) => a.localeCompare(b)).map((c) => `<option${c === cur ? ' selected' : ''}>${esc(c)}</option>`).join('');
  }
  const filters = () => {
    const f = readFilters('bqs');
    f.old = f.seasons[0] < FIRST_STATS_SEASON;
    f.cat = type === 'e' ? $('bqs-cat').value : '';
    f.club = type === 'p' ? toks($('bqs-club').value) : [];
    f.any = FK.some(isSet) || f.club.length > 0;
    return f;
  };
  // Ha canviat un filtre: es repeteix el que hi hagi en pantalla, en local
  function refilter() {
    paintBar(); fillCats();
    if (!sug.hidden) return suggest();
    if (last) go({ ...last, remote: false });
  }
  $('bqs-bar').addEventListener('click', (e) => {
    const t = e.target.closest('[data-type]'), off = e.target.closest('[data-off]');
    if (t) {
      type = t.dataset.type; paintBar(); fillCats();
      if (!sug.hidden || !qIn.value.trim()) { qIn.focus(); return suggest(); }
      return enter();
    }
    if (off) { $('bqs-' + off.dataset.off).value = off.dataset.off === 'min' ? 0 : ''; return off.dataset.off === 'min' ? (paintBar(), renderPlayers()) : refilter(); }
    if (e.target.id === 'bqs-fbtn') openFilters($('bqs-filters').hidden);
  });
  let typing = 0;
  $('bqs-filters').addEventListener('input', (e) => {
    if (e.target.id === 'bqs-min') { paintBar(); return renderPlayers(); }   // filtra a l'instant, sense tornar a cercar
    if (e.target.tagName === 'INPUT') { clearTimeout(typing); typing = setTimeout(refilter, 300); } else refilter();
  });

  // ---------- Índex per suggerir mentre s'escriu (només amb les dades locals) ----------
  // Cada aparició d'una persona, club o equip apunta a { s: temporada, n: nom de l'equip, on: ['F|1|cadet', ...] }
  let IX = null;
  const hit = (n, t) => matches(n, t) || t.every((x) => n.includes(' ' + x));
  const ageKey = (() => { const m = new Map(); return (c) => { if (!m.has(c)) { const i = ageIdx(c); m.set(c, i == null ? '' : AGE_RANK[i]); } return m.get(c); }; })();
  async function index() {
    await LIB.ready;
    const v = [...LIB.s.values()].map((S) => `${S.any}:${Object.keys(S.equips).length}:${Object.values(S.grups).filter((g) => g.st).length}`).sort().join();
    if (IX && (IX.v === v || Date.now() - IX.t < (LIB.on ? 60000 : 5000))) return IX;
    const p = new Map(), c = new Map(), e = new Map();
    const add = (m, k, label, a) => {
      let x = m.get(k);
      if (!x) m.set(k, x = { k, label, hay: new Set(), at: [] });
      if (!x.at.length || a.s >= x.at[0].s) { x.label = label; x.at.unshift(a); } else x.at.push(a);
      return x;
    };
    for (const S of [...LIB.s.values()].sort((a, b) => a.any - b.any)) {
      const inf = new Map();
      for (const g of Object.values(S.grups)) {
        const on = g.k.map(([sex, terr, , cat]) => `${sex}|${terr}|${ageKey(cat)}`);
        const put = (k, name, T) => { let a = inf.get(k); if (!a) inf.set(k, a = { s: S.any, n: name, T, on: new Set() }); on.forEach((x) => a.on.add(x)); };
        for (let k of g.e || []) { let T = S.equips[k]; if (T && T.uu && S.equips[T.uu]) { k = T.uu; T = S.equips[k]; } if (T) put(k, T.n, T); }
        for (const n of g.n || []) put('~' + norm(n), n, null);
      }
      for (const a of inf.values()) {
        if (!a.n) continue;
        const tn = norm(a.n), T = a.T;
        add(e, tn, a.n, a).hay.add(normC(a.n));
        if (!T) continue;
        const club = T.c || TEAM_CLUB.get(tn);
        if (club) add(c, norm(club), club, a).hay.add(normC(a.n + ' ' + club));
        for (const x of T.p) if (x[0] && x[1]) add(p, x[1], x[0], a).hay.add(normC(x[0]));
      }
      await new Promise((r) => setTimeout(r));
    }
    return (IX = { v, t: Date.now(), p: [...p.values()], c: [...c.values()], e: [...e.values()] });
  }
  // Coincidències d'una mena amb els filtres posats. Primer els noms que comencen per la primera paraula i els més recents
  function find(kind, tokens, f) {
    const on = (a) => f.seasons.includes(a.s) && (f.free || [...a.on].some((x) => { const [sex, terr, age] = x.split('|'); return f.sexes.includes(sex) && f.terrs.includes(terr) && (!f.ageK || f.ageK === age); }));
    const out = [];
    for (const x of IX[kind]) {
      let sc = 0;
      for (const n of x.hay) if (kind === 'p' ? hit(n, tokens) : matches(n, tokens)) sc = Math.max(sc, 1 + 2 * tokens.every((t) => n.includes(' ' + t)) + n.startsWith(' ' + tokens[0]) + 2 * (n.trim() === tokens.join(' ')));
      if (!sc) continue;
      const at = x.at.filter(on);
      if (at.length) out.push({ ...x, at, sc });
    }
    const size = kind === 'c' ? (x) => x.at.length : (x) => new Set(x.at.map((a) => a.s)).size;
    out.forEach((x) => { x.top = Math.max(...x.at.map((a) => a.s)); x.size = size(x); });
    return out.sort((a, b) => b.sc - a.sc || (kind === 'c' ? b.size - a.size || b.top - a.top : b.top - a.top || b.size - a.size) || a.label.localeCompare(b.label));
  }
  const spanOf = (at) => { const s = at.map((a) => a.s), a = Math.min(...s), b = Math.max(...s); return a === b ? seasonLabel(a) : `${seasonLabel(a)} → ${seasonLabel(b)}`; };
  const count = (n, one, many) => `${num(n)} ${n === 1 ? one : many}`;
  const subOf = (kind, x) => (kind === 'p' ? `${esc(x.at.find((a) => a.s === x.top).n)} · ${spanOf(x.at)}`
    : kind === 'c' ? count(x.at.length, 'equip', 'equips') : spanOf(x.at));
  const KINDS = { p: 'Jugadors/es', c: 'Clubs', e: 'Equips' };
  // Què ha d'anar davant: un club que es diu així passa davant de les persones que se'n diuen
  const orderOf = (R) => Object.keys(KINDS).sort((a, b) => ((R[b][0] || {}).sc || 0) - ((R[a][0] || {}).sc || 0));

  // ---------- Suggeriments ----------
  let sugN = 0, sel1 = -1;
  const closeSug = () => { sugN++; sug.hidden = true; sel1 = -1; qIn.setAttribute('aria-expanded', 'false'); };
  async function suggest() {
    const n = ++sugN, tokens = toks(qIn.value);
    $('bqs-x').hidden = !qIn.value;
    if (tokens.join('').length < 2) { sug.hidden = true; return; }
    const show = (h) => { sug.innerHTML = h; sug.hidden = false; sel1 = -1; qIn.setAttribute('aria-expanded', 'true'); };
    const slow = setTimeout(() => { if (n === sugN && !IX) show('<div class="h">Obrint les dades…</div>'); }, 200);
    await index();
    clearTimeout(slow);
    if (n !== sugN) return;
    const f = filters(), R = {};
    for (const k of Object.keys(KINDS)) R[k] = type && type !== k ? [] : find(k, tokens, f);
    if (f.club.length) R.p = R.p.filter((x) => x.at.some((a) => matches(normC(a.n + ' ' + ((a.T && a.T.c) || '')), f.club)));
    const total = R.p.length + R.c.length + R.e.length;
    show(orderOf(R).map((k) => (!R[k].length ? '' : `<div class="h">${KINDS[k]}</div>` + R[k].slice(0, type ? 12 : k === 'c' ? 3 : 4)
      .map((x) => `<div class="s" role="option" data-k="${k}" data-id="${esc(x.k)}"><b>${esc(x.label)}</b><span>${subOf(k, x)}</span></div>`).join(''))).join('') +
      (total ? `<div class="s all" role="option" data-k="all">Tots els resultats (${num(total)})</div>` : `<div class="h">${IX.e.length ? 'Cap coincidència en local' : 'Encara no hi ha dades en local'}</div>`));
  }
  const paintSel = () => sug.querySelectorAll('.s').forEach((el, i) => { el.classList.toggle('on', i === sel1); if (i === sel1) el.scrollIntoView({ block: 'nearest' }); });
  function choose(el) {
    const k = el.dataset.k, id = el.dataset.id;
    if (k === 'all') return enter();
    closeSug();
    const x = IX[k].find((y) => y.k === id);
    go(k === 'p' ? { view: 'person', key: id, label: x.label } : k === 'c' ? { view: 'club', key: id, label: x.label } : { view: 'team', key: id, label: x.label });
  }
  qIn.addEventListener('input', suggest);
  qIn.addEventListener('focus', () => { index(); });
  qIn.addEventListener('click', () => { if (sug.hidden) suggest(); });
  qIn.addEventListener('blur', closeSug);
  qIn.addEventListener('keydown', (e) => {
    const n = sug.hidden ? 0 : sug.querySelectorAll('.s').length;
    if ((e.key === 'ArrowDown' || e.key === 'ArrowUp') && n) { e.preventDefault(); sel1 = (sel1 + (e.key === 'ArrowDown' ? 1 : sel1 < 0 ? 0 : -1) + n) % n; paintSel(); }
    else if (e.key === 'Escape') closeSug();
    else if (e.key === 'Enter') { e.preventDefault(); if (sel1 >= 0 && n) choose(sug.querySelectorAll('.s')[sel1]); else enter(); }
  });
  sug.addEventListener('mousedown', (e) => e.preventDefault());   // que la casella no perdi el focus
  sug.addEventListener('mousemove', (e) => { const el = e.target.closest('.s'); if (el) { const i = [...sug.querySelectorAll('.s')].indexOf(el); if (i !== sel1) { sel1 = i; sug.querySelectorAll('.s').forEach((x, j) => x.classList.toggle('on', j === i)); } } });
  sug.addEventListener('click', (e) => { const el = e.target.closest('.s'); if (el) choose(el); });
  $('bqs-x').addEventListener('click', () => { qIn.value = ''; closeSug(); $('bqs-x').hidden = true; clearOut(); qIn.focus(); });

  // ---------- Resultats ----------
  const SECT = ['p', 'k', 'e', 'c'];
  const hideAll = () => { SECT.forEach((k) => { $('bqs-' + k).hidden = true; }); };
  function clearOut() { job.stop = true; job = { stop: true }; running = false; $('bqs-stop').hidden = true; last = null; hideAll(); setStatus(''); }
  function enter() {
    const tokens = toks(qIn.value);
    closeSug();
    if (!tokens.length) return clearOut();
    go({ view: type === 'c' ? 'club' : 'search', tokens, label: qIn.value.trim() });
  }
  function go(o) {
    if (o.view === 'club' && last && last.view === 'search') o.back = last;
    last = o;
    cap.p = cap.e = o.view === 'search' && !type ? 10 : 100;
    return runTool(async (J) => {
      hideAll(); setStatus('');
      const f = { ...filters(), J, remote: !!o.remote };
      f.sayTo = (h) => { if (job === J) setStatus(h); };
      if (o.view === 'club') return f.old ? f.sayTo(NO_OLD) : searchClub(f, o);
      if (o.view === 'team' || type === 'e') return searchTeams(f, o);
      if (o.view === 'person' || type === 'p') return f.old ? f.sayTo(NO_OLD) : searchPlayers(f, o);
      // Tot: les tres menes alhora, en local
      await index();
      if (job !== J) return;
      const R = { p: [], c: find('c', o.tokens, f), e: find('e', o.tokens, f) };
      R.p = find('p', o.tokens, f);
      orderOf(R).forEach((k, i) => { $('bqs-' + (k === 'c' ? 'k' : k)).style.order = i; });
      const K = $('bqs-k');
      K.hidden = !R.c.length;
      K.querySelector('small').textContent = num(R.c.length);
      K.lastElementChild.innerHTML = R.c.slice(0, 40).map((x) => `<button type="button" class="bq-chip" data-openclub="${esc(x.k)}">${esc(x.label)}</button>`).join('');
      await searchTeams({ ...f, sayTo: () => {} }, o);
      if (job !== J) return;
      if (f.old) f.sayTo($('bqs-e').hidden ? 'Cap coincidència.' + askFede([[f.seasons[0], 0]], 0) : '');
      else await searchPlayers(f, o);
    });
  }
  const NO_OLD = `Abans de ${seasonLabel(FIRST_STATS_SEASON)} només hi ha equips.`;
  // Enllaç per demanar a la Fede el que falta en local
  const askFede = (missing, upTo) => {
    if (!missing.length && !(upTo && Date.now() - upTo > WEEK)) return '';
    const a = (k, t) => `<a href="#" data-global="${k}">${t}</a>`;
    if (last.view === 'club') return ' ' + a('c', 'Cerca-ho a la Fede');
    if (last.view === 'person') return ' ' + a('p', 'Cerca-ho a la Fede');
    if (last.view === 'team' || type) return ' ' + a(last.view === 'team' ? 'e' : type, 'Cerca-ho a la Fede');
    return ` Cerca-ho a la Fede: ${a('p', 'jugador/a')} · ${a('c', 'club')} · ${a('e', 'equip')}`;
  };
  const nameCell = (season, uuid, name, teamId) => {
    const u = playerUrl(season, uuid, name, teamId);
    return `<a href="#" data-fitxa="${esc(uuid)}">${esc(name)}</a>` + (u ? `<a class="bq-ext" href="${esc(u)}" target="_blank" rel="noopener" title="A la web de la Fede">↗</a>` : '');
  };
  // Fitxa d'una persona amb tot el que se'n sap en local; si no hi és, amb el que ha trobat la cerca al club
  function openPerson(uuid) {
    let rows = localRows(uuid);
    if (!rows.length && clubData) rows = [...clubData.bySeason.values()].filter((r) => r.last.uuid === uuid).map((r) => ({ ...r, uuid }));
    openFitxa(uuid, rows);
  }
  const cap = { p: 100, e: 100 };
  const paintMore = (k, n) => { const b = document.querySelector(`#bq-tools [data-more="${k}"]`); b.hidden = n <= cap[k]; b.textContent = n - cap[k] > 200 ? `Mostra'n 200 més de ${num(n)}` : `Mostra'ls tots (${num(n)})`; };
  tools.addEventListener('click', (e) => {
    const a = e.target.closest('[data-fitxa],[data-global],[data-more],[data-openclub],#bqs-stop,#bqc-back');
    if (!a || !tools.contains(a)) return;
    e.preventDefault();
    if (a.id === 'bqs-stop') { job.stop = true; return; }
    if (a.id === 'bqc-back') return go({ ...last.back, remote: false });
    if (a.dataset.more) { cap[a.dataset.more] += 200; return a.dataset.more === 'p' ? renderPlayers() : renderTeams(); }
    if (a.dataset.openclub) { const x = IX.c.find((c) => c.k === a.dataset.openclub); return go({ view: 'club', key: a.dataset.openclub, label: x ? x.label : a.textContent }); }
    if (a.dataset.global) {
      const k = a.dataset.global;
      if (last.view === 'search' && type !== k) { type = k; paintBar(); fillCats(); }
      return go({ ...last, view: last.view === 'search' && k === 'c' ? 'club' : last.view, remote: true });
    }
    const uuid = a.dataset.fitxa;
    if (a.closest('#bqs-p')) return openFitxa(uuid, [...PL.hits.values()].filter((h) => h.uuid === uuid), 'stats', null, { part: PL.part });
    openPerson(uuid);
  });

  // ---------- Jugadors/es ----------
  let PL = { hits: new Map(), off: new Set(), part: false };   // off: persones descartades
  document.querySelector('#bqs-p .bq-people').addEventListener('click', (e) => {
    const el = e.target.closest('[data-uuid]');
    if (!el) return;
    const u = el.dataset.uuid;
    PL.off.has(u) ? PL.off.delete(u) : PL.off.add(u);
    renderPlayers();
  });
  function renderPlayers() {
    const sec = $('bqs-p'), hits = PL.hits;
    const one = last && last.view === 'person';
    if (!last || !(one || (last.view === 'search' && (!type || type === 'p')))) return;
    // Persones diferents (per uuid), amb el seu equip més recent per distingir-les
    const byPerson = new Map();
    for (const h of hits.values()) { const p = byPerson.get(h.uuid); if (!p || h.season > p.season) byPerson.set(h.uuid, h); }
    const box = sec.querySelector('.bq-people'), open = !!box.querySelector('details[open]');
    const chips = byPerson.size > 1 ? [...byPerson.values()].map((p) => `<span data-uuid="${esc(p.uuid)}" title="${PL.off.has(p.uuid) ? 'Torna-hi' : 'Descarta'}"${PL.off.has(p.uuid) ? ' class="off"' : ''}>${esc(p.name)}</span> <small>(${esc(p.teamName)}, ${seasonLabel(p.season)})</small>`).join(' · ') : '';
    box.innerHTML = byPerson.size > 6 ? `<details${open ? ' open' : ''}><summary>Descarta persones</summary>${chips}</details>` : chips && 'Descarta: ' + chips;
    const min = type === 'p' ? Math.max(0, parseInt($('bqs-min').value, 10) || 0) : 0;
    const list = [...hits.values()].filter((p) => !PL.off.has(p.uuid) && p.pj >= min)
      .sort((a, b) => b.season - a.season || a.name.localeCompare(b.name));
    sec.hidden = !hits.size;
    sec.querySelector('h3').innerHTML = one ? `${esc(last.label)} <button type="button" class="bq-chip" data-fitxa="${esc(last.key)}" style="margin-left:8px;font-weight:400">Fitxa</button>` : `Jugadors/es <small>${num(byPerson.size)}</small>`;
    sec.querySelector('tbody').innerHTML = list.slice(0, cap.p).map((p) => `<tr>
      <td style="white-space:nowrap">${seasonLabel(p.season)}</td>
      <td>${nameCell(p.season, p.uuid, p.name, p.teamId)}</td>
      <td>${link(teamUrl(p.season, p.teamId, p.teamName), p.teamName, true)}</td>
      <td>${p.where.join('<br>')}</td>
      <td class="num">${p.pj}</td>
      <td class="num">${p.pj ? fmt1(p.pts / p.pj) : '–'}</td>
      <td class="num">${p.pj && p.min ? fmt1(p.min / p.pj) : '–'}</td>
    </tr>`).join('');
    paintMore('p', list.length);
  }
  async function searchPlayers(f, o) {
    const J = f.J, hits = new Map();
    PL = { hits, off: new Set(), part: f.any };
    const found = () => count(hits.size, 'coincidència', 'coincidències');
    const paint = () => { if (job === J) renderPlayers(); };
    let painted = Date.now(), later = 0;
    const st = await scanGroups(f, (g, d) => {
      for (const [name, uuid, teamId, pj, pts, min] of d.p) {
        if (o.key ? uuid !== o.key : !hit(normC(name), o.tokens)) continue;
        const [teamName, club] = d.teams[teamId] || ['', ''];
        if (f.club.length && !matches(normC(teamName + ' ' + club), f.club)) continue;
        const key = `${g.season}|${uuid}|${teamId}`;
        const where = `${esc(g.cat)} <span style="color:#888">(${esc(g.terr)})</span> · ${link(g.url, g.label)}`;
        const h = hits.get(key);
        if (h) {
          h.where.push(where); h.cats.add(g.cat);
          if (!isSeasonTotal(teamId)) { h.pj += pj || 0; h.pts += pts || 0; h.min += min || 0; }
        } else hits.set(key, { season: g.season, gid: g.id, name, uuid, teamId, teamName, where: [where], pj: pj || 0, pts: pts || 0, min: min || 0, cats: new Set([g.cat]) });
        if (Date.now() - painted > 300) { painted = Date.now(); paint(); }
        else if (!later) later = setTimeout(() => { later = 0; painted = Date.now(); paint(); }, 300);
      }
    }, (s, extra) => f.sayTo(f.remote ? progressText(s, extra, found()) : 'Cercant…'), (g) => {
      // Quan ja s'ha trobat la persona, primer es miren les categories de l'edat que li tocaria
      // aquella temporada (les categories són de 2 anys). Al final es revisa tot igualment.
      if (!hits.size) return 0;
      const a = ageIdx(g.cat);
      if (a == null) return 3;
      let best = Infinity;
      for (const h of hits.values()) for (const c of h.cats) {
        const b = ageIdx(c);
        if (b != null) best = Math.min(best, Math.abs(a - (b - (h.season - g.season) / 2)));
      }
      return best === Infinity ? 3 : best;
    });
    clearTimeout(later);
    paint();
    const none = hits.size || (!type && SECT.some((k) => !$('bqs-' + k).hidden));
    f.sayTo(doneText(st, none ? (f.remote ? found() : '') : 'cap coincidència'));
    if (!f.remote) return;
    // Enllaços a les pàgines noves també per a les files de la memòria cau antiga
    await Promise.all([...hits.values()].map((h) => ensureTeamUuid(h.season, h.gid, h.teamId, h.teamName)));
    paint();
  }

  // ---------- Equips i els seus grups ----------
  let teamRows = [];
  function renderTeams() {
    const sec = $('bqs-e'), T = last && last.view === 'team';
    sec.hidden = !teamRows.length && !T;
    sec.querySelector('h3').innerHTML = T ? esc(last.label) : `Equips <small>${num(new Set(teamRows.flatMap((r) => r.hits.map((h) => norm(h[0])))).size)}</small>`;
    const club = T && TEAM_CLUB.get(last.key);
    $('bqs-ek').innerHTML = club ? `<a href="#" data-openclub="${esc(norm(club))}">${esc(club)}</a>` : '';
    sec.querySelector('.bq-scroll').hidden = !teamRows.length;
    sec.querySelector('tbody').innerHTML = teamRows.slice(0, cap.e).map((r) => `<tr>
      <td style="white-space:nowrap">${seasonLabel(r.season)}</td>
      <td>${r.hits.map(([n, u]) => link(u, n, true)).join('<br>')}</td>
      <td>${esc(r.cat)}${r.terr ? ` <span style="color:#888">(${esc(r.terr)})</span>` : ''}</td>
      <td>${link(r.url, r.group)}</td></tr>`).join('');
    paintMore('e', teamRows.length);
  }
  async function searchTeams(f, o) {
    const J = f.J, test = o.view === 'team' ? (n) => n.trim() === o.key : (n) => matches(n, o.tokens);
    await LIB.ready;
    if (!f.remote) await Promise.race([pollFolder(), sleep(3000)]);
    if (job !== J) return;
    const rows = teamRows = [], missing = [], left = [];
    let upTo = 0;
    const oneTerr = f.terrs.length === 1;
    const paint = () => { if (job === J) { rows.sort((a, b) => b.season - a.season || a.cat.localeCompare(b.cat)); renderTeams(); } };
    for (const s of f.seasons) {
      const S = LIB.s.get(s);
      if (!S || !S.llista || !S.llista.ok) { missing.push([s, 0]); continue; }
      let pend = 0;
      for (const g of Object.values(S.grups)) {
        const k = g.k.find((x) => f.sexes.includes(x[0]) && f.terrs.includes(x[1]) && (!f.age || f.age.test(normC(x[3]))) && (!f.cat || x[3] === f.cat));
        if (!k) continue;
        const row = { season: s, url: g.u, group: g.l, cat: k[3], terr: oneTerr ? '' : TERRITORIALS[k[1]] || '' };
        if (!g.st) { pend++; left.push(row); continue; }
        if (s === CURRENT) upTo = Math.min(upTo || Infinity, g.t);
        const hits = new Map();
        for (const key of g.e || []) { const T = S.equips[key]; if (T && T.n && test(normC(T.n))) hits.set(T.n, teamUrl(s, T.uu || (key.includes('|') ? key.split('|')[1] : key), T.n)); }
        for (const n of g.n || []) if (!hits.has(n) && test(normC(n))) hits.set(n, '');
        if (hits.size) rows.push({ ...row, hits: [...hits] });
      }
      if (pend) missing.push([s, pend]);
    }
    paint();
    const none = () => (rows.length ? '' : 'Cap coincidència. ');
    if (!f.remote) return f.sayTo(none() + localNote(f.seasons, missing, upTo) + askFede(missing, upTo));

    // El que falta, a les pàgines de la Fede: la llista de grups dels desplegables i, un a un, els noms de cada grup
    if (!missing.length) return f.sayTo(none() + localNote(f.seasons, missing, upTo));
    if (f.seasons.length !== 1 || f.sexes.length !== 1) { openFilters(true); return f.sayTo('Per cercar equips a la Fede, tria temporada i sexe als filtres.'); }
    const [season] = f.seasons, [sex] = f.sexes;
    let captchaUrl = null, errors = 0, done = 0;
    try {
      if (!left.length) {
        const cats = [], seen = new Set();
        f.sayTo('Carregant categories…');
        await pool(f.terrs, async (t) => {
          (await getOptions(`${BASE}/ajax/combo_categories2/${sex}/${t}/${season}`)).forEach((c) => {
            if ((!f.age || f.age.test(normC(c.label))) && (!f.cat || c.label === f.cat)) cats.push({ t, ...c });
          });
          return true;
        }, J);
        f.sayTo(`Carregant grups de ${cats.length} categories…`);
        await pool(cats, async (c) => {
          (await getOptions(`${BASE}/ajax/combo_competicions_ant2/${c.value}/${sex}/${c.t}/${season}`)).forEach((g) => {
            if (!seen.has(g.value) && seen.add(g.value)) left.push({ season, url: g.value, group: g.label, cat: c.label, terr: oneTerr ? '' : TERRITORIALS[c.t] });
          });
          return true;
        }, J);
      }
      const progress = () => f.sayTo(`Revisats ${done}/${left.length} grups · trobats ${rows.length}` + (errors ? ` · errors ${errors}` : ''));
      progress();
      await pool(left, async (g) => {
        let slow = true;
        try {
          const { texts, cached: c } = await groupTexts(g.url);
          slow = !c;
          const hits = [...new Set(texts.filter((x) => test(x.n)).map((x) => x.raw))];
          if (hits.length) { rows.push({ ...g, hits: hits.slice(0, 6).map((n) => [n, '']) }); paint(); }
        } catch (e) {
          if (e instanceof CaptchaError) { captchaUrl = g.url; J.stop = true; return true; }
          errors++;
        }
        done++; progress();
        return slow;
      }, J);
    } catch (e) { if (!(e instanceof CaptchaError)) throw e; captchaUrl = e.message; }
    f.sayTo(captchaUrl ? `La Fede demana verificació. <a href="${esc(captchaUrl)}" target="_blank">Obre la pàgina</a>, fes el captcha i <a href="#" data-global="e">continua</a> (el que ja s'ha revisat no es torna a baixar).`
      : `${J.stop ? 'Aturat. ' : ''}${done} de ${left.length} grups revisats · ${rows.length ? `trobat en ${rows.length}` : 'cap coincidència'}` + (errors ? ` · ${errors} errors` : '') + '.');
  }

  // =====================================================================
  //  FITXA DE JUGADOR/A (finestra que s'obre des de la cerca de jugador/a)
  //  Resum de carrera, temporada a temporada i rècords personals.
  //  Els totals surten del rànquing; el detall (triples, TL, valoració, rècords)
  //  de les estadístiques partit a partit, que es carreguen en obrir-la.
  // =====================================================================
  let fitxa = null;

  const fitxaCss = document.createElement('style');
  fitxaCss.textContent = `
    #bq-modal{position:fixed;inset:0;background:rgba(10,30,50,.55);z-index:99999;display:none;align-items:flex-start;justify-content:center;overflow:auto;padding:30px 12px}
    #bq-modal .bq-sheet{background:#fff;border-radius:16px;max-width:1000px;width:100%;padding:18px 20px;font-size:14px;box-shadow:0 10px 40px rgba(0,0,0,.3)}
    #bq-modal a{color:#1f4c78}
    #bq-modal .form-control{background:#fff!important;color:#1b2f43!important;border:1px solid #d9e2ec!important;border-radius:8px}
    #bq-modal h2{margin:0 0 2px;color:#1f4c78;font-size:22px}
    #bq-modal h3{color:#1f4c78;font-size:15px;margin:20px 0 6px}
    #bq-modal .bq-sub{color:#666;font-size:12px}
    #bq-modal .bq-kpis{display:grid;grid-template-columns:repeat(auto-fill,minmax(110px,1fr));gap:8px;margin:14px 0 4px}
    #bq-modal .bq-kpi{background:#fff;border:1px solid #ccd;border-radius:6px;padding:8px 4px;text-align:center}
    #bq-modal .bq-kpi b{display:block;font-size:20px;color:#1f4c78;line-height:1.2}
    #bq-modal .bq-kpi span{font-size:11px;color:#666}
    #bq-modal table{width:100%;border-collapse:collapse;font-size:13px}
    #bq-modal th{background:none;color:#6b7c8d;font-size:12px;padding:5px 6px;text-align:left;border-bottom:1.5px solid #d9e2ec}
    #bq-modal td{padding:5px 6px;border-bottom:1px solid #ccd;vertical-align:top;background:#fff}
    #bq-modal .num{text-align:right;white-space:nowrap}
    #bq-modal .bq-recs{display:grid;grid-template-columns:repeat(auto-fill,minmax(200px,1fr));gap:8px}
    #bq-modal .bq-rec{background:#fff;border:1px solid #ccd;border-radius:6px;padding:8px 10px}
    #bq-modal .bq-rec .v{font-size:24px;font-weight:700;color:#1f4c78;line-height:1.1}
    #bq-modal .bq-rec .l{font-size:11px;color:#666;text-transform:uppercase;letter-spacing:.3px}
    #bq-modal .bq-rec .d{font-size:12px;color:#555;margin-top:2px}
    #bq-modal .bq-tabs{display:flex;gap:18px;margin:12px 0;border-bottom:1px solid #ccd}
    #bq-modal .bq-tabs button{border:0;background:none;padding:6px 0;margin-bottom:-1px;color:#666;border-bottom:2px solid transparent;cursor:pointer}
    #bq-modal .bq-tabs button.on{color:#1f4c78;font-weight:700;border-color:#1f4c78}
    #bq-modal #bqx-q,#bq-modal #bqx-vq{width:100%;max-width:340px;margin-bottom:10px}
    #bq-modal .bq-mate{display:flex;gap:12px;padding:7px 0;border-bottom:1px solid #dde4ee}
    #bq-modal .bq-mate>*{flex:1;min-width:0}
    #bq-modal .bq-mate a{color:#1f4c78;font-weight:600;text-decoration:none}
    #bq-modal .bq-vg{background:#fff;border:1px solid #ccd;border-radius:6px;padding:10px 12px;margin-bottom:8px}
    #bq-modal .bq-vg p{margin:0 0 8px;text-align:center;font-size:12px;color:#666}
    #bq-modal .bq-vg p b{color:#1f4c78}
    #bq-modal .bq-vg>div{display:grid;grid-template-columns:1fr auto 1fr;gap:12px;align-items:center;text-align:center}
    #bq-modal .bq-vg>div>div b{font-size:24px;color:#1f4c78;margin:0 5px;line-height:1.1}
    #bq-modal .bq-vg em{color:#888;margin-left:5px}
    #bq-modal .bq-vg small{display:block;margin-top:2px}
    #bq-modal .bq-vg strong{font-size:16px;white-space:nowrap;color:#555}
    #bq-modal .bq-mate a:hover{text-decoration:underline}
    #bq-modal .bq-mate>b{flex:0 0 84px;text-align:right;white-space:nowrap}
    #bq-modal .bq-mh,#bq-modal .bq-mh b{color:#666;font-size:12px;font-weight:400;white-space:normal;align-items:flex-end}
    #bq-modal small{color:#888}
    #bq-modal .bq-mate small{color:#888;margin-left:4px}
    #bq-modal .bq-top{float:right;text-align:right;margin-left:12px}
    #bq-modal #bqx-load{font-size:12px;color:#666;margin-top:5px}
    #bq-modal .bq-x{border:0;background:#1f4c78;color:#fff;border-radius:4px;padding:4px 12px;cursor:pointer}
    #bq-modal .bq-bars{display:flex;align-items:flex-end;gap:6px;height:150px;background:#fff;border:1px solid #ccd;border-radius:6px;padding:8px}
    #bq-modal .bq-bar{flex:1;display:flex;flex-direction:column;justify-content:flex-end;align-items:center;min-width:0;height:100%}
    #bq-modal .bq-bar i{display:block;width:70%;max-width:46px;background:#1f4c78;border-radius:3px 3px 0 0}
    #bq-modal .bq-bar small{font-size:10px;color:#555;text-align:center;line-height:1.1;margin-top:3px;overflow:hidden;max-width:100%}
    #bq-modal .bq-tabs{overflow-x:auto}
    #bq-modal .bq-tabs button{white-space:nowrap}
    #bq-modal .bq-cc{padding:16px 0;border-top:1px solid #dde4ee;max-width:760px}
    #bq-modal .bq-cc h4{margin:0 0 4px;font-size:16px;font-weight:700;line-height:1.3;color:#1b2f43}
    #bq-modal .bq-cc p{margin:0;font-size:14px;line-height:1.5;color:#43566a;max-width:66ch}
    #bq-modal .bq-cgo{display:inline-block;margin-top:8px;font-size:12px}
    #bq-modal .bq-cs{display:flex;flex-wrap:wrap;align-items:center;gap:4px 10px;margin-top:10px;font-size:13px;color:#1b2f43}
    #bq-modal :is(.bq-cs,.bq-cn>span,.bq-cp,.bq-cr span) a[target]{color:inherit;text-decoration:underline;text-decoration-color:#a9bccd;text-underline-offset:2px}
    #bq-modal :is(.bq-cs,.bq-cn>span,.bq-cp,.bq-cr span) a[target]:hover{text-decoration-color:currentColor}
    #bq-modal .bq-cs b{font-size:22px;line-height:1.1;font-weight:400;color:#6b7c8d}
    #bq-modal .bq-cs b.w{font-weight:700;color:#1f4c78}
    #bq-modal .bq-cs i{color:#93a1af;font-style:normal}
    #bq-modal .bq-cs small{color:#6b7c8d}
    #bq-modal .bq-cw{display:flex;align-items:center;gap:10px;margin-top:10px;max-width:460px;font-size:13px}
    #bq-modal .bq-cw>span{white-space:nowrap}
    #bq-modal .bq-cw>div{flex:1;display:flex;gap:2px;height:12px;min-width:60px}
    #bq-modal .bq-cw i{background:#1f4c78;border-radius:3px}
    #bq-modal .bq-cw i.l{background:#d98a4e}
    #bq-modal .bq-cr{margin-top:8px;max-width:640px;font-size:13px}
    #bq-modal .bq-cr summary{cursor:pointer;color:#6b7c8d;font-size:12px}
    #bq-modal #bqx-clist>article:first-child{border-top:0;padding-top:4px}
    #bq-modal .bq-cr div{display:flex;flex-wrap:wrap;gap:2px 14px;justify-content:space-between;padding:4px 0}
    #bq-modal .bq-cr div>a{font-weight:600;text-decoration:none}
    #bq-modal .bq-cr span{color:#5a6b7c}
    #bq-modal .bq-cn{display:flex;align-items:flex-start;margin-top:12px;overflow-x:auto}
    #bq-modal .bq-cn>a{flex:none;width:76px;text-align:center;font-size:12px;font-weight:600;text-decoration:none}
    #bq-modal .bq-cn i{display:block;width:42px;height:42px;margin:0 auto 4px;border-radius:50%;background:#1f4c78;color:#fff;font-style:normal;font-size:14px;line-height:42px}
    #bq-modal .bq-cn>span{flex:0 1 190px;min-width:96px;margin-top:20px;padding-top:6px;border-top:2px solid #b9cbdd;text-align:center;font-size:11px;line-height:1.3;color:#5a6b7c}
    #bq-modal .bq-cn small{display:block}
    #bq-modal .bq-cpw{overflow-x:auto;margin-bottom:6px}
    #bq-modal .bq-cp{display:grid;gap:3px;align-items:stretch;font-size:11px;line-height:1.25}
    #bq-modal .bq-cp>b{align-self:center;padding-right:10px;font-size:13px;position:sticky;left:0;background:#fff}
    #bq-modal .bq-cp>small{text-align:center;color:#6b7c8d}
    #bq-modal .bq-cp>div{display:flex;align-items:center;justify-content:center;min-height:38px;padding:3px 6px;border-radius:5px;background:#e9eff5;color:#33475b;text-align:center}
    #bq-modal .bq-cp>div.e{background:none}
    #bq-modal .bq-cp>div.v{background:#f8e3d2;color:#6e3510}
    #bq-modal .bq-cp>div.j{background:#1f4c78;color:#fff}
    #bq-modal .bq-cp span{display:-webkit-box;-webkit-line-clamp:2;-webkit-box-orient:vertical;overflow:hidden;overflow-wrap:anywhere}
    #bq-modal .bq-cp em{align-self:center;text-align:center;font-style:normal;color:#9a4a16}
    #bq-modal .bq-ck{display:flex;flex-wrap:wrap;gap:4px 16px;margin-bottom:16px;font-size:11px;color:#6b7c8d}
    #bq-modal .bq-ck i{display:inline-block;width:10px;height:10px;margin-right:5px;border-radius:2px;background:#dbe5ee;vertical-align:-1px}
    #bq-modal .bq-ck i.j{background:#1f4c78}
    #bq-modal .bq-ck i.v{background:#efb489}
    #bq-modal .bq-cme{border:1px solid #d9e2ec;border-radius:16px;background:#fff;color:#1f4c78;padding:5px 13px;cursor:pointer}`;
  document.head.appendChild(fitxaCss);

  const modal = document.createElement('div');
  modal.id = 'bq-modal';
  document.body.appendChild(modal);
  const closeFitxa = () => { modal.style.display = 'none'; document.body.style.overflow = ''; fitxa = null; };
  modal.addEventListener('click', (e) => {
    if (e.target === modal || e.target.closest('.bq-x')) return closeFitxa();
    const tab = e.target.closest('[data-tab]'), mate = e.target.closest('[data-mate]');
    if (tab) return showTab(tab.dataset.tab);
    if (mate) { e.preventDefault(); return openFitxa(mate.dataset.mate, localRows(mate.dataset.mate), fitxa.tab === 'cur' ? 'cur' : 'amb', fitxa); }
    const cvs = e.target.closest('[data-curvs]'), who1 = e.target.closest('[data-me]');
    if (cvs) { e.preventDefault(); fitxa.vs = cvs.dataset.curvs; return showTab('vs'); }
    if (who1) { try { localStorage.setItem(ME_KEY, who1.dataset.me); } catch (_) { /* res */ } ME = null; return loadCur(fitxa); }
    if (e.target.id === 'bqx-cmore') { e.preventDefault(); fitxa.curAll = true; return renderCur(); }
    if (e.target.id === 'bqx-cnotme') { e.preventDefault(); try { localStorage.removeItem(ME_KEY); } catch (_) { /* res */ } ME = null; const f = findMe(); fitxa.cur = null; fitxa.me = { pick: f.uuid ? [{ uuid: f.uuid, name: f.teams[0].p[0] }] : f.pick }; $('bqx-cwho').textContent = ''; return renderCur(); }
    if (e.target.id === 'bqx-retry') { e.preventDefault(); fitxa.asked = false; return loadFitxa(fitxa); }
    const vs = e.target.closest('[data-vs]');
    if (vs) { e.preventDefault(); fitxa.vs = vs.dataset.vs || null; return renderVs(); }
    if (e.target.id === 'bqx-exact') { e.preventDefault(); return countExact(fitxa); }
    if (e.target.id === 'bqx-back') {   // torna a la persona d'abans, amb el nom que s'hi buscava
      e.preventDefault();
      const { uuid, rows, tab, back, q, vq, vs, part } = fitxa.back;
      return openFitxa(uuid, rows, tab, back, { q, vq, vs, part });
    }
    // Amagar / tornar a mostrar una temporada concreta de la fitxa
    const b = e.target.closest('[data-hide]');
    if (b && fitxa) {
      const k = b.dataset.hide;
      fitxa.off.has(k) ? fitxa.off.delete(k) : fitxa.off.add(k);
      renderFitxaBody();
    }
  });
  modal.addEventListener('change', (e) => {
    if (e.target.id === 'bqx-shots' && fitxa) { fitxa.shotSel = e.target.value; renderFitxaBody(); }
  });
  modal.addEventListener('input', (e) => {
    if (e.target.id === 'bqx-q' && fitxa) { fitxa.q = e.target.value; renderMates(); }
    if (e.target.id === 'bqx-vq' && fitxa) { fitxa.vq = e.target.value; renderVs(); }
    if (e.target.id === 'bqx-min' && fitxa) { fitxa.min = Math.max(1, parseInt(e.target.value, 10) || 1); renderFitxaBody(); }
  });
  document.addEventListener('keydown', (e) => { if (e.key === 'Escape' && fitxa) closeFitxa(); });

  // ---------- Ha jugat amb / Enfrontaments ----------
  // Les llistes surten de les dades locals, sense cap petició a la Fede.
  // Equips d'una persona a totes les temporades locals: [{ S, key, T, p }]
  function teamsOf(uuid) {
    const out = [];
    for (const S of LIB.s.values()) for (const [key, T] of Object.entries(S.equips)) {
      if (key.includes('|') && T.uu && S.equips[T.uu]) continue;   // ja hi ha els totals de temporada
      const p = T.p.find((x) => x[1] === uuid);
      if (p) out.push({ S, key, T, p });
    }
    return out;
  }
  const addTeam = (m, T, any) => { if (!m.teams.has(T.n)) m.teams.set(T.n, new Set()); m.teams.get(T.n).add(any); };
  // Partits d'una persona amb un equip, si ja són a la memòria cau (null si no se saben)
  const ptKey = (uuid, key) => (key.includes('|') ? null : `pt2:${uuid}|${key}`);
  async function peekGames(uuid, key) {
    const k = ptKey(uuid, key);
    if (!k) return null;
    if (!mem.has(k)) { const v = await idb.get(k).catch(() => null); if (v) { mem.set(k, v.d); memT.set(k, v.t); } }
    const d = mem.get(k);
    return d && d.ev && d.ev.length ? d.ev : null;
  }
  const gameId = (e) => `${String(e[0]).slice(0, 10)}|${e[1]}|${e[12]}|${e[13]}`;
  // Companys/es: [{ uuid, name, teams: Map(equip -> Set(temporades)), parts: [{ key, any, a, b, N }] }]
  // De cada equip se sap quants partits va jugar cada persona (a, b) i quants en va fer l'equip (N), però no quins:
  // junts en van jugar entre a+b-N i el menor dels dos. Si no coincideixen, es dona el més probable (a·b/N).
  function matesOf(uuid) {
    const all = new Map();
    for (const { S, key, T, p: me } of teamsOf(uuid)) {
      const N = Math.max((T.g || []).length, ...T.p.map((x) => x[2] || 0), 1);
      for (const p of T.p) {
        const [name, u] = p;
        if (!u || !name || u === uuid) continue;
        let m = all.get(u);
        if (!m) all.set(u, m = { uuid: u, name, teams: new Map(), parts: [] });
        addTeam(m, T, S.any);
        m.parts.push({ key, any: S.any, a: me[2] || 0, b: p[2] || 0, N });
      }
    }
    return [...all.values()];
  }
  // Partits junts de cada persona: exactes on ja se saben els partits de totes dues, i si no l'estimació
  async function countMates(F) {
    const mine = new Map(), need = new Map();
    const own = async (key) => { if (!mine.has(key)) { const ev = await peekGames(F.uuid, key); mine.set(key, ev && new Set(ev.map(gameId))); } return mine.get(key); };
    for (const m of F.mates) for (const x of m.parts) await own(x.key);
    await Promise.all(F.mates.map(async (m) => {
      m.n = 0; m.exact = true;
      for (const x of m.parts) {
        const lo = Math.max(0, x.a + x.b - x.N), hi = Math.min(x.a, x.b);
        if (lo === hi) { m.n += lo; continue; }
        const A = mine.get(x.key), B = await peekGames(m.uuid, x.key);
        if (A && B) { m.n += B.filter((e) => A.has(gameId(e))).length; continue; }
        m.n += x.a * x.b / x.N; m.exact = false;
        if (!A && ptKey(F.uuid, x.key)) need.set(ptKey(F.uuid, x.key), [x.any, F.uuid, x.key]);
        if (!B && ptKey(m.uuid, x.key)) need.set(ptKey(m.uuid, x.key), [x.any, m.uuid, x.key]);
      }
      m.n = Math.round(m.n);
    }));
    F.need = [...need.entries()].filter(([k]) => !mem.has(k)).map(([, v]) => v);   // si ja s'ha demanat i no n'hi ha, no s'hi torna
    F.mates.sort((a, b) => b.n - a.n || a.name.localeCompare(b.name));
  }
  // Quant hi ha carregat de la fitxa oberta (sota «Tanca»). Cada peça: 'wait', 'ok', 'none' (la Fede no la dona) o 'err'
  function setLoad(F, key, state) {
    if (state) F.load.set(key, state); else F.load.delete(key);
    if (fitxa !== F || !$('bqx-load')) return;
    const all = [...F.load.values()], n = (s) => all.filter((x) => x === s).length;
    const p = all.length ? Math.floor(100 * n('ok') / all.length) : 100;
    const again = F.asked && !F.loading && F.rows.some((r) => r.err) ? ' · <a href="#" id="bqx-retry">Reintenta</a>' : '';
    $('bqx-load').innerHTML = n('wait') ? `${p}% carregat`
      : n('err') ? `${p}% carregat · <span style="color:#b00">${F.noAccess ? 'sense accés a la Fede, recarrega la pàgina' : 'la Fede no respon'}</span>${again}`
        : `<span style="color:#1d7a3a">✓ ${n('none') ? 'Tot el que dona la Fede' : 'Tot carregat'}</span>`;
  }
  const loadState = (d, pj) => (d && d.ev.length || !pj ? 'ok' : 'none');
  // Partits d'una persona amb un equip. Si la Fede talla, s'hi torna sola al cap d'una estona mentre la fitxa és oberta
  async function askGames(F, any, u, key) {
    for (const wait of [5000, 20000, 0]) {
      try { return await loadPlayerTeam(any, u, key); }
      catch (e) { if (!wait || e instanceof TokenError || fitxa !== F) throw e; }
      await sleep(wait);
      if (fitxa !== F) throw new Error('tancada');
    }
  }
  const netWhy = (e) => (e instanceof TokenError ? esc(e.message) : 'la Fede no respon. Torna-ho a provar més tard.');
  // Demana a la Fede els partits que falten per comptar-los exactes (una consulta per persona i equip; queden desats)
  async function countExact(F) {
    if (F.counting) { F.counting = false; return; }
    F.counting = true; F.cmsg = '';
    const list = F.need.slice(), id = ([, u, key]) => u + '|' + key;
    let i = 0;
    list.forEach((x) => setLoad(F, id(x), 'wait'));
    try {
      for (const [any, u, key] of list) {
        if (!F.counting || fitxa !== F) break;
        if (F.tab === 'amb') $('bqx-count').innerHTML = `Comptant… ${i} de ${list.length} · <a href="#" id="bqx-exact">Atura</a>`;
        setLoad(F, u + '|' + key, loadState(await askGames(F, any, u, key), 1));
        i++;
      }
    } catch (e) { F.cmsg = 'Aturat: ' + netWhy(e); setLoad(F, id(list[i]), 'err'); }
    // El que no s'ha arribat a demanar no compta (tret dels partits de la mateixa persona)
    for (const x of list) if (F.load.get(id(x)) === 'wait' && x[1] !== F.uuid) setLoad(F, id(x), null);
    F.counting = false;
    await countMates(F);
    if (fitxa === F) renderMates();
  }
  const catShort = (c) => String(c || '').replace(/^C\.? ?[CT]\.? +/i, '');   // «C.c. Segona Categoria Femenina» -> «Segona Categoria Femenina»
  // Persones que han estat a un equip rival: { uuid, name, teams, games: [{ any, date, A:[clau,equip], B:[clau,equip], us, them, cat }] }
  function rivalsOf(uuid) {
    const want = new Map(), seasons = new Set(), all = new Map();
    for (const { S, key, T } of teamsOf(uuid)) for (const g of T.g || []) {
      const k = `${S.any}|${String(g[0]).slice(0, 10)}|${g[3]}|${g[2]}`;
      if (!want.has(k)) want.set(k, []);
      want.get(k).push({ S, key, T, g, best: 0 });
      seasons.add(S);
    }
    // Categories de cada equip: la d'un partit és la que tenen en comú tots dos (si en tenen i no en comparteixen cap, no és el rival)
    const cats = new Map([...seasons].map((S) => {
      const m = new Map();
      for (const g of Object.values(S.grups)) for (const e of g.k[0] ? g.e || [] : []) { if (!m.has(e)) m.set(e, new Map()); m.get(e).set(g, g.k[0][3]); }
      return [S, m];
    }));
    const catsOf = (S, a, b) => {
      const x = cats.get(S).get(a), y = cats.get(S).get(b);
      return x && y ? [...new Set([...x].filter(([g]) => y.has(g)).map(([, c]) => c))] : null;
    };
    // El rival és l'equip amb el mateix partit vist de l'altra banda (alguns han canviat de nom: n'hi ha prou que quadri un dels dos)
    for (const S of seasons) for (const [key, T] of Object.entries(S.equips)) for (const g of T.g || []) {
      for (const w of want.get(`${S.any}|${String(g[0]).slice(0, 10)}|${g[2]}|${g[3]}`) || []) {
        const v = (w.g[1] === T.n) + (g[1] === w.T.n);
        if (w.key === key || v <= w.best) continue;
        const c = catsOf(S, w.key, key);
        if (!c || c.length) { w.best = v; w.rival = [key, T]; w.cat = (c || []).map(catShort).join(' / '); }
      }
    }
    for (const w of [].concat(...want.values())) if (w.rival) for (const [name, u] of w.rival[1].p) {
      if (!u || !name || u === uuid) continue;
      let m = all.get(u);
      if (!m) all.set(u, m = { uuid: u, name, teams: new Map(), games: [] });
      addTeam(m, w.rival[1], w.S.any);
      m.games.push({ any: w.S.any, date: String(w.g[0]).slice(0, 10), A: [w.key, w.T], B: w.rival, us: w.g[2], them: w.g[3], cat: w.cat });
    }
    return [...all.values()].sort((a, b) => b.games.length - a.games.length || a.name.localeCompare(b.name));
  }
  // Files de la fitxa d'una persona a partir de les dades locals (mateix format que les de la cerca)
  function localRows(uuid) {
    const rows = new Map();
    for (const { S, key, T, p } of teamsOf(uuid)) {
      const teamId = key.includes('|') ? key.split('|')[1] : key;
      const inG = Object.entries(S.grups).filter(([, g]) => (g.e || []).includes(key));
      const cats = inG.map(([, g]) => g.k[0] && g.k[0][3]).filter(Boolean);
      const k = `${S.any}|${teamId}`, r = rows.get(k);
      if (r) { r.pj += p[2] || 0; r.pts += p[3] || 0; r.min += p[4] || 0; cats.forEach((c) => r.cats.add(c)); continue; }
      rows.set(k, { season: S.any, gid: inG.length ? inG[0][0] : null, name: p[0], uuid, teamId, teamName: T.n, where: [],
        pj: p[2] || 0, pts: p[3] || 0, min: p[4] || 0, cats: new Set(cats) });
    }
    return [...rows.values()];
  }
  // Llista de persones amb els seus equips i un número; cada paraula cercada ha de ser el començament d'un nom o cognom
  const MAX_LIST = 100;
  function peopleList(all, q, col, attr, count, none) {
    const tokens = norm(q).split(' ').filter(Boolean);
    const list = tokens.length ? all.filter((m) => tokens.every((t) => normC(m.name).includes(' ' + t))) : all;
    const span = (set) => [...set].sort((a, b) => b - a).map(seasonLabel).join(', ');
    if (!list.length) return `<div>${none} «${esc(q.trim())}».</div>`;
    return `<div class="bq-sub">${tokens.length ? `${num(list.length)} de ${num(all.length)} persones` : `${num(all.length)} persones`}</div>
      <div class="bq-mate bq-mh"><span>Nom</span><span>Equips</span><b>${col}</b></div>` +
      list.slice(0, MAX_LIST).map((m) => `<div class="bq-mate"><a href="#" ${attr}="${esc(m.uuid)}">${esc(m.name)}</a>
        <span>${[...m.teams].sort((a, b) => Math.max(...b[1]) - Math.max(...a[1])).map(([t, set]) => `${esc(t)} <small>${span(set)}</small>`).join('<br>')}</span>
        <b>${count(m)}</b></div>`).join('') +
      (list.length > MAX_LIST ? `<div class="bq-sub" style="margin-top:8px">Se'n veuen ${MAX_LIST}. Escriu un nom per trobar la resta.</div>` : '');
  }
  const NOBODY = '<div class="bq-sub">No surt a cap equip de les dades locals.</div>';
  function renderMates() {
    const F = fitxa;
    if (!F || !F.mates) return;
    $('bqx-mlist').innerHTML = !F.mates.length ? NOBODY
      : peopleList(F.mates, F.q, 'Partits junts', 'data-mate', (m) => (m.exact ? '' : '≈ ') + m.n, 'No ha compartit equip amb ningú que es digui');
    if (F.counting) return;
    $('bqx-count').innerHTML = (F.cmsg ? `<span style="color:#b00">${F.cmsg}</span><br>` : '') + (F.mates.some((m) => !m.exact)
      ? '≈ és una estimació, segons quants partits va jugar cadascú amb l\'equip.' +
        (F.need.length ? ` <a href="#" id="bqx-exact">Compta'ls exactes</a> (${num(F.need.length)} ${F.need.length > 1 ? 'consultes' : 'consulta'} a la Fede, només un cop)` : '') : '');
  }
  // Enfrontaments: la llista de rivals o, si se n'ha triat un, els partits cara a cara
  function renderVs() {
    const F = fitxa;
    if (!F || !F.rivals) return;
    const m = F.vs && F.rivals.find((x) => x.uuid === F.vs);
    $('bqx-vq').style.display = m ? 'none' : '';
    if (!m) {
      $('bqx-vlist').innerHTML = !F.rivals.length ? '<div class="bq-sub">No hi ha cap partit seu a les dades locals.</div>'
        : peopleList(F.rivals, F.vq, 'Partits entre els equips', 'data-vs', (x) => `<a href="#" data-vs="${esc(x.uuid)}">${x.games.length} · veure</a>`, 'No s\'ha enfrontat a ningú que es digui');
      return;
    }
    if (!m.ev && !m.loading) loadVs(F, m);
    // null: no se sap; undefined: no va jugar
    const find = (u, key, g, us, them) => {
      const ev = m.ev && m.ev.get(u + key);
      return !ev ? null : ev.find((e) => String(e[0]).slice(0, 10) === g.date && (e[12] == null || (e[12] === us && e[13] === them)));
    };
    const rows = [...m.games].sort((a, b) => (a.date < b.date ? 1 : -1))
      .map((g) => ({ g, a: find(F.uuid, g.A[0], g, g.us, g.them), b: find(m.uuid, g.B[0], g, g.them, g.us) }));
    const both = rows.filter((x) => x.a && x.b), sum = (k) => both.reduce((n, x) => n + x[k][2], 0);
    const w = both.filter((x) => x.g.us > x.g.them).length, l = both.filter((x) => x.g.us < x.g.them).length;
    const side = (n, T, e) => `<div><span>${esc(n)}</span>${e ? `<b>${e[2]}</b><span>${e[2] === 1 ? 'punt' : 'punts'}</span>`
      : `<em>${e === undefined ? 'no va jugar' : m.loading ? 'carregant…' : 'punts no disponibles'}</em>`}<small>${esc(T.n)}</small></div>`;
    const unknown = rows.some((x) => x.a === null || x.b === null);
    let nA = firstN(F.name), nB = firstN(m.name);
    if (nA === nB) [nA, nB] = [F.name, m.name].map((n) => tidy(n).split(' ').slice(0, 2).join(' '));
    $('bqx-vlist').innerHTML = `<a href="#" data-vs="" class="bq-sub">← Tots els rivals</a>
      <h3 style="margin:8px 0 4px">${esc(F.name)} – <a href="#" data-mate="${esc(m.uuid)}">${esc(m.name)}</a></h3>
      <div style="margin-bottom:10px">${m.loading ? 'Carregant els punts de cada partit…'
        : m.err ? `<span style="color:#b00">No s'han pogut carregar els punts: ${m.err}</span>`
          : both.length ? `S'han enfrontat ${both.length} ${both.length > 1 ? 'vegades' : 'vegada'}. Victòries: <b>${w} – ${l}</b>. Punts: ${esc(nA)} <b>${sum('a')}</b>, ${esc(nB)} <b>${sum('b')}</b>.`
            : unknown ? 'La Fede no dona els partits d\'alguna de les dues persones.' : 'Els seus equips s\'han enfrontat, però mai no han jugat totes dues persones el mateix partit.'}</div>
      ${rows.map(({ g, a, b }) => `<div class="bq-vg"><p>${fmtDate(g.date)}${g.cat ? ` · <b>${esc(g.cat)}</b>` : ''}</p>
        <div>${side(nA, g.A[1], a)}<strong>${g.us} – ${g.them}</strong>${side(nB, g.B[1], b)}</div></div>`).join('')}`;
  }
  // Partits de les dues persones amb els equips que s'han enfrontat (una consulta per persona i equip; queden desats)
  async function loadVs(F, m) {
    m.loading = true; m.err = '';
    const ask = new Map(), ev = new Map();
    for (const g of m.games) { ask.set(F.uuid + g.A[0], [g.any, F.uuid, g.A[0]]); ask.set(m.uuid + g.B[0], [g.any, m.uuid, g.B[0]]); }
    const pid = ([, u, key]) => u + '|' + key, left = new Set(ask.values());
    left.forEach((x) => setLoad(F, pid(x), 'wait'));
    try {
      for (const [k, x] of ask) { const [any, u, key] = x, d = await askGames(F, any, u, key); left.delete(x); setLoad(F, pid(x), loadState(d, 1)); ev.set(k, d && d.ev.length ? d.ev : null); }
    } catch (e) { m.err = netWhy(e); left.forEach((x) => setLoad(F, pid(x), 'err')); }
    m.ev = ev; m.loading = false;
    if (fitxa === F && F.vs === m.uuid) renderVs();
    if (m.err) m.ev = null;   // en tornar-hi a entrar es torna a provar
  }
  // ---------- Curiositats ----------
  // Què té a veure la persona de la fitxa amb qui fa servir el cercador («tu»), amb el seu equip d'ara i amb la gent
  // amb qui més ha jugat. Surt de les dades locals; a la Fede només s'hi demanen els partits de qui hi surt (queden desats).
  // D'un partit, en local només se sap qui era a la plantilla: només es diu que algú hi va jugar si se'n tenen els partits.
  const CUR_MAX = 6, CUR_ASK = 10;   // curiositats a la vista i consultes com a molt, a part de les de la mateixa persona
  const ME_KEY = 'bq-jo';
  const tidy = (n) => { const m = String(n || '').split(','), t = (m[1] ? m[1] + ' ' + m[0] : m[0]).trim();
    return t === t.toUpperCase() ? t.toLowerCase().replace(/(^|[\s'’-])(\p{L})/gu, (_, a, b) => a + b.toUpperCase()).replace(/ (De|Del|La|I|Dels?|Las|Los|Y) (?=\S)/g, (x) => x.toLowerCase()) : t; };
  const firstN = (n) => { const w = tidy(n).split(' '); return w[0].length > 2 && !/^(Maria|Mª|Anna|Ana)$/i.test(w[0]) || w.length < 3 ? w[0] : w.slice(0, 2).join(' '); };
  const deN = (n) => (/^h?[aeiouàèéíòóú]/i.test(n) && !/^i[aeo]/i.test(n) ? "d'" : 'de ') + n;
  const listCa = (a) => (a.length < 2 ? a.join('') : a.slice(0, -1).join(', ') + ' i ' + a[a.length - 1]);
  const tkey = (any, key) => any + '|' + key;
  const day = (g) => String(g[0]).slice(0, 10);
  const estOf = (x) => Math.max(0, x.a + x.b - x.N, x.a * x.b / x.N);
  // Qui ets: el que s'hagi triat o, si no, l'única Jana de l'equip sènior del Claret a l'última temporada que hi hagi
  function findMe() {
    let u = null;
    try { u = localStorage.getItem(ME_KEY); } catch (e) { /* res */ }
    if (u) { const t = teamsOf(u); if (t.length) return { uuid: u, teams: t }; }
    const c = new Map();
    for (const S of [...LIB.s.values()].sort((a, b) => b.any - a.any)) {
      for (const g of Object.values(S.grups)) for (const key of g.e || []) {
        const T = S.equips[key];
        if (!T || !(normC(T.n) + normC(T.c)).includes(' claret ')) continue;
        for (const p of T.p) if (p[1] && normC(p[0]).includes(' jana ')) c.set(p[1], { uuid: p[1], name: p[0], sr: (c.get(p[1]) || {}).sr || g.k.some((k) => AGES.senior.test(normC(k[3]))) });
      }
      if (c.size) break;
    }
    const all = [...c.values()], sr = all.filter((x) => x.sr), one = sr.length === 1 ? sr[0] : all.length === 1 ? all[0] : null;
    return one ? { uuid: one.uuid, teams: teamsOf(one.uuid) } : { pick: all };
  }
  // Tot el que cal saber de tu, un sol cop mentre no canviïn les dades
  let ME = null;
  function meInfo() {
    const v = [...LIB.s.values()].map((S) => `${S.any}:${Object.keys(S.equips).length}`).join();
    if (ME && ME.v === v && Date.now() - ME.t < 60000) return ME;
    const me = findMe();
    if (!me.teams) return me;
    const any = Math.max(...me.teams.map((t) => t.S.any));
    const now = me.teams.filter((t) => t.S.any === any).sort((a, b) => (b.p[2] || 0) - (a.p[2] || 0))[0];
    const mates = new Map(matesOf(me.uuid).map((m) => [m.uuid, { ...m, est: m.parts.reduce((n, x) => n + estOf(x), 0), since: Math.min(...m.parts.map((x) => x.any)) }]));
    const team = new Map(now.T.p.filter((p) => p[1] && p[0] && p[1] !== me.uuid).map((p) => [p[1], p[0]]));
    const gent = [...mates.values()].filter((m) => !team.has(m.uuid) && m.est >= 15).sort((a, b) => b.est - a.est).slice(0, 10);
    return (ME = { v, t: Date.now(), uuid: me.uuid, name: now.p[0], teams: me.teams, keys: new Set(me.teams.map((t) => tkey(t.S.any, t.key))), any, now, mates, team, gent: new Map(gent.map((m) => [m.uuid, m])) });
  }
  // Edat de la categoria d'un equip («cadet»), si se sap
  const catOf = (S, key) => { const g = Object.values(S.grups).find((x) => (x.e || []).includes(key)); const i = g && g.k[0] ? ageIdx(g.k[0][3]) : null; return i == null ? null : AGE_RANK[i]; };
  const whenAge = (any, key) => { const c = LIB.s.get(any) && catOf(LIB.s.get(any), key); return c && c !== 'senior' ? AGES[c].label.toLowerCase() : ''; };
  // Dues persones enllaçades per equips compartits: [[uuid, nom, partits, equip, temporada], ...] del mig (una o dues)
  function chainTo(M, xm) {
    const best = (m) => m.parts.reduce((a, x) => (estOf(x) > estOf(a) ? x : a));
    let one = null;
    for (const m of xm.values()) { const a = M.mates.get(m.uuid); if (a) { const s = Math.min(a.est, m.est); if (!one || s > one.s) one = { s, a, m }; } }
    if (one && one.s >= 1) return [{ m: one.m, from: best(one.a), to: best(one.m) }];
    let two = null;
    for (const S of LIB.s.values()) for (const [key, T] of Object.entries(S.equips)) {
      let A = null, B = null;
      for (const p of T.p) {
        const a = M.mates.get(p[1]), b = xm.get(p[1]);
        if (a && (!A || a.est > A.est)) A = a;
        if (b && (!B || b.est > B.est)) B = b;
      }
      if (A && B && A.uuid !== B.uuid && (!two || Math.min(A.est, B.est) > two.s)) two = { s: Math.min(A.est, B.est), A, B, any: S.any, key };
    }
    return two && two.s >= 1 ? [{ m: two.A, from: best(two.A), to: { any: two.any, key: two.key } }, { m: two.B, from: { any: two.any, key: two.key }, to: best(two.B) }] : null;
  }

  // Trossos visuals
  const who = (uuid, name) => `<a href="#" data-mate="${esc(uuid)}">${esc(tidy(name))}</a>`;
  const vsLink = (uuid, t = 'Veure els partits') => `<a href="#" class="bq-cgo" data-curvs="${esc(uuid)}">${t}</a>`;
  // Un equip, amb enllaç a la seva pàgina de la Fede d'aquella temporada (t: un altre text per a l'enllaç)
  const teamH = (any, key, T, t) => { const id = key.includes('|') ? key.split('|')[1] : key; return link(teamUrl(any, id, T.n), t || T.n); };
  const keyH = (p, t) => teamH(p.any, p.key, LIB.s.get(p.any).equips[p.key], t);
  // Equips compartits: el nom i, si hi van ser més d'una temporada, un enllaç per a cadascuna
  const partsH = (parts) => {
    const m = new Map();
    for (const p of parts) { const n = LIB.s.get(p.any).equips[p.key].n; if (!m.has(n)) m.set(n, new Map()); m.get(n).set(p.any, p); }
    return [...m.values()].map((l) => { const ps = [...l.values()]; return keyH(ps[0]) + ' ' + (ps.length > 1 ? listCa(ps.map((p) => keyH(p, seasonLabel(p.any)))) : seasonLabel(ps[0].any)); }).join(' · ');
  };
  // El rival d'un partit d'equip: el que té el mateix partit vist de l'altra banda; si no es troba, només el nom
  function oppH(any, name, date, us, them) {
    for (const [key, T] of Object.entries(LIB.s.get(any).equips)) if (T.n === name && (T.g || []).some((g) => day(g) === date && g[2] === them && g[3] === us)) return teamH(any, key, T);
    return esc(name);
  }
  // a i b: equips ja en HTML
  const scoreH = (a, us, them, b, date) => `<div class="bq-cs"><span>${a}</span><b class="${us > them ? 'w' : ''}">${us}</b><i>–</i><b class="${them > us ? 'w' : ''}">${them}</b><span>${b}</span>${date ? `<small>${fmtDate(date)}</small>` : ''}</div>`;
  const winsH = (w, l, a, b) => `<div class="bq-cw"><span>${esc(a)} <b>${w}</b></span><div><i style="flex:${w}"></i><i class="l" style="flex:${l}"></i></div><span><b>${l}</b> ${esc(b)}</span></div>`;
  const init = (n) => { const w = tidy(n).split(' '); return esc((w[0][0] || '') + ((w[1] || '')[0] || '')); };
  const rowsH = (rows) => { const h = rows.map((r) => `<div>${who(r.uuid, r.name)}<span>${r.t}</span></div>`);
    return `<div class="bq-cr">${h.slice(0, 5).join('')}${h.length > 5 ? `<details><summary>i ${h.length - 5} més</summary>${h.slice(5).join('')}</details>` : ''}</div>`; };
  const spanS = (set) => { const s = [...new Set(set)].sort((a, b) => a - b); return s.length > 1 && s[s.length - 1] - s[0] === s.length - 1 ? `${seasonLabel(s[0])} a ${seasonLabel(s[s.length - 1])}` : listCa(s.map(seasonLabel)); };

  // El mateix dins d'una frase: «el 2019-20 i el 2021-22», «del 2019-20 al 2021-22»
  const elS = (set) => { const t = spanS(set); return t.includes(' a ') ? 'del ' + t.replace(' a ', ' al ') : 'el ' + t; };

  // Els dos camins, temporada a temporada: on éreu, quan compartíeu equip i quan us vau enfrontar
  function pathsH(M, F, xt, games) {
    const main = (ts, any) => ts.filter((t) => t.S.any === any).sort((a, b) => (b.p[2] || 0) - (a.p[2] || 0));
    const all = [...M.teams, ...xt].map((t) => t.S.any), lo = Math.min(...all), hi = Math.max(...all);
    let h = '';
    for (let s = lo, i = 2; s <= hi; s++, i++) {
      const a = main(M.teams, s), b = main(xt, s), same = a.find((x) => b.some((y) => y.key === x.key));
      const n = games.filter((g) => g.any === s).length, at = (r) => `style="grid-column:${i};grid-row:${r}"`;
      const cell = (l, r) => `<div ${at(r)} class="${l.length ? n ? 'v' : '' : 'e'}" title="${esc(l.map((t) => t.T.n).join(' · '))}">${l.length ? `<span>${teamH(s, l[0].key, l[0].T)}</span>` : ''}</div>`;
      h += `<small ${at(1)}>${seasonLabel(s)}</small>` + (same ? `<div ${at('2 / 5')} class="j" title="${esc(same.T.n)}"><span>${teamH(s, same.key, same.T)}</span></div>`
        : cell(a, 2) + (n ? `<em ${at(3)}>${n} ${n > 1 ? 'cops' : 'cop'} rivals</em>` : '') + cell(b, 4));
    }
    return `<div class="bq-cpw"><div class="bq-cp" style="grid-template-columns:auto repeat(${hi - lo + 1},minmax(92px,1fr))"><b style="grid-row:2">Tu</b><b style="grid-row:4">${esc(firstN(F.name))}</b>${h}</div></div>
      <div class="bq-ck"><span><i class="j"></i>mateix equip</span><span><i class="v"></i>rivals</span><span><i></i>cadascú pel seu cantó</span></div>`;
  }

  // Les curiositats, de més a menys sorprenent, i quins partits caldria mirar per poder-ne dir més.
  // ev(uuid, clau): partits que va jugar aquella persona amb aquell equip; null si no se saben
  function curiosities(F, M, ev) {
    const X = F.uuid, x = esc(firstN(F.name)), self = X === M.uuid, out = [], ask = new Map();
    const AR = M.any === CURRENT ? "d'ara" : `del ${seasonLabel(M.any)}`;
    const nm = (n) => { const f = firstN(n); return esc(f === firstN(F.name) ? tidy(n).split(' ').slice(0, 2).join(' ') : f); };   // si es diuen igual, amb cognom
    const add = (s, k, t, d, v = '', go = '') => out.push({ s, k, t, d, v, go });
    const want = (any, u, key) => { if (ptKey(u, key)) ask.set(u + '|' + key, [any, u, key]); };
    const xt = teamsOf(X), xm = new Map(matesOf(X).map((m) => [m.uuid, { ...m, est: m.parts.reduce((n, p) => n + estOf(p), 0) }]));
    if (!F.rivals) F.rivals = rivalsOf(X);
    const inTeam = M.team.has(X);
    // Un partit d'aquella persona: l'entrada; undefined si no hi va jugar; null si no se sap
    const at = (u, key, date, us, them) => { const l = ev(u, key); return !l ? null : l.find((e) => String(e[0]).slice(0, 10) === date && (e[12] == null || (e[12] === us && e[13] === them))); };
    // Partits contra una persona: cada un un sol cop, amb el que va fer cadascú; fora els que se sap segur que algú no va jugar
    const gamesVs = (u) => {
      const m = F.rivals.find((r) => r.uuid === u), seen = new Set();
      return !m ? [] : m.games.filter((g) => { const k = `${g.date}|${g.us}|${g.them}`; return !seen.has(k) && seen.add(k); })
        .map((g) => ({ ...g, a: at(X, g.A[0], g.date, g.us, g.them), b: at(u, g.B[0], g.date, g.them, g.us) }))
        .filter((g) => g.a !== undefined && g.b !== undefined).map((g) => ({ ...g, sure: !!(g.a && g.b) })).sort((a, b) => (a.date < b.date ? -1 : 1));
    };
    const tH = (t) => teamH(t.S.any, t.key, t.T);
    const isMine = (any, key) => M.keys.has(tkey(any, key));

    // --- Companyes d'ara i la teva gent, a l'altra banda de la pista o al mateix equip, sense tu ---
    const rivalRows = [];
    if (!self) for (const [u, name] of M.team) {
      if (u === X) continue;
      const gs = gamesVs(u).filter((g) => !isMine(g.any, g.B[0]));   // sent del teu equip ja surt a «amb tu»
      if (!gs.length) continue;
      const best = gs.filter((g) => g.sure).sort((a, b) => b.a[2] + b.b[2] - a.a[2] - a.b[2])[0];
      rivalRows.push({ uuid: u, name, gs, best, f: gs[0], sure: gs.every((g) => g.sure) });
    }
    rivalRows.sort((a, b) => (a.f.date < b.f.date ? -1 : 1));
    rivalRows.slice(0, 5).forEach((r) => new Set(r.gs.map((g) => g.any + '|' + g.B[0])).forEach((k) => { const i = k.indexOf('|'); want(+k.slice(0, i), r.uuid, k.slice(i + 1)); }));
    if (rivalRows.length) {
      const r = rivalRows[0], g = r.f, n = nm(r.name), age = whenAge(g.any, g.A[0]), withMe = isMine(g.any, g.A[0]);
      const times = r.gs.length > 1 ? `S'han trobat ${r.gs.length} vegades; la primera, el ${fmtDate(g.date)}` : `Va ser el ${fmtDate(g.date)}`;
      const pts = g.sure ? ` ${x} va fer ${count(g.a[2], 'punt', 'punts')} i ${n}, ${g.b[2]}.` : '';
      if (rivalRows.length === 1) add(95, 'rival', inTeam ? `${x} i ${n} havien estat rivals` : `${n}, del teu equip ${AR}, ja s'havia trobat ${x} en contra`,
        `${times}${age ? `, a ${age}` : ''}${withMe ? ', i tu eres al costat ' + deN(x) : ''}.${pts || (g.sure ? '' : ' Hi consten els seus equips; no se sap segur si totes dues persones van jugar.')}${inTeam ? ` ${M.any === CURRENT ? 'Ara' : 'Després'} comparteixen equip amb tu.` : ''}`,
        scoreH(teamH(g.any, ...g.A), g.us, g.them, teamH(g.any, ...g.B), g.date), vsLink(r.uuid));
      else {
        const sure = rivalRows.every((y) => y.sure);
        add(95, 'rival', inTeam ? `${x} havia tingut en contra ${rivalRows.length} companyes de l'equip ${AR}` : `${rivalRows.length} companyes teves ${AR} ja s'havien trobat ${x} en contra`,
          `La primera va ser ${n}, el ${fmtDate(g.date)}${age ? `, a ${age}` : ''}: ${teamH(g.any, ...g.A)} ${g.us} – ${g.them} ${teamH(g.any, ...g.B)}.${pts}${sure ? '' : ' On hi ha ≈ només se sap que els seus equips van jugar en contra.'}`,
          rowsH(rivalRows.map((y) => ({ ...y, t: `${y.sure ? '' : '≈ '}${count(y.gs.length, 'partit', 'partits')} · ${spanS(y.gs.map((q) => q.any))} · <a href="#" data-curvs="${esc(y.uuid)}">veure</a>` }))));
      }
    }
    const mateRows = [];
    if (!self) for (const [u, name] of M.team) {
      const m = u !== X && xm.get(u);
      const parts = m ? m.parts.filter((p) => !isMine(p.any, p.key) && estOf(p) >= 2) : [];
      if (parts.length) mateRows.push({ uuid: u, name, parts: parts.sort((a, b) => a.any - b.any), n: Math.round(parts.reduce((s, p) => s + estOf(p), 0)) });
    }
    mateRows.sort((a, b) => a.parts[0].any - b.parts[0].any || b.n - a.n);
    if (mateRows.length) {
      const r = mateRows[0], p = r.parts[0], n = nm(r.name), since = (M.mates.get(r.uuid) || {}).since, gap = since - p.any, age = whenAge(p.any, p.key);
      const before = gap > 0 ? `, ${gap > 1 ? gap + ' temporades' : 'una temporada'} abans que tu compartissis equip amb ${n}` : '';
      if (mateRows.length === 1) add(92, 'junts', inTeam ? `${x} i ${n} ja es coneixien d'abans` : `${n}, del teu equip ${AR}, ja ha jugat amb ${x}`,
        `Van compartir equip sense tu: ${partsH(r.parts)}${age ? ` (${age})` : ''}${before}. Van fer uns ${r.n} partits en el mateix equip.`,
        `<div class="bq-cn">${[[X, F.name], [r.uuid, r.name]].map(([u, q]) => `<a href="#" data-mate="${esc(u)}"><i>${init(q)}</i>${esc(firstN(q))}</a>`).join(`<span>${keyH(p)}<small>${seasonLabel(p.any)}</small></span>`)}</div>`);
      else add(92, 'junts', inTeam ? `${x} ja havia jugat amb ${mateRows.length} de l'equip ${AR}` : `${mateRows.length} companyes teves ${AR} ja han jugat amb ${x}`,
        `Sempre sense tu. La primera va ser ${n}, a ${keyH(p)}, el ${seasonLabel(p.any)}${age ? ` (${age})` : ''}${before}.`,
        rowsH(mateRows.map((y) => ({ ...y, t: partsH(y.parts) }))));
    }
    const common = [...M.gent.values()].filter((m) => { const q = xm.get(m.uuid); return m.uuid !== X && q && q.parts.some((p) => !isMine(p.any, p.key) && estOf(p) >= 2); });
    if (!self && common.length) {
      const list = common.map((m) => { const ps = xm.get(m.uuid).parts.filter((p) => !isMine(p.any, p.key) && estOf(p) >= 2); return { uuid: m.uuid, name: m.name, t: `amb ${x}: ${partsH(ps)}` }; });
      add(48 + 6 * Math.min(5, common.length), 'gent', common.length === 1 ? `${x} i tu teniu ${nm(common[0].name)} en comú` : `${x} i tu teniu ${common.length} persones en comú`,
        `De les ${M.gent.size} persones amb qui més has jugat (a part de l'equip ${AR}), ${common.length === 1 ? 'una també ha' : common.length + ' també han'} compartit equip amb ${x}, en temporades o equips on tu no hi eres.`, rowsH(list));
    }

    // --- Amb tu ---
    const games = self ? [] : gamesVs(M.uuid);
    const together = self ? [] : xt.filter((t) => isMine(t.S.any, t.key)).sort((a, b) => a.S.any - b.S.any);
    for (const g of games) want(g.any, M.uuid, g.B[0]);
    for (const t of together) want(t.S.any, M.uuid, t.key);
    const sure = games.length && games.every((g) => g.sure), firstG = games[0], used = new Set();
    if (games.length && together.length) {
      const j = together.find((t) => t.S.any > firstG.any), k = together.filter((t) => t.S.any < firstG.any).pop();
      if (j) add(88, 'canvi', `Primer rivals, després del mateix equip`, `El ${seasonLabel(firstG.any)} ${sure ? 'jugàveu en contra' : 'els vostres equips jugaven en contra'} (${teamH(firstG.any, ...firstG.B)} i ${teamH(firstG.any, ...firstG.A)}). El ${seasonLabel(j.S.any)} ja compartíeu equip, a ${teamH(j.S.any, j.key, j.T)}.`, scoreH(teamH(firstG.any, ...firstG.B), firstG.them, firstG.us, teamH(firstG.any, ...firstG.A), firstG.date), vsLink(M.uuid));
      else if (k) add(84, 'canvi', `Del mateix equip a rivals`, `El ${seasonLabel(k.S.any)} compartíeu equip, a ${teamH(k.S.any, k.key, k.T)}. El ${seasonLabel(firstG.any)} ja us trobàveu en contra.`, scoreH(teamH(firstG.any, ...firstG.B), firstG.them, firstG.us, teamH(firstG.any, ...firstG.A), firstG.date), vsLink(M.uuid));
      if (j || k) used.add(firstG.date);
    }
    if (games.length && !used.size && firstG.any < M.any) {
      const l = games[games.length - 1], age = whenAge(firstG.any, firstG.A[0]), y = M.any - firstG.any;
      used.add(firstG.date);
      add(62 + 3 * Math.min(6, y), 'primer', `El primer cop ${sure ? 'que us vau enfrontar' : 'que els vostres equips es van enfrontar'} va ser fa ${y > 1 ? y + ' temporades' : 'una temporada'}`,
        `Tu jugaves a ${teamH(firstG.any, ...firstG.B)} i ${x}, a ${teamH(firstG.any, ...firstG.A)}${age ? ` (${age})` : ''}. ${firstG.them > firstG.us ? 'Va guanyar el teu equip.' : firstG.them < firstG.us ? `Va guanyar l'equip ${deN(x)}.` : ''}${l !== firstG ? ` L'últim cop va ser el ${fmtDate(l.date)}.` : ''}`, scoreH(teamH(firstG.any, ...firstG.B), firstG.them, firstG.us, teamH(firstG.any, ...firstG.A), firstG.date), vsLink(M.uuid));
    }
    if (games.length > 1) {
      const w = games.filter((g) => g.them > g.us).length, l = games.filter((g) => g.them < g.us).length, n = games.length;
      const all = n > 2 && (w === n || l === n);
      add((all ? 82 : 56) + Math.min(8, n), 'balanc', w === n && all ? `Sempre has guanyat contra ${x}` : l === n && all ? `Encara no has guanyat mai contra ${x}` : w > l ? `Contra ${x}, el balanç és teu` : w < l ? `Contra ${x}, el balanç és seu` : `Entre tu i ${x}, empat`,
        `${sure ? `Heu jugat en contra ${n} vegades` : `Els vostres equips s'han enfrontat ${n} vegades`}: ${w} ${w === 1 ? 'victòria' : 'victòries'} del teu equip i ${l} del seu.${sure ? ` En punts, tu ${games.reduce((s, g) => s + g.b[2], 0)} i ${x} ${games.reduce((s, g) => s + g.a[2], 0)}.` : ''}`, winsH(w, l, 'Tu', x), vsLink(M.uuid));
      const close = [...games].filter((g) => !used.has(g.date)).sort((a, b) => Math.abs(a.us - a.them) - Math.abs(b.us - b.them))[0], big = [...games].filter((g) => !used.has(g.date)).sort((a, b) => Math.abs(b.us - b.them) - Math.abs(a.us - a.them))[0];
      const dif = (g) => Math.abs(g.us - g.them), res = (g) => scoreH(teamH(g.any, ...g.B), g.them, g.us, teamH(g.any, ...g.A), g.date), won = (g) => (g.them > g.us ? 'el teu equip' : `l'equip ${deN(x)}`);
      if (close && dif(close) <= 3) { used.add(close.date); add(dif(close) <= 1 ? 76 : 66, 'ajustat', dif(close) ? `Un partit entre vosaltres es va decidir per ${dif(close)} ${dif(close) > 1 ? 'punts' : 'punt'}` : 'Vau acabar un partit empatats', `És el més ajustat dels ${n} que han jugat els vostres equips.${dif(close) ? ` Se'l va endur ${won(close)}.` : ''}`, res(close), vsLink(M.uuid)); }
      if (big && dif(big) >= 25 && !used.has(big.date)) { used.add(big.date); add(dif(big) >= 40 ? 72 : 58, 'pallissa', `La pallissa més gran entre vosaltres: ${dif(big)} punts`, `Va guanyar ${won(big)}. És el més desigual dels ${n} partits entre els vostres equips.`, res(big), vsLink(M.uuid)); }
    }
    const sg = games.filter((g) => g.sure);
    if (sg.length) {
      const b = [...sg].sort((p, q) => q.a[2] - p.a[2])[0], m = [...sg].sort((p, q) => q.b[2] - p.b[2])[0];
      const full = xt.every((t) => ev(X, t.key)), top = full ? Math.max(...xt.flatMap((t) => ev(X, t.key).map((e) => e[2]))) : Infinity;
      if (b.a[2] >= 8) add(b.a[2] >= top ? 97 : 64 + Math.min(18, b.a[2] / 2), 'punts', b.a[2] >= top ? `El rècord ${deN(x)} és contra tu: ${b.a[2]} punts` : `${x} et va fer ${b.a[2]} punts`,
        `${b.a[2] >= top ? 'No hi consta cap altre partit seu amb més punts' : 'És el seu millor partit contra tu'}. Aquell dia tu en vas fer ${b.b[2]} i ${b.them > b.us ? 'vau guanyar vosaltres' : b.them < b.us ? 'va guanyar el seu equip' : 'vau empatar'}.`, scoreH(teamH(b.any, ...b.B), b.them, b.us, teamH(b.any, ...b.A), b.date), vsLink(M.uuid));
      if (m.b[2] >= 8 && (m !== b || b.a[2] < 8)) add(63 + Math.min(15, m.b[2] / 2), 'punts2', `Contra ${x} vas arribar a fer ${m.b[2]} punts`, `És el teu millor partit dels que heu coincidit en contra. ${x} en va fer ${m.a[2]}.`, scoreH(teamH(m.any, ...m.B), m.them, m.us, teamH(m.any, ...m.A), m.date), vsLink(M.uuid));
    }
    if (together.length) {
      const tg = together.flatMap((t) => (t.T.g || []).map((g) => ({ g, t }))), w = tg.filter(({ g }) => g[2] > g[3]).length, l = tg.filter(({ g }) => g[2] < g[3]).length;
      const p = (xm.get(M.uuid) || { parts: [] }).parts, evs = together.map((t) => [ev(X, t.key), ev(M.uuid, t.key)]), exact = evs.every(([a, b]) => a && b),
        est = exact ? evs.reduce((s, [a, b]) => { const h = new Set(b.map(gameId)); return s + a.filter((e) => h.has(gameId(e))).length; }, 0) : Math.round(p.reduce((s, q) => s + estOf(q), 0)), ss = [...new Set(together.map((t) => t.S.any))];
      if (tg.length > 4 && est > 2) add(54 + (w / tg.length >= 0.75 || w / tg.length <= 0.25 ? 16 : 0), 'junts2', w / tg.length >= 0.75 ? `Al mateix equip, gairebé sempre guanyeu` : w / tg.length <= 0.25 ? `Al mateix equip us costa guanyar` : `${ss.length > 1 ? ss.length + ' temporades' : 'Una temporada'} al mateix equip`,
        `Amb tu i ${x} a la plantilla (${spanS(ss)}), l'equip ha guanyat ${w} de ${tg.length} partits. Heu jugat ${exact ? '' : 'uns '}${est} partits al mateix equip.`, winsH(w, l, 'Victòries', 'Derrotes'));
      const back = ss.find((s, i) => i && s - ss[i - 1] > 1);
      if (back) add(83, 'retrobat', `Us vau retrobar`, `Vau compartir equip el ${seasonLabel(ss[ss.indexOf(back) - 1])}, cadascú va fer el seu camí i el ${seasonLabel(back)} vau tornar a coincidir, a ${tH(together.find((t) => t.S.any === back))}.`);
      let best = null;
      for (const t of together) { const A = ev(X, t.key), B = ev(M.uuid, t.key); if (A && B) for (const a of A) { const b = B.find((e) => gameId(e) === gameId(a)); if (b && a[2] >= 6 && b[2] >= 6 && (!best || a[2] + b[2] > best.a[2] + best.b[2])) best = { a, b, t }; } }
      if (best) add(68 + Math.min(12, (best.a[2] + best.b[2]) / 4), 'dia', `El vostre millor dia: ${best.a[2] + best.b[2]} punts entre tu i ${x}`, `Tu en vas fer ${best.b[2]} i ${x}, ${best.a[2]}, amb ${tH(best.t)}.`, best.a[12] != null ? scoreH(tH(best.t), best.a[12], best.a[13], oppH(best.t.S.any, best.a[1], day(best.a), best.a[12], best.a[13]), day(best.a)) : '');
    }

    // --- Quasi companyes i qui us connecta ---
    if (!self && !together.length) {
      const club = (t) => t.T.c || TEAM_CLUB.get(norm(t.T.n)) || '', cl = new Map();
      for (const t of M.teams) { const c = norm(club(t)); if (c) for (const y of xt) if (norm(club(y)) === c) { if (!cl.has(c)) cl.set(c, { name: club(t), m: new Map(), x: new Map() }); cl.get(c).m.set(t.S.any, t); cl.get(c).x.set(y.S.any, y); } }
      const c = [...cl.values()].sort((a, b) => b.x.size + b.m.size - a.x.size - a.m.size)[0];
      if (c) {
        const both = [...c.m.keys()].filter((s) => c.x.has(s)), xs = [...c.x.keys()], ms = [...c.m.keys()];
        if (both.length) { const s = Math.max(...both); add(78, 'club', `Vau ser al mateix club a la vegada, però mai al mateix equip`, `A ${esc(c.name)}, ${elS(both)}: tu a ${tH(c.m.get(s))} i ${x} a ${tH(c.x.get(s))}.`); }
        else { const g = Math.max(Math.min(...ms) - Math.max(...xs), Math.min(...xs) - Math.max(...ms)); add(80, 'club', g > 2 ? `Teniu un club en comú: ${esc(c.name)}` : `Per poc no vau coincidir a ${esc(c.name)}`, `${x} hi va ser ${elS(xs)} i tu, ${elS(ms)}. No hi vau arribar a coincidir.`); }
      }
    }
    if (!self && !together.length && !games.length) {
      const c = chainTo(M, xm);
      if (c) {
        const T = (p) => `<span>${keyH(p)}<small>${seasonLabel(p.any)}</small></span>`, dot = (u, n, t) => `<a href="#" data-mate="${esc(u)}"><i>${init(n)}</i>${esc(t || firstN(n))}</a>`;
        const h = `<div class="bq-cn">${dot(M.uuid, M.name, 'Tu')}${T(c[0].from)}${c.map((s) => dot(s.m.uuid, s.m.name) + T(s.to)).join('')}${dot(X, F.name)}</div>`;
        add(74, 'cadena', c.length === 1 ? `${nm(c[0].m.name)} us connecta` : `Us separen dues persones`,
          c.length === 1 ? `No heu coincidit mai, ni a favor ni en contra, però ${esc(tidy(c[0].m.name))} ha compartit equip amb tu i també amb ${x}.` : `No heu coincidit mai, però pots arribar a ${x} a través ${deN(esc(tidy(c[0].m.name)))} i ${esc(tidy(c[1].m.name))}: cada parella ha compartit equip.`, h);
      }
    }

    // --- Partits concrets amb la gent del teu equip ---
    const duel = rivalRows.filter((r) => r.best && r.best.a[2] >= 8 && r.best.b[2] >= 8 && r.best.a[2] + r.best.b[2] >= 20).sort((a, b) => b.best.a[2] + b.best.b[2] - a.best.a[2] - a.best.b[2])[0];
    if (duel) add(77, 'duel', `Duel: ${x} ${duel.best.a[2]}, ${nm(duel.name)} ${duel.best.b[2]}`, `És el partit en contra en què més punts van sumar entre ${x} i ${nm(duel.name)}.`, scoreH(teamH(duel.best.any, ...duel.best.A), duel.best.us, duel.best.them, teamH(duel.best.any, ...duel.best.B), duel.best.date), vsLink(duel.uuid));
    const xev = xt.map((t) => [t, ev(X, t.key)]);
    if (xev.every(([, l]) => l)) {
      const top = xev.flatMap(([t, l]) => l.map((e) => ({ t, e }))).sort((a, b) => b.e[2] - a.e[2])[0];
      const d = top && String(top.e[0]).slice(0, 10), hitG = (u) => gamesVs(u).find((g) => g.date === d && g.A[0] === top.t.key);
      if (top && top.e[2] >= 10 && !games.some((g) => g.date === d && g.sure)) {
        const known = [...M.team, ...[...M.gent].map(([u, m]) => [u, m.name])].filter(([u]) => u !== X).map(([u, n]) => [u, n, hitG(u)]).filter(([, , g]) => g && !isMine(g.any, g.B[0]));
        if (known.length) {
          const [u, n, g] = known.find(([, , q]) => q.sure) || known[0];
          want(g.any, u, g.B[0]);
          add(86, 'record', self ? `El teu rècord, ${top.e[2]} punts, va ser contra l'equip ${deN(nm(n))}` : `El rècord ${deN(x)}, ${top.e[2]} punts, va ser contra ${g.sure ? '' : "l'equip "}${g.sure ? nm(n) : deN(nm(n))}`,
            `${who(u, n)} ${M.team.has(u) ? `és del teu equip ${AR}` : 'és de les persones amb qui més has jugat'}${g.sure ? ` i aquell dia va fer ${count(g.b[2], 'punt', 'punts')}` : ' i era a la plantilla rival'}.`, scoreH(teamH(g.any, ...g.A), g.us, g.them, teamH(g.any, ...g.B), g.date), vsLink(u));
        } else if (self) add(60, 'record', `El teu rècord: ${top.e[2]} punts`, `El vas fer amb ${tH(top.t)}, contra ${oppH(top.t.S.any, top.e[1], d, top.e[12], top.e[13])}.`, top.e[12] != null ? scoreH(tH(top.t), top.e[12], top.e[13], oppH(top.t.S.any, top.e[1], d, top.e[12], top.e[13]), d) : '');
      }
    }

    // --- La teva pròpia fitxa: tu i el teu equip ---
    if (self) {
      const rs = [...M.team].map(([u, name]) => ({ uuid: u, name, gs: gamesVs(u) })).filter((r) => r.gs.length).sort((a, b) => (a.gs[0].date < b.gs[0].date ? -1 : 1));
      if (rs.length) { const g = rs[0].gs[0]; add(95, 'rival', rs.length > 1 ? `${rs.length} companyes teves ${AR} havien estat rivals teves` : `${nm(rs[0].name)} havia estat rival teva`, `La primera, ${nm(rs[0].name)}, el ${fmtDate(g.date)}: ${teamH(g.any, ...g.A)} ${g.us} – ${g.them} ${teamH(g.any, ...g.B)}. El recompte és de partits entre els vostres equips.`,
        rowsH(rs.map((r) => ({ ...r, t: `${count(r.gs.length, 'partit', 'partits')} · ${spanS(r.gs.map((q) => q.any))} · <a href="#" data-curvs="${esc(r.uuid)}">veure</a>` })))); }
      const old = [...M.team.keys()].map((u) => M.mates.get(u)).filter((m) => m && m.since < M.any).sort((a, b) => a.since - b.since || b.est - a.est);
      if (old.length) add(80, 'antiga', `${nm(old[0].name)} és qui fa més temps que tens al costat`, `Vau compartir equip per primer cop el ${seasonLabel(old[0].since)}. De l'equip ${AR}, ja havies jugat abans amb ${old.length} de ${M.team.size}.`, rowsH(old.map((m) => ({ uuid: m.uuid, name: m.name, t: `des del ${seasonLabel(m.since)} · uns ${Math.round(m.est)} partits` }))));
      for (const m of old) { const ss = [...new Set(m.parts.map((p) => p.any))].sort((a, b) => a - b), i = ss.findIndex((s, j) => j && s - ss[j - 1] > 1); if (i > 0) { add(85, 'retrobat', `${nm(m.name)} i tu us vau retrobar`, `Vau compartir equip el ${seasonLabel(ss[i - 1])} i no hi vau tornar fins al ${seasonLabel(ss[i])}.`); break; } }
      let pre = null;
      for (const S of LIB.s.values()) for (const [key, T] of Object.entries(S.equips)) {
        if (isMine(S.any, key) || (key.includes('|') && T.uu && S.equips[T.uu])) continue;
        const l = T.p.filter((p) => M.team.has(p[1]) && p[2] > 0);
        if (l.length > 1 && S.any < M.any && (!pre || l.length > pre.l.length || (l.length === pre.l.length && S.any < pre.any))) pre = { l, any: S.any, key, T };
      }
      if (pre) add(87, 'abans', `${pre.l.length} companyes teves ja jugaven al mateix equip sense tu`, `Era ${teamH(pre.any, pre.key, pre.T)}, el ${seasonLabel(pre.any)}: ${listCa(pre.l.map((p) => who(p[1], p[0])))}.`);
      const tg = M.teams.flatMap((t) => (t.T.g || []).map((g) => ({ g, t }))), w = [...tg].sort((a, b) => b.g[2] - b.g[3] - a.g[2] + a.g[3])[0];
      if (w && w.g[2] - w.g[3] >= 20) add(58, 'pallissa', `La victòria més gran d'un equip teu: ${w.g[2] - w.g[3]} punts`, `Amb ${tH(w.t)}, el ${seasonLabel(w.t.S.any)}.`, scoreH(tH(w.t), w.g[2], w.g[3], oppH(w.t.S.any, w.g[1], day(w.g), w.g[2], w.g[3]), day(w.g)));
    }
    for (const t of xt) if (ptKey(X, t.key)) ask.delete(X + '|' + t.key);
    const head = !self && (games.length || together.length) ? pathsH(M, F, xt, games) : '';
    return { list: out.sort((a, b) => b.s - a.s), head, ask: [...xt.filter((t) => ptKey(X, t.key)).map((t) => [t.S.any, X, t.key]), ...[...ask.values()].slice(0, CUR_ASK)] };
  }

  // Calcula les curiositats amb els partits que ja hi ha desats (cap petició)
  async function buildCur(F, M) {
    const G = new Map(), miss = new Map();
    const ev = (u, key) => { const k = u + '|' + key; if (!G.has(k)) miss.set(k, [u, key]); return G.get(k) || null; };
    let r;
    // Els partits es llegeixen del navegador a mesura que calen: es repeteix fins que no en falti cap
    for (let i = 0; i < 5; i++) {
      r = curiosities(F, M, ev);
      if (!miss.size) break;
      await Promise.all([...miss].map(async ([k, [u, key]]) => G.set(k, await peekGames(u, key))));
      miss.clear();
    }
    return r;
  }
  async function loadCur(F) {
    if (F.cur) return renderCur();
    const M = meInfo();
    F.me = M;
    if (!M.uuid) return renderCur();
    F.cur = await buildCur(F, M);
    if (fitxa !== F) return;
    const todo = F.cur.ask.filter(([, u, key]) => !mem.has(ptKey(u, key))), id = ([, u, key]) => u + '|' + key;
    F.curAsk = todo.length ? [0, todo.length] : null;
    renderCur();
    F.cur.ask.forEach((q) => setLoad(F, id(q), todo.includes(q) ? 'wait' : loadState(mem.get(ptKey(q[1], q[2])), 1)));
    if (!todo.length) return;
    try {
      for (const q of todo) {
        if (fitxa !== F) return;
        setLoad(F, id(q), loadState(await askGames(F, ...q), 1));
        F.curAsk[0]++;
        if (F.tab === 'cur' && fitxa === F) $('bqx-cmsg').textContent = curMsg(F);
      }
    } catch (e) { F.curErr = netWhy(e); todo.slice(F.curAsk[0]).forEach((q) => setLoad(F, id(q), 'err')); }
    const r = await buildCur(F, M);
    F.cur = r; F.curAsk = null;
    if (fitxa === F) renderCur();
  }
  const curMsg = (F) => `Mirant els partits concrets, per si n'hi ha alguna de millor… ${F.curAsk[0]} de ${F.curAsk[1]}`;
  function renderCur() {
    const F = fitxa, M = F && F.me;
    if (!M) return;
    if (!M.uuid) {
      $('bqx-clist').innerHTML = `<div style="margin:6px 0 10px">Les curiositats es miren des del teu punt de vista. Qui ets?</div>` +
        [...(M.pick || []), ...((M.pick || []).some((p) => p.uuid === F.uuid) ? [] : [{ uuid: F.uuid, name: F.name }])].map((p) => `<button type="button" class="bq-cme" data-me="${esc(p.uuid)}">${esc(tidy(p.name))}</button>`).join(' ');
      $('bqx-cmsg').textContent = '';
      return;
    }
    const { list, head } = F.cur, vis = F.curAll ? list : list.slice(0, CUR_MAX);
    $('bqx-clist').innerHTML = head + (vis.length ? vis.map((c) => `<article class="bq-cc k-${c.k}"><h4>${c.t}</h4><p>${c.d}</p>${c.v}${c.go}</article>`).join('')
      : `<div class="bq-sub">${F.curAsk ? '' : `No s'ha trobat res que relacioni ${esc(firstN(F.name))} amb tu o amb la teva gent.`}</div>`) +
      (list.length > vis.length ? `<a href="#" id="bqx-cmore" class="bq-sub">Mostra'n ${list.length - vis.length} més</a>` : '');
    $('bqx-cmsg').innerHTML = F.curAsk ? esc(curMsg(F)) : F.curErr ? `<span style="color:#b00">No s'han pogut mirar tots els partits concrets: ${F.curErr}</span>` : '';
    $('bqx-cwho').innerHTML = `Des del punt de vista ${deN(esc(tidy(M.name)))} i ${esc(M.now.T.n)} (${seasonLabel(M.any)}). <a href="#" id="bqx-cnotme">No ets tu?</a>`;
  }
  async function showTab(tab) {
    const F = fitxa;
    F.tab = tab;
    modal.querySelectorAll('[data-tab]').forEach((b) => b.classList.toggle('on', b.dataset.tab === tab));
    for (const t of ['stats', 'amb', 'vs', 'cur']) $('bqx-' + t).style.display = tab === t ? '' : 'none';
    if (tab === 'stats') return loadFitxa(F);
    peekFitxa(F);
    if (tab !== 'cur') $(tab === 'amb' ? 'bqx-q' : 'bqx-vq').focus({ preventScroll: true });
    await LIB.ready;
    if (fitxa !== F) return;
    if (tab === 'amb' && !F.mates) {
      const mates = matesOf(F.uuid);
      await countMates(Object.assign(F, { mates }));
      if (fitxa !== F) return;
      renderMates();
    }
    if (tab === 'vs') { if (!F.rivals) F.rivals = rivalsOf(F.uuid); renderVs(); }
    if (tab === 'cur') loadCur(F);
    // Què falta a les dades locals
    const miss = SEASONS.map((s) => [s, LIB.s.get(s)]).filter(([, S]) => !listed(S) || pendingOf(S).length)
      .map(([s, S]) => [s, listed(S) ? pendingOf(S).length : 0]);
    const cur = LIB.s.get(CURRENT), upTo = cur && !miss.some((m) => m[0] === CURRENT) ? oldest(cur) : 0;
    $('bqx-mnote').innerHTML = 'Els equips sense estadístiques públiques no hi surten.<br>' + localNote(SEASONS, miss, upTo < Infinity ? upTo : 0);
    $('bqx-vnote').innerHTML = $('bqx-cnote').innerHTML = $('bqx-mnote').innerHTML;
  }

  function openFitxa(uuid, rows, tab = 'stats', back = null, keep = {}) {
    if (!rows.length) return;
    const list = rows.map((r) => ({ ...r, ev: null })).sort((a, b) => a.season - b.season || a.teamName.localeCompare(b.teamName));
    fitxa = { uuid, name: list[0].name, rows: list, min: 1, loading: true, off: new Set(), q: '', vq: '', vs: null, back, ...keep, load: new Map() };
    modal.innerHTML = `<div class="bq-sheet">
      <div class="bq-top"><button type="button" class="bq-x">Tanca ✕</button><div id="bqx-load"></div></div>
      ${back ? `<a href="#" id="bqx-back" class="bq-sub">← ${esc(back.name)}</a>` : ''}
      <h2>${esc(fitxa.name)}</h2>
      <div class="bq-sub" id="bqx-sub"></div>
      <div class="bq-tabs"><button type="button" data-tab="stats">Estadístiques</button><button type="button" data-tab="amb">Ha jugat amb</button><button type="button" data-tab="vs">Enfrontaments</button><button type="button" data-tab="cur">Curiositats</button></div>
      <div id="bqx-amb">
        <input id="bqx-q" type="text" placeholder="Busca un nom" autocomplete="off" class="form-control input-sm">
        <div id="bqx-count" class="bq-sub" style="margin-bottom:8px"></div>
        <div id="bqx-mlist"></div>
        <div id="bqx-mnote" class="bq-sub" style="margin-top:12px"></div>
      </div>
      <div id="bqx-vs">
        <input id="bqx-vq" type="text" placeholder="Busca un nom" autocomplete="off" class="form-control input-sm">
        <div id="bqx-vlist"></div>
        <div id="bqx-vnote" class="bq-sub" style="margin-top:12px"></div>
      </div>
      <div id="bqx-cur">
        <div id="bqx-cmsg" class="bq-sub" style="margin-bottom:8px"></div>
        <div id="bqx-clist"><div class="bq-sub">Buscant curiositats…</div></div>
        <div id="bqx-cwho" class="bq-sub" style="margin-top:14px"></div>
        <div id="bqx-cnote" class="bq-sub"></div>
      </div>
      <div id="bqx-stats"><div style="margin-top:10px;font-size:12px;color:#555">Compta només les temporades/equips amb un mínim de
        <input id="bqx-min" type="number" min="1" value="1" style="width:56px;display:inline-block" class="form-control input-sm"> partits
        <span style="color:#999">(per treure rotacions i equips on només ha jugat algun partit)</span></div>
      <div id="bqx-body"></div></div>
    </div>`;
    modal.style.display = 'flex';
    modal.scrollTop = 0;
    document.body.style.overflow = 'hidden';
    $('bqx-q').value = fitxa.q; $('bqx-vq').value = fitxa.vq;
    renderFitxaBody();
    fitxa.rows.forEach((x) => setLoad(fitxa, uuid + '|' + x.teamId, 'wait'));
    showTab(tab);
  }
  // Detall partit a partit: només es demana quan s'obre la pestanya d'estadístiques
  // Si ja és tot desat, es carrega sigui quina sigui la pestanya: no fa cap consulta
  async function peekFitxa(F) {
    const has = await Promise.all(F.rows.map((r) => peekGames(F.uuid, TEAM_UUID.get(String(r.teamId)) || String(r.teamId))));
    if (fitxa === F && has.every(Boolean)) loadFitxa(F);
  }
  function loadFitxa(F) {
    if (F.asked) return;
    F.asked = true; F.loading = true; F.noAccess = false;
    const { uuid, rows: list } = F, id = (r) => uuid + '|' + r.teamId;
    // Torna false si la Fede no ha respost
    const one = async (r) => {
      try {
        await ensureTeamUuid(r.season, r.gid, r.teamId, r.teamName);
        const tu = teamUuid(r.teamId);
        // Sense uuid pot ser que la llista d'equips del grup no s'hagi pogut llegir: llavors això falla i es torna a provar
        if (!tu && r.gid && !libData(r.season, r.gid)) await loadGroupTeams(r.season, r.gid);
        let fail = null;
        try { r.nw = await loadPlayerTeam(r.season, uuid, r.teamId); } catch (e) { r.nw = null; fail = e; }
        // Els partits antics desats porten valoració. Sense uuid d'equip no es poden demanar: la Fede no els dona
        // (l'API antiga, l'única que hi arribava, està retirada) i tornar-ho a provar no serviria de res.
        r.ev = (r.season < CURRENT && await peekCache(`ev2:${uuid}|${r.teamId}`)) || (r.nw && r.nw.ev) || [];
        // +/- per data (els partits antics de la memòria cau no en porten)
        r.pmByDate = {};
        r.resByDate = {};   // resultat dels partits que ha jugat: [punts equip, punts rival]
        ((r.nw && r.nw.ev) || []).forEach((e) => {
          const d = String(e[0]).slice(0, 10);
          if (e[11] != null) r.pmByDate[d] = e[11];
          if (e[12] != null && e[13] != null) r.resByDate[d] = [e[12], e[13]];
        });
        if (fail) throw fail;
        setLoad(F, id(r), loadState(r, r.pj));
        return true;
      } catch (e) {
        if (e instanceof TokenError) F.noAccess = true;
        r.ev = r.ev || [];
        return false;
      }
    };
    (async () => {
      let left = list;
      left.forEach((r) => { r.err = false; setLoad(F, id(r), 'wait'); });
      // El que falla es torna a demanar sol; només es diu si tampoc no va a la tercera
      for (const wait of [5000, 20000, 0]) {
        const ok = await Promise.all(left.map(one));
        left = left.filter((_, i) => !ok[i]);
        if (fitxa !== F) return;
        if (!left.length || !wait || F.noAccess) break;
        if (left.length < list.length) renderFitxaBody();   // mentrestant, es veu el que ja hi ha
        await sleep(wait);
        if (fitxa !== F) return;
      }
      F.loading = false;
      left.forEach((r) => { r.err = true; setLoad(F, id(r), 'err'); });
      setLoad(F, id(list[0]), F.load.get(id(list[0])));   // repinta, ja acabat
      renderFitxaBody();
    })();
  }

  const fmtDate = (d) => { const m = (d || '').match(/^(\d{4})-(\d\d)-(\d\d)/); return m ? `${m[3]}/${m[2]}/${m[1]}` : (d || ''); };
  const pct = (a, b) => (b ? Math.round((100 * a) / b) + '%' : '–');
  const sign = (v, dec = 0) => (v > 0 ? '+' : v < 0 ? '−' : '') + (dec ? fmt1(Math.abs(v)) : Math.abs(Math.round(v)));

  // ---------- Mapa de cistelles ----------
  // Coordenades de l'API: mil·límetres respecte a la cistella. Es dibuixen com la web de la federació,
  // sobre mitja pista de 15 x 14 m (unitats = decímetres): cistella a (75, 15.75).
  function shotToCourt(x, y) {
    const fx = x < 0 ? -x : x, fy = x < 0 ? -y : y;
    const vy = Math.abs(x) <= 1 ? 7.875 : 15.75 + 0.01 * fx;
    return [Math.min(Math.max(75 + 0.01 * fy, 4), 146), Math.min(Math.max(vy, 0), 140)];
  }
  const COURT = `
    <rect x="0" y="0" width="150" height="140" fill="#f7efe2" stroke="#1f4c78" stroke-width=".6"/>
    <rect x="50.5" y="0" width="49" height="58" fill="#e9dcc6" stroke="#1f4c78" stroke-width=".5"/>
    <circle cx="75" cy="58" r="18" fill="none" stroke="#1f4c78" stroke-width=".5"/>
    <path d="M9 0 L9 29.85 A67.5 67.5 0 0 0 141 29.85 L141 0" fill="none" stroke="#1f4c78" stroke-width=".6"/>
    <path d="M62.5 15.75 A12.5 12.5 0 0 0 87.5 15.75" fill="none" stroke="#1f4c78" stroke-width=".4"/>
    <line x1="66" y1="12" x2="84" y2="12" stroke="#1f4c78" stroke-width=".8"/>
    <circle cx="75" cy="15.75" r="2.25" fill="none" stroke="#c0392b" stroke-width=".6"/>
    <path d="M57 140 A18 18 0 0 1 93 140" fill="none" stroke="#1f4c78" stroke-width=".5"/>`;

  function renderShotChart(R, F) {
    const rowKey = (r) => `${r.season}|${r.teamId}`;
    const withShots = R.filter((r) => r.nw && r.nw.shots && r.nw.shots.length);
    if (!withShots.length) return '<h3>Mapa de cistelles</h3><div class="bq-sub">No hi ha posicions de tir per a aquestes temporades.</div>';
    const sel = F.shotSel && withShots.some((r) => rowKey(r) === F.shotSel) ? F.shotSel : 'all';
    const rows = sel === 'all' ? withShots : withShots.filter((r) => rowKey(r) === sel);
    const all = [];
    rows.forEach((r) => r.nw.shots.forEach((s) => all.push(s)));
    const misses = all.some((s) => !s[2]);
    const made = all.filter((s) => s[2]);
    const t2 = made.filter((s) => s[3] === 2).length, t3 = made.filter((s) => s[3] === 3).length;
    // Zones senzilles per al resum
    const zone = (s) => {
      const [vx, vy] = shotToCourt(s[0], s[1]);
      if (s[3] === 3) return 'Triple';
      if (Math.hypot(vx - 75, vy - 15.75) <= 30) return 'Prop de cistella';
      return 'Mitja distància';
    };
    const zones = {};
    all.forEach((s) => { const z = zone(s); zones[z] = zones[z] || { m: 0, a: 0 }; zones[z].a++; if (s[2]) zones[z].m++; });
    const dots = all.map((s) => {
      const [vx, vy] = shotToCourt(s[0], s[1]);
      return s[2]
        ? `<circle cx="${vx.toFixed(1)}" cy="${vy.toFixed(1)}" r="1.7" fill="${s[3] === 3 ? '#e67e22' : '#16a085'}" fill-opacity=".75" stroke="#fff" stroke-width=".25"/>`
        : `<path d="M${(vx - 1.2).toFixed(1)} ${(vy - 1.2).toFixed(1)} l2.4 2.4 m0 -2.4 l-2.4 2.4" stroke="#c0392b" stroke-width=".5" opacity=".6"/>`;
    }).join('');
    const opts = `<option value="all">Totes les temporades</option>` + withShots.map((r) =>
      `<option value="${esc(rowKey(r))}"${rowKey(r) === sel ? ' selected' : ''}>${seasonLabel(r.season)} · ${esc(r.teamName)}</option>`).join('');
    return `<h3>Mapa de cistelles</h3>
      <div style="display:flex;gap:16px;flex-wrap:wrap;align-items:flex-start">
        <svg viewBox="0 0 150 140" style="width:100%;max-width:440px;background:#fff;border:1px solid #ccd;border-radius:6px">${COURT}${dots}</svg>
        <div style="flex:1;min-width:200px;font-size:13px">
          <select id="bqx-shots" class="form-control input-sm" style="margin-bottom:10px">${opts}</select>
          <div><span style="display:inline-block;width:10px;height:10px;border-radius:50%;background:#16a085"></span> Cistelles de 2: <b>${t2}</b></div>
          <div><span style="display:inline-block;width:10px;height:10px;border-radius:50%;background:#e67e22"></span> Triples: <b>${t3}</b></div>
          <table style="margin-top:10px"><thead><tr><th>Zona</th><th class="num">${misses ? 'Encert' : 'Cistelles'}</th></tr></thead><tbody>
            ${['Prop de cistella', 'Mitja distància', 'Triple'].filter((z) => zones[z]).map((z) =>
              `<tr><td>${z}</td><td class="num">${misses ? `${zones[z].m}/${zones[z].a} (${pct(zones[z].m, zones[z].a)})` : `${zones[z].m} <span style="color:#888">(${pct(zones[z].m, made.length)})</span>`}</td></tr>`).join('')}
          </tbody></table>
          ${misses ? '' : '<div class="bq-sub" style="margin-top:8px">L\'acta d\'aquestes categories només registra les cistelles anotades (no els tirs fallats), així que el mapa mostra d\'on anota, no el percentatge. Els tirs lliures no hi surten.</div>'}
        </div>
      </div>`;
  }

  function renderFitxaBody() {
    if (!fitxa) return;
    const F = fitxa;
    const rowKey = (r) => `${r.season}|${r.teamId}`;
    const R = F.rows.filter((r) => r.pj >= F.min && !F.off.has(rowKey(r)));
    const byMin = F.rows.filter((r) => r.pj < F.min).length;
    const byHand = F.rows.filter((r) => r.pj >= F.min && F.off.has(rowKey(r))).length;
    const load = F.loading ? '<span style="color:#999">…</span>' : '–';

    // Agregat de les estadístiques partit a partit d'una fila (temporada+equip)
    const agg = (r) => {
      if (!r.ev) return null;
      // valN/stN: partits amb valoració/titularitat (l'API nova no en dona)
      const s = { n: 0, t3: 0, tlM: 0, tlA: 0, val: 0, valN: 0, st: 0, stN: 0, f: 0, pm: 0, pmN: 0, w: 0, l: 0 };
      Object.values(r.pmByDate || {}).forEach((v) => { s.pm += v; s.pmN++; });
      Object.values(r.resByDate || {}).forEach(([us, them]) => { if (us > them) s.w++; else if (us < them) s.l++; });
      for (const e of r.ev) {
        s.n++; s.t3 += e[3]; s.tlM += e[6] || 0; s.tlA += e[7] || 0; s.f += e[8] || 0;
        if (e[4] != null) { s.val += e[4]; s.valN++; }
        if (e[9] != null) { s.st += e[9]; s.stN++; }
      }
      return s;
    };
    const tot = { pj: 0, pts: 0, min: 0 };
    const det = { n: 0, t3: 0, tlM: 0, tlA: 0, val: 0, valN: 0, st: 0, stN: 0, pm: 0, pmN: 0, w: 0, l: 0 };
    let detReady = !F.loading;
    R.forEach((r) => {
      tot.pj += r.pj; tot.pts += r.pts; tot.min += r.min || 0;
      const a = agg(r);
      if (a) { det.n += a.n; det.t3 += a.t3; det.tlM += a.tlM; det.tlA += a.tlA; det.val += a.val; det.valN += a.valN; det.st += a.st; det.stN += a.stN; det.pm += a.pm; det.pmN += a.pmN; det.w += a.w; det.l += a.l; } else detReady = false;
    });
    const seasons = [...new Set(R.map((r) => r.season))];
    const teams = [...new Set(R.map((r) => r.teamName))];
    $('bqx-sub').textContent = seasons.length
      ? `${seasonLabel(Math.min(...seasons))} → ${seasonLabel(Math.max(...seasons))} · ${teams.join(' · ')}`
      : '';

    const kpi = (v, l) => `<div class="bq-kpi"><b>${v}</b><span>${l}</span></div>`;
    const kpis = `<div class="bq-kpis">
      ${kpi(seasons.length, 'Temporades')}
      ${kpi(tot.pj, 'Partits')}
      ${kpi(tot.pts, 'Punts')}
      ${kpi(tot.pj ? fmt1(tot.pts / tot.pj) : '–', 'Pts/partit')}
      ${kpi(tot.pj && tot.min ? fmt1(tot.min / tot.pj) : '–', 'Min/partit')}
      ${kpi(detReady ? det.t3 : load, 'Triples')}
      ${kpi(detReady ? pct(det.tlM, det.tlA) : load, `TL (${detReady ? det.tlM + '/' + det.tlA : '…'})`)}
      ${kpi(detReady ? (det.valN ? fmt1(det.val / det.valN) : '–') : load, 'Valoració/partit')}
      ${kpi(detReady ? (det.stN ? pct(det.st, det.stN) : '–') : load, 'Titular')}
      ${kpi(detReady ? (det.w + det.l ? pct(det.w, det.w + det.l) : '–') : load, `Victòries${detReady && det.w + det.l ? ` (${det.w}-${det.l})` : ''}`)}
      ${kpi(detReady ? (det.pmN ? sign(det.pm) : '–') : load, '+/- total')}
      ${kpi(detReady ? (det.pmN ? sign(det.pm / det.pmN, 1) : '–') : load, '+/- per partit')}
    </div>`;

    // Gràfic: punts per partit de cada temporada/equip
    const maxP = Math.max(1, ...R.map((r) => (r.pj ? r.pts / r.pj : 0)));
    const bars = R.length > 1 ? `<h3>Evolució (pts/partit)</h3><div class="bq-bars">${R.map((r) => {
      const v = r.pj ? r.pts / r.pj : 0;
      return `<div class="bq-bar" title="${esc(r.teamName)} · ${seasonLabel(r.season)}"><small><b>${fmt1(v)}</b></small>
        <i style="height:${Math.max(2, Math.round((v / maxP) * 100))}px"></i>
        <small>${seasonLabel(r.season)}<br>${esc(r.teamName.replace(/^(C\.?B\.?|U\.?E\.?|CE|BC|AE|CB)\s+/i, '').slice(0, 14))}</small></div>`;
    }).join('')}</div>` : '';

    // Taula per temporada/equip
    const table = `<h3>Temporada a temporada</h3><div style="overflow-x:auto"><table>
      <thead><tr><th></th><th>Temp.</th><th>Equip</th><th>Categoria</th><th class="num">PJ</th><th class="num">Pts/P</th><th class="num">Min/P</th>
        <th class="num">Triples</th><th class="num">TL</th><th class="num">Val/P</th><th class="num">V-D</th><th class="num">+/-</th><th class="num">Màx. pts</th></tr></thead>
      <tbody>${[...F.rows].reverse().map((r) => {
        const a = agg(r);
        const maxPts = r.ev && r.ev.length ? Math.max(...r.ev.map((e) => e[2])) : null;
        const k = rowKey(r);
        const fewGames = r.pj < F.min;
        const isOff = fewGames || F.off.has(k);
        const btn = fewGames
          ? `<span title="Menys de ${F.min} partits" style="color:#bbb">–</span>`
          : `<button type="button" data-hide="${esc(k)}" title="${isOff ? 'Torna a comptar aquesta temporada' : 'No comptis aquesta temporada'}"
              style="border:1px solid #ccd;background:#fff;border-radius:4px;padding:0 6px;cursor:pointer;color:${isOff ? '#1f4c78' : '#c33'}">${isOff ? '↺' : '✕'}</button>`;
        return `<tr style="${isOff ? 'opacity:.4' : ''}">
          <td style="width:28px;text-align:center">${btn}</td>
          <td style="white-space:nowrap">${seasonLabel(r.season)}</td>
          <td>${link(teamUrl(r.season, r.teamId, r.teamName), r.teamName, true)}</td>
          <td style="font-size:12px">${[...(r.cats || [])].map(esc).join('<br>')}</td>
          <td class="num">${r.pj}</td>
          <td class="num"><b>${r.pj ? fmt1(r.pts / r.pj) : '–'}</b></td>
          <td class="num">${r.pj && r.min ? fmt1(r.min / r.pj) : '–'}</td>
          <td class="num">${a ? a.t3 : load}</td>
          <td class="num">${a ? (a.tlA ? `${a.tlM}/${a.tlA} <span style="color:#888">(${pct(a.tlM, a.tlA)})</span>` : '–') : load}</td>
          <td class="num">${a ? (a.valN ? fmt1(a.val / a.valN) : '–') : load}</td>
          <td class="num">${a ? (a.w + a.l ? `${a.w}-${a.l} <span style="color:#888">(${pct(a.w, a.w + a.l)})</span>` : '–') : load}</td>
          <td class="num">${a ? (a.pmN ? sign(a.pm) : '–') : load}</td>
          <td class="num">${maxPts !== null ? maxPts : load}</td>
        </tr>`;
      }).join('')}</tbody></table></div>
      <div class="bq-sub" style="margin-top:4px">Amb ✕ treus una temporada concreta dels totals, el gràfic i els rècords (↺ la torna a posar).
        ${byMin ? ` ${byMin} no compten per tenir menys de ${F.min} partits.` : ''}${byHand ? ` ${byHand} tretes a mà.` : ''}</div>`;

    // Rècords personals (partit a partit)
    let recs = '';
    if (!detReady) {
      recs = '<h3>Rècords</h3><div class="bq-sub">Carregant els partits…</div>';
    } else {
      const games = [];
      R.forEach((r) => (r.ev || []).forEach((e) => {
        const pm = (r.pmByDate || {})[String(e[0]).slice(0, 10)];
        games.push({ r, date: e[0], opp: e[1], pts: e[2], t3: e[3], val: e[4], min: e[5] || 0, tlM: e[6] || 0, f: e[8] || 0, pm: pm == null ? null : pm });
      }));
      const pmGames = games.filter((g) => g.pm != null);
      const pmCard = (label, pick) => {
        if (!pmGames.length) return '';
        const g = pmGames.reduce((b, x) => (!b || pick(x.pm, b.pm) ? x : b), null);
        return `<div class="bq-rec"><div class="l">${label}</div><div class="v">${sign(g.pm)}</div>
          <div class="d">vs ${esc(g.opp)}<br>${fmtDate(g.date)} · ${esc(g.r.teamName)}</div></div>`;
      };
      const best = (k) => games.reduce((b, g) => (!b || g[k] > b[k] || (g[k] === b[k] && g.date > b.date) ? g : b), null);
      const card = (k, label, unit = '') => {
        const g = best(k);
        if (!g || !g[k]) return '';
        return `<div class="bq-rec"><div class="l">${label}</div><div class="v">${g[k]}${unit}</div>
          <div class="d">vs ${esc(g.opp)}<br>${fmtDate(g.date)} · ${esc(g.r.teamName)}</div></div>`;
      };
      const count = (fn) => games.filter(fn).length;
      const bestSeason = R.filter((r) => r.pj >= Math.max(F.min, 5)).sort((a, b) => b.pts / b.pj - a.pts / a.pj)[0];
      recs = `<h3>Rècords</h3><div class="bq-recs">
        ${card('pts', 'Màxim de punts')}
        ${card('min', 'Màxim de minuts', "'")}
        ${card('t3', 'Màxim de triples')}
        ${card('tlM', 'Màxim de tirs lliures anotats')}
        ${card('val', 'Màxima valoració')}
        ${pmCard('Millor +/-', (a, b) => a > b)}
        ${pmCard('Pitjor +/-', (a, b) => a < b)}
        ${bestSeason ? `<div class="bq-rec"><div class="l">Millor temporada</div><div class="v">${fmt1(bestSeason.pts / bestSeason.pj)}</div>
          <div class="d">pts/partit · ${seasonLabel(bestSeason.season)}<br>${esc(bestSeason.teamName)}</div></div>` : ''}
        <div class="bq-rec"><div class="l">Partits de 10+ punts</div><div class="v">${count((g) => g.pts >= 10)}</div>
          <div class="d">20+ punts: ${count((g) => g.pts >= 20)} · 30+: ${count((g) => g.pts >= 30)}</div></div>
        <div class="bq-rec"><div class="l">Eliminada per faltes</div><div class="v">${count((g) => g.f >= 5)}</div>
          <div class="d">partits amb 5 faltes</div></div>
      </div>
      <h3>Millors partits</h3><table>
        <thead><tr><th class="num">Pts</th><th>Rival</th><th>Equip</th><th>Data</th><th class="num">Min</th><th class="num">Triples</th><th class="num">Val</th><th class="num">+/-</th></tr></thead>
        <tbody>${[...games].sort((a, b) => b.pts - a.pts || b.val - a.val).slice(0, 8).map((g) => `<tr>
          <td class="num"><b>${g.pts}</b></td><td>${esc(g.opp)}</td><td>${esc(g.r.teamName)}</td>
          <td style="white-space:nowrap">${fmtDate(g.date)}</td><td class="num">${g.min || '–'}</td><td class="num">${g.t3}</td><td class="num">${g.val ?? '–'}</td><td class="num">${g.pm == null ? '–' : sign(g.pm)}</td>
        </tr>`).join('')}</tbody></table>`;
    }

    const shots = detReady ? renderShotChart(R, F) : '';
    $('bqx-body').innerHTML = R.length
      ? kpis + bars + table + recs + shots +
        '<div class="bq-sub" style="margin-top:12px">' + (F.part ? 'Només inclou el que ha trobat la cerca amb els filtres posats. ' : '') + 'Dades des de 2019-20.</div>'
      : `<div class="bq-sub" style="margin-top:14px">Cap temporada amb ${F.min} partits o més.</div>`;
  }

  // =====================================================================
  //  CLUB (equips per edat, millors temporades, carrera i rècords de partit)
  //  Una sola cerca omple totes les pestanyes; canviar de pestanya o d'opció
  //  no torna a cercar. Els rècords de partit es carreguen en obrir la pestanya.
  // =====================================================================

  // Grup d'edat d'una categoria
  const AGE_ORDER = ['senior', 'sots', 'junior', 'cadet', 'infantil', 'preinfantil'];
  const ageOf = (n) => ['preinfantil', 'infantil', 'cadet', 'junior', 'sots', 'senior'].find((k) => AGES[k].test(n)) || 'altres';

  // Nivell aproximat d'una categoria a partir del nom (com més alt, millor). És heurístic.
  const LEVELS = [
    [/copa catalunya|lliga catalana/, 100], [/primera catalana|primera categoria/, 95],
    [/segona catalana|segona categoria/, 90], [/tercera catalana|tercera categoria/, 85],
    [/ 1a territorial|primera territorial/, 80], [/ 2a territorial|segona territorial/, 75],
    [/ 3a territorial|tercera territorial/, 70], [/ 4a territorial|quarta/, 65],
    [/ elit /, 62], [/preferent/, 60], [/interterritorial/, 55],
    [/nivell a/, 50], [/nivell b/, 40], [/nivell c/, 30], [/promocio/, 20],
  ];
  function levelOf(n) {
    let lv = 25;
    for (const [re, v] of LEVELS) if (re.test(n)) { lv = v; break; }
    if (/(^| )c ?c /.test(n)) lv += 3;          // Campionat de Catalunya > territorial
    if (/ 1r any /.test(n)) lv -= 1;
    return lv;
  }

  const clubCss = document.createElement('style');
  clubCss.textContent = `
    #bq-tools .bq-tabs{display:flex;gap:20px;flex-wrap:wrap;margin-top:12px;border-bottom:1px solid var(--l)}
    #bq-tools .bq-tab{padding:7px 0;margin-bottom:-1px;border:0;border-bottom:2px solid transparent;background:none;color:var(--g);font-size:14px}
    #bq-tools .bq-tab.on{color:var(--n);font-weight:700;border-color:var(--n)}
    #bq-tools .bq-opts{margin-top:10px;font-size:12px;color:#555}
    #bq-tools .bq-cards{display:grid;grid-template-columns:repeat(auto-fill,minmax(330px,1fr));gap:12px;margin-top:10px}
    #bq-tools .bq-card{background:#fff;border:1px solid var(--l);border-radius:12px;padding:10px 14px}
    #bq-tools .bq-card h4{margin:2px 0 6px;font-size:14px;color:#1f4c78}
    #bq-tools .bq-card table{margin-top:0;font-size:12px}
    #bq-tools .bq-card td{padding:3px 4px}`;
  document.head.appendChild(clubCss);

  // Estat de la vista: pestanya activa i opcions de cada pestanya
  const view = { tab: 'teams', sort: 'ppg', min: 5, top: 50, csort: 'ppg', cmin: 10, mins: 1 };
  const excludedClubs = new Set();
  let clubData = null;

  $('bqc-tabs').addEventListener('click', (e) => {
    const b = e.target.closest('[data-tab]');
    if (!b) return;
    view.tab = b.dataset.tab;
    renderOpts(); renderClub();
    if (view.tab === 'records') loadRecords();
  });
  $('bqc-clubs').addEventListener('click', (e) => {
    const el = e.target.closest('[data-club]');
    if (!el) return;
    const c = el.dataset.club;
    excludedClubs.has(c) ? excludedClubs.delete(c) : excludedClubs.add(c);
    renderClub();
  });
  // Opcions de la pestanya: es desen a "view" i només es repinta el resultat
  $('bqc-opts').addEventListener('change', (e) => {
    const k = e.target.dataset.k;
    if (!k) return;
    view[k] = e.target.tagName === 'SELECT' && isNaN(+e.target.value) ? e.target.value : Math.max(1, +e.target.value || 1);
    renderClub();
  });

  const optSel = (k, opts) => `<select data-k="${k}" class="bq-sel">${opts.map(([v, l]) =>
    `<option value="${v}"${String(view[k]) === String(v) ? ' selected' : ''}>${l}</option>`).join('')}</select>`;
  const optNum = (k, label) => `<label class="bq-min">${label}
    <input data-k="${k}" type="number" min="1" value="${view[k]}" class="bq-in"></label>`;

  function renderOpts() {
    document.querySelectorAll('#bqc-tabs .bq-tab').forEach((b) => b.classList.toggle('on', b.dataset.tab === view.tab));
    const sorts = [['ppg', 'Ordena per pts/partit'], ['pts', 'Ordena per punts totals'], ['pj', 'Ordena per partits']];
    const o = $('bqc-opts');
    if (view.tab === 'season') {
      o.innerHTML = `<div class="bq-row">${optSel('sort', sorts)}${optNum('min', 'Mín. partits')}
        ${optSel('top', [[25, 'Top 25'], [50, 'Top 50'], [100, 'Top 100'], [500, 'Top 500']])}</div>`;
    } else if (view.tab === 'career') {
      o.innerHTML = `<div class="bq-row">${optSel('csort', [...sorts, ['seasons', 'Ordena per temporades al club']])}
        ${optNum('cmin', 'Mín. partits')}${optNum('mins', 'Mín. temporades')}
        ${optSel('top', [[25, 'Top 25'], [50, 'Top 50'], [100, 'Top 100'], [500, 'Top 500']])}</div>`;
    } else o.innerHTML = '';
  }

  function newClubData() {
    return {
      bySeason: new Map(),   // season|uuid|teamId -> fila
      career: new Map(),     // nomNormalitzat|club -> fila
      teams: new Map(),      // season|teamId -> equip
      clubs: new Map(),      // club normalitzat -> { label, n }
      groups: new Map(),     // groupId -> { g, teams: Set(nom equip normalitzat) }
      rec: null,             // rècords (es carreguen a part)
    };
  }

  function addToClubData(D, g, d, { tokens, key }) {
    const catN = ' ' + norm(g.cat) + ' ';
    const age = ageOf(catN);
    const level = levelOf(catN);
    for (const [name, uuid, teamId, pj, pts] of d.p) {
      const [teamName, club0] = d.teams[teamId] || ['', ''];
      const club = club0 || TEAM_CLUB.get(norm(teamName)) || '';
      // El mateix club pot sortir escrit diferent segons la temporada ("UNIÓ"/"UNIO")
      const clubKey = norm(club || teamName);
      if (key ? clubKey !== key : !matches(normC(teamName + ' ' + club), tokens)) continue;
      const c = D.clubs.get(clubKey) || { label: club || teamName, n: 0 };
      c.n++; D.clubs.set(clubKey, c);

      const gr = D.groups.get(g.id) || { g, teams: new Map() };
      gr.teams.set(norm(teamName), { teamId, teamName, club: clubKey });
      D.groups.set(g.id, gr);

      const tk = `${g.season}|${teamId}`;
      const t = D.teams.get(tk) || { season: g.season, teamId, teamName, club: clubKey, sex: g.sex, age, cats: new Map(), groups: new Map() };
      t.cats.set(g.cat, level); t.groups.set(g.id, g); D.teams.set(tk, t);

      if (!pj) continue;
      const add = (map, key) => {
        let r = map.get(key);
        if (!r) {
          r = { name, club: clubKey, season: g.season, gid: g.id, teamId, teamName, pj: 0, pts: 0,
            cats: new Set(), teams: new Set(), seasons: new Set(), counted: new Set(), last: { season: g.season, teamId, uuid } };
          map.set(key, r);
        }
        // Totals de temporada (API nova): cada temporada+equip només es compta una vegada
        const ck = `${g.season}|${teamId}`;
        if (!isSeasonTotal(teamId) || !r.counted.has(ck)) { r.pj += pj; r.pts += pts || 0; r.counted.add(ck); }
        r.cats.add(g.cat); r.teams.add(teamName); r.seasons.add(g.season);
        if (g.season > r.last.season) r.last = { season: g.season, teamId, uuid };
      };
      add(D.bySeason, `${g.season}|${uuid}|${teamId}`);
      add(D.career, `${norm(name)}|${clubKey}`);
    }
  }

  function renderClub() {
    const D = clubData;
    if (!D) return;
    const out = $('bqc-out');

    const cl = [...D.clubs.entries()].sort((a, b) => b[1].n - a[1].n);
    $('bqc-name').textContent = D.o.key ? D.o.label : cl.length === 1 ? cl[0][1].label : `«${D.o.label}»`;
    $('bqc-clubs').innerHTML = cl.length > 1 ? 'Descarta clubs: ' + cl.map(([c, info]) => `<span data-club="${esc(c)}"${excludedClubs.has(c) ? ' class="off"' : ''}>${esc(info.label)}</span>`).join(' · ') : '';
    $('bqc-tabs').hidden = $('bqc-opts').hidden = !cl.length;
    if (!cl.length) { out.innerHTML = ''; return; }

    if (view.tab === 'teams') { out.innerHTML = renderTeamsGrid(D); return; }
    if (view.tab === 'records') { out.innerHTML = renderRecords(D); return; }

    const career = view.tab === 'career';
    const min = career ? view.cmin : view.min;
    const minS = career ? view.mins : 1;
    const sortBy = career ? view.csort : view.sort;
    const val = (r) => (sortBy === 'pts' ? r.pts : sortBy === 'pj' ? r.pj : sortBy === 'seasons' ? r.seasons.size : r.pts / r.pj);
    const list = [...(career ? D.career : D.bySeason).values()]
      .filter((r) => r.pj >= min && r.seasons.size >= minS && !excludedClubs.has(r.club))
      .sort((a, b) => val(b) - val(a) || b.pts / b.pj - a.pts / a.pj)
      .slice(0, +view.top);

    if (!list.length) { out.innerHTML = '<div class="bq-help" style="margin-top:10px">Cap jugador/a compleix els mínims.</div>'; return; }
    out.innerHTML = `<table>
      <thead><tr><th class="num">#</th><th>Jugador/a</th><th>Equip</th><th>${career ? 'Temporades' : 'Temporada'}</th><th>Categoria</th>
        <th class="num">PJ</th><th class="num">Punts</th><th class="num">Pts/partit</th></tr></thead>
      <tbody>${list.map((r, i) => {
        const last = r.last;
        const seasons = career
          ? (r.seasons.size > 1 ? `${seasonLabel(Math.min(...r.seasons))} → ${seasonLabel(Math.max(...r.seasons))} <b>(${r.seasons.size})</b>` : seasonLabel(last.season))
          : seasonLabel(r.season);
        const teams = career ? [...r.teams].map(esc).join('<br>') : link(teamUrl(r.season, r.teamId, r.teamName), r.teamName, true);
        return `<tr>
          <td class="num">${i + 1}</td>
          <td>${nameCell(last.season, last.uuid, r.name, last.teamId)}</td>
          <td>${teams}</td>
          <td style="white-space:nowrap">${seasons}</td>
          <td>${[...r.cats].map(esc).join('<br>')}</td>
          <td class="num">${r.pj}</td>
          <td class="num">${r.pts}</td>
          <td class="num"><b>${fmt1(r.pts / r.pj)}</b></td>
        </tr>`;
      }).join('')}</tbody></table>`;
  }

  // Graella: files = sexe i edat, columnes = temporada. Cada categoria porta al seu grup.
  // El primer equip de cada casella és el de més nivell (es dedueix del nom de la categoria: és aproximat).
  function renderTeamsGrid(D) {
    const teams = [...D.teams.values()].filter((t) => !excludedClubs.has(t.club));
    if (!teams.length) return D.scanning ? '' : '<div class="bq-help" style="margin-top:10px">Cap equip.</div>';
    const seasons = [...new Set(teams.map((t) => t.season))].sort((a, b) => b - a);
    const ageLabel = (a) => (AGES[a] ? AGES[a].label : 'Altres');
    const cell = (list) => {
      if (!list.length) return '<td style="color:#bbb">–</td>';
      return '<td>' + list.map((t) => { const [cat, lv] = [...t.cats.entries()].sort((a, b) => b[1] - a[1])[0]; return { ...t, cat, lv }; })
        .sort((a, b) => b.lv - a.lv || a.teamName.localeCompare(b.teamName)).map((t, i) => {
          const gs = [...t.groups.values()].sort((a, b) => (b.cat === t.cat) - (a.cat === t.cat));
          return `<div style="${i ? 'font-size:12px;margin-top:6px' : ''}">${link(teamUrl(t.season, t.teamId, t.teamName), t.teamName, !i)}` +
            `<br><span style="font-size:11px">${gs.map((g, n) => link(g.url, n && g.cat === gs[0].cat ? g.label : g.cat)).join(' · ')}</span></div>`;
        }).join('') + '</td>';
    };
    const block = (sex) => {
      const T = teams.filter((t) => t.sex === sex);
      return !T.length ? '' : `<tr><td colspan="${seasons.length + 1}" style="padding-top:16px"><h3>${sex === 'F' ? 'Femení' : sex === 'M' ? 'Masculí' : 'Altres'}</h3></td></tr>` +
        [...AGE_ORDER, 'altres'].filter((a) => T.some((t) => t.age === a)).map((a) => `<tr><td><b>${ageLabel(a)}</b></td>${seasons.map((s) => cell(T.filter((t) => t.age === a && t.season === s))).join('')}</tr>`).join('');
    };
    return `<table style="table-layout:fixed;min-width:${80 + 130 * seasons.length}px">
      <thead><tr><th style="width:80px"></th>${seasons.map((s) => `<th>${seasonLabel(s)}</th>`).join('')}</tr></thead>
      <tbody>${[...new Set(['F', 'M', ...teams.map((t) => t.sex)])].map(block).join('')}</tbody></table>`;
  }

  // ---------- Rècords de partit ----------
  // Partits de cada jugadora amb un equip (punts, triples i valoració per partit)
  // Partits d'una jugadora amb un equip.
  // [data, rival, punts, triples, valoració, minuts, TL anotats, TL intents, faltes, titular, tirs de 2]
  // A l'API nova no hi ha valoració ni titularitat: queden a null.
  const loadEvolutive = async (season, uuid, teamId) => {
    // Si ja hi ha els partits antics a la memòria cau (porten valoració i titularitat), es fan servir
    const old = season < CURRENT ? await peekCache(`ev2:${uuid}|${teamId}`) : null;
    if (old) return old;
    return loadEvolutiveAny(season, uuid, teamId);
  };
  // API nova, jugadora + equip: partits (amb +/- a la posició 11) i tirs [x, y, encert 1/0, valor 2/3]
  class NoData extends Error {}
  const teamUuid = (teamId) => TEAM_UUID.get(String(teamId)) || (isSeasonTotal(teamId) ? teamId : null);
  const loadPlayerTeam = (season, uuid, teamId) => {
    const tu = teamUuid(teamId);
    if (!tu) return Promise.resolve(null);
    const k = `pt2:${uuid}|${tu}`;
    return cached(k, season, async () => {   // v2: també el resultat del partit
      const j = await apiGet(`${MSSTATS}/players/${uuid}/teams/${tu}/stats`, { ui: true });
      if (!j) throw new NoData();
      return {
        ev: (j.games || []).filter((g) => g.played !== false).map((g) => {
          const a = g.accumulated || {};
          const c = g.computed || {};
          return [g.date || '', (g.opponent && g.opponent.name) || '', a.pts || 0, a.t3m || 0, null,
            Math.round((c.seconds || 0) / 60), a.ftm || 0, a.fta || 0, a.fc || 0, null, a.t2m || 0,
            c.onCourtPlusMinus == null ? null : c.onCourtPlusMinus,
            g.teamPoints == null ? null : g.teamPoints, g.opponentPoints == null ? null : g.opponentPoints];
        }),
        shots: (j.shots || []).filter((x) => Number.isFinite(x.x) && Number.isFinite(x.y) && !(x.x === 0 && x.y === 0))
          .map((x) => [x.x, x.y, x.made ? 1 : 0, x.type === 'T3' ? 3 : 2]),
      };
    }).catch((e) => {
      // Una negativa de la Fede pot ser passatgera: val per avui, però no es desa com si no hi hagués partits
      if (!(e instanceof NoData)) throw e;
      mem.set(k, { ev: [], shots: [] }); memT.set(k, Date.now());
      return mem.get(k);
    });
  };
  const loadEvolutiveAny = (season, uuid, teamId) => (TEAM_UUID.has(String(teamId))
    ? loadPlayerTeam(season, uuid, teamId).then((d) => (d ? d.ev : []))
    : loadEvolutiveOld(season, uuid, teamId));
  const loadEvolutiveOld = (season, uuid, teamId) =>
    cached(`ev2:${uuid}|${teamId}`, season, async () => {
      if (oldApiGone) throw new GoneError('gone');
      let j;
      try { j = await apiGet(`${MSSTATS}/player-stats/federated/${uuid}/team/${teamId}`); }
      catch (e) { if (e instanceof GoneError) oldApiGone = true; throw e; }
      const ev = (j && j[teamId] && j[teamId].evolutiveStats) || [];
      // [data, rival, punts, triples, valoració, minuts, TL anotats, TL intents, faltes, titular, tirs de 2]
      return ev.map((x) => [x.matchDay || '', x.opponentTeamName || '', x.totalScore || 0, x.sumShotsOfThreeSuccessful || 0, x.sumValoration || 0,
        x.timePlayed || 0, x.sumShotsOfOneSuccessful || 0, x.sumShotsOfOneAttempted || 0, x.sumFouls || 0, x.gamesStarter || 0, x.sumShotsOfTwoSuccessful || 0]);
    });

  // Resultats d'un grup, llegits de la seva pàgina de resultats (la de la web, amb captcha)
  function parseResults(html) {
    const doc = new DOMParser().parseFromString(html, 'text/html');
    const out = [];
    doc.querySelectorAll('.shadowRow').forEach((b) => {
      const rows = b.querySelectorAll('.col-md-10 > .row');
      if (rows.length < 2) return;
      const t = [...rows[0].querySelectorAll('.col-md-4')].map((x) => x.textContent.trim());
      const s = [...rows[1].querySelectorAll('.col-md-4')].map((x) => x.textContent.trim());
      const ls = parseInt(s[0], 10), vs = parseInt(s[2], 10);
      if (t.length < 3 || isNaN(ls) || isNaN(vs)) return;
      out.push([t[0], t[2], ls, vs, t[1]]);
    });
    return out;
  }
  const loadTeamGames = (season, teamUuid) =>
    ((libTeam(teamUuid) || {}).T || {}).g || cached(`tg:${teamUuid}`, season, async () => {
      const ts = await apiGet(`${MSSTATS}/teams/${teamUuid}/stats`);
      return ((ts && ts.games) || []).filter((g) => g.teamPoints != null && g.opponentPoints != null)
        .map((g) => [g.date || '', (g.opponent && g.opponent.name) || '', g.teamPoints, g.opponentPoints]);
    });
  const loadResults = (season, url, groupId) =>
    cached(`res:${groupId}`, season, async () => {
      const r = await fetch(url, { credentials: 'same-origin' });
      const html = await r.text();
      if (/recaptcha\/verifica-v2|Verificaci[oó] de seguretat/i.test(html) || r.status === 403 || r.status === 429) throw new CaptchaError(url);
      return parseResults(html);
    });

  // Rècords de partit. Primer els d'equip, que ja són a les dades locals; després els individuals: els partits
  // ja consultats i, a la Fede, els de qui pot entrar a un top 10. Al final, els resultats que només són a la web.
  const TOP = 10;
  async function loadRecords(all) {
    const D = clubData;
    if (!D || D.scanning) return;   // en acabar la cerca es carreguen sols
    const rec = D.rec || (D.rec = { ind: [], games: [], seen: new Set(), teams: new Set(), pages: new Set(), best: new Map() });
    if (rec.busy || (rec.done && !all)) return;
    return runTool(async (J) => {
      Object.assign(rec, { busy: true, done: false, err: 0, fatal: '', captcha: null, rest: 0 });
      let painted = 0;
      const paint = (force) => { if (job === J && clubData === D && view.tab === 'records' && (force || Date.now() - painted > 500)) { painted = Date.now(); renderClub(); } };
      const status = (h) => { if (job === J) setStatus(h); };
      const addGames = (g, team, list, teams) => {
        for (const [opp, us, them, date] of list) {
          if (teams.has(norm(opp)) || us + them < 20) continue;   // ni derbis del mateix club ni incompareixences (2-0, 20-0…)
          rec.games.push({ season: g.season, cat: g.cat, teamName: team.teamName, teamId: team.teamId, club: team.club, opp, us, them, date, url: g.url });
        }
      };
      try {
        // 1) Resultats de cada equip (un cop per equip, encara que surti a més d'una fase)
        const lack = new Map();
        for (const [gid, { g, teams }] of D.groups) for (const t of teams.values()) {
          if (J.stop) break;
          const tu = await ensureTeamUuid(g.season, g.id, t.teamId, t.teamName), id = `${g.season}|${tu || t.teamId}`;
          if (rec.teams.has(id)) continue;
          let list = [];
          if (tu) try { list = await loadTeamGames(g.season, tu); } catch (e) { if (e instanceof TokenError) throw e; rec.err++; continue; }
          if (list.length) { rec.teams.add(id); addGames(g, t, list.map(([date, opp, us, them]) => [opp, us, them, date]), teams); }
          else { if (!lack.has(gid)) lack.set(gid, []); lack.get(gid).push(t); }
        }
        paint(true);

        // 2) Partits de cada jugador/a, primer els que ja són desats
        const keyOf = (r) => `${r.season}|${r.last.uuid}|${r.teamId}`;
        const add = (r, ev) => {
          rec.seen.add(keyOf(r));
          if (!rec.best.has(r.club)) rec.best.set(r.club, { pts: [], t3: [] });
          const b = rec.best.get(r.club);
          for (const [date, opp, pts, t3, val] of ev) {
            rec.ind.push({ name: r.name, uuid: r.last.uuid, teamId: r.teamId, teamName: r.teamName, club: r.club, season: r.season, cat: [...r.cats][0], date, opp, pts, t3, val });
            b.pts.push(pts); b.t3.push(t3);
          }
          for (const k of ['pts', 't3']) b[k] = b[k].sort((x, y) => y - x).slice(0, TOP);
        };
        const rows = [...D.bySeason.values()].filter((r) => !rec.seen.has(keyOf(r))).sort((a, b) => b.pts / b.pj - a.pts / a.pj);
        const saved = async (r) => {
          for (const k of [r.season < CURRENT && `ev2:${r.last.uuid}|${r.teamId}`, TEAM_UUID.has(String(r.teamId)) && `pt2:${r.last.uuid}|${TEAM_UUID.get(String(r.teamId))}`]) {
            if (!k) continue;
            if (mem.has(k)) return true;
            const v = await idb.get(k).catch(() => null);
            if (v) { mem.set(k, v.d); memT.set(k, v.t); return true; }
          }
          return false;
        };
        const ask = [];
        await Promise.all(rows.map(async (r) => { if (await saved(r)) add(r, await loadEvolutive(r.season, r.last.uuid, r.teamId)); else ask.push(r); }));
        paint(true);
        // El millor partit que és raonable esperar segons la mitjana (comprovat amb 2.147 temporades reals: >99,5%).
        // Qui ni així entraria al top 10 no es demana, si no es vol.
        const could = (r) => {
          const b = rec.best.get(r.club) || { pts: [], t3: [] }, avg = r.pts / r.pj;
          return b.pts.length < TOP || b.t3.length < TOP || Math.min(r.pts, avg + 7.5 * Math.sqrt(avg + 1)) >= b.pts[TOP - 1] || Math.min(r.pts / 3, 2 + 0.6 * avg) >= Math.max(1, b.t3[TOP - 1]);
        };
        ask.sort((a, b) => b.pts / b.pj - a.pts / a.pj);
        let n = 0;
        const rest = [];
        await pool(ask, async (r) => {
          n++;
          if (!all && !could(r)) { rest.push(r); return false; }
          status(`Carregant els partits dels jugadors/es… ${num(n)} de ${num(ask.length)}`);
          try {
            await ensureTeamUuid(r.season, r.gid, r.teamId, r.teamName);
            add(r, await loadEvolutive(r.season, r.last.uuid, r.teamId));
          } catch (e) {
            if (e instanceof TokenError) { rec.fatal = e.message; J.stop = true; }
            else if (e instanceof GoneError) rec.seen.add(keyOf(r));   // la Fede ja no els té
            else rec.err++;
          }
          paint();
          return false;
        }, J, API_CONC);
        rec.rest = rest.length;
        rec.indDone = !J.stop;
        paint(true);

        // 3) Equips sense resultats a les estadístiques: pàgina de resultats del grup (a poc a poc, pel captcha)
        const pages = [...lack].filter(([gid]) => !rec.pages.has(gid));
        let k = 0;
        await pool(pages, async ([gid, list]) => {
          const { g, teams } = D.groups.get(gid), was = mem.has(`res:${gid}`);
          status(`Carregant resultats… ${++k} de ${pages.length}`);
          try {
            const res = await loadResults(g.season, g.url, g.id);
            rec.pages.add(gid);
            for (const t of list) {
              const me = norm(t.teamName);
              addGames(g, t, res.filter((x) => norm(x[0]) === me || norm(x[1]) === me).map(([loc, vis, ls, vs, date]) => (norm(loc) === me ? [vis, ls, vs, date] : [loc, vs, ls, date])), teams);
            }
          } catch (e) { if (e instanceof CaptchaError) { rec.captcha = e.message; J.stop = true; } else rec.err++; }
          return !was;
        }, J);
      } catch (e) { if (!(e instanceof TokenError)) throw e; rec.fatal = e.message; }
      finally { rec.busy = false; rec.done = !J.stop && !rec.fatal && !rec.err; rec.indDone = rec.indDone || rec.done; }
      paint(true);
      const again = '<a href="#" data-rec="1">';
      status(rec.captcha ? `La Fede demana verificació per llegir alguns resultats. <a href="${esc(rec.captcha)}" target="_blank">Obre aquest grup</a>, fes el captcha i ${again}continua</a>.`
        : rec.fatal ? `<span style="color:#b00">Aturat: ${esc(rec.fatal)}</span> ${again}Continua</a>`
          : J.stop ? `Aturat. ${again}Continua</a>`
            : rec.err ? `La Fede no ha respost a ${count(rec.err, 'consulta', 'consultes')}. ${again}Reintenta</a>`
              : rec.rest ? `Sense mirar: ${count(rec.rest, 'temporada', 'temporades')} de jugadors/es que per mitjana no hi entrarien. <a href="#" data-rec="all">Mira-les també</a>` : '');
    });
  }
  $('bqs-status').addEventListener('click', (e) => { const a = e.target.closest('[data-rec]'); if (a) { e.preventDefault(); loadRecords(a.dataset.rec === 'all'); } });

  const dayOf = (d) => (/^\d\d-\d\d-\d{4}/.test(d || '') ? d.slice(0, 10).replace(/-/g, '/') : fmtDate(d));   // la pàgina de resultats les dona al revés
  function renderRecords(D) {
    const rec = D.rec || { ind: [], games: [] };
    const ind = rec.ind.filter((x) => !excludedClubs.has(x.club));
    const games = rec.games.filter((x) => !excludedClubs.has(x.club));
    const top = (arr, key, dir = -1) => [...arr].sort((a, b) => dir * (a[key] - b[key]) || (b.season - a.season)).slice(0, TOP);
    // Mentre no s'ha acabat de carregar, no es diu mai que no hi ha dades
    const card = (title, rows, render, ready, none = 'Sense dades.') => `<div class="bq-card"><h4>${title}${ready || !rows.length ? '' : ` <small class="bq-help">${rec.busy ? 'carregant…' : 'incomplet'}</small>`}</h4>${rows.length
      ? `<table><tbody>${rows.map((x, i) => `<tr><td class="num" style="width:22px;color:#888">${i + 1}</td>${render(x)}</tr>`).join('')}</tbody></table>`
      : `<div class="bq-help">${ready ? none : rec.busy || !D.rec ? 'Carregant…' : 'No s\'ha acabat de carregar.'}</div>`}</div>`;
    const indRow = (k) => (x) => `<td class="num" style="width:44px"><b>${x[k]}</b></td>
      <td>${nameCell(x.season, x.uuid, x.name, x.teamId)}<br>
      <span style="color:#777">${esc(x.teamName)} vs ${esc(x.opp)} · ${dayOf(x.date)}</span></td>`;
    const gameRow = (val) => (x) => `<td class="num" style="width:44px"><b>${val(x)}</b></td>
      <td><b>${esc(x.teamName)}</b> ${x.us}–${x.them} ${esc(x.opp)}<br>
      <span style="color:#777">${seasonLabel(x.season)} · ${link(x.url, x.cat)}${x.date ? ' · ' + dayOf(x.date) : ''}</span></td>`;
    const wins = games.filter((x) => x.us > x.them).map((x) => ({ ...x, m: x.us - x.them }));
    const losses = games.filter((x) => x.us < x.them).map((x) => ({ ...x, m: x.them - x.us }));
    const tot = games.map((x) => ({ ...x, t: x.us + x.them }));
    const I = !!rec.indDone, G = !!rec.done || (I && !rec.busy);
    return `<div class="bq-cards">
        ${card('Més punts en un partit', top(ind, 'pts'), indRow('pts'), I)}
        ${card('Més triples en un partit', top(ind.filter((x) => x.t3 > 0), 't3'), indRow('t3'), I)}
        ${card('Més valoració en un partit', top(ind.filter((x) => x.val != null), 'val'), indRow('val'), I, 'La Fede ja no dona la valoració.')}
        ${card('Més punts d\'equip en un partit', top(games, 'us'), gameRow((x) => x.us), G)}
        ${card('Menys punts d\'equip en un partit', top(games, 'us', 1), gameRow((x) => x.us), G)}
        ${card('Victòries més àmplies', top(wins, 'm'), gameRow((x) => '+' + x.m), G)}
        ${card('Derrotes més àmplies', top(losses, 'm'), gameRow((x) => '−' + x.m), G)}
        ${card('Partits amb més punts (els dos equips)', top(tot, 't'), gameRow((x) => x.t), G)}
      </div>`;
  }

  // o.key: un club concret; si no, tots els que tenen les paraules cercades (se'n poden descartar)
  async function searchClub(f, o) {
    const J = f.J, D = clubData = newClubData();
    D.scanning = true; D.o = o;
    excludedClubs.clear();
    $('bqs-c').hidden = false;
    $('bqc-back').hidden = !o.back;
    $('bqc-out').innerHTML = '';
    renderOpts();
    const paint = () => { if (job === J) renderClub(); };
    let lastPaint = Date.now();
    const found = () => `${count(D.career.size, 'jugador/a', 'jugadors/es')} · ${count(D.teams.size, 'equip', 'equips')}`;
    const st = await scanGroups(f, (g, d) => {
      addToClubData(D, g, d, o);
      if (Date.now() - lastPaint > 1000) { lastPaint = Date.now(); paint(); }
    }, (s, extra) => f.sayTo(f.remote ? progressText(s, extra, found()) : 'Cercant…'));
    D.scanning = false;
    paint();
    f.sayTo(doneText(st, found()));
    if (job !== J) return;
    if (f.remote) {
      // Enllaços a les pàgines noves per a les files de la memòria cau antiga
      const seen = new Set();
      const pend = [...D.bySeason.values()].filter((r) => { const k = r.gid + '|' + r.teamId; return !TEAM_UUID.has(String(r.teamId)) && !seen.has(k) && seen.add(k); });
      await pool(pend, async (r) => { await ensureTeamUuid(r.season, r.gid, r.teamId, r.teamName); return false; }, J, API_CONC);
      paint();
    }
    if (job === J && view.tab === 'records') setTimeout(() => { if (job === J) loadRecords(); });
  }

  // ---------- Còpia de seguritat de la memòria cau (exportar / importar / esborrar) ----------
  // Les temporades passades ja no es poden tornar a baixar: la memòria cau és l'única còpia.
  try { if (navigator.storage && navigator.storage.persist) navigator.storage.persist(); } catch (e) { /* res */ }

  async function idbAll() {
    const out = {};
    await new Promise((res, rej) => {
      const r = indexedDB.open('fcbq-cercador', 1);
      r.onupgradeneeded = () => r.result.createObjectStore('kv');
      r.onerror = () => rej(r.error);
      r.onsuccess = () => {
        const c = r.result.transaction('kv').objectStore('kv').openCursor();
        c.onsuccess = (e) => { const cur = e.target.result; if (!cur) return res(); if (!/^l(ib|j):/.test(cur.key)) out[cur.key] = cur.value; cur.continue(); };
        c.onerror = () => rej(c.error);
      };
    });
    return out;
  }

  const foot = document.createElement('div');
  foot.style.cssText = 'font-size:12px;margin-top:12px;color:#888';
  foot.innerHTML = `
    <a href="#" data-act="export" style="color:#1f4c78">Exporta la memòria cau</a> ·
    <a href="#" data-act="import" style="color:#1f4c78">Importa una còpia</a> ·
    <a href="#" data-act="clear" style="color:#888">Esborra la memòria cau</a>
    <input type="file" accept=".json,application/json" style="display:none">
    <div class="bq-cache-msg" style="margin-top:4px"></div>`;
  const fileIn = foot.querySelector('input[type=file]');
  const say = (h) => { foot.querySelector('.bq-cache-msg').innerHTML = h; };
  const countByType = (data) => {
    const c = {};
    Object.keys(data).forEach((k) => { const p = String(k).split(':')[0]; c[p] = (c[p] || 0) + 1; });
    return Object.entries(c).map(([k, v]) => `${k}: ${v}`).join(' · ');
  };

  foot.addEventListener('click', async (e) => {
    const a = e.target.closest('[data-act]');
    if (!a) return;
    e.preventDefault();
    const act = a.dataset.act;
    if (act === 'export') {
      say('Preparant la còpia…');
      try {
        const data = await idbAll();
        const json = JSON.stringify({ app: 'fcbq-cercador', exported: new Date().toISOString(), data });
        const link = document.createElement('a');
        link.href = URL.createObjectURL(new Blob([json], { type: 'application/json' }));
        link.download = 'fcbq-cache-' + new Date().toISOString().slice(0, 10) + '.json';
        document.body.appendChild(link); link.click(); link.remove();
        say(`Còpia descarregada (${(json.length / 1e6).toFixed(1)} MB · ${countByType(data)}).`);
      } catch (err) { say('No s\'ha pogut exportar: ' + esc(err.message)); }
    } else if (act === 'import') {
      fileIn.value = '';
      fileIn.click();
    } else if (act === 'clear') {
      // Avís clar: el que no sigui de la temporada actual no es pot tornar a baixar
      if (!confirmClear) {
        confirmClear = true;
        say('<b style="color:#c33">Atenció:</b> les temporades passades ja no es poden tornar a baixar de la federació. ' +
          'Exporta abans una còpia. Torna a clicar "Esborra" per confirmar.');
        setTimeout(() => { confirmClear = false; }, 8000);
        return;
      }
      confirmClear = false;
      mem.clear();
      try { await idb.clear(); } catch (err) { /* res */ }
      say('Memòria cau esborrada.');
    }
  });
  let confirmClear = false;

  // Importa: només afegeix el que falta o el que és més nou; mai esborra res
  fileIn.addEventListener('change', async () => {
    const f = fileIn.files && fileIn.files[0];
    if (!f) return;
    say('Llegint la còpia…');
    try {
      const j = JSON.parse(await f.text());
      if (!j || j.app !== 'fcbq-cercador' || !j.data) throw new Error('aquest fitxer no és una còpia de l\'eina');
      const current = await idbAll();
      let added = 0, kept = 0;
      const entries = Object.entries(j.data);
      for (let i = 0; i < entries.length; i += 500) {
        const chunk = entries.slice(i, i + 500).filter(([k, v]) => {
          const cur = current[k];
          if (cur && cur.t >= (v && v.t)) { kept++; return false; }
          return true;
        });
        await Promise.all(chunk.map(([k, v]) => idb.set(k, v)));
        added += chunk.length;
        say(`Important… ${Math.min(i + 500, entries.length)}/${entries.length}`);
      }
      mem.clear();
      say(`Còpia importada: ${added} entrades noves o actualitzades, ${kept} ja hi eren. (${countByType(j.data)})`);
    } catch (err) { say('No s\'ha pogut importar: ' + esc(err.message)); }
  });
  libBox.lastChild.appendChild(foot);

  paintBar();
  LIB.ready.then(() => setTimeout(index, 300));   // a punt per quan es comenci a escriure
  }
  /* ================= Seguint: equips i lligues seguides ================= */
  // Abans era l'script "FCBQ · Seguint" (1.5): ara viu aquí. Pàgina del club, d'equip, de resultats i web basquet.
  function seguint() {

    const ESB_FALLBACK = 'https://esb.optimalwayconsulting.com/fcbq/1/RkkW1DfCZdra6ASNgqJkXUhw4l6oVJOh';
    const LIVE_URL = 'https://streaming.optimalwayconsulting.com/fcbq/streaming/results';
    const CLOCK_URL = 'https://streaming.optimalwayconsulting.com/fcbq/streaming/match-id/';
    const NAVY = '#014c78', TEAL = '#72efdd', RED = '#ff0021';
    const LEAGUE_BEFORE_MIN = 60, LEAGUE_GRACE_MIN = 30;
    const REFRESH_MS = 60000;

    // ---------- storage ----------
    // Claus amb prefix "sg:" (a l'script antic eren sense prefix; es passen amb seguintMigra)
    const gget = (k, d) => { try { const v = GM_getValue('sg:' + k, null); return v == null ? d : JSON.parse(v); } catch { return d; } };
    const gset = (k, v) => GM_setValue('sg:' + k, JSON.stringify(v));
    const teams = () => gget('teams', {});
    const leagues = () => gget('leagues', {});

    // ---------- http ----------
    const get = (url) => new Promise((res, rej) => {
      if (url.startsWith('/')) { fetch(url, { credentials: 'same-origin' }).then(r => r.ok ? r.text() : rej(r.status)).then(res, rej); return; }
      GM_xmlhttpRequest({ method: 'GET', url, timeout: 15000, onload: r => r.status < 400 ? res(r.responseText) : rej(r.status), onerror: rej, ontimeout: rej });
    });

    // ---------- pont per a la web basquet (user15151515.github.io/basquet) ----------
    // La web demana dades amb l'esdeveniment 'fcbq-req' i l'script les hi torna amb 'fcbq-res'
    // (només de l'ESB i del directe de la Federació). 'fcbq-pong' passa els equips seguits.
    if (location.hostname === 'user15151515.github.io') {
      const send = (type, data) => document.dispatchEvent(new CustomEvent(type, { detail: JSON.stringify(data) }));
      const hello = () => send('fcbq-pong', { teams: Object.values(teams()), esb: gget('esb', ESB_FALLBACK) });
      document.addEventListener('fcbq-ping', hello);
      document.addEventListener('fcbq-req', (e) => {
        let q; try { q = JSON.parse(e.detail); } catch { return; }
        const okUrl = typeof q.url === 'string' && /^https:\/\/(esb|streaming)\.optimalwayconsulting\.com\/fcbq\//.test(q.url);
        if (!okUrl) return send('fcbq-res', { id: q.id, ok: false });
        get(q.url).then(t => send('fcbq-res', { id: q.id, ok: true, t }), () => send('fcbq-res', { id: q.id, ok: false }));
      });
      hello();
      return;
    }

    const decodeESB = (t) => {
      t = t.trim();
      if (t.startsWith('{') || t.startsWith('[')) return JSON.parse(t);
      return JSON.parse(new TextDecoder().decode(Uint8Array.from(atob(t.replace(/^"|"$/g, '')), c => c.charCodeAt(0))));
    };
    const detectESB = () => {
      const hit = performance.getEntriesByType('resource').map(r => r.name)
        .find(n => /esb\.optimalwayconsulting\.com\/fcbq\/\d+\/[^/]+\/Match\//.test(n));
      return hit ? hit.split('/Match/')[0] : null;
    };
    async function esbGet(path) {
      const base = gget('esb', ESB_FALLBACK);
      try { return decodeESB(await get(base + path)); }
      catch (e) {
        for (let i = 0; i < 8; i++) {           // la clau pot haver canviat: agafa la que fa servir la web
          const d = detectESB();
          if (d && d !== base) { gset('esb', d); return decodeESB(await get(d + path)); }
          await new Promise(r => setTimeout(r, 400));
        }
        throw e;
      }
    }

    // ---------- utils ----------
    const el = (tag, attrs = {}, ...kids) => {
      const e = document.createElement(tag);
      for (const [k, v] of Object.entries(attrs)) {
        if (k.startsWith('on')) e.addEventListener(k.slice(2), v);
        else if (v != null && v !== false) e.setAttribute(k, v);
      }
      kids.flat().forEach(c => c != null && c !== false && e.append(c.nodeType ? c : String(c)));
      return e;
    };
    const parseESBDate = (s) => { const [d, t = '00:00'] = s.split(' '); const [y, m, dd] = d.split('-'); const [h, mi] = t.split(':'); return new Date(+y, m - 1, +dd, +h, +mi).getTime(); };
    const parseDMY = (s) => { const m = s.match(/(\d{2})-(\d{2})-(\d{4})(?:\s+(\d{1,2}):(\d{2}))?/); return m ? new Date(+m[3], m[2] - 1, +m[1], +(m[4] || 0), +(m[5] || 0)).getTime() : null; };
    const DIES = ['Dg', 'Dl', 'Dt', 'Dc', 'Dj', 'Dv', 'Ds'];
    const hm = (t) => new Date(t).toTimeString().slice(0, 5);
    const dayLbl = (t) => { const d = new Date(t); return `${DIES[d.getDay()]} ${d.getDate()}/${d.getMonth() + 1}`; };
    const fmtDate = (t) => {
      const a = new Date(); a.setHours(0, 0, 0, 0);
      const b = new Date(t); b.setHours(0, 0, 0, 0);
      const diff = Math.round((b - a) / 864e5);
      return diff === 0 ? 'Avui ' + hm(t) : diff === 1 ? 'Demà ' + hm(t) : `${dayLbl(t)} · ${hm(t)}`;
    };
    const monday = (t) => { const d = new Date(t); d.setHours(0, 0, 0, 0); d.setDate(d.getDate() - ((d.getDay() + 6) % 7)); return d.getTime(); };
    const titleCase = (s) => (s || '').toLowerCase().replace(/(^|[\s.\-(/])(\p{L})/gu, (m, a, b) => a + b.toUpperCase());

    // ---------- css ----------
    document.head.append(el('style', {}, `
    .fs-star{cursor:pointer;color:${NAVY};opacity:.35;font-size:15px;margin-left:6px;user-select:none;transition:opacity .15s}
    .fs-star:hover{opacity:.8}.fs-star.on{opacity:1;color:#f5b400}
    .fs-star.big{font-size:.6em;vertical-align:middle;margin-left:10px}
    #fs-panel{margin:10px 0 28px;font-family:Barlow,sans-serif}
    #fs-panel h3{color:${NAVY};font-weight:700;margin:0 0 10px}
    .fs-grid{display:grid;grid-template-columns:repeat(auto-fill,minmax(400px,1fr));gap:12px}
    .fs-card{border:1px solid #e3e8ec;border-radius:4px;overflow:hidden;background:#fff;transition:box-shadow .15s,transform .15s}
    .fs-card:hover{box-shadow:0 3px 12px rgba(1,76,120,.15);transform:translateY(-1px)}
    .fs-top{background:${NAVY};color:${TEAL};font-size:12.5px;font-weight:700;letter-spacing:.3px;padding:6px 12px;display:flex;justify-content:space-between;align-items:center;gap:8px;text-transform:uppercase;white-space:nowrap}
    .fs-lbl{overflow:hidden;text-overflow:ellipsis;cursor:default;outline:none}
    .fs-lbl[contenteditable=true]{background:rgba(255,255,255,.12);padding:0 4px;border-radius:2px;text-overflow:clip;cursor:text}
    .fs-nav{display:flex;align-items:center;gap:6px}
    .fs-nav b{cursor:pointer;opacity:.25;font-size:16px;line-height:1;padding:0 2px;transition:opacity .15s;user-select:none}
    .fs-top:hover .fs-nav b{opacity:.6}.fs-nav b:hover{opacity:1!important}
    .fs-nav i{font-style:normal}.fs-nav i.off{color:#fff;opacity:.6}
    .fs-body{display:grid;grid-template-columns:40px 1fr auto 1fr 40px;align-items:center;gap:10px;padding:14px 12px;color:#333;text-decoration:none!important}
    .fs-logo{width:40px;height:40px;border-radius:50%;object-fit:contain;background:#fff}
    .fs-logo.e{visibility:hidden}
    .fs-team{font-size:15px;font-weight:600;color:${NAVY};line-height:1.2;display:-webkit-box;-webkit-line-clamp:2;-webkit-box-orient:vertical;overflow:hidden}
    .fs-team.r{text-align:right}.fs-team.me{font-weight:800}
    .fs-mid{text-align:center;min-width:110px}
    .fs-score{font-size:32px;font-weight:700;color:#333;line-height:1;white-space:nowrap}
    .fs-score .w{color:${NAVY}}.fs-score .l{color:#9aa5ad}
    .fs-time{font-size:17px;font-weight:700;color:${NAVY};white-space:nowrap}
    .fs-sub{font-size:12.5px;color:#888;margin-top:4px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;max-width:150px}
    .fs-live{display:inline-flex;align-items:center;gap:6px;font-size:12.5px;font-weight:700;color:${RED};margin-top:4px}
    .fs-clk{color:#555;font-weight:700;margin-left:2px;padding-left:7px;border-left:1px solid #ddd;font-variant-numeric:tabular-nums}
    .fs-live i{width:9px;height:9px;border-radius:50%;background:${RED};animation:fsP 1.4s infinite}
    @keyframes fsP{0%{box-shadow:0 0 0 0 rgba(255,0,33,.6)}70%{box-shadow:0 0 0 7px rgba(255,0,33,0)}100%{box-shadow:0 0 0 0 rgba(255,0,33,0)}}
    .fs-lg{margin-top:20px}
    .fs-lg-h{font-size:13.5px;font-weight:700;color:${NAVY};text-transform:uppercase;margin:0 0 8px;display:flex;align-items:center}
    .fs-lg-h .fs-lbl[contenteditable=true]{background:#eef3f6}
    .fs-ld{height:3px;background:linear-gradient(90deg,transparent,${TEAL},transparent);background-size:200% 100%;animation:fsL 1s linear infinite;border-radius:2px}
    @keyframes fsL{0%{background-position:100% 0}100%{background-position:-100% 0}}
    section#react>div>div:first-child{cursor:pointer;position:relative}
    section#react>div>div:first-child::after{content:'▾';position:absolute;right:4px;top:50%;transform:translateY(-50%);color:${NAVY};opacity:.35;font-size:16px;transition:transform .2s}
    section#react.fs-col>div>div:first-child::after{transform:translateY(-50%) rotate(-90deg)}
    section#react.fs-col>div>div:not(:first-child){display:none!important}
    .fs-rs{color:${RED};font-weight:700;font-variant-numeric:tabular-nums}
    .fs-rclk{font-size:14px;font-weight:700;color:#555;margin-top:2px;font-variant-numeric:tabular-nums}`));

    // ---------- comuns ----------
    function star(isOn, onToggle, tip) {
      const s = el('span', { class: 'fs-star' + (isOn ? ' on' : ''), title: tip }, isOn ? '★' : '☆');
      s.addEventListener('click', (e) => {
        e.preventDefault(); e.stopPropagation();
        const on = onToggle();
        s.classList.toggle('on', on); s.textContent = on ? '★' : '☆';
      });
      return s;
    }
    const toggleIn = (key, id, obj) => { const all = gget(key, {}); if (all[id]) delete all[id]; else all[id] = obj; gset(key, all); return !!all[id]; };
    const setAlias = (key, id, alias) => { const all = gget(key, {}); if (!all[id]) return; if (alias) all[id].alias = alias; else delete all[id].alias; gset(key, all); };

    let editing = false;
    function editable(text, onSave) {
      const s = el('span', { class: 'fs-lbl', title: text }, text);
      s.addEventListener('dblclick', (e) => {
        e.preventDefault(); e.stopPropagation();
        editing = true;
        const before = s.textContent;
        s.contentEditable = 'true'; s.focus();
        document.getSelection().selectAllChildren(s);
        const done = (ok) => {
          s.contentEditable = 'false'; editing = false;
          s.removeEventListener('keydown', key); s.removeEventListener('blur', blur);
          if (ok) onSave(s.textContent.replace(/\s+/g, ' ').trim()); else s.textContent = before;
        };
        const key = (ev) => { if (ev.key === 'Enter') { ev.preventDefault(); done(true); } if (ev.key === 'Escape') done(false); };
        const blur = () => done(true);
        s.addEventListener('keydown', key); s.addEventListener('blur', blur);
      });
      return s;
    }

    const clubPage = document.getElementById('club-page');
    if (location.pathname.startsWith('/competicions/resultats/')) initResults();
    else if (clubPage) initClub(clubPage); else initTeam();

    // =====================================================================
    // PÀGINA DE RESULTATS / CALENDARI: marcador dels partits EN DIRECTE
    // =====================================================================
    function initResults() {
      const rows = [...document.querySelectorAll('.row.rowJornada')].map(r => {
        const a = r.querySelector('a[href*="/estadistica/directe/"]');
        const sc = r.querySelector('.rowJornada.fs-38');
        if (!a || !sc || sc.children.length !== 3) return null;
        const box = (c) => c.querySelector('div') || c;
        const clk = el('div', { class: 'fs-rclk' });
        a.append(clk);
        return { ad: a.getAttribute('href').match(/directe\/(\d+)/)[1], l: box(sc.children[0]), v: box(sc.children[2]), clk };
      }).filter(Boolean);
      if (!rows.length) return;

      let timer = null;
      async function tick() {
        timer = null;
        let live = {};
        try { live = JSON.parse(await get(LIVE_URL)) || {}; } catch { }
        await Promise.all(rows.map(async (r) => {
          const lv = live[r.ad];
          let c = null;
          try {
            const j = JSON.parse(await get(CLOCK_URL + r.ad));
            if (j && j.matchTime) c = { p: j.period || j.score?.period, m: j.matchTime.minute, s: j.matchTime.second };
          } catch { }
          if (lv && lv.scoreLocal != null) {
            r.l.textContent = lv.scoreLocal; r.v.textContent = lv.scoreVisitor;
            r.l.classList.add('fs-rs'); r.v.classList.add('fs-rs');
          }
          if (c && c.p) {
            const q = c.p <= 4 ? 'Q' + c.p : (c.p === 5 ? 'PR' : 'PR' + (c.p - 4));
            r.clk.textContent = `${q} ${c.m ?? 0}:${String(c.s ?? 0).padStart(2, '0')}`;
          }
        }));
        if (!document.hidden) timer = setTimeout(tick, 30000);
      }
      document.addEventListener('visibilitychange', () => { if (!document.hidden && !timer) tick(); });
      tick();
    }

    // =====================================================================
    // PÀGINA D'EQUIP
    // =====================================================================
    function initTeam() {
      const cal = document.querySelector('a[href*="/partits/calendari_equip_mensual/"]');
      const res = [...document.querySelectorAll('a[href*="/competicions/resultats/"]')].find(a => /Veure resultats/i.test(a.textContent));
      const h = document.querySelector('.row.notranslate h2') || document.querySelector('h1');
      if (!cal || !h) return;
      const [, club, teamId] = cal.getAttribute('href').match(/calendari_equip_mensual\/(\d+)\/(\d+)/) || [];
      if (!club) return;
      const [name, cat = ''] = h.textContent.replace(/\s+/g, ' ').trim().split('|').map(s => s.trim());
      const t = { id: teamId, name, cat: cat.toUpperCase(), club };
      const big = star(!!teams()[teamId], () => toggleIn('teams', teamId, t), 'Seguir equip');
      big.classList.add('big');
      h.append(big);

      if (res) {
        const g = res.getAttribute('href').match(/resultats\/(\d+)/)[1];
        const phaseEl = res.closest('div')?.previousElementSibling;
        const phase = phaseEl ? phaseEl.textContent.replace(/\s+/g, ' ').replace(/:\s*$/, '').replace(/\s*-\s*/g, ' ').trim() : '';
        const l = { g, name: [cat.toUpperCase(), phase].filter(Boolean).join(' · '), club, team: teamId };
        res.parentElement.append(star(!!leagues()[g], () => toggleIn('leagues', g, l), 'Seguir lliga'));
      }
    }

    // =====================================================================
    // PÀGINA DE CLUB
    // =====================================================================
    function initClub(root) {
      const club = (location.pathname.match(/\/club\/(\d+)/) || [])[1];
      if (!club) return;

      // --- plegar "Partits en directe" (natiu) ---
      const sec = document.getElementById('react');
      if (sec) {
        if (gget('liveCollapsed', false)) sec.classList.add('fs-col');
        sec.addEventListener('click', (e) => {
          const title = sec.firstElementChild?.firstElementChild;
          if (title && title.contains(e.target)) gset('liveCollapsed', sec.classList.toggle('fs-col'));
        });
      }

      // --- estrelles només als equips ja seguits ---
      const eqH = [...root.querySelectorAll('h3')].find(h => h.textContent.trim() === 'Equips');
      const followed = teams();
      if (eqH) eqH.parentElement.querySelectorAll('a[href*="/equip/"]').forEach(a => {
        const id = a.getAttribute('href').match(/equip\/(\d+)/)[1];
        if (!followed[id]) return;
        const t = followed[id];
        a.after(star(true, () => { const on = toggleIn('teams', id, t); refresh(); return on; }, 'Deixar de seguir'));
      });

      const panel = el('div', { id: 'fs-panel', class: 'col-md-12' });
      (document.getElementById('lineSpace') || root.children[1]).after(panel);

      const cacheKey = 'cache_' + club;
      let state = gget(cacheKey, null) || { teams: {}, leagues: {}, live: {} };
      const offs = {};          // desplaçament de setmana per equip (no es desa)
      let timer = null, busy = false;

      // ---------- dades ----------
      const slim = (m) => ({
        d: parseESBDate(m.matchDay), ad: m.adGameId, uuid: m.matchCallUuid, st: m.state,
        ln: m.nameLocalTeam, vn: m.nameVisitorTeam, li: m.idLocalTeam, vi: m.idVisitorTeam,
        ls: m.localScore, vs: m.visitorScore, ll: m.localClubLogo, vl: m.visitorClubLogo,
        g: m.idGroup, j: m.numMatchDay, f: m.nameField, cat: m.nameCategory
      });

      async function fetchLeague(g) {
        const parse = (h) => new DOMParser().parseFromString(h, 'text/html');
        const jk = 'jorn_' + g;
        let jorn = gget(jk, null);
        const near = (list) => list.filter(o => Math.abs(o.d - Date.now()) <= 4 * 864e5).map(o => o.n);
        let wanted, docs = [];
        if (jorn && Date.now() - jorn.ts < 7 * 864e5) {
          wanted = near(jorn.list);
          if (!wanted.length) return [];
          docs = await Promise.all(wanted.map(n => get(`/competicions/resultats/${g}/${n}`).then(h => [n, parse(h)])));
        } else {
          const first = parse(await get(`/competicions/resultats/${g}`));
          const sel = [...first.querySelectorAll('select')].find(s => [...s.options].some(o => /^Jornada \d+/.test(o.text)));
          const list = sel ? [...sel.options].filter(o => /^Jornada \d+/.test(o.text)).map(o => ({ n: o.value, d: parseDMY(o.text), sel: o.selected })) : [];
          gset(jk, { ts: Date.now(), list: list.map(({ n, d }) => ({ n, d })) });
          const cur = list.find(o => o.sel)?.n;
          wanted = near(list).filter(n => n !== cur);
          docs = [[cur, first], ...await Promise.all(wanted.map(n => get(`/competicions/resultats/${g}/${n}`).then(h => [n, parse(h)])))];
        }
        const rows = new Map();
        for (const [jn, doc] of docs) for (const r of doc.querySelectorAll('.row.rowJornada')) {
          const line = r.querySelector('.rowJornada.col-md-12');
          if (!line || line.children.length !== 3) continue;
          const [lc, mc, vc] = line.children;
          const idOf = (c) => (c.querySelector('a')?.getAttribute('href')?.match(/(\d+)$/) || [])[1];
          const imgs = r.querySelectorAll('img.circle-img, img');
          const liveA = r.querySelector('a[href*="/estadistica/directe/"]');
          const scores = [...r.querySelectorAll('.col-md-10 > .row')].slice(1).map(x => x.textContent.replace(/\s+/g, ' ').trim()).join(' ');
          const row = {
            j: jn, ln: lc.textContent.trim(), vn: vc.textContent.trim(), li: idOf(lc), vi: idOf(vc),
            ad: liveA ? liveA.getAttribute('href').match(/directe\/(\d+)/)[1] : null,
            live: !!liveA || /EN DIRECTE/i.test(mc.textContent),
            fin: /\d+\s+\d+/.test(scores), d: parseDMY(mc.textContent),
            ll: imgs[0]?.getAttribute('src') || null, vl: imgs[imgs.length - 1]?.getAttribute('src') || null
          };
          rows.set(row.ln + '|' + row.vn, row);
        }
        return [...rows.values()];
      }

      async function refresh() {
        if (busy) return; busy = true;
        const myTeams = Object.values(teams()).filter(t => t.club === club);
        const myLeagues = Object.values(leagues()).filter(l => l.club === club);
        try {
          if (!myTeams.length && !myLeagues.length) { panel.replaceChildren(); return; }
          if (!panel.childElementCount) panel.replaceChildren(el('div', { class: 'fs-ld' }));
          const [live, tData, lData] = await Promise.all([
            get(LIVE_URL).then(JSON.parse).catch(() => state.live || {}),
            Promise.all(myTeams.map(t => esbGet(`/Match/getByTeamAllSeason/${t.id}`)
              .then(j => (j.messageData || []).filter(m => m.matchDay).map(slim)).catch(() => state.teams[t.id] || []))),
            Promise.all(myLeagues.map(l => fetchLeague(l.g).catch(() => state.leagues[l.g] || [])))
          ]);
          state = { live, teams: {}, leagues: {}, clock: {} };
          myTeams.forEach((t, i) => state.teams[t.id] = tData[i]);
          myLeagues.forEach((l, i) => state.leagues[l.g] = lData[i]);
          // quart i temps dels partits en directe
          const liveIds = new Set([
            ...Object.values(state.teams).flat().filter(m => m.ad && live[m.ad] && m.st !== '1').map(m => m.ad),
            ...Object.values(state.leagues).flat().filter(m => m.live && m.ad).map(m => m.ad)]);
          await Promise.all([...liveIds].map(id => get(CLOCK_URL + id).then(JSON.parse).then(j => {
            if (j && j.matchTime) state.clock[id] = { p: j.period || j.score?.period, m: j.matchTime.minute, s: j.matchTime.second };
          }).catch(() => {})));
          gset(cacheKey, state);
        } finally { busy = false; }
        if (!editing) draw();
        clearTimeout(timer); timer = null;
        const anyLive = Object.keys(state.clock || {}).length > 0;
        if (needsRefresh()) timer = setTimeout(() => document.hidden ? (timer = null) : refresh(), anyLive ? 30000 : REFRESH_MS);
      }
      document.addEventListener('visibilitychange', () => { if (!document.hidden && !timer) refresh(); });

      function needsRefresh() {
        const now = Date.now();
        if (Object.values(state.leagues).some(rows => rows.length)) return true; // jornada de lliga en curs
        return Object.values(state.teams).flat().some(m => m.st !== '1' && m.d - now < 3 * 3600e3 && now - m.d < 4 * 3600e3);
      }

      // ---------- equips: setmanes ----------
      function teamWeek(list, id) {
        const weeks = [...new Set(list.map(m => monday(m.d)))].sort((a, b) => a - b);
        if (!weeks.length) return null;
        const thisW = monday(Date.now());
        let cur = weeks.findIndex(w => w >= thisW);
        if (cur < 0) cur = weeks.length - 1;
        const idx = Math.max(0, Math.min(weeks.length - 1, cur + (offs[id] || 0)));
        offs[id] = idx - cur;
        return { ms: list.filter(m => monday(m.d) === weeks[idx]).sort((a, b) => a.d - b.d), prev: idx > 0, next: idx < weeks.length - 1, moved: idx !== cur };
      }

      // ---------- pintar ----------
      const logo = (src) => src ? el('img', { class: 'fs-logo', src, loading: 'lazy', onerror: (e) => e.target.classList.add('e') }) : el('span', { class: 'fs-logo e' });
      function score(a, b, final) {
        a = a ?? '-'; b = b ?? '-';
        const c = (x, y) => final && x !== '-' ? (+x > +y ? 'w' : +x < +y ? 'l' : '') : '';
        return el('div', { class: 'fs-score' }, el('span', { class: c(a, b) }, a), ' – ', el('span', { class: c(b, a) }, b));
      }
      const clockTxt = (c) => {
        if (!c || !c.p) return null;
        const q = c.p <= 4 ? 'Q' + c.p : (c.p === 5 ? 'PR' : 'PR' + (c.p - 4));
        return `${q} ${c.m ?? 0}:${String(c.s ?? 0).padStart(2, '0')}`;
      };
      const liveMid = (lv, ad) => {
        const c = clockTxt(state.clock && state.clock[ad]);
        return [score(lv ? lv.scoreLocal : '-', lv ? lv.scoreVisitor : '-', false),
          el('div', { class: 'fs-live' }, el('i'), 'EN DIRECTE', c && el('span', { class: 'fs-clk' }, c))];
      };
      const body = (href, m, mid, meId) => el('a', { class: 'fs-body', href },
        logo(m.ll), el('div', { class: 'fs-team' + (meId && m.li === meId ? ' me' : ''), title: m.ln }, m.ln),
        el('div', { class: 'fs-mid' }, mid),
        el('div', { class: 'fs-team r' + (meId && m.vi === meId ? ' me' : ''), title: m.vn }, m.vn), logo(m.vl));

      function teamCard(m, t, wk) {
        const lv = m.ad && state.live[m.ad];
        const fin = m.st === '1' || (m.ls != null && m.vs != null && !lv);
        let href, mid;
        if (lv && !fin) { href = `/estadistica/directe/${m.ad}`; mid = liveMid(lv, m.ad); }
        else if (fin) {
          href = m.uuid ? `/estadistica/partit/${m.uuid}` : `/competicions/resultats/${m.g}/${m.j}`;
          mid = [score(m.ls, m.vs, true), el('div', { class: 'fs-sub' }, dayLbl(m.d))];
        } else {
          href = `/competicions/resultats/${m.g}/${m.j}`;
          mid = [el('div', { class: 'fs-time' }, fmtDate(m.d)), el('div', { class: 'fs-sub', title: m.f || '' }, titleCase(m.f))];
        }
        const go = (d) => (e) => { e.preventDefault(); offs[t.id] = (offs[t.id] || 0) + d; draw(); };
        return el('div', { class: 'fs-card' },
          el('div', { class: 'fs-top' },
            editable(t.alias || t.cat || m.cat || t.name, (v) => { setAlias('teams', t.id, v); draw(); }),
            el('span', { class: 'fs-nav' },
              wk.prev && el('b', { title: 'Anterior', onclick: go(-1) }, '‹'),
              el('i', { class: wk.moved ? 'off' : '' }, m.j ? 'J' + m.j : ''),
              wk.next && el('b', { title: 'Següent', onclick: go(1) }, '›'))),
          body(href, m, mid, t.id));
      }

      function leagueCard(m, g) {
        const lv = m.ad && state.live[m.ad];
        const href = m.ad ? `/estadistica/directe/${m.ad}` : `/competicions/resultats/${g}${m.j ? '/' + m.j : ''}`;
        const mid = m.live ? liveMid(lv, m.ad)
          : [el('div', { class: 'fs-time' }, m.d ? hm(m.d) : ''), el('div', { class: 'fs-sub' }, m.d ? `en ${Math.max(0, Math.round((m.d - Date.now()) / 60000))} min` : '')];
        return el('div', { class: 'fs-card' }, body(href, m, mid, null));
      }

      function draw() {
        const myTeams = Object.values(teams()).filter(t => t.club === club);
        const myLeagues = Object.values(leagues()).filter(l => l.club === club);
        if (!myTeams.length && !myLeagues.length) { panel.replaceChildren(); return; }
        const now = Date.now();
        const followedIds = new Set(myTeams.map(t => t.id));

        const cards = [];
        for (const t of myTeams) {
          const list = state.teams[t.id];
          if (!list) continue;
          const wk = teamWeek(list, t.id);
          if (wk) wk.ms.forEach(m => cards.push(teamCard(m, t, wk)));
        }

        const blocks = [];
        for (const l of myLeagues) {
          const ms = (state.leagues[l.g] || []).filter(m => {
            if (followedIds.has(m.li) || followedIds.has(m.vi)) return false;
            if (m.live) return true;
            if (m.fin || !m.d) return false;
            const mins = (m.d - now) / 60000;
            return mins <= LEAGUE_BEFORE_MIN && mins >= -LEAGUE_GRACE_MIN;
          }).sort((a, b) => (b.live - a.live) || (a.d - b.d));
          if (!ms.length) continue;
          blocks.push(el('div', { class: 'fs-lg' },
            el('div', { class: 'fs-lg-h' },
              editable(l.alias || l.name, (v) => { setAlias('leagues', l.g, v); draw(); }),
              star(true, () => { const on = toggleIn('leagues', l.g, l); draw(); return on; }, 'Deixar de seguir')),
            el('div', { class: 'fs-grid' }, ms.map(m => leagueCard(m, l.g)))));
        }

        if (!cards.length && !blocks.length) {
          if (!Object.keys(state.teams).length && busy) return; // primera càrrega en curs
          panel.replaceChildren(); return;
        }
        panel.replaceChildren(el('h3', {}, 'Seguint'), cards.length ? el('div', { class: 'fs-grid' }, cards) : null, ...blocks);
      }

      draw();      // instantani amb la darrera dada guardada
      refresh();   // i actualitza
    }
  }
  /* ================= Exportar per a IA (pàgina d'equip) ================= */
  // Botó discret "⇩ IA" al títol de l'equip: baixa un Markdown amb la lliga (classificació, calendari i
  // resultats, de l'ESB públic), el meu equip (plantilla, jugadora a jugadora i partit a partit) i cada rival
  // (plantilla i partits). Peticions a l'API d'estadístiques d'una en una, amb pausa, i memòria cau de 6 h.
  // A /estadistica/equip/UUID es desen les respostes que la pàgina mateixa carrega (p. ex. quintets): s'afegeixen.
  function iaCapture(url, j) {
    const m = location.pathname.match(/^\/estadistica\/equip\/([0-9a-f-]{36})/i);
    if (!m || !/msstats\.optimalwayconsulting\.com/.test(String(url))) return;
    try {
      const k = 'iaeq:' + m[1], cur = GM_getValue(k, null) || { at: 0, r: {} };
      const path = String(url).replace(/^https?:\/\/[^/]+/, '');
      if (/\/players\/[^/]+\/teams\//.test(path)) return;   // fitxes individuals: ja es demanen a l'exportació
      cur.r[path] = j; cur.at = Date.now();
      GM_setValue(k, cur);
    } catch (_) { /* res */ }
  }

  function exportIA() {
    const cal = document.querySelector('a[href*="/partits/calendari_equip_mensual/"]');
    const h = document.querySelector('.row.notranslate h2') || document.querySelector('h1');
    const resLinks = [...document.querySelectorAll('a[href*="/competicions/resultats/"]')].filter(a => /Veure resultats/i.test(a.textContent));
    if (!cal || !h || !resLinks.length || document.getElementById('ia-exp')) return;
    const teamId = (cal.getAttribute('href').match(/calendari_equip_mensual\/\d+\/(\d+)/) || [])[1];
    const groupId = resLinks.map(a => +(a.getAttribute('href').match(/resultats\/(\d+)/) || [])[1]).filter(Boolean).sort((a, b) => b - a)[0];
    if (!teamId || !groupId) return;
    const [teamTitle, catTitle = ''] = h.textContent.replace(/[★☆]/g, '').replace(/\s+/g, ' ').trim().split('|').map(s => s.trim());

    const btn = document.createElement('span');
    btn.id = 'ia-exp'; btn.textContent = '⇩ IA'; btn.title = 'Exportar lliga i equip per a IA (Markdown)';
    btn.style.cssText = 'cursor:pointer;color:#014c78;opacity:.35;font-size:.42em;font-weight:700;margin-left:10px;vertical-align:middle;user-select:none;transition:opacity .15s;letter-spacing:.5px';
    btn.addEventListener('mouseenter', () => { btn.style.opacity = '.85'; });
    btn.addEventListener('mouseleave', () => { if (!busy) btn.style.opacity = '.35'; });
    h.append(btn);

    let busy = false;
    const sleep = ms => new Promise(r => setTimeout(r, ms));
    const norm = s => String(s || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
    const MS = 'https://msstats.optimalwayconsulting.com/v1/fcbq';
    const ESB0 = 'https://esb.optimalwayconsulting.com/fcbq/1/RkkW1DfCZdra6ASNgqJkXUhw4l6oVJOh';
    const esbBase = () => { try { const v = JSON.parse(GM_getValue('sg:esb', 'null')); return typeof v === 'string' && v ? v : ESB0; } catch (_) { return ESB0; } };
    const TTL = 6 * 3600 * 1000;

    // Avís de progrés, verd i discret a baix a la dreta
    function say(text, ok = true, stay = true) {
      let el = document.getElementById('ia-pill');
      if (!el) {
        el = document.createElement('div'); el.id = 'ia-pill';
        el.style.cssText = 'position:fixed;right:14px;bottom:14px;z-index:2147483647;font:12px/1.35 system-ui,sans-serif;color:#fff;padding:7px 11px;border-radius:6px;opacity:.94;max-width:320px;transition:opacity .6s;box-shadow:0 2px 8px rgba(0,0,0,.2)';
        document.body.appendChild(el);
      }
      el.textContent = text; el.style.background = ok ? '#1d7a3a' : '#8a3b17'; el.style.opacity = '.94';
      clearTimeout(el.__t);
      if (!stay) el.__t = setTimeout(() => { el.style.opacity = '0'; }, ok ? 6000 : 12000);
    }

    async function fetchT(url, opts = {}, ms = 20000) {
      const ac = new AbortController(); const t = setTimeout(() => ac.abort(), ms);
      try { return await fetch(url, { ...opts, signal: ac.signal }); } finally { clearTimeout(t); }
    }
    async function esb(path) {
      for (let i = 0; i < 3; i++) {
        try {
          // GM_xmlhttpRequest: l'ESB no dona permís CORS a la web
          const r = await new Promise((res, rej) => GM_xmlhttpRequest({ method: 'GET', url: `${esbBase()}/${path}`, timeout: 20000, onload: res, onerror: rej, ontimeout: rej }));
          if (r.status === 200) {
            const t = String(r.responseText || '').trim();
            const j = t.startsWith('{') ? JSON.parse(t) : JSON.parse(new TextDecoder().decode(Uint8Array.from(atob(t.replace(/^"|"$/g, '')), c => c.charCodeAt(0))));
            if (j && j.result === 'OK') return j.messageData;
          }
        } catch (_) { /* torna-hi */ }
        await sleep(800 * (i + 1));
      }
      throw new Error("no s'han pogut llegir els resultats de la lliga");
    }

    // API d'estadístiques: d'una en una, 300 ms entre peticions, sense insistir
    let token = null, last = 0;
    async function jwt() {
      const d = document.querySelector('[data-jwt]');
      if (d && d.getAttribute('data-jwt')) return (token = d.getAttribute('data-jwt'));
      const r = await fetchT('/jwt.php', { credentials: 'same-origin', cache: 'no-store', headers: { Accept: 'application/json' } }, 15000);
      const j = r.status === 200 ? await r.json().catch(() => null) : null;
      if (!j || !j.token) throw new Error("no s'ha pogut obtenir l'accés a les estadístiques (recarrega la pàgina i torna-hi)");
      return (token = j.token);
    }
    async function ms(path, fresh) {
      const key = 'ia:' + path, c = GM_getValue(key, null);
      if (!fresh && c && Date.now() - c.at < TTL) return c.j;
      for (let i = 0; i < 3; i++) {
        if (!token) await jwt();
        const wait = 300 - (Date.now() - last); if (wait > 0) await sleep(wait);
        last = Date.now();
        let r;
        try { r = await fetchT(MS + path, { headers: { Authorization: 'Bearer ' + token } }); } catch (_) { await sleep(1500 * (i + 1)); continue; }
        if (r.status === 401) { token = null; continue; }
        if (r.status === 403 || r.status === 404 || r.status === 500) return null;   // sense estadística pública
        if (r.ok) { const j = await r.json(); try { GM_setValue(key, { at: Date.now(), j }); } catch (_) { /* massa gran */ } return j; }
        await sleep(2000 * (i + 1));
      }
      return null;
    }
    function prune() {
      for (const k of GM_listValues()) if (k.startsWith('ia:')) { const v = GM_getValue(k, null); if (!v || Date.now() - v.at > 2 * 864e5) GM_deleteValue(k); }
    }

    // ---------- format ----------
    const md = s => String(s == null ? '' : s).replace(/\|/g, '/').replace(/\s+/g, ' ').trim();
    // Taula Markdown; les columnes buides a totes les files no surten
    const table = (head, rows) => {
      if (!rows.length) return '_(sense dades)_';
      const keep = head.map((_, c) => rows.some(r => md(r[c]) !== ''));
      const f = r => r.filter((_, c) => keep[c]);
      return ['| ' + f(head).join(' | ') + ' |', '|' + f(head).map(() => '---').join('|') + '|', ...rows.map(r => '| ' + f(r).map(md).join(' | ') + ' |')].join('\n');
    };
    const n1 = x => (x == null || !isFinite(x)) ? '' : (Math.round(x * 10) / 10).toString();
    const pct = (a, b) => b ? Math.round(100 * a / b) + '%' : '';
    const num = v => (typeof v === 'number' && isFinite(v)) ? v : (typeof v === 'string' && v.trim() !== '' && isFinite(+v) ? +v : null);
    const LBL = { pts: 'PTS', t2m: 'T2C', t2a: 'T2I', t3m: 'T3C', t3a: 'T3I', ftm: 'TLC', fta: 'TLI', fc: 'FC', fr: 'FR', fp: 'FC', fouls: 'FC', reb: 'REB', ast: 'AST', stl: 'REC', blk: 'TAP', tov: 'PER', val: 'VAL', onCourtPlusMinus: '+/−' };
    const ORDER = ['pts', 't2m', 't2a', 't3m', 't3a', 'ftm', 'fta', 'fc', 'fr', 'reb', 'ast', 'stl', 'blk', 'tov', 'val'];
    const statKeys = (list, pick) => {
      const ks = new Set();
      list.forEach(x => { const o = pick(x) || {}; for (const [k, v] of Object.entries(o)) if (num(v) != null) ks.add(k); });
      return [...ks].sort((a, b) => (ORDER.indexOf(a) + 1 || 99) - (ORDER.indexOf(b) + 1 || 99) || a.localeCompare(b));
    };
    const dorsal = x => x.dorsal ?? x.number ?? x.shirtNumber ?? x.jersey ?? '';
    const mins = sec => sec == null ? '' : Math.round(sec / 60);
    const dmy = s => { const m = String(s || '').match(/(\d{4})-(\d{2})-(\d{2})(?:[ T](\d{2}):(\d{2}))?/); return m ? `${m[3]}/${m[2]}/${m[1]}${m[4] && m[4] + m[5] !== '0000' ? ' ' + m[4] + ':' + m[5] : ''}` : md(s); };

    function rosterTable(ts) {
      const R = (ts && ts.roster) || [];
      const accK = statKeys(R, x => x.totals && x.totals.accumulated);
      const cmpK = statKeys(R, x => x.totals && x.totals.computed).filter(k => k !== 'seconds');
      const head = ['Jugadora', 'Dorsal', 'PJ', 'MIN', 'MIN/PJ', 'PTS/PJ', ...accK.map(k => LBL[k] || k), 'T2%', 'T3%', 'TL%', ...cmpK.map(k => LBL[k] || k)];
      const rows = R.map(x => {
        const a = (x.totals && x.totals.accumulated) || {}, c = (x.totals && x.totals.computed) || {}, pj = x.gamesPlayed || 0;
        return [x.name, dorsal(x), pj, mins(c.seconds), pj ? n1(c.seconds / 60 / pj) : '', pj ? n1((a.pts || 0) / pj) : '',
          ...accK.map(k => a[k] ?? ''), pct(a.t2m, a.t2a), pct(a.t3m, a.t3a), pct(a.ftm, a.fta), ...cmpK.map(k => num(c[k]) == null ? '' : n1(num(c[k])))];
      }).sort((p, q) => (+q[5] || 0) - (+p[5] || 0));
      return table(head, rows);
    }
    function gamesTable(ts) {
      const G = ((ts && ts.games) || []).filter(g => g.teamPoints != null && g.opponentPoints != null);
      return table(['Data', 'Rival', 'Casa/Fora', 'Resultat', 'G/P', 'Dif'], G.map(g => [dmy(g.date), g.opponent && g.opponent.name, g.isLocal === true || g.home === true ? 'Casa' : g.isLocal === false || g.home === false ? 'Fora' : '',
        `${g.teamPoints}-${g.opponentPoints}`, g.teamPoints > g.opponentPoints ? 'G' : g.teamPoints < g.opponentPoints ? 'P' : 'E', g.teamPoints - g.opponentPoints]));
    }
    function teamTotals(ts) {
      const t = ts && (ts.totals || (ts.team && ts.team.totals));
      if (!t) return '';
      const out = [];
      for (const part of ['accumulated', 'computed', 'averages', 'average']) {
        const o = t[part]; if (!o || typeof o !== 'object') continue;
        const ks = Object.keys(o).filter(k => num(o[k]) != null);
        if (ks.length) out.push(`- ${part}: ` + ks.map(k => `${LBL[k] || k} ${n1(num(o[k]))}`).join(', '));
      }
      return out.join('\n');
    }
    function playerGames(pj) {
      const G = ((pj && pj.games) || []).filter(g => g.played !== false);
      const accK = statKeys(G, g => g.accumulated);
      const head = ['Data', 'Rival', 'Resultat', 'MIN', ...accK.map(k => LBL[k] || k), '+/−'];
      const rows = G.map(g => {
        const a = g.accumulated || {}, c = g.computed || {};
        return [dmy(g.date), g.opponent && g.opponent.name, g.teamPoints != null ? `${g.teamPoints}-${g.opponentPoints}` : '', mins(c.seconds), ...accK.map(k => a[k] ?? ''), c.onCourtPlusMinus ?? ''];
      });
      let s = table(head, rows);
      const S = ((pj && pj.shots) || []);
      if (S.length) {
        const by = v => S.filter(x => (x.type === 'T3') === (v === 3));
        const m = arr => arr.filter(x => x.made).length;
        s += `\n\nTirs amb posició: ${S.length} (T2 ${m(by(2))}/${by(2).length}, T3 ${m(by(3))}/${by(3).length}).`;
      }
      return s;
    }

    async function run() {
      busy = true; btn.style.opacity = '.85'; btn.textContent = '⇩ IA…';
      try {
        prune();
        say('Exportant: lliga…');
        // 1) Lliga (ESB públic): cada consulta porta 2 jornades
        const first = await esb(`FCBQWeb/resultats/${groupId}`);
        const G = first.group || {}, total = +first.totalRounds || Object.keys(first.rounds || {}).length;
        const rounds = {};
        const addR = d => { for (const [k, v] of Object.entries((d && d.rounds) || {})) if (v.matches && Object.keys(v.matches).length) rounds[k] = v; };
        addR(first);
        for (let r = 1; r <= total; r += 2) {
          if (rounds[r] && (r + 1 > total || rounds[r + 1])) continue;
          say(`Exportant: jornades ${r}/${total}…`);
          addR(await esb(`FCBQWeb/resultats/${groupId}/${r}`));
          await sleep(250);
        }
        for (let r = 1; r <= total; r++) if (!rounds[r] && first.rounds && first.rounds[r]) rounds[r] = first.rounds[r];
        const standing = (first.standing || []).slice().sort((a, b) => +a.position - +b.position);

        // 2) Equips del grup amb uuid
        let gs = null;
        if (G.groupUuid) { say('Exportant: equips del grup…'); gs = await ms(`/groups/${G.groupUuid}/stats`); }
        const gTeams = ((gs && gs.teams) || []).filter(t => t && t.uuid);
        const uuidOf = name => { const n = norm(name); const t = gTeams.find(x => norm(x.name) === n) || gTeams.find(x => norm(x.name).startsWith(n) || n.startsWith(norm(x.name))); return t && t.uuid; };
        const mine = standing.find(s => String(s.idTeam) === String(teamId));
        const myName = (mine && mine.teamName) || teamTitle;
        const myUuid = uuidOf(myName);
        const list = standing.length ? standing.map(s => ({ id: s.idTeam, name: s.teamName, uuid: uuidOf(s.teamName) })) : gTeams.map(t => ({ id: null, name: t.name, uuid: t.uuid }));
        for (const t of gTeams) if (!list.some(x => x.uuid === t.uuid)) list.push({ id: null, name: t.name, uuid: t.uuid });   // equips que no surten a la classificació

        // 3) Estadístiques de cada equip (1 petició per equip)
        const TS = {};
        let i = 0;
        for (const t of list) {
          i++; if (!t.uuid) continue;
          say(`Exportant: equips ${i}/${list.length}…`);
          TS[t.uuid] = await ms(`/teams/${t.uuid}/stats`, t.uuid === myUuid);
        }
        // 4) El meu equip: partit a partit de cada jugadora
        const PJ = {};
        const myTs = myUuid && TS[myUuid];
        const R = (myTs && myTs.roster) || [];
        i = 0;
        for (const p of R) {
          i++; if (!p.uuid) continue;
          say(`Exportant: jugadores ${i}/${R.length}…`);
          PJ[p.uuid] = await ms(`/players/${p.uuid}/teams/${myUuid}/stats`, true);
        }
        const extra = myUuid ? GM_getValue('iaeq:' + myUuid, null) : null;

        // ---------- Markdown ----------
        const now = new Date();
        const L = [];
        const season = G.season ? `${G.season}-${String(+G.season + 1).slice(2)}` : '';
        L.push(`# ${G.categoryName || catTitle} · ${G.competitionName || ''} · Grup ${md(G.nameGroup || G.numGroup || '')}`.replace(/ · $/, ''));
        L.push('');
        L.push(`Exportat el ${now.toLocaleString('ca-ES')} des de basquetcatala.cat (Federació Catalana de Bàsquet). Temporada ${season}. Jornada actual: ${first.lastRound || '?'} de ${total}.`);
        L.push('');
        L.push('Abreviatures: PJ partits jugats, MIN minuts, PTS punts, T2C/T2I tirs de 2 anotats/intentats, T3C/T3I triples anotats/intentats, TLC/TLI tirs lliures anotats/intentats, FC faltes comeses, FR faltes rebudes, +/− diferència de punts amb la jugadora a pista, G/P guanyat/perdut, PF/PC punts a favor/en contra. Les estadístiques individuals són les de la Federació (acta digital) i poden no tenir tots els partits.');
        L.push('');
        L.push(`## Classificació (després de la jornada ${standing[0] ? standing[0].jornada : '?'})`);
        L.push('');
        L.push(table(['Pos', 'Equip', 'PJ', 'G', 'P', 'NP', 'PF', 'PC', 'Dif', 'Punts', 'Últims partits (recent primer)'], standing.map(s => [s.position, s.teamName, s.matchPlayed, s.matchWin, s.matchLost, s.matchNotPresent, s.matchScoreFavour, s.matchScoreAgainst,
          (+s.matchScoreFavour) - (+s.matchScoreAgainst), s.standingScore, String(s.recentStreak || '').split(';').filter(Boolean).map(x => +x > 0 ? 'G' : +x < 0 ? 'P' : 'E').join(' ')])));
        L.push('');
        L.push('## Calendari i resultats');
        for (let r = 1; r <= total; r++) {
          const rd = rounds[r]; if (!rd) continue;
          const M = Object.values(rd.matches || {}).sort((a, b) => String(a.matchDay).localeCompare(String(b.matchDay)));
          L.push('');
          L.push(`### Jornada ${r}${rd.date ? ' · ' + dmy(rd.date) : ''}`);
          L.push('');
          if (!M.length) { L.push('_(sense partits publicats)_'); continue; }
          const playing = new Set(M.flatMap(m => [String(m.idLocalTeam), String(m.idVisitorTeam)]));
          L.push(table(['Data i hora', 'Local', 'Resultat', 'Visitant', 'Pista'], M.map(m => {
            const sc = m.localScore != null && m.visitorScore != null ? `${m.localScore}-${m.visitorScore}` : (m.state === '0' ? 'pendent' : '');
            return [dmy(m.matchDay), m.nameLocalTeam, sc + (m.typeResult && m.typeResult !== 'D' ? ` (${m.typeResult})` : ''), m.nameVisitorTeam, [m.nameField, m.nameTown].filter(Boolean).join(', ')];
          })));
          const rest = standing.filter(s => !playing.has(String(s.idTeam))).map(s => s.teamName);
          if (rest.length && rest.length < 3) { L.push(''); L.push(`Descansa: ${rest.join(', ')}`); }
        }
        if ((first.playoffs || []).length) { L.push(''); L.push('## Play-off'); L.push(''); L.push('```json'); L.push(JSON.stringify(first.playoffs)); L.push('```'); }

        const teamSection = (t, isMe) => {
          const ts = t.uuid && TS[t.uuid];
          const st = standing.find(s => String(s.idTeam) === String(t.id));
          L.push('');
          L.push(`${isMe ? '## Equip: ' : '### '}${t.name}${ts && ts.header && ts.header.club && ts.header.club.name ? ' (' + ts.header.club.name + ')' : ''}`);
          L.push('');
          if (st) L.push(`${st.position}a posició · ${st.matchWin}-${st.matchLost} · PF ${st.matchScoreFavour} · PC ${st.matchScoreAgainst} · ${st.standingScore} punts`);
          if (!ts) { L.push(''); L.push('_(sense estadístiques públiques)_'); return; }
          const tot = teamTotals(ts);
          if (tot) { L.push(''); L.push('Totals de l\'equip:'); L.push(tot); }
          L.push(''); L.push(isMe ? '### Plantilla i estadístiques individuals (temporada)' : '#### Plantilla'); L.push('');
          L.push(rosterTable(ts));
          L.push(''); L.push(isMe ? '### Partits' : '#### Partits'); L.push('');
          L.push(gamesTable(ts));
        };
        const me = list.find(t => t.uuid && t.uuid === myUuid) || { id: teamId, name: myName, uuid: myUuid };
        teamSection(me, true);
        if (R.length) {
          L.push(''); L.push('### Partit a partit de cada jugadora');
          for (const p of R) {
            L.push(''); L.push(`#### ${p.name}${dorsal(p) !== '' ? ' (#' + dorsal(p) + ')' : ''}`); L.push('');
            L.push(PJ[p.uuid] ? playerGames(PJ[p.uuid]) : '_(sense dades)_');
          }
        }
        L.push(''); L.push('## Altres equips del grup');
        for (const t of list) if (!(t.uuid && t.uuid === myUuid) && String(t.id) !== String(teamId)) teamSection(t, false);

        L.push(''); L.push(`## Annex: dades completes de ${myName} (JSON de la Federació)`);
        L.push(''); L.push('Inclou tot el que dona l\'API per a aquest equip, per si hi ha camps que no surten a les taules.');
        if (myTs) { L.push(''); L.push('```json'); L.push(JSON.stringify(myTs)); L.push('```'); }
        if (extra && extra.r && Object.keys(extra.r).length) {
          L.push(''); L.push(`Dades de la pàgina d'estadístiques de l'equip (quintets, etc.), desades el ${new Date(extra.at).toLocaleString('ca-ES')}:`);
          for (const [p, j] of Object.entries(extra.r)) { if (p.replace(/\?.*$/, '').endsWith(`/teams/${myUuid}/stats`)) continue; L.push(''); L.push('`' + p + '`'); L.push('```json'); L.push(JSON.stringify(j)); L.push('```'); }
        }
        if (gs) { L.push(''); L.push('### Estadístiques del grup (JSON)'); L.push(''); L.push('```json'); L.push(JSON.stringify(gs)); L.push('```'); }
        const text = L.join('\n') + '\n';

        const fname = `lliga-${groupId}-${now.toISOString().slice(0, 10)}.md`;
        const a = document.createElement('a');
        a.href = URL.createObjectURL(new Blob([text], { type: 'text/markdown;charset=utf-8' }));
        a.download = fname; document.body.appendChild(a); a.click(); a.remove();
        setTimeout(() => URL.revokeObjectURL(a.href), 10000);
        let copied = false;
        try { if (typeof GM_setClipboard === 'function') { GM_setClipboard(text, 'text'); copied = true; } } catch (_) { /* res */ }
        const noStats = !myTs ? ' (sense estadístiques de l\'equip)' : '';
        say(`✓ Exportat ${fname}${copied ? ' i copiat' : ''}${noStats}`, true, false);
      } catch (e) {
        say('No s\'ha pogut exportar: ' + (e && e.message || e), false, false);
      } finally {
        busy = false; btn.textContent = '⇩ IA'; btn.style.opacity = '.35';
      }
    }
    btn.addEventListener('click', () => { if (!busy) run(); });
  }
})();
