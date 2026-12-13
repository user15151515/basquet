// ==UserScript==
// @name         Actes per a l'editor de partits
// @namespace    jana-visor-partits
// @version      1.5.0
// @description  Desa l'acta jugada a jugada dels partits que obres a basquetcatala.cat i la passa a l'editor de partits. També desa els resultats dels grups que obres i, en tornar a la web de lliga, els publica per a tothom.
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
// @connect      api.github.com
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
      el.style.cssText = 'position:fixed;right:14px;bottom:14px;z-index:2147483647;font:12px/1.3 system-ui,sans-serif;color:#fff;padding:7px 11px;border-radius:6px;opacity:.92;max-width:300px;transition:opacity .5s';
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
      doc.querySelectorAll('script,style,link,noscript,iframe,svg,img,#visor-bulk,#lliga-badge').forEach(e => e.remove());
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
  function handle(url, j) {
    try { scanLogos(j, 0); } catch (_) { /* res */ }
    const evs = findEvents(j), head = findHeader(j);
    if (!evs && !head) { const id0 = pageId(); if (id0 && buf[id0]) save(id0, buf[id0]); return; }
    const id = pageId() || uuidFrom(url);
    if (!id) return;
    const b = buf[id] || (buf[id] = Object.assign({ header: null, events: [], seen: new Set() }, load(id)));
    if (head) b.header = head;
    // La llista sencera (comença amb l'inici del 1r quart) substitueix el que hi hagués: així no es perd cap jugada
    if (evs && evs.some(e => e.eventTypeCode === 'INIPER' && e.period === 1)) { b.events = evs.slice(); b.seen = new Set(evs.map(evKey)); }
    else if (evs) for (const e of evs) {
      const key = evKey(e);
      if (b.seen.has(key)) continue;
      b.seen.add(key); b.events.push(e);
    }
    save(id, b);
  }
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
        const url = arguments[0] && arguments[0].url ? arguments[0].url : arguments[0];
        p.then(r => { if (r && r.ok && /json/i.test(r.headers.get('content-type') || '')) r.clone().json().then(j => handle(url, j)).catch(() => {}); }).catch(() => {});
        return p;
      };
      nf.__actesEditorHook = true; W.fetch = nf;
    }
    const XP = W.XMLHttpRequest && W.XMLHttpRequest.prototype;
    if (XP && !XP.__actesEditorHook) {
      const oo = XP.open, os = XP.send;
      XP.open = function (m, url) { this.__visorUrl = url; return oo.apply(this, arguments); };
      XP.send = function () {
        this.addEventListener('load', () => {
          try {
            let j = this.response;
            if (this.responseType === '' || this.responseType === 'text') { const t = this.responseText; if (!t || (t[0] !== '{' && t[0] !== '[')) return; j = JSON.parse(t); }
            if (j && typeof j === 'object') handle(this.__visorUrl, j);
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
  // A qualsevol pàgina amb enllaços a partits (calendari, resultats): botó per desar totes les actes que falten
  function bulkButton() {
    if (pageId() || !document.body) return;
    const ids = [...new Set([...document.querySelectorAll('a[href*="/estadistica/partit/"]')].map(a => (a.href.match(/\/estadistica\/partit\/([\w-]+)/) || [])[1]).filter(Boolean))];
    let b = document.getElementById('visor-bulk');
    const todo = ids.filter(id => !saved(id));
    if (!ids.length) { if (b) b.remove(); return; }
    if (!b) {
      b = document.createElement('button'); b.id = 'visor-bulk';
      b.style.cssText = 'position:fixed;left:14px;bottom:14px;z-index:2147483647;font:12px/1.3 system-ui,sans-serif;background:#0b0b0b;color:#fff;padding:8px 12px;border:0;border-radius:6px;opacity:.9;cursor:pointer';
      document.body.appendChild(b);
      b.onclick = () => runBulk(ids.filter(id => !saved(id)), b);
    }
    if (!b.__busy) b.textContent = todo.length ? `Desar les actes per a l'editor (${todo.length})` : 'Totes les actes desades';
  }
  async function runBulk(list, b) {
    if (!list.length || b.__busy) return;
    b.__busy = true;
    let k = 0, ok = 0;
    for (const id of list) {
      k++; b.textContent = `Desant acta ${k} de ${list.length}…`;
      const tab = GM_openInTab(`${location.origin}/estadistica/partit/${id}#visor-auto`, { active: true, insert: true });
      const t0 = Date.now();
      while (!saved(id) && Date.now() - t0 < 90000) await new Promise(r => setTimeout(r, 1500));
      if (saved(id)) ok++;
      try { tab.close(); } catch (_) {}
      await new Promise(r => setTimeout(r, 2500));
    }
    b.__busy = false;
    b.textContent = ok === list.length ? `Fet: ${ok} actes desades` : `${ok} de ${list.length} actes desades. Torna-ho a provar per a les que falten.`;
  }
  setInterval(bulkButton, 2000);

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
