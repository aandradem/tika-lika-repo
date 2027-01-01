const STORAGE_FAVS_KEY = 'tika_play_favorites_v1';
const STORAGE_RECENT_KEY = 'tika_play_recent_v1';
const STORAGE_PROGRESS_KEY = 'tika_play_progress_v1';
const STORAGE_VIEW_KEY = 'tika_play_view_mode_v1';
const SHELF_PREVIEW_LIMIT = 24;

const TAB_ENDPOINTS = {
  home: './data/home.json',
  canais: './data/canais.json',
  filmes: './data/filmes/index.json',
  series: './data/series/index.json'
};
const FALLBACK_ENDPOINTS = {
  filmes: './data/filmes.json',
  series: './data/series.json'
};

const REMOTE_MANIFEST_URL = 'https://raw.githubusercontent.com/aandradem/catalogo/refs/heads/gh-pages/ssiptv/manifest.json';
const ADULT_TEXT_RE = /(\b(xxx|porn|porno|pornô|hentai|cam4|chaturbate|onlyfans|nsfw)\b|\+18|18\+)/i;

const CATEGORY_RULES = [
  { root: '24 Horas', match: /^(24h|24\s*horas)\b/i },
  { root: 'Globo', match: /^globo\b/i },
  { root: 'Portugal', match: /^portugal\b/i },
  { root: 'Esportes & PPV', match: /\b(espn|sportv|sportynet|premiere|combate|ufc|nba|max.*tnt|goat|cazetv|esportes|eventos do dia)\b/i },
  { root: 'Canais Premium', match: /\b(telecine|hbo|disney|prime video|paramount)\b/i },
  { root: 'Abertos & Variedades', match: /\b(canais|band|record|sbt|noticias|notícias|variedades|infantil|documentarios|documentários|musica|música|religiosos|radios|rádios)\b/i }
];

const COPY_BY_TAB = {
  home: { titulo: 'Início', unidade: ['título', 'títulos'], busca: 'Buscar em todo o catálogo...', vazio: 'Nenhum título disponível.' },
  canais: { titulo: 'TV ao vivo', unidade: ['canal', 'canais'], busca: 'Buscar canais ao vivo...', vazio: 'Nenhum canal encontrado.' },
  filmes: { titulo: 'Filmes', unidade: ['filme', 'filmes'], busca: 'Buscar filmes...', vazio: 'Nenhum filme encontrado.' },
  series: { titulo: 'Séries', unidade: ['série', 'séries'], busca: 'Buscar séries...', vazio: 'Nenhuma série encontrada.' },
  favoritos: { titulo: 'Minha lista', unidade: ['item', 'itens'], busca: 'Buscar na minha lista...', vazio: 'A sua lista está vazia.' }
};

const state = {
  tabsMeta: [
    { id: 'home', nome: 'Início', icone: '🏠' },
    { id: 'canais', nome: 'Canais', icone: '📺' },
    { id: 'filmes', nome: 'Filmes', icone: '🎬' },
    { id: 'series', nome: 'Séries', icone: '🎞️' }
  ],
  activeTab: 'home',
  activeCategory: 'ALL',
  activeSubcategory: 'ALL',
  treeFilter: '',
  openTreeGroups: new Set(),
  viewMode: 'carousel',
  searchQuery: '',
  favorites: new Set(),
  recentIds: [],
  progress: {},
  expandedShelves: new Set(),
  loadedTabs: new Map(),
  categoryIndexState: new Map(),
  remoteManifest: null,
  epgMap: null,
  heroItem: null,
  detailItem: null,
  currentItem: null,
  currentSeasons: [],
  currentSeasonIndex: 0,
  currentEpisodeIndex: 0,
  currentSourceIndex: 0,
  currentSourcesList: [],
  hls: null,
  toastTimer: null,
  lastSaveTs: 0
};

const els = {
  sidebar: document.getElementById('sidebar'),
  sidebarBackdrop: document.getElementById('sidebarBackdrop'),
  btnToggleSidebar: document.getElementById('btnToggleSidebar'),
  sidebarNav: document.getElementById('sidebarNav'),
  heroBanner: document.getElementById('heroBanner'),
  heroBackdrop: document.getElementById('heroBackdrop'),
  heroBadge: document.getElementById('heroBadge'),
  heroTitle: document.getElementById('heroTitle'),
  heroMeta: document.getElementById('heroMeta'),
  btnHeroPlay: document.getElementById('btnHeroPlay'),
  btnHeroFav: document.getElementById('btnHeroFav'),
  sectionTitle: document.getElementById('sectionTitle'),
  sectionCount: document.getElementById('sectionCount'),
  btnViewToggle: document.getElementById('btnViewToggle'),
  shelvesContainer: document.getElementById('shelvesContainer'),
  btnLoadMorePart: document.getElementById('btnLoadMorePart'),
  searchInput: document.getElementById('searchInput'),
  clearSearch: document.getElementById('clearSearch'),
  detailModal: document.getElementById('detailModal'),
  detailBackdrop: document.getElementById('detailBackdrop'),
  btnCloseDetail: document.getElementById('btnCloseDetail'),
  detailTitle: document.getElementById('detailTitle'),
  detailBadges: document.getElementById('detailBadges'),
  detailSynopsis: document.getElementById('detailSynopsis'),
  detailSpecs: document.getElementById('detailSpecs'),
  btnDetailPlay: document.getElementById('btnDetailPlay'),
  btnDetailFav: document.getElementById('btnDetailFav'),
  detailEpisodes: document.getElementById('detailEpisodes'),
  detailSeasonSelect: document.getElementById('detailSeasonSelect'),
  detailEpisodeSelect: document.getElementById('detailEpisodeSelect'),
  playerModal: document.getElementById('playerModal'),
  btnClosePlayer: document.getElementById('btnClosePlayer'),
  playerTitle: document.getElementById('playerTitle'),
  playerSourceBadge: document.getElementById('playerSourceBadge'),
  playerEpgInfo: document.getElementById('playerEpgInfo'),
  btnSources: document.getElementById('btnSources'),
  sourcesMenu: document.getElementById('sourcesMenu'),
  btnFavModal: document.getElementById('btnFavModal'),
  btnPip: document.getElementById('btnPip'),
  btnFullscreen: document.getElementById('btnFullscreen'),
  episodesBar: document.getElementById('episodesBar'),
  seasonSelect: document.getElementById('seasonSelect'),
  episodeSelect: document.getElementById('episodeSelect'),
  btnNextEpisode: document.getElementById('btnNextEpisode'),
  videoElement: document.getElementById('videoElement'),
  playerLoader: document.getElementById('playerLoader'),
  loaderMessage: document.getElementById('loaderMessage'),
  playerToast: document.getElementById('playerToast')
};

