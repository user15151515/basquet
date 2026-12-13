// ==UserScript==
// @name         Lliga: sincronitza resultats
// @namespace    jana-lliga
// @version      1.0.0
// @description  Quan obres els resultats d'un grup a basquetcatala.cat en desa una còpia (sense fer cap petició). En tornar a la web de lliga, la hi passa i la publica perquè tothom la vegi.
// @match        https://www.basquetcatala.cat/competicions/resultats/*
// @match        https://user15151515.github.io/basquet/lliga/*
// @match        file:///*editor-partits.html*
// @updateURL    https://raw.githubusercontent.com/user15151515/basquet/main/lliga-sync.user.js
// @downloadURL  https://raw.githubusercontent.com/user15151515/basquet/main/lliga-sync.user.js
// @grant        GM_getValue
// @grant        GM_setValue
// @grant        GM_listValues
// @grant        GM_deleteValue
// @grant        GM_xmlhttpRequest
// @grant        GM_registerMenuCommand
// @grant        unsafeWindow
// @connect      api.github.com
// @run-at       document-idle
// ==/UserScript==

(function () {
  'use strict';
  const REPO = 'user15151515/basquet';
  const FILE = 'lliga/dades.json';
  const MAX_CAPS = 12;

  const setToken = () => {
    const t = prompt('Token de GitHub amb permís d\'escriptura a ' + REPO + ' (buit per esborrar-lo):', GM_getValue('gh', '') ? '••••' : '');
    if (t == null || t === '••••') return;
    if (t.trim()) GM_setValue('gh', t.trim()); else GM_deleteValue('gh');
  };
  if (typeof GM_registerMenuCommand === 'function') GM_registerMenuCommand('Token de GitHub…', setToken);

  /* ===== Editor de partits (fitxer local): reaprofita el token que ja hi ha a Configuració ===== */
  if (location.protocol === 'file:') {
    try { const t = (unsafeWindow.localStorage || localStorage).getItem('visor.gh'); if (t && t !== GM_getValue('gh', '')) GM_setValue('gh', t); } catch (e) { /* res */ }
    return;
  }

  /* ===== basquetcatala.cat: desa el que ja s'ha carregat, sense cap petició ===== */
  if (location.hostname === 'www.basquetcatala.cat') {
    const grab = () => {
      if (!document.querySelector('.rowsJornada')) return false;
      const doc = document.documentElement.cloneNode(true);
      doc.querySelectorAll('script,style,link,noscript,iframe,svg,img').forEach(e => e.remove());
      const g = (location.pathname.match(/resultats\/(\d+)/) || [])[1] || '';
      const key = 'cap:' + location.pathname.replace(/\/+$/, '');
      GM_setValue(key, { g, url: location.href, at: Date.now(), html: doc.outerHTML });
      // en guarda poques: les més antigues fora
      const caps = GM_listValues().filter(k => k.startsWith('cap:')).map(k => [k, (GM_getValue(k) || {}).at || 0]).sort((a, b) => b[1] - a[1]);
      caps.slice(MAX_CAPS).forEach(([k]) => GM_deleteValue(k));
      return true;
    };
    if (!grab()) { let n = 0; const t = setInterval(() => { if (grab() || ++n > 20) clearInterval(t); }, 500); }
    return;
  }

  /* ===== Web de lliga: passa les còpies i publica ===== */
  const send = (type, data) => document.dispatchEvent(new CustomEvent(type, { detail: JSON.stringify(data) }));
  const caps = () => GM_listValues().filter(k => k.startsWith('cap:')).map(k => GM_getValue(k)).filter(Boolean).sort((a, b) => a.at - b.at);
  const hello = () => send('lliga-pong', { caps: caps(), token: !!GM_getValue('gh', '') });
  document.addEventListener('lliga-ping', hello);

  const b64e = s => { const b = new TextEncoder().encode(s); let x = ''; for (let i = 0; i < b.length; i += 0x8000) x += String.fromCharCode.apply(null, b.subarray(i, i + 0x8000)); return btoa(x); };
  const b64d = s => new TextDecoder().decode(Uint8Array.from(atob(s.replace(/\s/g, '')), c => c.charCodeAt(0)));
  const api = (method, body) => new Promise((res, rej) => GM_xmlhttpRequest({
    method, url: `https://api.github.com/repos/${REPO}/contents/${FILE}` + (method === 'GET' ? '?ref=main&t=' + Date.now() : ''),
    headers: { Authorization: 'Bearer ' + GM_getValue('gh', ''), Accept: 'application/vnd.github+json', 'X-GitHub-Api-Version': '2022-11-28', 'Content-Type': 'application/json' },
    data: body ? JSON.stringify(body) : undefined, timeout: 20000,
    onload: r => res(r), onerror: () => rej(new Error('sense connexió')), ontimeout: () => rej(new Error('sense connexió'))
  }));

  async function publish(lligues) {
    if (!GM_getValue('gh', '')) throw new Error('falta el token');
    for (let tries = 0; tries < 3; tries++) {
      const g = await api('GET');
      let cur = { v: 1, lligues: {} }, sha;
      if (g.status === 200) { const j = JSON.parse(g.responseText); sha = j.sha; try { cur = JSON.parse(b64d(j.content)); } catch (e) { /* fitxer trencat: es refà */ } cur.lligues = cur.lligues || {}; }
      else if (g.status === 401) throw new Error('el token no és vàlid');
      else if (g.status !== 404) throw new Error('GitHub ' + g.status);
      let ch = false;
      for (const k in lligues) { const o = cur.lligues[k]; if (!o || (o.at || 0) < (lligues[k].at || 0)) { cur.lligues[k] = lligues[k]; ch = true; } }
      if (!ch) return 'igual';
      const body = { message: 'Lliga: actualitza ' + Object.keys(lligues).join(', '), content: b64e(JSON.stringify(cur)), branch: 'main' };
      if (sha) body.sha = sha;
      const p = await api('PUT', body);
      if (p.status === 200 || p.status === 201) return 'ok';
      if (p.status === 409 || p.status === 422) continue; // algú l'ha canviat alhora: torna-hi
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
  document.addEventListener('lliga-token', setToken);
  hello();
})();
