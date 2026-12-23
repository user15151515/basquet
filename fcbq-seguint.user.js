// ==UserScript==
// @name         FCBQ · Seguint
// @namespace    fcbq-seguint
// @version      2.0
// @description  Ja no cal: "Seguint" ara és dins l'script FCBQ Scripts. Aquesta versió només hi passa els equips i lligues seguits i avisa que ja el pots esborrar.
// @match        https://www.basquetcatala.cat/club/*
// @match        https://www.basquetcatala.cat/equip/*
// @match        https://www.basquetcatala.cat/competicions/resultats/*
// @match        https://user15151515.github.io/basquet/
// @match        https://user15151515.github.io/basquet/index.html
// @updateURL    https://raw.githubusercontent.com/user15151515/basquet/main/fcbq-seguint.user.js
// @downloadURL  https://raw.githubusercontent.com/user15151515/basquet/main/fcbq-seguint.user.js
// @grant        GM_getValue
// @grant        GM_setValue
// @run-at       document-end
// ==/UserScript==

(function () {
  'use strict';
  // Passa els equips i lligues seguits a FCBQ Scripts (que els guarda sense esborrar res seu)
  const d = {};
  for (const k of ['teams', 'leagues', 'liveCollapsed']) { const v = GM_getValue(k, null); if (v != null) d[k] = v; }

  function toast(title, text) {
    const el = document.createElement('div');
    el.style.cssText = 'position:fixed;right:14px;bottom:52px;z-index:2147483647;font:12px/1.35 system-ui,sans-serif;color:#fff;background:#1d7a3a;padding:7px 11px;border-radius:6px;opacity:.94;max-width:300px;transition:opacity .6s;box-shadow:0 2px 8px rgba(0,0,0,.2)';
    el.innerHTML = '<b></b><div></div>';
    el.firstChild.textContent = title; el.lastChild.textContent = text;
    document.body.appendChild(el);
    setTimeout(() => { el.style.opacity = '0'; setTimeout(() => el.remove(), 700); }, 9000);
  }

  // Ja passats: no es tornen a enviar (si n'has deixat de seguir algun a FCBQ Scripts, no reapareix)
  if (GM_getValue('migrat', null)) {
    toast('FCBQ · Seguint ja no cal', 'Ja és dins FCBQ Scripts. Esborra «FCBQ · Seguint» de Tampermonkey.');
    return;
  }
  let ok = false;
  document.addEventListener('fcbq-seguint-migra-ok', () => {
    if (ok) return; ok = true;
    GM_setValue('migrat', Date.now());
    toast('✓ Seguint ja és dins FCBQ Scripts', 'Equips i lligues seguits passats. Ja pots esborrar «FCBQ · Seguint» de Tampermonkey.');
  });
  document.dispatchEvent(new CustomEvent('fcbq-seguint-migra', { detail: JSON.stringify(d) }));
  setTimeout(() => {
    if (!ok) toast('Actualitza FCBQ Scripts', '«Seguint» ara és dins FCBQ Scripts (abans «Actes per a l\'editor de partits»). Actualitza-lo a Tampermonkey per no perdre els equips seguits.');
  }, 3000);
})();