const formatCount = (n, tabId = state.activeTab) => {
  const [s, p] = COPY_BY_TAB[tabId]?.unidade || ['item', 'itens'];
  return `${n} ${n === 1 ? s : p}`;
};

function sanitizeUrl(url) {
  const u = String(url || '').trim();
  if (!u || /exemplo\.com/i.test(u)) return '';
  if (u.startsWith('.http://')) return u.slice(1);
  if (u.startsWith('.https://')) return u.slice(1);
  return u;
}

const isPlayableMediaUrl = (u) => /^(https?:\/\/|\.{0,2}\/)/i.test(u);
const isAdultItem = (item, shelfTitle = '') => Boolean(
  item?.restrito || item?.tipo === 'restrito' || ADULT_TEXT_RE.test(`${item?.nome || item?.title || ''} ${shelfTitle}`)
);

function cleanLabel(text) {
  return String(text || '')
    .trim()
    .replace(/\s+/g, ' ')
    .replace(/^documentário$/i, 'Documentários')
    .replace(/^variados$/i, 'Variedades');
}

function splitCategoryTree(rawGroup, fallbackTitle) {
  const base = cleanLabel(rawGroup);
  if (!base) return { categoria: fallbackTitle, subcategoria: 'Geral' };

  const parts = base
    .split(/\s*(?:\||\/|::|•|—|–)\s*/)
    .map(cleanLabel)
    .filter(Boolean)
    .filter((p, i, arr) => i === 0 || p.toLowerCase() !== arr[i - 1].toLowerCase());

  if (parts.length >= 2) return { categoria: parts[0], subcategoria: parts.slice(1).join(' · ') };

  const single = parts[0];
  for (const rule of CATEGORY_RULES) {
    if (rule.match.test(single)) {
      const sub = cleanLabel(single.replace(rule.match, '').replace(/^[\s|:-]+/, ''));
      return { categoria: rule.root, subcategoria: sub || single };
    }
  }
  return { categoria: single, subcategoria: 'Geral' };
}

function buildCategoryTree(items) {
  const tree = new Map();
  for (const item of items) {
    const cat = item.categoria || 'Geral';
    const sub = item.subcategoria || 'Geral';
    if (!tree.has(cat)) tree.set(cat, { total: 0, subs: new Map() });
    const node = tree.get(cat);
    node.total += 1;
    node.subs.set(sub, (node.subs.get(sub) || 0) + 1);
  }
  return [...tree.entries()]
    .sort((a, b) => b[1].total - a[1].total)
    .map(([categoria, node]) => ({
      categoria,
      total: node.total,
      subcategorias: [...node.subs.entries()]
        .sort((a, b) => b[1] - a[1])
        .map(([subcategoria, total]) => ({ subcategoria, total }))
    }));
}

function buildShelvesFromItems(items, fallbackTitle) {
  const groups = new Map();
  for (const item of items) {
    const label = item.subcategoria && item.subcategoria !== 'Geral'
      ? `${item.categoria} · ${item.subcategoria}`
      : (item.categoria || item.grupo || fallbackTitle);
    if (!groups.has(label)) groups.set(label, []);
    groups.get(label).push(item);
  }
  return [...groups.entries()]
    .sort((a, b) => b[1].length - a[1].length)
    .map(([titulo, itens]) => ({ titulo, itens }));
}

function loadUserStorage() {
  try { state.favorites = new Set(JSON.parse(localStorage.getItem(STORAGE_FAVS_KEY) || '[]')); } catch { state.favorites = new Set(); }
  try { state.recentIds = JSON.parse(localStorage.getItem(STORAGE_RECENT_KEY) || '[]'); } catch { state.recentIds = []; }
  try { state.progress = JSON.parse(localStorage.getItem(STORAGE_PROGRESS_KEY) || '{}') || {}; } catch { state.progress = {}; }
  state.viewMode = localStorage.getItem(STORAGE_VIEW_KEY) === 'grid' ? 'grid' : 'carousel';
}

const saveFavorites = () => localStorage.setItem(STORAGE_FAVS_KEY, JSON.stringify([...state.favorites]));

function pushRecent(itemId) {
  state.recentIds = [itemId, ...state.recentIds.filter((id) => id !== itemId)].slice(0, 12);
  localStorage.setItem(STORAGE_RECENT_KEY, JSON.stringify(state.recentIds));
}

function progressKey(item, epTitle = '') { return epTitle ? `${item.id}::${epTitle}` : item.id; }

function saveProgress(force = false) {
  const item = state.currentItem;
  if (!item || item.tipo === 'canal') return;
  const video = els.videoElement;
  if (!video || !video.duration || !Number.isFinite(video.duration) || video.duration < 15) return;
  const now = Date.now();
  if (!force && now - state.lastSaveTs < 4000) return;
  state.lastSaveTs = now;
  const ep = getCurrentEpisode();
  const key = progressKey(item, ep?.titulo || '');
  state.progress[key] = { time: Math.floor(video.currentTime), duration: Math.floor(video.duration) };
  localStorage.setItem(STORAGE_PROGRESS_KEY, JSON.stringify(state.progress));
}

function getProgressPct(item) {
  if (!item || item.tipo === 'canal') return 0;
  const entries = Object.entries(state.progress)
    .filter(([k]) => k === item.id || k.startsWith(`${item.id}::`))
    .map(([, v]) => v);
  if (!entries.length) return 0;
  const best = entries.sort((a, b) => (b.time || 0) - (a.time || 0))[0];
  if (!best.duration) return 0;
  return Math.min(100, Math.max(0, Math.round((best.time / best.duration) * 100)));
}

