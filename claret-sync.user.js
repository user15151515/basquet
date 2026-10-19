// ==UserScript==
// @name         Claret Stats · Sync
// @namespace    claret-stats
// @version      2.0.0
// @description  Envía las estadísticas del equipo, de cada partido y de la liga de basquetcatala.cat a tu repo de GitHub.
// @updateURL    https://raw.githubusercontent.com/user15151515/bq-dashboard/main/claret-sync.user.js
// @downloadURL  https://raw.githubusercontent.com/user15151515/bq-dashboard/main/claret-sync.user.js
// @match        https://www.basquetcatala.cat/*
// @grant        GM_xmlhttpRequest
// @grant        GM_getValue
// @grant        GM_setValue
// @grant        GM_registerMenuCommand
// @grant        unsafeWindow
// @connect      api.github.com
// @connect      msstats.optimalwayconsulting.com
// @run-at       document-start
// ==/UserScript==

(function () {
  'use strict';

  const API = 'https://msstats.optimalwayconsulting.com/v1/fcbq';
  const DEFAULT_TEAM = '3421ba54-3b7a-4961-b802-4a51648c1471'; // U.E. CLARET A
  const REPO = 'user15151515/bq-dashboard';
  const BRANCH = 'main';

  // ---------- token de la web (Bearer que obtiene la página tras el reCAPTCHA) ----------
  let sniffed = null;
  const jwtPayload = t => { try { return JSON.parse(atob(t.split('.')[1].replace(/-/g, '+').replace(/_/g, '/'))); } catch (_) { return null; } };
  const jwtOk = t => { const p = jwtPayload(t); return !!(p && (!p.exp || p.exp * 1000 > Date.now() + 30000)); };
  const grab = v => { const m = /Bearer\s+([\w-]+\.[\w-]+\.[\w-]+)/.exec(String(v || '')); if (m && jwtOk(m[1])) sniffed = m[1]; };

  // 1) escuchar las peticiones de la propia página (axios/XHR y fetch)
  try {
    const W = unsafeWindow;
    const XP = W.XMLHttpRequest && W.XMLHttpRequest.prototype;
    if (XP && !XP.__csHook) {
      const orig = XP.setRequestHeader;
      XP.setRequestHeader = function (k, v) { if (String(k).toLowerCase() === 'authorization') grab(v); return orig.apply(this, arguments); };
      XP.__csHook = true;
    }
    if (W.fetch && !W.fetch.__csHook) {
      const of = W.fetch;
      const nf = function (input, init) {
        try {
          const h = (init && init.headers) || (input && input.headers);
          if (h) { if (typeof h.get === 'function') grab(h.get('authorization')); else Object.keys(h).forEach(k => k.toLowerCase() === 'authorization' && grab(h[k])); }
        } catch (_) {}
        return of.apply(this, arguments);
      };
      nf.__csHook = true; W.fetch = nf;
    }
  } catch (_) { /* si no se puede, buscamos en el almacenamiento */ }

  // 2) buscar un JWT guardado por la web (localStorage, sessionStorage, cookies)
  function findStoredToken() {
    const found = [];
    const scan = v => {
      if (!v) return;
      const re = /eyJ[\w-]+\.eyJ[\w-]+\.[\w-]+/g; let m;
      while ((m = re.exec(v))) if (jwtOk(m[0])) found.push(m[0]);
    };
    for (const st of [localStorage, sessionStorage]) {
      try { for (let i = 0; i < st.length; i++) scan(st.getItem(st.key(i))); } catch (_) {}
    }
    try { scan(decodeURIComponent(document.cookie)); } catch (_) {}
    const score = t => { const p = jwtPayload(t) || {}; return (JSON.stringify(p.authorities || '').includes('fcbq') ? 2 : 0) + (p.exp || 0) / 1e12; };
    found.sort((a, b) => score(b) - score(a));
    return found[0] || null;
  }
  const webToken = () => (sniffed && jwtOk(sniffed) ? sniffed : findStoredToken());
  // 3) pedírselo a la propia web, como hace ella
  async function fetchWebToken() {
    try {
      const r = await fetch('/jwt.php', { credentials: 'include', cache: 'no-store' });
      const t = await r.text();
      const m = /eyJ[\w-]+\.eyJ[\w-]+\.[\w-]+/.exec(t);
      if (m && jwtOk(m[0])) { sniffed = m[0]; return m[0]; }
    } catch (_) {}
    return null;
  }

  // ---------- config ----------
  const cfg = () => ({
    repo: REPO,
    branch: BRANCH,
    token: GM_getValue('token', ''),
    team: GM_getValue('team', DEFAULT_TEAM),
  });

  // el token se pide una sola vez y queda guardado en Tampermonkey (sobrevive a las actualizaciones del script)
  function configure() {
    const token = prompt('Pega tu token de GitHub (solo se pide una vez):', '');
    if (!token || !token.trim()) return false;
    GM_setValue('token', token.trim());
    toast('Token guardado', 'ok');
    return true;
  }
  GM_registerMenuCommand('🔑 Cambiar token de GitHub', configure);
  GM_registerMenuCommand('🔄 Sincronizar ahora', () => sync());
  GM_registerMenuCommand('♻️ Sincronizar todo (forzar partidos)', () => sync({ force: true }));

  // ---------- http ----------
  function gm(method, url, { headers = {}, body } = {}) {
    return new Promise((resolve, reject) => {
      GM_xmlhttpRequest({
        method, url, headers,
        data: body === undefined ? undefined : (typeof body === 'string' ? body : JSON.stringify(body)),
        responseType: 'text',
        nocache: true,
        onload: r => {
          let json = null;
          try { json = r.responseText ? JSON.parse(r.responseText) : null; } catch (_) { /* no json */ }
          resolve({ status: r.status, json, text: r.responseText });
        },
        onerror: () => reject(new Error('Error de red: ' + url)),
        ontimeout: () => reject(new Error('Timeout: ' + url)),
        timeout: 30000,
      });
    });
  }

  async function stats(path) {
    const url = API + path;
    const tok = webToken() || await fetchWebToken();
    if (!tok) throw new Error('No encuentro la sesión de la web. Recarga la página de estadísticas y vuelve a pulsar Sincronizar.');
    const headers = { Accept: 'application/json, text/plain, */*', federation: 'fcbq', Authorization: 'Bearer ' + tok };
    // primero, igual que la propia web
    try {
      const r = await fetch(url, { headers, cache: 'no-store' });
      if (r.ok) return await r.json();
      if (r.status === 401 || r.status === 403) sniffed = null;
    } catch (_) { /* fallback */ }
    const r = await gm('GET', url, { headers: { ...headers, Origin: 'https://www.basquetcatala.cat', Referer: 'https://www.basquetcatala.cat/' } });
    if (r.status === 200 && r.json) return r.json;
    if (r.status === 401 || r.status === 403) throw new Error('La sesión de la web ha caducado. Recarga la página y vuelve a pulsar Sincronizar.');
    throw new Error(`Estadísticas ${r.status}: ${path}`);
  }

  function gh(method, path, body) {
    const { token, repo } = cfg();
    const bust = method === 'GET' ? (path.includes('?') ? '&' : '?') + '_=' + Date.now() : '';
    return gm(method, `https://api.github.com/repos/${repo}${path}${bust}`, {
      headers: {
        'Cache-Control': 'no-cache',
        Accept: 'application/vnd.github+json',
        Authorization: 'Bearer ' + token,
        'X-GitHub-Api-Version': '2022-11-28',
        'Content-Type': 'application/json',
      },
      body,
    }).then(r => {
      if (r.status >= 300) {
        const msg = (r.json && r.json.message) || r.text || '';
        throw new Error(`GitHub ${r.status} ${method} ${path} · ${msg}`);
      }
      return r.json;
    });
  }

  // sha1 de blob git, para no re-subir lo que no ha cambiado
  async function blobSha(text) {
    const bytes = new TextEncoder().encode(text);
    const head = new TextEncoder().encode(`blob ${bytes.length}\0`);
    const all = new Uint8Array(head.length + bytes.length);
    all.set(head); all.set(bytes, head.length);
    const h = await crypto.subtle.digest('SHA-1', all);
    return [...new Uint8Array(h)].map(b => b.toString(16).padStart(2, '0')).join('');
  }

  function parseLeague(doc) {
    const txt = el => (el ? el.textContent : '').replace(/\s+/g, ' ').trim();
    const idOf = a => { const h = a && a.getAttribute('href') || ''; const m = h.match(/(\d+)\/?$/); return m ? m[1] : null; };
    // jornadas list from selector
    const jornadas = [];
    doc.querySelectorAll('select option').forEach(o => {
      const m = txt(o).match(/^Jornada\s+(\d+)\s*\((\d{2})-(\d{2})-(\d{4})\)/);
      if (m) jornadas.push({ n: +m[1], date: `${m[4]}-${m[3]}-${m[2]}` });
    });
    const jByDate = d => { // nearest jornada (by weekend date) to a match date
      let best = null, bd = 1e15;
      jornadas.forEach(j => { const dd = Math.abs(new Date(d) - new Date(j.date)); if (dd < bd) { bd = dd; best = j.n; } });
      return best;
    };
    // walk document order; track current jornada header
    const games = [];
    let curJ = null;
    const all = doc.querySelectorAll('div');
    const seen = new Set();
    all.forEach(div => {
      const t = div.children.length === 0 || div.classList.contains('text-center') ? txt(div) : '';
      const hm = /^Jornada\s*(\d+)(\s|\(|$)/.exec(t.replace(/ /g, ' '));
      if (hm && div.closest('.bg-2')) { curJ = +hm[1]; return; }
      if (!div.classList.contains('rowJornada') || !div.classList.contains('row')) return;
      if (seen.has(div)) return;
      const links = div.querySelectorAll('.teamNameLink');
      if (links.length !== 2) return;
      // block = the outer row.rowJornada (contains the score row too)
      seen.add(div);
      div.querySelectorAll('.rowJornada').forEach(x => seen.add(x));
      const time = txt(div.querySelector('#time2'));
      const dm = time.match(/(\d{2})-(\d{2})-(\d{4})(?:\s+(\d{2}):(\d{2}))?/);
      const date = dm ? `${dm[3]}-${dm[2]}-${dm[1]}` + (dm[4] ? `T${dm[4]}:${dm[5]}` : '') : null;
      const sr = div.querySelector('.fs-38');
      let hs = null, as = null;
      if (sr) {
        const cols = [...sr.children].filter(c => /col-/.test(c.className));
        const a = parseInt(txt(cols[0]), 10), b = parseInt(txt(cols[2]), 10);
        if (!isNaN(a) && !isNaN(b)) { hs = a; as = b; }
      }
      const st = div.querySelector('a[href*="/estadistica/partit/"]');
      const acta = div.querySelector('a[href*="/acta/"]');
      games.push({
        j: curJ != null ? curJ : (date ? jByDate(date) : null),
        date,
        home: { id: idOf(links[0]), name: txt(links[0]) },
        away: { id: idOf(links[1]), name: txt(links[1]) },
        hs, as,
        stats: st ? (st.getAttribute('href').match(/partit\/([0-9a-f-]{36})/) || [])[1] || null : null,
        acta: acta ? idOf(acta) : null,
      });
    });
    // official standings
    const standings = [];
    doc.querySelectorAll('.nameTeamLegend2').forEach(n => {
      const row = n.closest('#fila') || n.parentElement.parentElement;
      const a = n.querySelector('a');
      const v = [...row.querySelectorAll('.textRanking')].map(x => txt(x)).filter(x => /^-?\d+$/.test(x)).map(Number);
      standings.push({ pos: +txt(n.querySelector('.numRanking')), id: idOf(a), name: txt(a), j: v[0], g: v[1], p: v[2], np: v[3], pf: v[4], pc: v[5], pts: v[6] });
    });
    // dedupe games (same teams+jornada)
    const key = g => [g.j, g.home.id, g.away.id].join('|');
    const map = new Map(); games.forEach(g => { const k = key(g); if (!map.has(k) || (g.hs != null && map.get(k).hs == null)) map.set(k, g); });
    return { jornadas, games: [...map.values()], standings };
  }
  async function fetchLeague(group) {
    const get = async n => {
      const r = await fetch(`/competicions/resultats/${group}/${n}`, { credentials: 'include', cache: 'no-store' });
      if (!r.ok || /security-check/.test(r.url)) throw new Error('verificación');
      const html = await r.text();
      if (/security-check|Verificació de seguretat/.test(html.slice(0, 3000))) throw new Error('verificación');
      return parseLeague(new DOMParser().parseFromString(html, 'text/html'));
    };
    const base = await get(0);
    const games = new Map();
    const add = list => list.forEach(g => { const k = [g.j, g.home.id, g.away.id].join('|'); const o = games.get(k); if (!o || (g.hs != null && o.hs == null)) games.set(k, g); });
    add(base.games);
    let standings = base.standings, jornadas = base.jornadas;
    // completa jornadas ya jugadas que la página resumen no traiga enteras
    const nTeams = standings.length || 0, per = Math.floor(nTeams / 2) || 1;
    const today = new Date().toISOString().slice(0, 10);
    for (const j of jornadas) {
      if (j.date > today) continue;
      const have = [...games.values()].filter(g => g.j === j.n && g.hs != null).length;
      if (have >= per) continue;
      toast(`Liga · jornada ${j.n}`);
      try { const r = await get(j.n); add(r.games); if (r.standings.length) standings = r.standings; } catch (e) { if (e.message === 'verificación') throw e; }
    }
    // y la próxima jornada, por si no estaba
    const next = jornadas.find(j => j.date > today);
    if (next && ![...games.values()].some(g => g.j === next.n)) { try { add((await get(next.n)).games); } catch (_) {} }
    return { group, fetchedAt: new Date().toISOString(), jornadas, standings, games: [...games.values()].sort((a, b) => (a.j - b.j) || String(a.date).localeCompare(String(b.date))) };
  }

  // ---------- sync ----------
  let busy = false;

  function teamFromUrl() {
    const m = location.pathname.match(/\/estadistica\/equip\/([0-9a-f-]{36})/i);
    return m ? m[1] : null;
  }

  async function sync({ force = false } = {}) {
    if (busy) return;
    let c = cfg();
    if (!c.token) { if (!configure()) return; c = cfg(); }
    const urlTeam = teamFromUrl();
    if (urlTeam && urlTeam !== c.team) {
      if (!confirm('Esta página es de otro equipo. ¿Usarlo como equipo a sincronizar?')) return;
      GM_setValue('team', urlTeam); c = cfg();
    }

    busy = true; setBtn('busy');
    try {
      toast('Leyendo estado del repo…');
      const readHead = async () => {
        const ref = await gh('GET', `/git/ref/heads/${c.branch}`);
        const headSha = ref.object.sha;
        const commit = await gh('GET', `/git/commits/${headSha}`);
        return { headSha, commit };
      };
      let { headSha, commit } = await readHead();
      const tree = await gh('GET', `/git/trees/${commit.tree.sha}?recursive=1`);
      const existing = new Map((tree.tree || []).filter(e => e.type === 'blob').map(e => [e.path, e.sha]));

      toast('Descargando equipo…');
      const team = await stats(`/teams/${c.team}/stats`);
      const files = [{ path: 'data/team.json', text: JSON.stringify(team) }];

      const games = team.games || [];
      let n = 0;
      for (const g of games) {
        const path = `data/matches/${g.matchCallUuid}.json`;
        // los partidos ya guardados no se vuelven a pedir, salvo el último o si se fuerza
        const isLast = g === games[games.length - 1];
        if (existing.has(path) && !force && !isLast) continue;
        n++;
        toast(`Partido J${g.matchDayNum} · ${g.opponent && g.opponent.name || ''}`);
        const [st, pbp] = await Promise.all([
          stats(`/matches/${g.matchCallUuid}/stats?currentSeason=true`),
          stats(`/matches/${g.matchCallUuid}/pbp?currentSeason=true`).catch(() => null),
        ]);
        files.push({ path, text: JSON.stringify({ matchCallUuid: g.matchCallUuid, stats: st, pbp }) });
      }

      // liga (resultados de todo el grupo)
      let leagueWarn = '';
      const group = team.header && (team.header.groupIds || [])[0];
      if (group) {
        toast('Descargando liga…');
        try {
          const lg = await fetchLeague(group);
          if (lg.games.length) files.push({ path: 'data/league.json', text: JSON.stringify({ ...lg, fetchedAt: undefined }), meta: lg.fetchedAt });
        } catch (e) {
          console.warn('[Claret Sync] liga', e);
          leagueWarn = e.message === 'verificación' ? ' · liga no actualizada: abre una vez la página de resultados del grupo y vuelve a sincronizar' : ' · liga no actualizada';
        }
      }

      // solo lo que ha cambiado
      const changed = [];
      for (const f of files) {
        const sha = await blobSha(f.text);
        if (existing.get(f.path) !== sha) changed.push(f);
      }
      if (!changed.length) { toast('Todo al día ✓' + leagueWarn, leagueWarn ? 'err' : 'ok', leagueWarn ? 9000 : 3500); setBtn('ok'); return; }

      const index = {
        team: team.header && team.header.team,
        syncedAt: new Date().toISOString(),
        matches: games.map(g => g.matchCallUuid),
      };
      changed.push({ path: 'data/index.json', text: JSON.stringify(index) });

      toast(`Subiendo ${changed.length - 1} archivo(s)…`);
      for (let attempt = 1; ; attempt++) {
        try {
          const newTree = await gh('POST', '/git/trees', {
            base_tree: commit.tree.sha,
            tree: changed.map(f => ({ path: f.path, mode: '100644', type: 'blob', content: f.text })),
          });
          const newCommit = await gh('POST', '/git/commits', {
            message: `sync: ${games.length} partidos · ${new Date().toLocaleString('es-ES')}`,
            tree: newTree.sha,
            parents: [headSha],
          });
          await gh('PATCH', `/git/refs/heads/${c.branch}`, { sha: newCommit.sha });
          break;
        } catch (e) {
          if (attempt >= 3 || !/422/.test(e.message)) throw e;
          await new Promise(r => setTimeout(r, 1500 * attempt));
          ({ headSha, commit } = await readHead());
        }
      }
      toast(`Sincronizado ✓ (${changed.length - 1} actualizado${changed.length - 1 === 1 ? '' : 's'})${leagueWarn}`, leagueWarn ? 'err' : 'ok', leagueWarn ? 9000 : 3500);
      setBtn('ok');
    } catch (e) {
      console.error('[Claret Sync]', e);
      toast(e.message || String(e), 'err', 8000);
      setBtn('err');
    } finally {
      busy = false;
    }
  }

  // ---------- UI ----------
  const css = `
  #cs-btn{position:fixed;left:18px;bottom:96px;z-index:2147483646;height:44px;padding:0 16px 0 12px;border-radius:22px;
    border:0;background:#0f1626;color:#fff;font:600 14px/44px system-ui,sans-serif;display:flex;align-items:center;gap:8px;
    box-shadow:0 8px 24px rgba(0,0,0,.25);cursor:pointer;transition:transform .15s}
  #cs-btn:hover{transform:translateY(-2px)}
  #cs-btn .d{width:10px;height:10px;border-radius:50%;background:#ff7a1a}
  #cs-btn.busy .d{animation:csp 1s infinite} #cs-btn.ok .d{background:#2fd39a} #cs-btn.err .d{background:#ff5d6c}
  @keyframes csp{50%{opacity:.25}}
  #cs-toast{position:fixed;left:18px;bottom:150px;z-index:2147483647;max-width:340px;padding:10px 14px;border-radius:12px;
    background:#0f1626;color:#e9eef7;font:500 13px/1.4 system-ui,sans-serif;box-shadow:0 8px 24px rgba(0,0,0,.25);
    opacity:0;transform:translateY(6px);transition:all .2s;pointer-events:none}
  #cs-toast.show{opacity:1;transform:none} #cs-toast.ok{border-left:4px solid #2fd39a} #cs-toast.err{border-left:4px solid #ff5d6c}`;

  let btn, tst, tTimer;
  function mount() {
    if (document.getElementById('cs-btn')) return;
    const s = document.createElement('style'); s.textContent = css; document.head.appendChild(s);
    btn = document.createElement('button'); btn.id = 'cs-btn';
    btn.innerHTML = '<span class="d"></span>Sincronizar';
    btn.title = 'Clic: sincronizar · Mayús+clic: forzar todos los partidos';
    btn.addEventListener('click', e => sync({ force: e.shiftKey }));
    tst = document.createElement('div'); tst.id = 'cs-toast';
    document.body.append(btn, tst);
  }
  function setBtn(state) { if (btn) btn.className = state; }
  function toast(msg, kind = '', ms = 3500) {
    if (!tst) return;
    tst.textContent = msg; tst.className = 'show ' + kind;
    clearTimeout(tTimer);
    if (kind) tTimer = setTimeout(() => (tst.className = ''), ms);
  }

  // la web es una SPA: mostramos el botón solo en las páginas de estadísticas
  function tick() {
    if (!document.body || !document.head) return;
    const onStats = /^\/(estadistica|competicions)\//.test(location.pathname);
    if (onStats) mount();
    const b = document.getElementById('cs-btn');
    if (b) b.style.display = onStats ? 'flex' : 'none';
  }
  tick();
  setInterval(tick, 1000);
})();
