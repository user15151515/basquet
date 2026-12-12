// ==UserScript==
// @name         FCBQ · Seguint
// @namespace    fcbq-seguint
// @version      1.5
// @description  Equips i lligues seguides a la pàgina del club (i a la web basquet)
// @match        https://www.basquetcatala.cat/club/*
// @match        https://www.basquetcatala.cat/equip/*
// @match        https://www.basquetcatala.cat/competicions/resultats/*
// @match        https://user15151515.github.io/basquet/
// @match        https://user15151515.github.io/basquet/index.html
// @updateURL    https://raw.githubusercontent.com/user15151515/basquet/main/fcbq-seguint.user.js
// @downloadURL  https://raw.githubusercontent.com/user15151515/basquet/main/fcbq-seguint.user.js
// @grant        GM_getValue
// @grant        GM_setValue
// @grant        GM_xmlhttpRequest
// @connect      esb.optimalwayconsulting.com
// @connect      streaming.optimalwayconsulting.com
// @run-at       document-end
// ==/UserScript==

(function () {
  'use strict';

  const ESB_FALLBACK = 'https://esb.optimalwayconsulting.com/fcbq/1/RkkW1DfCZdra6ASNgqJkXUhw4l6oVJOh';
  const LIVE_URL = 'https://streaming.optimalwayconsulting.com/fcbq/streaming/results';
  const CLOCK_URL = 'https://streaming.optimalwayconsulting.com/fcbq/streaming/match-id/';
  const NAVY = '#014c78', TEAL = '#72efdd', RED = '#ff0021';
  const LEAGUE_BEFORE_MIN = 60, LEAGUE_GRACE_MIN = 30;
  const REFRESH_MS = 60000;

  // ---------- storage ----------
  const gget = (k, d) => { try { const v = GM_getValue(k, null); return v == null ? d : JSON.parse(v); } catch { return d; } };
  const gset = (k, v) => GM_setValue(k, JSON.stringify(v));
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
})();