const normalizeSources = (item) => {
  const raw = Array.isArray(item.fontes) && item.fontes.length
    ? item.fontes
    : Array.isArray(item.sources) && item.sources.length
      ? item.sources.map((url, i) => ({ nome: `Fonte ${i + 1}`, url }))
      : Array.isArray(item.urls) && item.urls.length
        ? item.urls.map((url, i) => ({ nome: `Fonte ${i + 1}`, url }))
        : item.url
          ? [{ nome: 'Principal', url: item.url }]
          : [];
  return raw
    .map((f, i) => ({ nome: f?.nome || `Fonte ${i + 1}`, url: sanitizeUrl(typeof f === 'string' ? f : f?.url) }))
    .filter((f) => isPlayableMediaUrl(f.url));
};

function normalizeSeasons(item) {
  if (Array.isArray(item.temporadas) && item.temporadas.length) {
    return item.temporadas.map((t, sIdx) => ({
      nome: t.nome || t.titulo || `Temporada ${t.numero || sIdx + 1}`,
      episodios: (t.episodios || [])
        .filter((ep) => ep && (Array.isArray(ep.fontes) || Array.isArray(ep.urls) || ep.url))
        .map((ep, eIdx) => ({ titulo: ep.titulo || ep.nome || `Episódio ${eIdx + 1}`, fontes: normalizeSources(ep) }))
    }));
  }
  return [];
}

function normalizeItems(rawItems, defaultType) {
  if (!Array.isArray(rawItems)) return [];
  return rawItems
    .map((item, idx) => {
      const temporadas = normalizeSeasons(item);
      const tipo = item.tipo || item.kind || (temporadas.length ? 'serie' : defaultType);
      const grupo = item.grupo || item.categoria || item.category || '';
      const tree = splitCategoryTree(
        grupo,
        COPY_BY_TAB[defaultType === 'filme' ? 'filmes' : defaultType === 'serie' ? 'series' : 'canais']?.titulo || 'Geral'
      );
      return {
        id: item.id || `${defaultType}-${idx}`,
        tvg_id: item.tvg_id || '',
        tipo,
        restrito: Boolean(item.restrito || tipo === 'restrito'),
        nome: item.nome || item.titulo || item.title || item.serie || 'Sem título',
        grupo,
        categoria: tree.categoria,
        subcategoria: tree.subcategoria,
        qualidade: item.qualidade || item.quality || '',
        audio: item.audio || '',
        logo: sanitizeUrl(item.logo || item.poster || item.capa || ''),
        banner: sanitizeUrl(item.banner || item.backdrop || item.logo || item.poster || item.capa || ''),
        sinopse: item.sinopse || item.descricao || item.synopsis || '',
        ano: item.ano || item.year || '',
        ficha_tecnica: item.ficha_tecnica || {},
        fontes: normalizeSources(item),
        temporadas
      };
    })
    .filter((item) => !isAdultItem(item));
}

function normalizeShelves(rawShelves, defaultType, fallbackTitle) {
  if (!Array.isArray(rawShelves) || !rawShelves.length) return [];
  if (!Array.isArray(rawShelves[0]?.itens)) {
    const items = normalizeItems(rawShelves, defaultType);
    return items.length ? buildShelvesFromItems(items, fallbackTitle) : [];
  }
  return rawShelves
    .map((shelf, sIdx) => ({
      titulo: shelf.titulo || shelf.nome || `Prateleira ${sIdx + 1}`,
      itens: normalizeItems(shelf.itens || shelf.items || [], defaultType)
    }))
    .filter((shelf) => !ADULT_TEXT_RE.test(shelf.titulo) && shelf.itens.length > 0);
}

async function fetchJson(url) {
  const res = await fetch(url, { cache: 'no-store' });
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  return res.json();
}

async function loadRemoteManifest() {
  if (state.remoteManifest !== null) return state.remoteManifest;
  try { state.remoteManifest = await fetchJson(REMOTE_MANIFEST_URL); } catch { state.remoteManifest = null; }
  return state.remoteManifest;
}

async function loadEpgIfNeeded() {
  if (state.epgMap !== null) return state.epgMap;
  try { state.epgMap = await fetchJson('./data/epg.json'); } catch { state.epgMap = {}; }
  return state.epgMap;
}

function getEpgSummary(item) {
  if (!state.epgMap || !item?.tvg_id) return null;
  const entry = state.epgMap[item.tvg_id];
  if (!entry) return null;
  const nowSec = Date.now() / 1000;
  const atual = entry.atual || null;
  const proximo = entry.proximo || null;
  let pct = 0;
  if (atual?.inicio_ts && atual?.fim_ts && atual.fim_ts > atual.inicio_ts) {
    pct = Math.min(100, Math.max(0, Math.round(((nowSec - atual.inicio_ts) / (atual.fim_ts - atual.inicio_ts)) * 100)));
  }
  return { atual, proximo, pct };
}

