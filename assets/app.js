/* OSINT Atlas — interface améliorée pour les données d'OSINT Framework (MIT). */
(() => {
  'use strict';

  // ---------- Utilitaires ----------
  const $ = (s, r = document) => r.querySelector(s);
  const $$ = (s, r = document) => [...r.querySelectorAll(s)];
  const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const fold = (s) => String(s ?? '').toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '');
  const slug = (s) => fold(s).replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'x';
  const store = {
    get(k, d) { try { const v = localStorage.getItem(k); return v == null ? d : JSON.parse(v); } catch { return d; } },
    set(k, v) { try { localStorage.setItem(k, JSON.stringify(v)); } catch { /* ignore */ } },
  };
  const hostOf = (u) => { try { return new URL(u).hostname; } catch { return ''; } };
  const safeUrl = (u) => (/^https?:\/\//i.test(u || '') ? u : '');

  const LABELS = {
    pricing: { free: 'Gratuit', freemium: 'Freemium', paid: 'Payant', 'free/freemium': 'Gratuit / Freemium' },
    opsec: { passive: 'Passif', active: 'Actif' },
    status: { live: 'En ligne', degraded: 'Dégradé', down: 'Hors service', defunct: 'Abandonné' },
  };

  // ---------- Modèle de données ----------
  const FLAG_RE = /\s*\((T|D|R|M)\)/g;
  const folders = new Map();
  const tools = new Map();

  function buildFolder(raw, parent) {
    const name = String(raw.name || '').replace(FLAG_RE, '').trim() || 'Sans nom';
    let id = parent ? (parent.id ? parent.id + '/' : '') + slug(name) : '';
    while (folders.has(id) && parent) id += '-';
    const f = { id, name, parent, folders: [], tools: [], depth: parent ? parent.depth + 1 : 0 };
    folders.set(id, f);
    for (const ch of raw.children || []) {
      if (Array.isArray(ch.children)) f.folders.push(buildFolder(ch, f));
      else if (ch.url) f.tools.push(buildTool(ch, f));
    }
    return f;
  }

  function buildTool(raw, folder) {
    const rawName = String(raw.name || '');
    const suffix = new Set([...rawName.matchAll(FLAG_RE)].map((m) => m[1]));
    const name = rawName.replace(FLAG_RE, '').trim() || hostOf(raw.url) || 'Outil';
    let id = (folder.id ? folder.id + '/' : '') + slug(name);
    while (tools.has(id)) id += '-';
    const opsec = fold(raw.opsec || '');
    const t = {
      id, name, folder,
      url: safeUrl(raw.url),
      desc: raw.description || '',
      bestFor: raw.bestFor || '',
      input: raw.input || '',
      output: raw.output || '',
      status: raw.status || (raw.source ? '' : 'live'),
      pricing: raw.pricing && raw.pricing !== 'unknown' ? raw.pricing : '',
      opsec: opsec === 'passive' || opsec === 'active' ? opsec : '',
      opsecNote: raw.opsecNote || '',
      local: raw.localInstall ?? suffix.has('T'),
      dork: raw.googleDork ?? suffix.has('D'),
      reg: raw.registration ?? suffix.has('R'),
      regKnown: raw.registration !== undefined || suffix.has('R'),
      edit: raw.editUrl ?? suffix.has('M'),
      api: !!raw.api,
      invite: !!raw.invitationOnly,
      deprecated: !!raw.deprecated,
      source: raw.source || 'OSINT Framework',
    };
    t.dead = t.deprecated || t.status === 'down' || t.status === 'defunct';
    t.path = pathOf(folder);
    t.nameF = fold(name);
    t.hay = fold([name, t.desc, t.bestFor, t.input, t.output, hostOf(t.url), t.path.map((p) => p.name).join(' ')].join(' '));
    tools.set(id, t);
    return t;
  }

  function pathOf(f) { const p = []; for (let x = f; x && x.parent; x = x.parent) p.unshift(x); return p; }
  function allTools(f, out = []) { out.push(...f.tools); for (const c of f.folders) allTools(c, out); return out; }

  // Fusionne les outils supplémentaires (data/extra.js) dans l'arbre avant construction.
  function mergeExtra(raw, extra) {
    if (!Array.isArray(extra)) return raw;
    const key = (s) => fold(s).replace(/[^a-z0-9]+/g, ' ').trim();
    const child = (node, name) => {
      node.children = node.children || [];
      let f = node.children.find((c) => Array.isArray(c.children) && key(String(c.name).replace(FLAG_RE, '')) === key(name));
      if (!f) { f = { name, type: 'folder', children: [] }; node.children.push(f); }
      return f;
    };
    for (const t of extra) {
      const sub = t.sub ? child(child(raw, t.top), t.sub) : child(raw, t.top);
      const { top, sub: _s, ...fields } = t;
      sub.children.push({ type: 'url', description: '', ...fields });
    }
    return raw;
  }

  const root = buildFolder(mergeExtra(mergeExtra(window.OSINT_DATA || { name: 'root', children: [] }, window.OSINT_CUSTOM), window.OSINT_EXTRA), null);
  root.name = 'Toutes les catégories';
  const TOOL_LIST = [...tools.values()];

  // ---------- État ----------
  const state = {
    view: 'list',
    folder: root,
    q: '',
    favOnly: false,
    filters: { pricing: new Set(), opsec: new Set(), flags: new Set(), source: new Set() },
    hideDown: store.get('osint-hide-down', true),
    favs: new Set(store.get('osint-favs', [])),
    open: new Set(store.get('osint-open', [])),
  };

  function passes(t) {
    const F = state.filters;
    if (state.hideDown && t.dead) return false;
    if (F.pricing.size) {
      const p = t.pricing === 'free/freemium' ? ['free', 'freemium'] : [t.pricing];
      if (!p.some((x) => F.pricing.has(x))) return false;
    }
    if (F.opsec.size && !F.opsec.has(t.opsec)) return false;
    if (F.source.size && !F.source.has(t.source)) return false;
    for (const fl of F.flags) {
      if (fl === 'local' && !t.local) return false;
      if (fl === 'api' && !t.api) return false;
      if (fl === 'dork' && !t.dork) return false;
      if (fl === 'noReg' && t.reg) return false;
    }
    return true;
  }

  function scoreTool(t, terms) {
    let s = 0;
    for (const term of terms) {
      if (!t.hay.includes(term)) return 0;
      if (t.nameF === term) s += 20;
      else if (t.nameF.startsWith(term)) s += 10;
      else if (t.nameF.includes(term)) s += 6;
      else s += 1;
    }
    return s + (t.dead ? 0 : 0.5);
  }

  function filtered(list) {
    let out = list.filter(passes);
    if (state.favOnly) out = out.filter((t) => state.favs.has(t.id));
    return out;
  }

  function searchResults() {
    const terms = fold(state.q).split(/\s+/).filter(Boolean);
    return filtered(TOOL_LIST)
      .map((t) => [t, scoreTool(t, terms)])
      .filter(([, s]) => s > 0)
      .sort((a, b) => b[1] - a[1] || a[0].name.localeCompare(b[0].name))
      .map(([t]) => t);
  }

  function countVisible(f, memo = new Map()) {
    let n = filtered(f.tools).length;
    for (const c of f.folders) n += countVisible(c, memo);
    memo.set(f.id, n);
    return n;
  }

  // ---------- Rendu : barre latérale ----------
  const catTree = $('#catTree');
  function renderSidebar() {
    const memo = new Map();
    countVisible(root, memo);
    const rec = (f) => `<ul class="cat">${f.folders.map((c) => {
      const has = c.folders.length > 0;
      const open = state.open.has(c.id);
      const n = memo.get(c.id) || 0;
      return `<li>
        <div class="cat-row${state.folder === c && !state.q && !state.favOnly ? ' active' : ''}${n ? '' : ' empty'}" data-folder="${esc(c.id)}">
          <span class="caret${has ? (open ? ' open' : '') : ' leaf'}" data-toggle="${esc(c.id)}">▶</span>
          <span class="name" title="${esc(c.name)}">${esc(c.name)}</span>
          <span class="count">${n}</span>
        </div>
        ${has && open ? rec(c) : ''}
      </li>`;
    }).join('')}</ul>`;
    catTree.innerHTML = rec(root);
  }

  catTree.addEventListener('click', (e) => {
    const tog = e.target.closest('[data-toggle]');
    if (tog && !tog.classList.contains('leaf')) {
      const id = tog.dataset.toggle;
      state.open.has(id) ? state.open.delete(id) : state.open.add(id);
      store.set('osint-open', [...state.open]);
      renderSidebar();
      return;
    }
    const row = e.target.closest('[data-folder]');
    if (row) {
      const f = folders.get(row.dataset.folder);
      if (f.folders.length) state.open.add(f.id);
      goFolder(f);
      closeMobileMenu();
    }
  });

  // ---------- Rendu : cartes ----------
  function favicon(t, cls = 'favicon') {
    const h = hostOf(t.url);
    const letter = esc((t.name[0] || '?').toUpperCase());
    if (!h) return `<span class="${cls} fallback">${letter}</span>`;
    return `<img class="${cls}" loading="lazy" alt="" src="https://icons.duckduckgo.com/ip3/${esc(h)}.ico" data-letter="${letter}">`;
  }

  function badges(t, full = false) {
    const b = [];
    if (t.pricing) b.push(`<span class="badge ${t.pricing === 'free/freemium' ? 'free' : esc(t.pricing)}">${esc(LABELS.pricing[t.pricing] || t.pricing)}</span>`);
    if (t.opsec) b.push(`<span class="badge ${t.opsec}">${LABELS.opsec[t.opsec]}</span>`);
    if (t.status && t.status !== 'live') b.push(`<span class="badge ${esc(t.status)}">${esc(LABELS.status[t.status] || t.status)}</span>`);
    if (t.deprecated) b.push('<span class="badge down">Obsolète</span>');
    if (t.local) b.push('<span class="badge">Installation locale</span>');
    if (t.reg) b.push('<span class="badge">Inscription</span>');
    if (t.api) b.push('<span class="badge">API</span>');
    if (t.dork) b.push('<span class="badge">Google Dork</span>');
    if (full && t.edit) b.push('<span class="badge">URL à modifier</span>');
    if (t.invite) b.push('<span class="badge">Sur invitation</span>');
    return `<div class="badges">${b.join('')}</div>`;
  }

  function card(t, showPath = false) {
    return `<article class="card${t.dead ? ' dead' : ''}" tabindex="0" data-tool="${esc(t.id)}">
      <div class="card-head">
        ${favicon(t)}
        <h4 title="${esc(t.name)}">${esc(t.name)}</h4>
        ${t.url ? `<a class="ext" href="${esc(t.url)}" target="_blank" rel="noopener noreferrer" title="Ouvrir le site" data-stop>↗</a>` : ''}
        <button class="star${state.favs.has(t.id) ? ' on' : ''}" data-fav="${esc(t.id)}" title="Favori" aria-label="Favori">${state.favs.has(t.id) ? '★' : '☆'}</button>
      </div>
      ${t.desc ? `<p class="desc">${esc(t.desc)}</p>` : `<p class="desc">${esc(hostOf(t.url).replace(/^www\./, ''))}</p>`}
      ${showPath ? `<div class="path">${t.path.map((p) => esc(p.name)).join(' › ')}</div>` : ''}
      ${badges(t)}
    </article>`;
  }

  const grid = (list, showPath) => `<div class="grid">${list.map((t) => card(t, showPath)).join('')}</div>`;

  function crumbs(f) {
    const parts = [`<a href="#" data-go="">Accueil</a>`];
    for (const p of pathOf(f)) parts.push(`<span class="sep">›</span><a href="#c=${encodeURIComponent(p.id)}" data-go="${esc(p.id)}">${esc(p.name)}</a>`);
    return `<div class="crumbs">${parts.join('')}</div>`;
  }

  function emptyState(msg) {
    const hasFilters = activeFilterCount() > 0;
    return `<div class="empty-state"><div class="big">🔍</div><p>${msg}</p>
      ${hasFilters ? '<button class="btn" data-action="reset">Réinitialiser les filtres</button>' : ''}</div>`;
  }

  // ---------- Rendu : vue liste ----------
  const listView = $('#listView');
  function renderList() {
    let html = '';
    if (state.shared) {
      html += `<h1 class="page-title">🔗 Sélection partagée</h1>
        <p class="page-sub">${state.shared.length} outils partagés avec vous.</p>
        <div class="row-actions"><button class="btn primary" data-action="import-shared">★ Ajouter à mes favoris</button><a class="btn" href="#" data-go="">Retour à l’accueil</a></div>`;
      html += grid(state.shared, true);
    } else if (state.q) {
      const res = searchResults();
      html += `<h1 class="page-title">Résultats pour « ${esc(state.q)} »</h1>
        <p class="page-sub">${res.length} outil${res.length > 1 ? 's' : ''} trouvé${res.length > 1 ? 's' : ''}${state.favOnly ? ' dans vos favoris' : ''}</p>`;
      html += res.length ? grid(res.slice(0, 300), true) : emptyState('Aucun outil ne correspond à cette recherche.');
      if (res.length > 300) html += `<p class="page-sub">… et ${res.length - 300} autres. Affinez la recherche.</p>`;
    } else if (state.favOnly) {
      const favs = filtered(TOOL_LIST);
      html += `<h1 class="page-title">★ Mes favoris</h1>
        <p class="page-sub">${favs.length} outil${favs.length > 1 ? 's' : ''} — enregistrés dans ce navigateur.</p>`;
      if (state.favs.size) html += `<div class="row-actions"><button class="btn" data-action="share-favs">🔗 Partager par lien</button><button class="btn" data-action="export">Copier la liste (Markdown)</button><button class="btn" data-action="clear-favs">Tout retirer</button></div>`;
      html += `<div class="row-actions"><button class="btn" data-action="backup-export">⬇ Sauvegarder favoris + dossier (.json)</button><button class="btn" data-action="backup-import">⬆ Importer une sauvegarde</button></div>`;
      html += favs.length ? grid(favs, true) : emptyState(state.favs.size ? 'Aucun favori ne correspond aux filtres.' : 'Cliquez sur ☆ sur un outil pour l’ajouter ici.');
    } else if (state.folder === root) {
      html += renderHome();
    } else {
      const f = state.folder;
      const total = filtered(allTools(f)).length;
      html += crumbs(f) + `<h1 class="page-title">${esc(f.name)}</h1>
        <p class="page-sub">${total} outil${total > 1 ? 's' : ''}${f.folders.length ? ` · ${f.folders.length} sous-catégorie${f.folders.length > 1 ? 's' : ''}` : ''}</p>`;
      const own = filtered(f.tools);
      if (own.length) html += grid(own);
      const sections = (folder, prefix) => {
        let s = '';
        for (const c of folder.folders) {
          const list = filtered(c.tools);
          const label = prefix ? prefix + ' › ' + c.name : c.name;
          if (list.length) s += `<h3 class="section-title"><a href="#c=${encodeURIComponent(c.id)}" data-go="${esc(c.id)}">${esc(label)}</a><span class="n">${list.length}</span></h3>` + grid(list);
          s += sections(c, label);
        }
        return s;
      };
      html += sections(f, '');
      if (!total) html += emptyState('Aucun outil dans cette catégorie avec les filtres actuels.');
    }
    listView.innerHTML = html;
    hookFavicons(listView);
  }

  function renderHome() {
    const memo = new Map();
    countVisible(root, memo);
    const live = TOOL_LIST.filter((t) => t.status === 'live').length;
    const free = TOOL_LIST.filter((t) => t.pricing === 'free' || t.pricing === 'free/freemium').length;
    const passive = TOOL_LIST.filter((t) => t.opsec === 'passive').length;
    return `<div class="hero">
        <h1>Annuaire d’outils OSINT</h1>
        <p>Plus de ${(Math.floor(TOOL_LIST.length / 100) * 100).toLocaleString('fr-FR')} ressources de renseignement en sources ouvertes, classées par type de donnée. Recherchez, filtrez par prix ou par niveau d’OpSec, et gardez vos favoris sous la main.</p>
      </div>
      ${state.recent.length ? `<h3 class="section-title">Consultés récemment <button class="link-btn n" data-action="clear-recent">effacer</button></h3>
        <div class="recent">${state.recent.map((id) => tools.get(id)).filter(Boolean).map((t) => `<button class="recent-chip" data-open-tool="${esc(t.id)}">${favicon(t)}<span>${esc(t.name)}</span></button>`).join('')}</div>` : ''}
      <div class="cta" data-view-go="case"><b>🕵️ Nouveau : mode enquête</b><span>Collez un e-mail, un pseudo, un domaine, une IP ou un numéro : liens directs, Google dorks, outils recommandés et rapport exportable.</span></div>
      <div class="stats">
        <div class="stat"><div class="v">${TOOL_LIST.length}</div><div class="k">outils référencés</div></div>
        <div class="stat"><div class="v">${live}</div><div class="k">vérifiés en ligne</div></div>
        <div class="stat"><div class="v">${free}</div><div class="k">gratuits</div></div>
        <div class="stat"><div class="v">${passive}</div><div class="k">passifs (sans contact cible)</div></div>
      </div>
      <h3 class="section-title">Catégories <span class="n">${root.folders.length}</span></h3>
      <div class="cat-grid">${root.folders.map((c) => `
        <div class="cat-card" data-go="${esc(c.id)}">
          <span class="t">${esc(c.name)}</span>
          <span class="s">${memo.get(c.id) || 0} outils${c.folders.length ? ` · ${c.folders.length} sous-catégories` : ''}</span>
        </div>`).join('')}
      </div>
      <p class="home-disclaimer"><b>Avertissement :</b> le contenu répertorié sur OSINT Atlas est exclusivement destiné à des fins éducatives et ne vise pas à encourager des activités illégales. Utilisez le contenu du site et accédez aux outils répertoriés à vos propres risques.</p>`;
  }

  function hookFavicons(scope) {
    $$('img.favicon', scope).forEach((img) => {
      img.addEventListener('error', () => {
        const s = document.createElement('span');
        s.className = img.className + ' fallback';
        s.textContent = img.dataset.letter;
        img.replaceWith(s);
      }, { once: true });
    });
  }

  // ---------- Panneau de détails ----------
  const drawer = $('#drawer');
  const drawerBody = $('#drawerBody');
  let currentTool = null;

  function openTool(t, push = true) {
    currentTool = t;
    pushRecent(t);
    const row = (k, v) => (v ? `<dt>${k}</dt><dd>${esc(v)}</dd>` : '');
    drawerBody.innerHTML = `
      <div class="crumbs">${t.path.map((p) => `<a href="#c=${encodeURIComponent(p.id)}" data-go="${esc(p.id)}">${esc(p.name)}</a>`).join('<span class="sep">›</span>')}</div>
      <h2>${favicon(t)} <span>${esc(t.name)}</span></h2>
      ${t.url ? `<div class="url">${esc(t.url)}</div>` : ''}
      ${badges(t, true)}
      ${t.desc ? `<p class="desc">${esc(t.desc)}</p>` : ''}
      <div class="actions">
        ${t.url ? `<a class="btn primary" href="${esc(t.url)}" target="_blank" rel="noopener noreferrer">Ouvrir le site ↗</a>` : ''}
        <button class="btn" data-fav="${esc(t.id)}">${state.favs.has(t.id) ? '★ Retirer des favoris' : '☆ Ajouter aux favoris'}</button>
        <button class="btn" data-action="copy-url">Copier l’URL</button>
        <button class="btn" data-action="case-add">🕵️ Ajouter au dossier</button>
        <button class="btn" data-action="share">Copier le lien de la fiche</button>
      </div>
      <dl>
        ${row('Idéal pour', t.bestFor)}
        ${row('Entrée', t.input)}
        ${row('Sortie', t.output)}
        ${row('Prix', LABELS.pricing[t.pricing] || t.pricing)}
        ${row('OpSec', LABELS.opsec[t.opsec])}
        ${row('Statut', LABELS.status[t.status] || t.status)}
        ${row('Rubrique', t.folder.name)}
        ${row('Source', t.source)}
        ${row('Inscription', t.regKnown ? (t.reg ? 'Requise' : 'Non requise') : '')}
      </dl>
      ${t.opsecNote ? `<div class="note"><b>Note OpSec :</b> ${esc(t.opsecNote)}</div>` : ''}
      ${t.edit ? `<div class="note"><b>Astuce :</b> l’URL doit être modifiée manuellement avec votre terme de recherche.</div>` : ''}
      ${t.dead ? `<div class="note warn-note"><b>Attention :</b> cet outil est signalé comme hors service ou abandonné.</div>` : ''}
    `;
    hookFavicons(drawerBody);
    drawer.classList.add('open');
    drawer.setAttribute('aria-hidden', 'false');
    if (push) writeHash();
  }

  function closeDrawer(push = true) {
    if (!currentTool) return;
    currentTool = null;
    drawer.classList.remove('open');
    drawer.setAttribute('aria-hidden', 'true');
    if (push) writeHash();
  }
  $('#drawerClose').addEventListener('click', () => closeDrawer());

  // ---------- Favoris ----------
  function toggleFav(id) {
    state.favs.has(id) ? state.favs.delete(id) : state.favs.add(id);
    store.set('osint-favs', [...state.favs]);
    updateFavCount();
    $$(`[data-fav="${CSS.escape(id)}"]`).forEach((el) => {
      const on = state.favs.has(id);
      if (el.classList.contains('star')) { el.classList.toggle('on', on); el.textContent = on ? '★' : '☆'; }
      else el.textContent = on ? '★ Retirer des favoris' : '☆ Ajouter aux favoris';
    });
    if (state.favOnly) render();
    toast(state.favs.has(id) ? 'Ajouté aux favoris' : 'Retiré des favoris');
  }
  function updateFavCount() {
    $('#favCount').textContent = state.favs.size;
    $('#favBtn').classList.toggle('on', state.favOnly);
  }

  // ---------- Délégation des clics ----------
  document.addEventListener('click', (e) => {
    const fav = e.target.closest('[data-fav]');
    if (fav) { e.preventDefault(); e.stopPropagation(); toggleFav(fav.dataset.fav); return; }
    if (e.target.closest('[data-stop]')) return;

    const go = e.target.closest('[data-go]');
    if (go) {
      e.preventDefault();
      const f = folders.get(go.dataset.go) || root;
      for (const p of pathOf(f)) if (p.folders.length) state.open.add(p.id);
      closeDrawer(false);
      goFolder(f);
      return;
    }
    const c = e.target.closest('.card[data-tool]');
    if (c) { openTool(tools.get(c.dataset.tool)); return; }

    const act = e.target.closest('[data-action]');
    if (!act) return;
    const a = act.dataset.action;
    if (a === 'reset') resetFilters();
    if (a === 'copy-url' && currentTool) copy(currentTool.url, 'URL copiée');
    if (a === 'share' && currentTool) copy(location.href, 'Lien de la fiche copié');
    if (a === 'export') {
      const md = TOOL_LIST.filter((t) => state.favs.has(t.id))
        .map((t) => `- [${t.name}](${t.url})${t.desc ? ' — ' + t.desc : ''}`).join('\n');
      copy(md, 'Favoris copiés au format Markdown');
    }
    if (a === 'clear-favs' && confirm('Retirer tous les favoris ?')) {
      state.favs.clear(); store.set('osint-favs', []); updateFavCount(); render();
    }
  });

  document.addEventListener('keydown', (e) => {
    if (e.key === 'Enter' && e.target.matches('.card[data-tool]')) openTool(tools.get(e.target.dataset.tool));
  });

  function copy(text, msg) {
    navigator.clipboard?.writeText(text).then(() => toast(msg), () => toast('Copie impossible'));
  }
  let toastTimer;
  function toast(msg) {
    const el = $('#toast');
    el.textContent = msg;
    el.classList.add('show');
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => el.classList.remove('show'), 1800);
  }

  // ---------- Filtres ----------
  $('#filters').addEventListener('click', (e) => {
    const chip = e.target.closest('.chip');
    if (!chip) return;
    const set = state.filters[chip.closest('[data-filter]').dataset.filter];
    const v = chip.dataset.value;
    set.has(v) ? set.delete(v) : set.add(v);
    chip.classList.toggle('on', set.has(v));
    render();
  });
  $('#hideDown').checked = state.hideDown;
  $('#hideDown').addEventListener('change', (e) => { state.hideDown = e.target.checked; store.set('osint-hide-down', state.hideDown); render(); });
  $('#resetFilters').addEventListener('click', resetFilters);

  function activeFilterCount() {
    const F = state.filters;
    return F.pricing.size + F.opsec.size + F.flags.size + F.source.size;
  }
  function resetFilters() {
    Object.values(state.filters).forEach((s) => s.clear());
    $$('.chip.on').forEach((c) => c.classList.remove('on'));
    render();
  }

  // ---------- Recherche ----------
  const qInput = $('#q');
  let qTimer;
  qInput.addEventListener('input', () => {
    clearTimeout(qTimer);
    qTimer = setTimeout(() => { state.q = qInput.value.trim(); writeHash(true); render(); }, 120);
  });
  document.addEventListener('keydown', (e) => {
    const typing = /^(INPUT|TEXTAREA|SELECT)$/.test(document.activeElement?.tagName);
    if (e.key === '/' && !typing) { e.preventDefault(); qInput.focus(); qInput.select(); }
    if (e.key === 'Escape') {
      if (currentTool) closeDrawer();
      else if (document.activeElement === qInput && qInput.value) { qInput.value = ''; state.q = ''; writeHash(true); render(); }
      else closeMobileMenu();
    }
  });

  // ---------- Barre supérieure ----------
  $('#favBtn').addEventListener('click', () => { state.favOnly = !state.favOnly; updateFavCount(); setView('list'); render(); });
  $('#randomBtn').addEventListener('click', () => {
    const pool = filtered(TOOL_LIST);
    if (pool.length) openTool(pool[Math.floor(Math.random() * pool.length)]);
  });
  $('#themeBtn').addEventListener('click', () => {
    const t = document.documentElement.dataset.theme === 'dark' ? 'light' : 'dark';
    document.documentElement.dataset.theme = t;
    try { localStorage.setItem('osint-theme', t); } catch { /* ignore */ }
  });
  $('#homeLink').addEventListener('click', (e) => {
    e.preventDefault();
    qInput.value = ''; state.q = ''; state.favOnly = false; updateFavCount();
    closeDrawer(false); goFolder(root);
  });
  $$('.views button').forEach((b) => b.addEventListener('click', () => { setView(b.dataset.view); render(); writeHash(true); }));

  const sidebar = $('#sidebar');
  const scrim = $('#scrim');
  $('#menuBtn').addEventListener('click', () => { sidebar.classList.toggle('open'); scrim.classList.toggle('show'); });
  scrim.addEventListener('click', closeMobileMenu);
  function closeMobileMenu() { sidebar.classList.remove('open'); scrim.classList.remove('show'); }

  function setView(v) {
    state.view = v;
    $$('.views button').forEach((b) => b.classList.toggle('active', b.dataset.view === v));
    $('#listView').hidden = v !== 'list';
    $('#treeView').hidden = v !== 'tree';
    $('#caseView').hidden = v !== 'case';
    $('#caseBtn').classList.toggle('on', v === 'case');
  }

  // ---------- Navigation / URL ----------
  function goFolder(f) {
    state.folder = f;
    state.shared = null;
    if (state.view === 'case') setView('list');
    state.favOnly = false;
    updateFavCount();
    if (state.q) { state.q = ''; qInput.value = ''; }
    writeHash();
    render();
    if (state.view === 'list') window.scrollTo({ top: 0 });
  }

  function writeHash(replace = false) {
    const p = new URLSearchParams();
    if (state.folder !== root) p.set('c', state.folder.id);
    if (state.q) p.set('q', state.q);
    if (state.view !== 'list') p.set('v', state.view);
    if (currentTool) p.set('t', currentTool.id);
    const h = p.toString() ? '#' + p.toString() : location.pathname + location.search;
    if (h === location.hash || (!p.toString() && !location.hash)) return;
    replace ? history.replaceState(null, '', h) : history.pushState(null, '', h);
  }

  function readHash() {
    const p = new URLSearchParams(location.hash.slice(1));
    state.folder = folders.get(p.get('c') || '') || root;
    for (const x of pathOf(state.folder)) if (x.folders.length) state.open.add(x.id);
    state.q = p.get('q') || '';
    qInput.value = state.q;
    setView(['tree', 'case'].includes(p.get('v')) ? p.get('v') : 'list');
    const shared = (p.get('favs') || '').split(',').map((id) => tools.get(id)).filter(Boolean);
    state.shared = shared.length ? shared : null;
    if (state.shared) setView('list');
    const t = tools.get(p.get('t') || '');
    t ? openTool(t, false) : closeDrawer(false);
  }
  window.addEventListener('popstate', () => { readHash(); render(); });

  // ---------- Vue arbre (D3) ----------
  const tree = { svg: null, g: null, zoom: null, root: null, key: '' };

  function treeData() {
    const terms = fold(state.q).split(/\s+/).filter(Boolean);
    const match = (t) => !terms.length || scoreTool(t, terms) > 0;
    const rec = (f) => {
      const children = [
        ...f.folders.map(rec).filter(Boolean),
        ...filtered(f.tools).filter(match).map((t) => ({ name: t.name, tool: t })),
      ];
      if (!children.length && f !== root) return null;
      return { name: f === root ? 'OSINT Atlas' : f.name, folder: f, children };
    };
    return rec(state.folder === root || state.q ? root : state.folder) || { name: 'Aucun résultat', children: [] };
  }

  function renderTree() {
    if (!window.d3) {
      $('#treeSvg').outerHTML = '<div class="empty-state" id="treeSvg"><p>La vue arbre nécessite la bibliothèque D3 (connexion internet requise).</p></div>';
      return;
    }
    const d3 = window.d3;
    const svgEl = $('#treeSvg');
    if (!tree.svg) {
      tree.svg = d3.select(svgEl);
      tree.g = tree.svg.append('g');
      tree.gl = tree.g.append('g');
      tree.gn = tree.g.append('g');
      tree.zoom = d3.zoom().scaleExtent([0.15, 3]).on('zoom', (e) => tree.g.attr('transform', e.transform));
      tree.svg.call(tree.zoom).on('dblclick.zoom', null);
    }
    const key = [state.folder.id, state.q, state.hideDown, state.favOnly, ...Object.values(state.filters).map((s) => [...s].join())].join('|');
    if (key !== tree.key) {
      tree.key = key;
      tree.gn.selectAll('*').remove();
      tree.gl.selectAll('*').remove();
      tree.root = d3.hierarchy(treeData());
      tree.root.x0 = 0; tree.root.y0 = 0;
      const expandAll = !!state.q || state.favOnly;
      tree.root.descendants().forEach((d) => {
        if (d.children && d.depth >= 1 && !expandAll) { d._children = d.children; d.children = null; }
      });
      updateTree(tree.root, true);
      centerTree();
    }
  }

  function updateTree(source, instant = false) {
    const d3 = window.d3;
    const layout = d3.tree().nodeSize([22, 250]);
    layout(tree.root);
    const nodes = tree.root.descendants();
    const links = tree.root.links();
    const dur = instant ? 0 : 280;
    const terms = fold(state.q).split(/\s+/).filter(Boolean);

    const node = tree.gn.selectAll('g.tnode').data(nodes, (d) => d.data.tool ? 't:' + d.data.tool.id : 'f:' + d.data.folder.id);
    const enter = node.enter().append('g')
      .attr('class', (d) => 'tnode' + (d.data.tool ? ' tool' : ' folder') + (d.data.tool?.dead ? ' dead' : '') + (terms.length && d.data.tool ? ' hit' : ''))
      .attr('transform', () => `translate(${source.y0},${source.x0})`)
      .on('click', (e, d) => {
        if (d.data.tool) { openTool(d.data.tool); return; }
        if (d.children) { d._children = d.children; d.children = null; }
        else if (d._children) { d.children = d._children; d._children = null; }
        updateTree(d);
      });
    enter.append('circle').attr('r', (d) => (d.data.tool ? 3.5 : 5.5));
    enter.append('text')
      .attr('dy', '0.32em')
      .attr('x', (d) => (d.data.tool ? 8 : -10))
      .attr('text-anchor', (d) => (d.data.tool ? 'start' : 'end'))
      .text((d) => d.data.tool ? d.data.name : `${d.data.name} (${countLeaves(d)})`);
    enter.append('title').text((d) => d.data.tool ? (d.data.tool.desc || d.data.tool.url) : d.data.name);

    const merged = enter.merge(node);
    merged.transition().duration(dur).attr('transform', (d) => `translate(${d.y},${d.x})`);
    merged.select('circle').style('fill', (d) => (d._children ? 'var(--accent)' : 'var(--panel)'));

    node.exit().transition().duration(dur).attr('transform', () => `translate(${source.y},${source.x})`).remove();

    const link = tree.gl.selectAll('path.tlink').data(links, (d) => (d.target.data.tool ? 't:' + d.target.data.tool.id : 'f:' + d.target.data.folder.id));
    const diag = d3.linkHorizontal().x((d) => d.y).y((d) => d.x);
    const linkEnter = link.enter().append('path').attr('class', 'tlink')
      .attr('d', () => { const o = { x: source.x0, y: source.y0 }; return diag({ source: o, target: o }); });
    linkEnter.merge(link).transition().duration(dur).attr('d', diag);
    link.exit().transition().duration(dur).attr('d', () => { const o = { x: source.x, y: source.y }; return diag({ source: o, target: o }); }).remove();

    nodes.forEach((d) => { d.x0 = d.x; d.y0 = d.y; });
  }

  function countLeaves(d) {
    let n = 0;
    (function walk(x) { const k = x.children || x._children; if (!k) { if (x.data.tool) n++; return; } k.forEach(walk); })(d);
    return n;
  }

  function centerTree() {
    const d3 = window.d3;
    const r = $('#treeSvg').getBoundingClientRect();
    const xs = tree.root.descendants().map((d) => d.x);
    const mid = (Math.min(...xs) + Math.max(...xs)) / 2;
    tree.svg.transition().duration(300).call(tree.zoom.transform, d3.zoomIdentity.translate(Math.max(220, r.width * 0.22), r.height / 2 - mid));
  }

  $('#treeExpand').addEventListener('click', () => {
    (function expand(d) {
      if (d._children) { d.children = d._children; d._children = null; }
      d.children?.forEach(expand);
    })(tree.root);
    updateTree(tree.root); centerTree();
  });
  $('#treeCollapse').addEventListener('click', () => {
    tree.root.children?.forEach(function collapse(d) {
      if (d.children) { d.children.forEach(collapse); d._children = d.children; d.children = null; }
    });
    updateTree(tree.root); centerTree();
  });
  $('#treeCenter').addEventListener('click', centerTree);

  // =====================================================================
  //  MODE ENQUÊTE : lanceur (détection auto, liens directs, dorks) + dossier
  // =====================================================================
  const TYPES = {
    email: { label: 'Adresse e-mail', cat: 'email-address' },
    username: { label: 'Pseudo', cat: 'username' },
    domain: { label: 'Nom de domaine', cat: 'domain-name' },
    url: { label: 'URL', cat: 'domain-name' },
    ip: { label: 'Adresse IP', cat: 'ip-mac-address' },
    phone: { label: 'Téléphone', cat: 'telephone-numbers' },
    btc: { label: 'Adresse Bitcoin', cat: 'blockchain-cryptocurrency' },
    eth: { label: 'Adresse Ethereum', cat: 'blockchain-cryptocurrency' },
    name: { label: 'Nom / texte libre', cat: 'people-search-engines' },
  };

  function detectType(v) {
    v = v.trim();
    if (/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(v)) return 'email';
    if (/^https?:\/\//i.test(v)) return 'url';
    if (/^(25[0-5]|2[0-4]\d|1?\d?\d)(\.(25[0-5]|2[0-4]\d|1?\d?\d)){3}$/.test(v)) return 'ip';
    if (/^[0-9a-f]{0,4}(:[0-9a-f]{0,4}){2,7}$/i.test(v)) return 'ip';
    if (/^0x[a-f0-9]{40}$/i.test(v)) return 'eth';
    if (/^(bc1[a-z0-9]{25,62}|[13][a-km-zA-HJ-NP-Z1-9]{25,34})$/.test(v)) return 'btc';
    if (/^\+?[\d\s().-]{7,20}$/.test(v) && v.replace(/\D/g, '').length >= 7) return 'phone';
    if (/^([a-z0-9-]+\.)+[a-z]{2,}$/i.test(v)) return 'domain';
    if (/^@?[\w.-]{2,40}$/.test(v)) return 'username';
    return 'name';
  }

  const G = (q) => 'https://www.google.com/search?q=' + encodeURIComponent(q);
  const E = encodeURIComponent;

  // Liens directs vers des services publics, pré-remplis avec la cible.
  function directLinks(type, v) {
    const u = v.replace(/^@/, '');
    const digits = v.replace(/[^\d+]/g, '');
    const host = type === 'url' ? hostOf(v) : v.toLowerCase();
    const L = {
      email: [
        ['Have I Been Pwned', `https://haveibeenpwned.com/account/${E(v)}`, 'Fuites de données connues'],
        ['DeHashed', `https://dehashed.com/search?query=${E(v)}`, 'Bases de données fuitées'],
        ['Intelligence X', `https://intelx.io/?s=${E(v)}`, 'Fuites, pastes, darknet'],
        ['Domaine de l’adresse (WHOIS)', `https://who.is/whois/${E(v.split('@')[1] || '')}`, 'Qui possède le domaine'],
      ],
      username: [
        ['WhatsMyName', `https://whatsmyname.app/?q=${E(u)}`, 'Présence sur +600 sites'],
        ['GitHub', `https://github.com/${E(u)}`, 'Profil'],
        ['X / Twitter', `https://x.com/${E(u)}`, 'Profil'],
        ['Instagram', `https://www.instagram.com/${E(u)}/`, 'Profil'],
        ['Reddit', `https://www.reddit.com/user/${E(u)}`, 'Profil'],
        ['TikTok', `https://www.tiktok.com/@${E(u)}`, 'Profil'],
        ['YouTube', `https://www.youtube.com/@${E(u)}`, 'Chaîne'],
        ['Twitch', `https://www.twitch.tv/${E(u)}`, 'Chaîne'],
        ['Telegram', `https://t.me/${E(u)}`, 'Compte ou canal public'],
      ],
      domain: [
        ['WHOIS', `https://who.is/whois/${E(host)}`, 'Propriétaire et dates'],
        ['crt.sh', `https://crt.sh/?q=${E(host)}`, 'Certificats SSL → sous-domaines'],
        ['Wayback Machine', `https://web.archive.org/web/*/${host}`, 'Anciennes versions du site'],
        ['VirusTotal', `https://www.virustotal.com/gui/domain/${E(host)}`, 'Réputation, DNS, relations'],
        ['urlscan.io', `https://urlscan.io/domain/${E(host)}`, 'Scans et captures'],
        ['SecurityTrails', `https://securitytrails.com/domain/${E(host)}/dns`, 'Historique DNS'],
        ['BuiltWith', `https://builtwith.com/${E(host)}`, 'Technologies utilisées'],
        ['Shodan', `https://www.shodan.io/search?query=${E('hostname:' + host)}`, 'Services exposés'],
      ],
      ip: [
        ['Shodan', `https://www.shodan.io/host/${E(v)}`, 'Ports et services exposés'],
        ['Censys', `https://search.censys.io/hosts/${E(v)}`, 'Services et certificats'],
        ['AbuseIPDB', `https://www.abuseipdb.com/check/${E(v)}`, 'Signalements d’abus'],
        ['GreyNoise', `https://viz.greynoise.io/ip/${E(v)}`, 'Scanner ou bruit d’Internet ?'],
        ['VirusTotal', `https://www.virustotal.com/gui/ip-address/${E(v)}`, 'Réputation'],
        ['ipinfo.io', `https://ipinfo.io/${E(v)}`, 'Géolocalisation, ASN'],
      ],
      phone: [
        ['Google (numéro exact)', G(`"${v}"`), 'Mentions publiques'],
        ['Google (sans espaces)', G(`"${digits}"`), 'Autre format'],
        ['WhatsApp', `https://wa.me/${E(digits.replace('+', ''))}`, 'Vérifie si un compte existe'],
      ],
      btc: [
        ['mempool.space', `https://mempool.space/address/${E(v)}`, 'Transactions'],
        ['Blockchain.com', `https://www.blockchain.com/explorer/addresses/btc/${E(v)}`, 'Solde et historique'],
      ],
      eth: [
        ['Etherscan', `https://etherscan.io/address/${E(v)}`, 'Transactions, tokens'],
      ],
      name: [
        ['Google', G(`"${v}"`), 'Recherche exacte'],
        ['LinkedIn', `https://www.linkedin.com/search/results/people/?keywords=${E(v)}`, 'Profils pro (connexion requise)'],
        ['Bing', `https://www.bing.com/search?q=${E('"' + v + '"')}`, 'Autre moteur'],
      ],
    };
    if (type === 'url') {
      return [
        ['Wayback Machine (page)', `https://web.archive.org/web/*/${v}`, 'Archives de cette page'],
        ['urlscan.io', `https://urlscan.io/search/#${E('page.url:"' + v + '"')}`, 'Scans de cette URL'],
        ...L.domain,
      ];
    }
    return L[type] || [];
  }

  // Requêtes Google avancées (dorks) adaptées au type.
  function dorks(type, v) {
    const host = type === 'url' ? hostOf(v) : v;
    const u = v.replace(/^@/, '');
    const D = {
      email: [`"${v}"`, `"${v}" site:pastebin.com`, `"${v}" (filetype:pdf OR filetype:xlsx OR filetype:docx OR filetype:csv)`, `"${v}" site:github.com`, `"${v}" (site:linkedin.com OR site:facebook.com)`],
      username: [`"${u}"`, `inurl:"${u}"`, `"${u}" site:reddit.com`, `"${u}" (site:pastebin.com OR site:github.com)`, `"@${u}"`],
      domain: [`site:${host}`, `site:*.${host} -site:www.${host}`, `site:${host} (filetype:pdf OR filetype:docx OR filetype:xlsx)`, `site:${host} (inurl:login OR inurl:admin OR inurl:dashboard)`, `site:${host} (ext:env OR ext:log OR ext:sql OR ext:bak)`, `"${host}" -site:${host}`, `site:pastebin.com "${host}"`],
      ip: [`"${v}"`, `"${v}" site:pastebin.com`],
      phone: [`"${v}"`, `"${v.replace(/\D/g, '')}"`, `"${v}" (site:facebook.com OR site:linkedin.com)`],
      btc: [`"${v}"`], eth: [`"${v}"`],
      name: [`"${v}"`, `"${v}" site:linkedin.com/in`, `"${v}" (filetype:pdf OR filetype:docx)`, `"${v}" (site:facebook.com OR site:instagram.com)`, `"${v}" (cv OR resume OR curriculum)`],
    };
    return D[type === 'url' ? 'domain' : type] || [];
  }

  // ---------- Dossier d'enquête (persistant) ----------
  const emptyCase = () => ({ target: '', type: '', notes: '', items: [], created: new Date().toISOString() });
  state.case = store.get('osint-case', null) || emptyCase();
  state.launch = { value: '', type: '' };
  const saveCase = () => store.set('osint-case', state.case);

  function addToCase(item) {
    const key = item.toolId || item.url;
    if (state.case.items.some((i) => (i.toolId || i.url) === key)) { toast('Déjà dans le dossier'); return; }
    state.case.items.push({ ...item, done: false, note: '' });
    saveCase();
    updateCaseCount();
    toast('Ajouté au dossier d’enquête');
  }
  function updateCaseCount() {
    const el = $('#caseCount');
    if (el) el.textContent = state.case.items.length ? state.case.items.length : '';
  }

  const caseView = $('#caseView');
  function renderCase() {
    const L = state.launch;
    const type = L.value ? (L.type || detectType(L.value)) : '';
    let html = `<h1 class="page-title">🕵️ Mode enquête</h1>
      <p class="page-sub">Entrez une cible : le type est détecté automatiquement, puis vous obtenez des liens prêts à l’emploi, des requêtes Google avancées et les meilleurs outils de l’annuaire.</p>
      <form class="launcher" id="launcher" autocomplete="off">
        <input id="launchInput" value="${esc(L.value)}" placeholder="ex. jean.dupont@mail.com, @pseudo, exemple.fr, 8.8.8.8, +33 6 12 34 56 78…" spellcheck="false">
        <select id="launchType" aria-label="Type de cible">
          <option value="">Détection auto${L.value && !L.type ? ' (' + esc(TYPES[type].label) + ')' : ''}</option>
          ${Object.entries(TYPES).map(([k, t]) => `<option value="${k}"${L.type === k ? ' selected' : ''}>${esc(t.label)}</option>`).join('')}
        </select>
        <button class="btn primary" type="submit">Analyser</button>
      </form>`;

    if (L.value) {
      const v = L.value;
      const links = directLinks(type, v);
      const dk = dorks(type, v);
      const cat = folders.get(TYPES[type].cat);
      const recos = cat ? filtered(allTools(cat)).filter((t) => !t.dead)
        .sort((a, b) => (a.opsec === 'passive' ? 0 : 1) - (b.opsec === 'passive' ? 0 : 1) || (a.pricing === 'free' ? 0 : 1) - (b.pricing === 'free' ? 0 : 1))
        .slice(0, 9) : [];
      html += `<div class="launch-head"><span class="badge type-badge">${esc(TYPES[type].label)}</span>
          <code>${esc(v)}</code>
          ${state.case.target !== v ? `<button class="btn" data-action="case-target" data-value="${esc(v)}" data-type="${type}">Définir comme cible du dossier</button>` : ''}
        </div>
        <div class="launch-grid">
          <section class="panel">
            <h3>Liens directs <span class="n">${links.length}</span></h3>
            <ul class="link-list">${links.map(([n, url, d]) => `
              <li><a href="${esc(url)}" target="_blank" rel="noopener noreferrer"><b>${esc(n)}</b><span>${esc(d)}</span></a>
                <button class="mini" data-add-link="${esc(url)}" data-name="${esc(n)}" title="Ajouter au dossier">＋</button></li>`).join('')}
            </ul>
          </section>
          <section class="panel">
            <h3>Google dorks <span class="n">${dk.length}</span></h3>
            <ul class="link-list dork-list">${dk.map((q) => `
              <li><a href="${esc(G(q))}" target="_blank" rel="noopener noreferrer"><code>${esc(q)}</code></a>
                <button class="mini" data-copy="${esc(q)}" title="Copier la requête">⧉</button></li>`).join('')}
            </ul>
          </section>
        </div>
        ${recos.length ? `<h3 class="section-title">Outils recommandés de l’annuaire
            ${cat ? `<a class="n" href="#c=${encodeURIComponent(cat.id)}" data-go="${esc(cat.id)}">voir toute la catégorie « ${esc(cat.name)} » →</a>` : ''}</h3>
          ${grid(recos)}` : ''}`;
    }

    // Dossier
    const C = state.case;
    const done = C.items.filter((i) => i.done).length;
    const pct = C.items.length ? Math.round((done / C.items.length) * 100) : 0;
    html += `<h3 class="section-title">📁 Dossier en cours <span class="n">${done}/${C.items.length} vérifiés</span></h3>
      <section class="panel case">
        <div class="case-head">
          <label>Cible <input id="caseTarget" value="${esc(C.target)}" placeholder="Nom de l’enquête ou cible"></label>
          <div class="case-actions">
            <button class="btn primary" data-action="case-export" ${C.items.length || C.notes ? '' : 'disabled'}>⬇ Exporter le rapport (.md)</button>
            <button class="btn" data-action="case-new">Nouveau dossier</button>
          </div>
        </div>
        <div class="progress"><span style="width:${pct}%"></span></div>
        ${C.items.length ? `<ul class="case-items">${C.items.map((it, i) => `
          <li class="${it.done ? 'done' : ''}">
            <input type="checkbox" data-case-done="${i}" ${it.done ? 'checked' : ''} aria-label="Vérifié">
            <a href="${esc(it.url)}" target="_blank" rel="noopener noreferrer">${esc(it.name)}</a>
            ${it.toolId ? `<button class="mini" data-open-tool="${esc(it.toolId)}" title="Fiche">ℹ</button>` : ''}
            <input class="case-note" data-case-note="${i}" value="${esc(it.note)}" placeholder="Résultat, observation…">
            <button class="mini" data-case-del="${i}" title="Retirer">✕</button>
          </li>`).join('')}</ul>`
        : `<p class="muted">Ajoutez des outils avec le bouton <b>＋</b> ci-dessus ou « Ajouter au dossier » dans la fiche d’un outil.</p>`}
        <label class="notes-label">Notes générales
          <textarea id="caseNotes" rows="5" placeholder="Hypothèses, pistes, liens trouvés…">${esc(C.notes)}</textarea>
        </label>
        <p class="muted small">Le dossier est enregistré uniquement dans ce navigateur.</p>
      </section>`;

    caseView.innerHTML = html;
    hookFavicons(caseView);
  }

  caseView.addEventListener('submit', (e) => {
    if (e.target.id !== 'launcher') return;
    e.preventDefault();
    state.launch.value = $('#launchInput').value.trim();
    state.launch.type = $('#launchType').value;
    renderCase();
  });
  caseView.addEventListener('change', (e) => {
    if (e.target.id === 'launchType' && state.launch.value) { state.launch.type = e.target.value; renderCase(); }
    const d = e.target.dataset.caseDone;
    if (d !== undefined) { state.case.items[d].done = e.target.checked; saveCase(); renderCase(); }
  });
  caseView.addEventListener('input', (e) => {
    const n = e.target.dataset.caseNote;
    if (n !== undefined) { state.case.items[n].note = e.target.value; saveCase(); }
    if (e.target.id === 'caseTarget') { state.case.target = e.target.value; saveCase(); }
    if (e.target.id === 'caseNotes') { state.case.notes = e.target.value; saveCase(); renderCaseExportState(); }
  });
  function renderCaseExportState() {
    const b = $('[data-action="case-export"]', caseView);
    if (b) b.disabled = !(state.case.items.length || state.case.notes);
  }
  caseView.addEventListener('click', (e) => {
    const add = e.target.closest('[data-add-link]');
    if (add) { addToCase({ name: add.dataset.name, url: add.dataset.addLink }); renderCase(); return; }
    const cp = e.target.closest('[data-copy]');
    if (cp) { copy(cp.dataset.copy, 'Requête copiée'); return; }
    const del = e.target.closest('[data-case-del]');
    if (del) { state.case.items.splice(+del.dataset.caseDel, 1); saveCase(); updateCaseCount(); renderCase(); return; }
    const ot = e.target.closest('[data-open-tool]');
    if (ot && tools.get(ot.dataset.openTool)) openTool(tools.get(ot.dataset.openTool));
  });

  function caseReport() {
    const C = state.case;
    const done = C.items.filter((i) => i.done).length;
    const lines = [
      `# Rapport d'enquête OSINT — ${C.target || 'Sans titre'}`, '',
      `- **Créé le :** ${new Date(C.created).toLocaleString('fr-FR')}`,
      `- **Exporté le :** ${new Date().toLocaleString('fr-FR')}`,
      ...(C.type ? [`- **Type de cible :** ${TYPES[C.type]?.label || C.type}`] : []),
      `- **Progression :** ${done}/${C.items.length} sources vérifiées`, '',
      '## Notes', '', C.notes || '_Aucune note._', '',
      '## Sources consultées', '',
      ...C.items.map((i) => `- [${i.done ? 'x' : ' '}] [${i.name}](${i.url})${i.note ? ' — ' + i.note : ''}`),
      '', '---', '_Généré avec OSINT Atlas._',
    ];
    return lines.join('\n');
  }
  function download(name, text, type = 'text/markdown') {
    const a = document.createElement('a');
    a.href = URL.createObjectURL(new Blob([text], { type: type + ';charset=utf-8' }));
    a.download = name;
    document.body.appendChild(a);
    a.click();
    setTimeout(() => { URL.revokeObjectURL(a.href); a.remove(); }, 500);
  }

  document.addEventListener('click', (e) => {
    const act = e.target.closest('[data-action]');
    if (!act) return;
    const a = act.dataset.action;
    if (a === 'case-add' && currentTool) {
      addToCase({ toolId: currentTool.id, name: currentTool.name, url: currentTool.url });
      if (state.view === 'case') renderCase();
    }
    if (a === 'case-target') {
      state.case.target = act.dataset.value; state.case.type = act.dataset.type; saveCase(); renderCase();
      toast('Cible du dossier définie');
    }
    if (a === 'case-export') {
      const d = new Date().toISOString().slice(0, 10);
      download(`osint-rapport-${slug(state.case.target || 'dossier')}-${d}.md`, caseReport());
    }
    if (a === 'case-new' && (!state.case.items.length && !state.case.notes || confirm('Effacer le dossier en cours ? Pensez à exporter le rapport avant.'))) {
      state.case = emptyCase(); saveCase(); updateCaseCount(); renderCase();
    }
    if (a === 'share-favs') {
      const ids = TOOL_LIST.filter((t) => state.favs.has(t.id)).map((t) => t.id);
      copy(location.origin + location.pathname + '#favs=' + ids.map(encodeURIComponent).join(','), 'Lien de partage copié');
    }
    if (a === 'import-shared' && state.shared) {
      state.shared.forEach((t) => state.favs.add(t.id));
      store.set('osint-favs', [...state.favs]);
      updateFavCount();
      toast(`${state.shared.length} outils ajoutés aux favoris`);
      render();
    }
    if (a === 'backup-export') {
      const data = { app: 'osint-atlas', version: 1, favs: [...state.favs], case: state.case, recent: state.recent };
      download(`osint-atlas-sauvegarde-${new Date().toISOString().slice(0, 10)}.json`, JSON.stringify(data, null, 2), 'application/json');
    }
    if (a === 'backup-import') $('#importFile').click();
    if (a === 'clear-recent') { state.recent = []; store.set('osint-recent', []); render(); }
    if (a === 'shortcuts') showShortcuts();
  });

  // ---------- Historique ----------
  state.recent = store.get('osint-recent', []).filter((id) => tools.has(id));
  function pushRecent(t) {
    state.recent = [t.id, ...state.recent.filter((id) => id !== t.id)].slice(0, 12);
    store.set('osint-recent', state.recent);
  }

  // ---------- Import de sauvegarde ----------
  const importInput = document.createElement('input');
  importInput.type = 'file'; importInput.accept = 'application/json,.json'; importInput.id = 'importFile'; importInput.hidden = true;
  document.body.appendChild(importInput);
  importInput.addEventListener('change', async () => {
    const f = importInput.files[0];
    importInput.value = '';
    if (!f) return;
    try {
      const d = JSON.parse(await f.text());
      if (d.app !== 'osint-atlas') throw new Error('format');
      (d.favs || []).filter((id) => tools.has(id)).forEach((id) => state.favs.add(id));
      store.set('osint-favs', [...state.favs]);
      if (d.case && Array.isArray(d.case.items) && (!state.case.items.length || confirm('Remplacer le dossier d’enquête en cours par celui de la sauvegarde ?'))) {
        state.case = { ...emptyCase(), ...d.case, items: d.case.items.filter((i) => safeUrl(i.url)) };
        saveCase();
      }
      updateFavCount(); updateCaseCount(); render();
      toast('Sauvegarde importée');
    } catch {
      toast('Fichier de sauvegarde invalide');
    }
  });

  // ---------- Aide des raccourcis ----------
  const SHORTCUTS = [
    ['/', 'Rechercher'], ['Échap', 'Fermer / effacer'], ['e', 'Mode enquête'], ['l', 'Vue liste'],
    ['a', 'Vue arbre'], ['f', 'Favoris'], ['r', 'Outil au hasard'], ['t', 'Thème clair / sombre'], ['?', 'Cette aide'],
  ];
  function showShortcuts() {
    let m = $('#shortcuts');
    if (!m) {
      m = document.createElement('div');
      m.id = 'shortcuts'; m.className = 'modal';
      m.innerHTML = `<div class="modal-box" role="dialog" aria-label="Raccourcis clavier">
        <h3>Raccourcis clavier</h3>
        <dl>${SHORTCUTS.map(([k, d]) => `<dt><kbd>${esc(k)}</kbd></dt><dd>${esc(d)}</dd>`).join('')}</dl>
        <button class="btn" data-close-modal>Fermer</button></div>`;
      m.addEventListener('click', (e) => { if (e.target === m || e.target.closest('[data-close-modal]')) m.hidden = true; });
      document.body.appendChild(m);
    }
    m.hidden = false;
  }
  document.addEventListener('keydown', (e) => {
    const typing = /^(INPUT|TEXTAREA|SELECT)$/.test(document.activeElement?.tagName) || e.ctrlKey || e.metaKey || e.altKey;
    if (e.key === 'Escape') { const m = $('#shortcuts'); if (m) m.hidden = true; }
    if (typing) return;
    const go = (v) => { state.favOnly = false; updateFavCount(); setView(v); render(); writeHash(true); };
    if (e.key === '?') showShortcuts();
    else if (e.key === 'e') go('case');
    else if (e.key === 'l') go('list');
    else if (e.key === 'a') go('tree');
    else if (e.key === 'f') $('#favBtn').click();
    else if (e.key === 'r') $('#randomBtn').click();
    else if (e.key === 't') $('#themeBtn').click();
  });

  // ---------- Hors-ligne (PWA) ----------
  if ('serviceWorker' in navigator && location.protocol.startsWith('http')) {
    window.addEventListener('load', () => navigator.serviceWorker.register('sw.js').catch(() => {}));
  }

  // ---------- Rendu global ----------
  function render() {
    $('#resetFilters').hidden = activeFilterCount() === 0;
    renderSidebar();
    if (state.view === 'list') renderList();
    else if (state.view === 'case') renderCase();
    else renderTree();
  }

  readHash();
  updateFavCount();
  updateCaseCount();
  $('#caseBtn').addEventListener('click', () => { state.favOnly = false; updateFavCount(); setView(state.view === 'case' ? 'list' : 'case'); render(); writeHash(true); });
  document.addEventListener('click', (e) => {
    const v = e.target.closest('[data-view-go]');
    if (v) { setView(v.dataset.viewGo); render(); writeHash(true); window.scrollTo({ top: 0 }); }
    const ot = e.target.closest('.recent-chip[data-open-tool]');
    if (ot) openTool(tools.get(ot.dataset.openTool));
  });
  render();
  // D3 est chargé en "defer" depuis un CDN : la vue arbre se rend dès qu'il est prêt.
  window.addEventListener('load', () => { if (state.view === 'tree') render(); });
})();