function resolveCategoryFileUrl(baseDir, entry) {
  const file = String(entry?.file || `${entry?.id || 'outros'}.json`).replace(/^\.\//, '');
  if (file.startsWith(`${baseDir.replace(/^\.\//, '')}/`)) return `./${file}`;
  return `${baseDir}/${file}`;
}

async function loadTabData(tabId, loadNextCategory = false) {
  const key = String(tabId).toLowerCase();
  if (key === 'favoritos') return null;
  const meta = state.tabsMeta.find((t) => t.id === key) || { id: key, nome: key, icone: '📁' };
  const def = key === 'filmes' ? 'filme' : key === 'series' ? 'serie' : 'canal';

  if (key === 'canais') await loadEpgIfNeeded();
  if ((key === 'filmes' || key === 'series') && !loadNextCategory && state.loadedTabs.has(key)) {
    return state.loadedTabs.get(key);
  }

  if (key === 'filmes' || key === 'series') {
    const baseDir = key === 'filmes' ? './data/filmes' : './data/series';
    let cState = state.categoryIndexState.get(key);

    if (!cState) {
      try {
        const idx = await fetchJson(TAB_ENDPOINTS[key]);
        const categories = Array.isArray(idx.categories) ? idx.categories : [];
        cState = {
          categories,
          nextIdx: 0,
          total: idx.total_items || idx.total || 0,
          items: []
        };
      } catch {
        try {
          const raw = await fetchJson(FALLBACK_ENDPOINTS[key]);
          const items = normalizeItems(raw, def);
          const entry = {
            id: key,
            nome: meta.nome,
            icone: meta.icone,
            items,
            tree: buildCategoryTree(items),
            prateleiras: buildShelvesFromItems(items, meta.nome)
          };
          state.loadedTabs.set(key, entry);
          return entry;
        } catch {
          const manifest = await loadRemoteManifest();
          const sec = manifest?.secoes?.[key === 'filmes' ? 'filmes' : 'series'] || [];
          const items = sec.map((s, i) => ({
            id: `${key}-sec-${i}`,
            tipo: def,
            nome: s.serie || s.categoria || `Item ${i + 1}`,
            grupo: s.categoria || meta.nome,
            ...splitCategoryTree(s.categoria || meta.nome, meta.nome),
            logo: '',
            banner: '',
            sinopse: s.quantidade ? `${s.quantidade} itens na seção` : '',
            fontes: [],
            temporadas: []
          }));
          const entry = {
            id: key,
            nome: meta.nome,
            icone: meta.icone,
            totalCatalog: manifest?.totais?.[key] || items.length,
            hasMoreParts: false,
            items,
            tree: buildCategoryTree(items),
            prateleiras: buildShelvesFromItems(items, meta.nome)
          };
          state.loadedTabs.set(key, entry);
          return entry;
        }
      }
      state.categoryIndexState.set(key, cState);
    }

    const batchLimit = cState.nextIdx === 0 ? 12 : 4;
    let loadedCount = 0;
    while (cState.nextIdx < cState.categories.length && loadedCount < batchLimit) {
      const catEntry = cState.categories[cState.nextIdx++];
      try {
        const catUrl = resolveCategoryFileUrl(baseDir, catEntry);
        const catJson = await fetchJson(catUrl);
        const rawItems = Array.isArray(catJson?.items) ? catJson.items : Array.isArray(catJson) ? catJson : [];
        cState.items.push(...normalizeItems(rawItems, def));
      } catch {
        // Ignora categoria ausente sem quebrar o restante
      }
      loadedCount += 1;
    }

    const entry = {
      id: key,
      nome: meta.nome,
      icone: meta.icone,
      totalCatalog: cState.total,
      hasMoreParts: cState.nextIdx < cState.categories.length,
      items: cState.items,
      tree: buildCategoryTree(cState.items),
      prateleiras: buildShelvesFromItems(cState.items, meta.nome)
    };
    state.loadedTabs.set(key, entry);
    return entry;
  }

  if (state.loadedTabs.has(key)) return state.loadedTabs.get(key);
  let prateleiras = [];
  try {
    const data = await fetchJson(TAB_ENDPOINTS[key]);
    const rawShelves = Array.isArray(data.prateleiras) ? data.prateleiras : data;
    prateleiras = normalizeShelves(rawShelves, def, meta.nome);
  } catch {
    const manifest = await loadRemoteManifest();
    if (key === 'canais' && Array.isArray(manifest?.secoes?.streams)) {
      const items = manifest.secoes.streams.map((s, i) => ({
        id: `ch-sec-${i}`,
        tipo: 'canal',
        nome: s.categoria,
        grupo: s.categoria,
        ...splitCategoryTree(s.categoria, 'Canais'),
        logo: '',
        banner: '',
        sinopse: `${s.quantidade || 0} canais`,
        fontes: [],
        temporadas: []
      }));
      prateleiras = buildShelvesFromItems(items, 'Canais');
    }
  }
  const items = prateleiras.flatMap((s) => s.itens || []);
  const entry = { id: key, nome: meta.nome, icone: meta.icone, items, tree: buildCategoryTree(items), prateleiras };
  state.loadedTabs.set(key, entry);
  return entry;
}

function getAllItemsFlat() {
  const map = new Map();
  for (const [, entry] of state.loadedTabs.entries()) {
    for (const item of entry.items || []) {
      if (!map.has(item.id)) map.set(item.id, item);
    }
  }
  return [...map.values()];
}

function toggleFavorite(itemId, event) {
  if (event) event.stopPropagation();
  if (state.favorites.has(itemId)) state.favorites.delete(itemId);
  else state.favorites.add(itemId);
  saveFavorites();
  renderSidebar();
  syncHeroFavButton();
  syncDetailFavButton();
  syncModalFavButton();
  renderContent();
}

function syncHeroFavButton() {
  if (!state.heroItem || !els.btnHeroFav) return;
  const inList = state.favorites.has(state.heroItem.id);
  els.btnHeroFav.classList.toggle('active', inList);
  els.btnHeroFav.textContent = inList ? '✓ Na minha lista' : '+ Na minha lista';
}

function syncDetailFavButton() {
  if (!state.detailItem || !els.btnDetailFav) return;
  const inList = state.favorites.has(state.detailItem.id);
  els.btnDetailFav.classList.toggle('active', inList);
  els.btnDetailFav.textContent = inList ? '✓ Na minha lista' : '+ Na minha lista';
}

function syncModalFavButton() {
  if (!state.currentItem || !els.btnFavModal) return;
  els.btnFavModal.classList.toggle('active', state.favorites.has(state.currentItem.id));
}

function setSidebarOpen(open) {
  els.sidebar?.classList.toggle('open', open);
  els.sidebarBackdrop?.classList.toggle('hidden', !open);
}

function applyViewMode() {
  els.shelvesContainer?.classList.toggle('grid-mode', state.viewMode === 'grid');
  if (els.btnViewToggle) els.btnViewToggle.textContent = state.viewMode === 'grid' ? '⊞ Grelha' : '☰ Carrossel';
}

function renderSidebar() {
  if (!els.sidebarNav) return;
  els.sidebarNav.innerHTML = '';
  state.tabsMeta.forEach((meta) => {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = `sidebar-item ${state.activeTab === meta.id ? 'active' : ''}`;
    btn.innerHTML = `<span class="sidebar-item-left"><span>${meta.icone}</span><span>${meta.nome}</span></span>`;
    btn.addEventListener('click', () => { switchTab(meta.id); setSidebarOpen(false); });
    els.sidebarNav.appendChild(btn);
  });

  const favBtn = document.createElement('button');
  favBtn.type = 'button';
  favBtn.className = `sidebar-item ${state.activeTab === 'favoritos' ? 'active' : ''}`;
  favBtn.innerHTML = `<span class="sidebar-item-left"><span>⭐</span><span>Minha lista</span></span><span class="sidebar-count">${state.favorites.size}</span>`;
  favBtn.addEventListener('click', () => { switchTab('favoritos'); setSidebarOpen(false); });
  els.sidebarNav.appendChild(favBtn);
}

function renderHero(entry) {
  if (!els.heroBanner) return;
  const showHero = state.activeTab === 'home' && !state.searchQuery.trim() && state.activeCategory === 'ALL';
  const allItems = entry?.items || [];
  const featured = allItems.find((i) => i.tipo !== 'canal') || allItems[0];
  if (!showHero || !featured) { els.heroBanner.classList.add('hidden'); state.heroItem = null; return; }
  state.heroItem = featured;
  if (els.heroBadge) els.heroBadge.textContent = featured.tipo === 'serie' ? 'SÉRIE EM DESTAQUE' : featured.tipo === 'filme' ? 'FILME EM DESTAQUE' : 'AO VIVO AGORA';
  if (els.heroTitle) els.heroTitle.textContent = featured.nome;
  if (els.heroMeta) els.heroMeta.textContent = featured.sinopse || 'Disponível agora no Tika Play';
  if (els.heroBackdrop) els.heroBackdrop.style.backgroundImage = featured.banner ? `url("${featured.banner}")` : 'none';
  syncHeroFavButton();
  els.heroBanner.classList.remove('hidden');
}

function createCard(item) {
  const isFav = state.favorites.has(item.id);
  const isPoster = item.tipo === 'filme' || item.tipo === 'serie';
  const pct = getProgressPct(item);
  const epg = item.tipo === 'canal' ? getEpgSummary(item) : null;
  const initials = (item.nome || '?').split(/\s+/).slice(0, 2).map((w) => w[0]).join('').toUpperCase();

  const card = document.createElement('article');
  card.className = `channel-card ${isPoster ? 'is-poster' : ''}`;
  card.innerHTML = `
    <div class="channel-thumb">
      ${item.logo ? `<img src="${item.logo}" alt="${item.nome}" loading="lazy">` : `<span class="thumb-fallback">${initials}</span>`}
    </div>
    ${pct > 0 && pct < 98 ? `<div class="progress-track"><div class="progress-fill" style="width:${pct}%"></div></div>` : ''}
    ${epg?.pct ? `<div class="progress-track"><div class="progress-fill" style="width:${epg.pct}%"></div></div>` : ''}
    <div class="channel-meta">
      <span class="channel-name" title="${item.nome}">${item.nome}</span>
      <button type="button" class="btn-fav-card ${isFav ? 'active' : ''}" title="Minha lista">★</button>
    </div>
    ${epg?.atual ? `<div class="epg-line" title="Agora: ${epg.atual.titulo}">Agora: ${epg.atual.titulo}</div>` : ''}
  `;

  const img = card.querySelector('img');
  if (img) img.addEventListener('error', () => { img.parentElement.innerHTML = `<span class="thumb-fallback">${initials}</span>`; });
  card.querySelector('.btn-fav-card')?.addEventListener('click', (e) => toggleFavorite(item.id, e));
  card.addEventListener('click', () => {
    if (item.tipo === 'canal') openPlayer(item, 0);
    else openDetail(item);
  });
  return card;
}

function renderShelf(title, items, shelfKey = title) {
  const section = document.createElement('section');
  const isExpanded = state.expandedShelves.has(shelfKey) || Boolean(state.searchQuery.trim()) || state.activeCategory !== 'ALL';
  const hasMore = items.length > SHELF_PREVIEW_LIMIT;
  const visibleItems = isExpanded ? items : items.slice(0, SHELF_PREVIEW_LIMIT);

  const head = document.createElement('div');
  head.className = 'shelf-head';
  head.innerHTML = `<h3 class="shelf-title">${title}</h3>`;

  if (hasMore) {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'btn-see-all';
    btn.textContent = isExpanded ? 'Mostrar menos' : `Ver todos (${items.length})`;
    btn.addEventListener('click', () => {
      if (state.expandedShelves.has(shelfKey)) state.expandedShelves.delete(shelfKey);
      else state.expandedShelves.add(shelfKey);
      renderContent();
    });
    head.appendChild(btn);
  }

  section.appendChild(head);
  const row = document.createElement('div');
  row.className = 'shelf-row';
  visibleItems.forEach((item) => row.appendChild(createCard(item)));
  section.appendChild(row);
  return section;
}

function renderCatalogShell(entry) {
  const shell = document.createElement('div');
  shell.className = 'catalog-shell';

  const panel = document.createElement('aside');
  panel.className = 'tree-panel';

  const filterInput = document.createElement('input');
  filterInput.type = 'search';
  filterInput.className = 'tree-filter';
  filterInput.placeholder = 'Filtrar categorias...';
  filterInput.value = state.treeFilter;
  filterInput.addEventListener('input', (e) => {
    state.treeFilter = e.target.value.trim().toLowerCase();
    renderContent();
  });
  panel.appendChild(filterInput);

  const allBtn = document.createElement('button');
  allBtn.type = 'button';
  allBtn.className = `tree-all-btn ${state.activeCategory === 'ALL' ? 'active' : ''}`;
  allBtn.innerHTML = `<span>Todas as categorias</span><span class="tree-count">${entry.items.length}</span>`;
  allBtn.addEventListener('click', () => { state.activeCategory = 'ALL'; state.activeSubcategory = 'ALL'; renderContent(); });
  panel.appendChild(allBtn);

  const tree = (entry.tree || []).filter((node) => {
    if (!state.treeFilter) return true;
    if (node.categoria.toLowerCase().includes(state.treeFilter)) return true;
    return node.subcategorias.some((s) => s.subcategoria.toLowerCase().includes(state.treeFilter));
  });

  for (const node of tree) {
    const details = document.createElement('details');
    details.className = 'tree-group';
    details.open = Boolean(state.treeFilter) || state.activeCategory === node.categoria || state.openTreeGroups.has(node.categoria);
    details.addEventListener('toggle', () => {
      if (details.open) state.openTreeGroups.add(node.categoria);
      else state.openTreeGroups.delete(node.categoria);
    });

    const summary = document.createElement('summary');
    summary.innerHTML = `<span>${node.categoria}</span><span class="tree-count">${node.total}</span>`;
    details.appendChild(summary);

    const subsWrap = document.createElement('div');
    subsWrap.className = 'tree-subs';

    const rootBtn = document.createElement('button');
    rootBtn.type = 'button';
    rootBtn.className = `tree-sub-btn ${state.activeCategory === node.categoria && state.activeSubcategory === 'ALL' ? 'active' : ''}`;
    rootBtn.innerHTML = `<span>Tudo em ${node.categoria}</span><span class="tree-count">${node.total}</span>`;
    rootBtn.addEventListener('click', () => { state.activeCategory = node.categoria; state.activeSubcategory = 'ALL'; renderContent(); });
    subsWrap.appendChild(rootBtn);

    for (const sub of node.subcategorias) {
      if (state.treeFilter && !sub.subcategoria.toLowerCase().includes(state.treeFilter) && !node.categoria.toLowerCase().includes(state.treeFilter)) continue;
      const sBtn = document.createElement('button');
      sBtn.type = 'button';
      sBtn.className = `tree-sub-btn ${state.activeCategory === node.categoria && state.activeSubcategory === sub.subcategoria ? 'active' : ''}`;
      sBtn.innerHTML = `<span>${sub.subcategoria}</span><span class="tree-count">${sub.total}</span>`;
      sBtn.addEventListener('click', () => { state.activeCategory = node.categoria; state.activeSubcategory = sub.subcategoria; renderContent(); });
      subsWrap.appendChild(sBtn);
    }

    details.appendChild(subsWrap);
    panel.appendChild(details);
  }

  const main = document.createElement('div');
  main.className = 'catalog-main';

  let filtered = entry.items || [];
  let title = COPY_BY_TAB[state.activeTab]?.titulo || 'Catálogo';
  if (state.activeCategory !== 'ALL') {
    filtered = filtered.filter((i) => i.categoria === state.activeCategory);
    title = state.activeCategory;
    if (state.activeSubcategory !== 'ALL') {
      filtered = filtered.filter((i) => i.subcategoria === state.activeSubcategory);
      title = `${state.activeCategory} · ${state.activeSubcategory}`;
    }
    main.appendChild(renderShelf(title, filtered, `${state.activeTab}::${title}`));
  } else {
    for (const shelf of (entry.prateleiras || []).slice(0, 8)) {
      if (shelf.itens?.length) main.appendChild(renderShelf(shelf.titulo, shelf.itens, `${state.activeTab}::${shelf.titulo}`));
    }
  }

  shell.appendChild(panel);
  shell.appendChild(main);
  return { shell, count: filtered.length };
}

function renderContent() {
  if (!els.shelvesContainer) return;
  const copy = COPY_BY_TAB[state.activeTab] || COPY_BY_TAB.home;
  const q = state.searchQuery.trim().toLowerCase();
  if (els.searchInput) els.searchInput.placeholder = copy.busca;
  els.shelvesContainer.innerHTML = '';
  els.btnLoadMorePart?.classList.add('hidden');

  if (q) {
    els.heroBanner?.classList.add('hidden');
    const matches = getAllItemsFlat().filter((item) =>
      item.nome.toLowerCase().includes(q)
      || (item.categoria || '').toLowerCase().includes(q)
      || (item.subcategoria || '').toLowerCase().includes(q)
    );
    if (els.sectionTitle) els.sectionTitle.textContent = `Resultados para "${state.searchQuery.trim()}"`;
    if (els.sectionCount) els.sectionCount.textContent = formatCount(matches.length, 'home');
    if (!matches.length) { els.shelvesContainer.innerHTML = `<p class="empty-state">${copy.vazio}</p>`; return; }
    els.shelvesContainer.appendChild(renderShelf('Encontrados', matches, 'search::matches'));
    return;
  }

  if (state.activeTab === 'favoritos') {
    els.heroBanner?.classList.add('hidden');
    const favItems = getAllItemsFlat().filter((item) => state.favorites.has(item.id));
    if (els.sectionTitle) els.sectionTitle.textContent = copy.titulo;
    if (els.sectionCount) els.sectionCount.textContent = formatCount(favItems.length, 'favoritos');
    if (!favItems.length) { els.shelvesContainer.innerHTML = `<p class="empty-state">${copy.vazio}</p>`; return; }
    els.shelvesContainer.appendChild(renderShelf('Guardados na sua lista', favItems, 'favs::list'));
    return;
  }

  const entry = state.loadedTabs.get(state.activeTab);
  renderHero(entry);
  if (els.sectionTitle) els.sectionTitle.textContent = copy.titulo;
  if (!entry) { els.shelvesContainer.innerHTML = `<p class="empty-state">${copy.vazio}</p>`; return; }

  const { shell, count } = renderCatalogShell(entry);
  els.shelvesContainer.appendChild(shell);
  const totalLabel = state.activeCategory === 'ALL' && entry.totalCatalog ? `${entry.items.length} / ${entry.totalCatalog}` : count;
  if (els.sectionCount) els.sectionCount.textContent = `${totalLabel} ${COPY_BY_TAB[state.activeTab]?.unidade[1] || 'itens'}`;
  if (entry.hasMoreParts && els.btnLoadMorePart) els.btnLoadMorePart.classList.remove('hidden');
}

function openDetail(item) {
  state.detailItem = item;
  syncDetailFavButton();
  if (els.detailTitle) els.detailTitle.textContent = item.nome;
  if (els.detailBackdrop) els.detailBackdrop.style.backgroundImage = item.banner ? `url("${item.banner}")` : 'none';
  if (els.detailSynopsis) els.detailSynopsis.textContent = item.sinopse || 'Sinopse indisponível.';

  const badges = [item.ano, item.qualidade, item.audio, item.categoria, item.subcategoria].filter(Boolean);
  if (els.detailBadges) els.detailBadges.innerHTML = badges.map((b) => `<span>${b}</span>`).join('');

  const ft = item.ficha_tecnica || {};
  const specs = [
    ['Direção', ft.direcao || '—'],
    ['Elenco', (ft.elenco || []).join(', ') || '—'],
    ['Gêneros', (ft.generos || []).join(', ') || item.grupo || '—'],
    ['Duração', ft.duracao || '—']
  ];
  if (els.detailSpecs) els.detailSpecs.innerHTML = specs.map(([k, v]) => `<div><dt>${k}</dt><dd>${v}</dd></div>`).join('');

  const seasons = item.temporadas || [];
  if (seasons.length > 0 && els.detailEpisodes) {
    els.detailEpisodes.classList.remove('hidden');
    els.detailSeasonSelect.innerHTML = seasons.map((t, i) => `<option value="${i}">${t.nome}</option>`).join('');
    const fillEps = (sIdx) => {
      const eps = seasons[sIdx]?.episodios || [];
      els.detailEpisodeSelect.innerHTML = eps.map((ep, i) => `<option value="${i}">${ep.titulo}</option>`).join('');
    };
    fillEps(0);
    els.detailSeasonSelect.onchange = (e) => fillEps(Number(e.target.value) || 0);
  } else {
    els.detailEpisodes?.classList.add('hidden');
  }

  els.detailModal?.classList.remove('hidden');
}

function closeDetail() { els.detailModal?.classList.add('hidden'); state.detailItem = null; }

async function switchTab(tabId, { resetSearch = true } = {}) {
  const key = String(tabId).toLowerCase();
  state.activeTab = key;
  state.activeCategory = 'ALL';
  state.activeSubcategory = 'ALL';
  state.treeFilter = '';
  if (resetSearch && state.searchQuery) {
    state.searchQuery = '';
    if (els.searchInput) els.searchInput.value = '';
    els.clearSearch?.classList.add('hidden');
  }
  els.heroBanner?.classList.add('hidden');
  els.btnLoadMorePart?.classList.add('hidden');
  renderSidebar();
  if (els.shelvesContainer) els.shelvesContainer.innerHTML = '<div class="loading-spinner">A carregar...</div>';
  await loadTabData(key, false);
  renderContent();
}

function showToast(msg) {
  if (!els.playerToast) return;
  els.playerToast.textContent = msg;
  els.playerToast.classList.remove('hidden');
  clearTimeout(state.toastTimer);
  state.toastTimer = setTimeout(() => els.playerToast.classList.add('hidden'), 3200);
}

function destroyHls() { if (state.hls) { state.hls.destroy(); state.hls = null; } }
function getCurrentEpisode() { return state.currentSeasons[state.currentSeasonIndex]?.episodios?.[state.currentEpisodeIndex] || null; }

function renderSourcesMenuForList(fontes) {
  if (!els.sourcesMenu) return;
  els.sourcesMenu.innerHTML = '';
  (fontes || []).forEach((src, idx) => {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = `dropdown-item ${idx === state.currentSourceIndex ? 'active' : ''}`;
    btn.textContent = src.nome || `Fonte ${idx + 1}`;
    btn.addEventListener('click', () => { els.sourcesMenu.classList.add('hidden'); playSourceOnList(state.currentSourcesList, idx, false); });
    els.sourcesMenu.appendChild(btn);
  });
}

function playSourceOnList(fontes, index, autoFailover, resumeKey = '') {
  state.currentSourcesList = fontes || [];
  const fonte = state.currentSourcesList[index];
  if (!fonte || !fonte.url) {
    if (els.loaderMessage) els.loaderMessage.textContent = 'Sem fonte reproduzível disponível.';
    els.playerLoader?.classList.remove('hidden');
    return;
  }

  state.currentSourceIndex = index;
  const prefixo = state.currentItem?.tipo === 'canal' ? 'Ao vivo' : state.currentItem?.tipo === 'serie' ? 'Série' : 'Filme';
  if (els.playerSourceBadge) els.playerSourceBadge.textContent = `${prefixo} • ${fonte.nome || 'Principal'}`;
  if (els.loaderMessage) els.loaderMessage.textContent = 'Conectando ao sinal...';
  els.playerLoader?.classList.remove('hidden');
  renderSourcesMenuForList(state.currentSourcesList);
  destroyHls();

  const video = els.videoElement;
  if (!video) return;
  const url = fonte.url;
  const isHls = /\.m3u8(\?.*)?$/i.test(url);
  const isMixedContent = window.location.protocol === 'https:' && /^http:\/\//i.test(url);
  if (isMixedContent) showToast('Aviso: stream HTTP em página HTTPS.');

  const resumeTime = state.currentItem?.tipo !== 'canal' && resumeKey ? (state.progress[resumeKey]?.time || 0) : 0;

  const onReady = () => {
    els.playerLoader?.classList.add('hidden');
    if (resumeTime > 10 && video.duration && resumeTime < video.duration - 15) {
      video.currentTime = resumeTime;
      showToast(`Retomando em ${Math.floor(resumeTime / 60)}m${resumeTime % 60}s`);
    }
    video.play().catch(() => {});
  };

  const handleError = () => {
    if (autoFailover && index + 1 < state.currentSourcesList.length) {
      showToast(`Falha na fonte ${index + 1}, alternando...`);
      playSourceOnList(state.currentSourcesList, index + 1, true, resumeKey);
    } else {
      els.playerLoader?.classList.remove('hidden');
      if (els.loaderMessage) {
        els.loaderMessage.textContent = isMixedContent ? 'Bloqueado por Mixed Content ou CORS.' : 'Não foi possível reproduzir este sinal.';
      }
    }
  };

  video.onerror = handleError;
  video.oncanplay = onReady;

  if (isHls && window.Hls && window.Hls.isSupported()) {
    const hls = new window.Hls({ enableWorker: true });
    state.hls = hls;
    hls.loadSource(url);
    hls.attachMedia(video);
    hls.on(window.Hls.Events.MANIFEST_PARSED, onReady);
    hls.on(window.Hls.Events.ERROR, (_, data) => { if (data?.fatal) handleError(); });
  } else {
    video.src = url;
    video.load();
  }
}

function populateEpisodesSelect(seasonIdx, epIdx = 0) {
  state.currentSeasonIndex = seasonIdx;
  const eps = state.currentSeasons[seasonIdx]?.episodios || [];
  if (els.episodeSelect) {
    els.episodeSelect.innerHTML = eps.map((ep, i) => `<option value="${i}">${ep.titulo}</option>`).join('');
    state.currentEpisodeIndex = Math.min(epIdx, Math.max(0, eps.length - 1));
    els.episodeSelect.value = String(state.currentEpisodeIndex);
  }
  const ep = eps[state.currentEpisodeIndex];
  if (ep) {
    if (els.playerTitle) els.playerTitle.textContent = `${state.currentItem.nome} — ${ep.titulo}`;
    playSourceOnList(ep.fontes || [], 0, true, progressKey(state.currentItem, ep.titulo));
  }
}

function playNextEpisode() {
  const eps = state.currentSeasons[state.currentSeasonIndex]?.episodios || [];
  if (state.currentEpisodeIndex + 1 < eps.length) populateEpisodesSelect(state.currentSeasonIndex, state.currentEpisodeIndex + 1);
  else if (state.currentSeasonIndex + 1 < state.currentSeasons.length) {
    if (els.seasonSelect) els.seasonSelect.value = String(state.currentSeasonIndex + 1);
    populateEpisodesSelect(state.currentSeasonIndex + 1, 0);
  }
}

function openPlayer(item, sourceIndex = 0, seasonIdx = 0, epIdx = 0) {
  setSidebarOpen(false);
  closeDetail();
  state.currentItem = item;
  pushRecent(item.id);
  syncModalFavButton();
  els.playerModal?.classList.remove('hidden');

  if (els.playerEpgInfo) {
    const epg = item.tipo === 'canal' ? getEpgSummary(item) : null;
    if (epg?.atual) {
      els.playerEpgInfo.textContent = `Agora: ${epg.atual.titulo}${epg.proximo ? ` • A seguir: ${epg.proximo.titulo}` : ''}`;
      els.playerEpgInfo.classList.remove('hidden');
    } else {
      els.playerEpgInfo.classList.add('hidden');
    }
  }

  state.currentSeasons = item.temporadas || [];
  if (state.currentSeasons.length > 0) {
    els.episodesBar?.classList.remove('hidden');
    if (els.seasonSelect) {
      els.seasonSelect.innerHTML = state.currentSeasons.map((t, i) => `<option value="${i}">${t.nome}</option>`).join('');
      els.seasonSelect.value = String(seasonIdx);
    }
    populateEpisodesSelect(seasonIdx, epIdx);
  } else {
    els.episodesBar?.classList.add('hidden');
    if (els.playerTitle) els.playerTitle.textContent = item.nome;
    playSourceOnList(item.fontes || [], sourceIndex, true, progressKey(item));
  }
}

function closePlayer() {
  saveProgress(true);
  destroyHls();
  if (els.videoElement) {
    els.videoElement.pause();
    els.videoElement.removeAttribute('src');
    els.videoElement.load();
  }
  els.sourcesMenu?.classList.add('hidden');
  els.episodesBar?.classList.add('hidden');
  els.playerModal?.classList.add('hidden');
  state.currentItem = null;
  state.currentSourcesList = [];
}

function bindEvents() {
  els.btnToggleSidebar?.addEventListener('click', () => setSidebarOpen(!els.sidebar?.classList.contains('open')));
  els.sidebarBackdrop?.addEventListener('click', () => setSidebarOpen(false));
  els.btnViewToggle?.addEventListener('click', () => {
    state.viewMode = state.viewMode === 'grid' ? 'carousel' : 'grid';
    localStorage.setItem(STORAGE_VIEW_KEY, state.viewMode);
    applyViewMode();
  });

  els.btnLoadMorePart?.addEventListener('click', async () => {
    if (state.activeTab === 'filmes' || state.activeTab === 'series') {
      await loadTabData(state.activeTab, true);
      renderContent();
    }
  });

  els.searchInput?.addEventListener('input', (e) => {
    state.searchQuery = e.target.value;
    els.clearSearch?.classList.toggle('hidden', !state.searchQuery);
    renderContent();
  });
  els.clearSearch?.addEventListener('click', () => {
    state.searchQuery = '';
    if (els.searchInput) els.searchInput.value = '';
    els.clearSearch.classList.add('hidden');
    renderContent();
  });

  els.btnCloseDetail?.addEventListener('click', closeDetail);
  els.detailBackdrop?.addEventListener('click', closeDetail);
  els.btnDetailFav?.addEventListener('click', () => { if (state.detailItem) toggleFavorite(state.detailItem.id); });
  els.btnDetailPlay?.addEventListener('click', () => {
    if (!state.detailItem) return;
    const sIdx = Number(els.detailSeasonSelect?.value || 0);
    const eIdx = Number(els.detailEpisodeSelect?.value || 0);
    openPlayer(state.detailItem, 0, sIdx, eIdx);
  });

  els.btnClosePlayer?.addEventListener('click', closePlayer);
  els.seasonSelect?.addEventListener('change', (e) => populateEpisodesSelect(Number(e.target.value) || 0, 0));
  els.episodeSelect?.addEventListener('change', (e) => populateEpisodesSelect(state.currentSeasonIndex, Number(e.target.value) || 0));
  els.btnNextEpisode?.addEventListener('click', playNextEpisode);
  els.btnHeroPlay?.addEventListener('click', () => { if (state.heroItem) openPlayer(state.heroItem, 0); });
  els.btnHeroFav?.addEventListener('click', () => { if (state.heroItem) toggleFavorite(state.heroItem.id); });
  els.btnSources?.addEventListener('click', (e) => { e.stopPropagation(); els.sourcesMenu?.classList.toggle('hidden'); });
  document.addEventListener('click', () => els.sourcesMenu?.classList.add('hidden'));
  els.btnFavModal?.addEventListener('click', () => { if (state.currentItem) toggleFavorite(state.currentItem.id); });

  els.videoElement?.addEventListener('timeupdate', () => saveProgress(false));
  els.videoElement?.addEventListener('ended', () => {
    saveProgress(true);
    if (state.currentSeasons.length > 0) playNextEpisode();
  });

  els.btnPip?.addEventListener('click', async () => {
    if (!els.videoElement) return;
    if (document.pictureInPictureElement) await document.exitPictureInPicture().catch(() => {});
    else await els.videoElement.requestPictureInPicture?.().catch(() => {});
  });

  els.btnFullscreen?.addEventListener('click', () => {
    const wrapper = els.playerModal?.querySelector('.video-wrapper');
    if (!wrapper) return;
    if (!document.fullscreenElement) wrapper.requestFullscreen?.().catch(() => {});
    else document.exitFullscreen?.catch(() => {});
  });

  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') {
      if (state.currentItem) { closePlayer(); return; }
      setSidebarOpen(false);
      closeDetail();
      els.sourcesMenu?.classList.add('hidden');
    }
  });
}

async function init() {
  loadUserStorage();
  applyViewMode();
  bindEvents();
  renderSidebar();
  await switchTab(state.activeTab, { resetSearch: false });
}

document.addEventListener('DOMContentLoaded', init);
