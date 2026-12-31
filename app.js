const DEFAULT_PLAYLIST = "https://iptv-org.github.io/iptv/index.m3u";
const LOGOS_API = "https://iptv-org.github.io/api/logos.json";
const CHANNELS_API = "https://iptv-org.github.io/api/channels.json";
const PAGE_SIZE = 100;
const FAV_PAGE_SIZE = 48;

const STORAGE_KEYS = {
  favs: "iptv-favourites",
  last: "iptv-last-channel",
  filters: "iptv-filters",
};

const $ = (s) => document.querySelector(s);

const els = {
  stage: $("#playerStage"),
  video: $("#video"),
  nowLogo: $("#nowLogo"),
  nowTitle: $("#nowTitle"),
  nowMeta: $("#nowMeta"),
  nowCategory: $("#nowCategory"),
  nowFav: $("#nowFav"),
  prevBtn: $("#prevBtn"),
  nextBtn: $("#nextBtn"),
  pipBtn: $("#pipBtn"),
  fullscreenBtn: $("#fullscreenBtn"),
  retryBtn: $("#retryBtn"),
  copyUrlBtn: $("#copyUrlBtn"),
  errorLabel: $("#errorLabel"),
  errorNextBtn: $("#errorNextBtn"),
  favStrip: $("#favoritesStrip"),
  favCount: $("#favCount"),
  topFavBtn: $("#topFavBtn"),
  topFavCount: $("#topFavCount"),
  favSearch: $("#favSearch"),
  clearFavSearch: $("#clearFavSearch"),
  favList: $("#favoriteList"),
  favSentinel: $("#favSentinel"),
  search: $("#search"),
  clearSearch: $("#clearSearch"),
  categoryFilter: $("#categoryFilter"),
  countryFilter: $("#countryFilter"),
  favFilterBtn: $("#favFilterBtn"),
  channelList: $("#channelList"),
  sentinel: $("#listSentinel"),
  emptyState: $("#emptyState"),
  addPlaylistBtn: $("#addPlaylistBtn"),
  dialog: $("#playlistDialog"),
  closeDialog: $("#closeDialog"),
  fileInput: $("#fileInput"),
  playlistUrl: $("#playlistUrl"),
  loadUrl: $("#loadUrl"),
  toast: $("#toast"),
  tabChannels: $("#tabChannels"),
  tabFavorites: $("#tabFavorites"),
  brandBtn: $("#brandBtn"),
};

const state = {
  channels: [],
  filtered: [],
  current: null,
  hls: null,
  limit: PAGE_SIZE,
  favLimit: FAV_PAGE_SIZE,
  favChannels: [],
  favs: loadFavs(),
  favOnly: false,
  category: "all",
  country: "",
  query: "",
  favQuery: "",
  logoIndex: new Map(),
  countryIndex: new Map(),
  regionNames: new Intl.DisplayNames(["en"], { type: "region" }),
};

function loadFavs() {
  try {
    const raw = JSON.parse(localStorage.getItem(STORAGE_KEYS.favs) || "[]");
    return new Set(Array.isArray(raw) ? raw : []);
  } catch {
    return new Set();
  }
}

function saveFavs() {
  localStorage.setItem(STORAGE_KEYS.favs, JSON.stringify([...state.favs]));
}

function loadSavedFilters() {
  try {
    const saved = JSON.parse(localStorage.getItem(STORAGE_KEYS.filters) || "{}");
    if (saved.category) state.category = saved.category;
    if (saved.country) state.country = saved.country;
    if (saved.favOnly) state.favOnly = Boolean(saved.favOnly);
  } catch {
    // Ignore malformed saved filters.
  }
}

function saveFilters() {
  localStorage.setItem(
    STORAGE_KEYS.filters,
    JSON.stringify({
      category: state.category,
      country: state.country,
      favOnly: state.favOnly,
    }),
  );
}

function channelKey(c) {
  return c.id || c.url;
}

function isFav(c) {
  return state.favs.has(channelKey(c)) || state.favs.has(c.name);
}

function toggleFav(c) {
  const key = channelKey(c);
  if (state.favs.has(key) || state.favs.has(c.name)) {
    state.favs.delete(key);
    state.favs.delete(c.name);
  } else {
    state.favs.add(key);
  }
  saveFavs();
  updatePlayerMeta();
  renderFavorites();
  if (state.favOnly) {
    applyFilters();
  } else {
    updateHeartStates();
  }
}

function toast(msg) {
  els.toast.textContent = msg;
  els.toast.classList.add("show");
  clearTimeout(toast.timer);
  toast.timer = setTimeout(() => els.toast.classList.remove("show"), 2600);
}

function setStageState(mode) {
  els.stage.dataset.state = mode;
}

function getAttr(line, attr) {
  const match = line.match(new RegExp(`${attr}="([^"]*)"`, "i"));
  return match ? match[1] : "";
}

function parseM3U(text) {
  const lines = text.split(/\r?\n/);
  const out = [];
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i].trim();
    if (!line.startsWith("#EXTINF")) continue;

    let url = "";
    for (let j = i + 1; j < lines.length; j++) {
      const next = lines[j].trim();
      if (!next) continue;
      if (next.startsWith("#")) continue;
      url = next;
      i = j;
      break;
    }
    if (!url) continue;

    const comma = line.indexOf(",");
    const name = comma >= 0 ? line.slice(comma + 1).trim() || "Unnamed" : "Unnamed";
    const id = getAttr(line, "tvg-id");
    const group = getAttr(line, "group-title") || "Other";
    const categories = group
      .split(";")
      .map((s) => s.trim())
      .filter(Boolean);
    const logo = getAttr(line, "tvg-logo") || state.logoIndex.get(id) || "";

    out.push({
      id,
      name,
      url,
      logo,
      cat: categories.length ? categories.join(" / ") : "Other",
      cats: categories.length ? categories : ["Other"],
      short: name.slice(0, 2).toUpperCase(),
      country: state.countryIndex.get(id) || "",
      searchKey: `${name} ${group}`.toLowerCase(),
    });
  }
  return out;
}

function createLogoEl(c) {
  const box = document.createElement("span");
  box.className = "channel-logo";
  box.textContent = c.short;
  const src = c.logo || state.logoIndex.get(c.id) || "";
  if (/^https?:\/\//i.test(src)) {
    const img = new Image();
    img.loading = "lazy";
    img.alt = "";
    img.referrerPolicy = "no-referrer";
    img.src = src;
    img.onload = () => box.replaceChildren(img);
  }
  return box;
}

function populateCategoryOptions() {
  const set = new Set();
  for (const c of state.channels) {
    for (const cat of c.cats) set.add(cat);
  }
  const sorted = [...set].sort((a, b) => a.localeCompare(b));
  const fragment = document.createDocumentFragment();
  const allOpt = document.createElement("option");
  allOpt.value = "all";
  allOpt.textContent = "All categories";
  fragment.append(allOpt);

  for (const cat of sorted) {
    const opt = document.createElement("option");
    opt.value = cat;
    opt.textContent = cat;
    fragment.append(opt);
  }

  els.categoryFilter.replaceChildren(fragment);
  if (state.category !== "all" && !set.has(state.category)) {
    state.category = "all";
  }
  els.categoryFilter.value = state.category;
}

function populateCountryOptions() {
  const codes = [...new Set(state.countryIndex.values())].filter(Boolean);
  codes.sort((a, b) =>
    (state.regionNames.of(a) || a).localeCompare(state.regionNames.of(b) || b),
  );
  const fragment = document.createDocumentFragment();
  const allOpt = document.createElement("option");
  allOpt.value = "";
  allOpt.textContent = "All countries";
  fragment.append(allOpt);

  for (const code of codes) {
    const opt = document.createElement("option");
    opt.value = code;
    opt.textContent = state.regionNames.of(code) || code;
    fragment.append(opt);
  }

  els.countryFilter.replaceChildren(fragment);
  els.countryFilter.value = state.country;
}

function applyFilters({ resetLimit = true } = {}) {
  if (resetLimit) state.limit = PAGE_SIZE;

  const q = state.query;
  const cat = state.category;
  const country = state.country;
  const favOnly = state.favOnly;

  state.filtered = state.channels.filter((c) => {
    if (favOnly && !isFav(c)) return false;
    if (country && (c.country || state.countryIndex.get(c.id)) !== country) {
      return false;
    }
    if (cat !== "all" && !c.cats.includes(cat)) return false;
    if (q && !c.searchKey.includes(q)) return false;
    return true;
  });

  els.favFilterBtn.setAttribute("aria-pressed", String(state.favOnly));
  els.topFavBtn?.setAttribute("aria-pressed", String(state.favOnly));
  els.clearSearch.hidden = !els.search.value;
  els.search.placeholder = `Search ${state.filtered.length.toLocaleString()} channels…`;
  els.emptyState.hidden = state.filtered.length > 0;

  renderChannelList();
  updateNavButtons();
}

function renderChannelList() {
  const slice = state.filtered.slice(0, state.limit);
  const fragment = document.createDocumentFragment();
  const activeKey = state.current ? channelKey(state.current) : null;

  for (const c of slice) {
    const key = channelKey(c);
    const row = document.createElement("article");
    row.className = "channel-row" + (key === activeKey ? " selected" : "");
    row.dataset.key = key;
    row.setAttribute("role", "listitem");

    const playBtn = document.createElement("button");
    playBtn.className = "channel-play";
    playBtn.type = "button";
    playBtn.onclick = () => play(c);

    const copy = document.createElement("span");
    copy.className = "channel-copy";
    const name = document.createElement("strong");
    name.textContent = c.name;
    const cat = document.createElement("small");
    cat.textContent = c.cat;
    copy.append(name, cat);
    playBtn.append(createLogoEl(c), copy);

    const heart = document.createElement("button");
    heart.className = "channel-heart";
    heart.type = "button";
    const faved = isFav(c);
    heart.textContent = faved ? "♥" : "♡";
    heart.setAttribute("aria-pressed", String(faved));
    heart.setAttribute("aria-label", `Favourite ${c.name}`);
    heart.onclick = () => toggleFav(c);

    row.append(playBtn, heart);
    fragment.append(row);
  }

  els.channelList.replaceChildren(fragment, els.sentinel);
}

function updateHeartStates() {
  const byKey = new Map(state.channels.map((c) => [channelKey(c), c]));
  els.channelList.querySelectorAll(".channel-row").forEach((row) => {
    const c = byKey.get(row.dataset.key);
    if (!c) return;
    const heart = row.querySelector(".channel-heart");
    const faved = isFav(c);
    heart.textContent = faved ? "♥" : "♡";
    heart.setAttribute("aria-pressed", String(faved));
  });
}

function updateSelectedRow() {
  const activeKey = state.current ? channelKey(state.current) : null;
  els.channelList.querySelectorAll(".channel-row").forEach((row) => {
    row.classList.toggle("selected", row.dataset.key === activeKey);
  });
  els.favList.querySelectorAll(".favorite-chip").forEach((chip) => {
    chip.classList.toggle("selected", chip.dataset.key === activeKey);
  });
}

function renderFavorites({ resetLimit = true } = {}) {
  const allFavs = state.channels.filter(isFav);
  const totalLabel = allFavs.length.toLocaleString();
  const hasFavs = allFavs.length > 0;

  els.favCount.textContent = totalLabel;
  els.favCount.classList.toggle("has-items", hasFavs);
  if (els.topFavCount) {
    els.topFavCount.textContent = totalLabel;
    els.topFavCount.classList.toggle("has-items", hasFavs);
  }

  const fq = state.favQuery;
  state.favChannels = fq
    ? allFavs.filter((c) => c.searchKey.includes(fq))
    : allFavs;

  if (els.favSearch) {
    els.favSearch.placeholder = `Search ${totalLabel} favourites…`;
  }
  if (els.clearFavSearch) {
    els.clearFavSearch.hidden = !els.favSearch?.value;
  }

  if (resetLimit) state.favLimit = FAV_PAGE_SIZE;

  const slice = state.favChannels.slice(0, state.favLimit);
  const activeKey = state.current ? channelKey(state.current) : null;
  const fragment = document.createDocumentFragment();
  for (const c of slice) {
    const key = channelKey(c);
    const chip = document.createElement("button");
    chip.className = "favorite-chip" + (key === activeKey ? " selected" : "");
    chip.type = "button";
    chip.dataset.key = key;
    const label = document.createElement("span");
    label.textContent = c.name;
    chip.append(createLogoEl(c), label);
    chip.onclick = () => play(c);
    fragment.append(chip);
  }
  els.favList.replaceChildren(fragment, els.favSentinel);
}

function updatePlayerMeta() {
  const c = state.current;
  if (!c) {
    els.nowTitle.textContent = "Select a channel";
    els.nowMeta.textContent = "";
    els.nowCategory.hidden = true;
    els.nowLogo.replaceChildren();
    els.nowFav.disabled = true;
    els.nowFav.textContent = "♡";
    els.nowFav.setAttribute("aria-pressed", "false");
    return;
  }

  els.nowTitle.textContent = c.name;
  const code = c.country || state.countryIndex.get(c.id) || "";
  const countryLabel = code ? state.regionNames.of(code) || code : "";
  els.nowMeta.textContent = [c.cat, countryLabel].filter(Boolean).join(" · ");
  els.nowCategory.textContent = c.cats[0] || "";
  els.nowCategory.hidden = !c.cats[0];
  els.nowLogo.replaceChildren();
  const logoEl = createLogoEl(c);
  logoEl.className = "";
  els.nowLogo.append(logoEl);

  const faved = isFav(c);
  els.nowFav.disabled = false;
  els.nowFav.textContent = faved ? "♥" : "♡";
  els.nowFav.setAttribute("aria-pressed", String(faved));
}

function updateNavButtons() {
  const hasMultiple = state.filtered.length > 1;
  els.prevBtn.disabled = !hasMultiple;
  els.nextBtn.disabled = !hasMultiple;
}

function destroyHls() {
  if (state.hls) {
    state.hls.destroy();
    state.hls = null;
  }
}

function resolvePlayUrl(url) {
  if (location.protocol === "https:" && /^http:\/\//i.test(url)) {
    return {
      playUrl: url.replace(/^http:\/\//i, "https://"),
      upgradedHttp: true,
    };
  }
  return { playUrl: url, upgradedHttp: false };
}

function showStreamError(c, upgradedHttp = false) {
  if (els.errorLabel) {
    els.errorLabel.textContent =
      upgradedHttp || (location.protocol === "https:" && /^http:\/\//i.test(c?.url || ""))
        ? "Blocked on HTTPS (HTTP stream)"
        : "Stream unavailable";
  }
  setStageState("error");
}

function play(c) {
  if (!c) return;
  state.current = c;
  localStorage.setItem(STORAGE_KEYS.last, channelKey(c));
  setStageState("loading");
  updatePlayerMeta();
  updateSelectedRow();

  destroyHls();
  const video = els.video;
  const { playUrl, upgradedHttp } = resolvePlayUrl(c.url);
  const isM3u8 = /\.m3u8($|\?)/i.test(playUrl);
  state.currentUpgradedHttp = upgradedHttp;

  if (window.Hls && Hls.isSupported() && isM3u8) {
    const hls = new Hls({ enableWorker: true, lowLatencyMode: true });
    state.hls = hls;
    hls.loadSource(playUrl);
    hls.attachMedia(video);
    hls.on(Hls.Events.MANIFEST_PARSED, () => {
      video.play().catch(() => setStageState("paused"));
    });
    hls.on(Hls.Events.ERROR, (_, data) => {
      if (!data.fatal) return;
      if (data.type === Hls.ErrorTypes.MEDIA_ERROR) {
        hls.recoverMediaError();
      } else {
        destroyHls();
        showStreamError(c, upgradedHttp);
      }
    });
  } else {
    video.src = playUrl;
    video.play().catch(() => setStageState("paused"));
  }

  if (window.innerWidth <= 760) {
    window.scrollTo({ top: 0, behavior: "smooth" });
  }
}

function stepChannel(delta) {
  const list = state.filtered;
  if (!list.length) return;
  const currentKey = state.current ? channelKey(state.current) : null;
  const idx = list.findIndex((c) => channelKey(c) === currentKey);
  const nextIdx = idx < 0 ? 0 : (idx + delta + list.length) % list.length;
  play(list[nextIdx]);
}

function loadChannels(newChannels, { restoreLast = false } = {}) {
  state.channels = newChannels;
  populateCategoryOptions();
  applyFilters();
  renderFavorites();

  if (restoreLast) {
    const lastKey = localStorage.getItem(STORAGE_KEYS.last);
    const match = lastKey && newChannels.find((c) => channelKey(c) === lastKey);
    if (match) {
      state.current = match;
      updatePlayerMeta();
      updateSelectedRow();
    }
  }
}

async function fetchDefaultPlaylist() {
  try {
    const r = await fetch(DEFAULT_PLAYLIST);
    if (!r.ok) throw new Error();
    const parsed = parseM3U(await r.text());
    if (parsed.length) loadChannels(parsed, { restoreLast: true });
  } catch {
    els.search.placeholder = "Offline";
    toast("Could not load default playlist");
  }
}

function fetchMetadata() {
  fetch(LOGOS_API)
    .then((r) => (r.ok ? r.json() : Promise.reject()))
    .then((logos) => {
      for (const logo of logos) {
        if (
          logo.in_use &&
          !logo.feed &&
          /^https?:\/\//i.test(logo.url) &&
          !state.logoIndex.has(logo.channel)
        ) {
          state.logoIndex.set(logo.channel, logo.url);
        }
      }
      if (state.channels.length) {
        renderChannelList();
        renderFavorites();
        updatePlayerMeta();
      }
    })
    .catch(() => {});

  fetch(CHANNELS_API)
    .then((r) => (r.ok ? r.json() : Promise.reject()))
    .then((data) => {
      for (const item of data) {
        if (item.id && item.country) state.countryIndex.set(item.id, item.country);
      }
      populateCountryOptions();
      if (state.channels.length) {
        for (const c of state.channels) {
          if (!c.country && c.id) c.country = state.countryIndex.get(c.id) || "";
        }
        applyFilters({ resetLimit: false });
        updatePlayerMeta();
      }
    })
    .catch(() => {
      els.countryFilter.disabled = true;
    });
}

// Video lifecycle events
els.video.addEventListener("playing", () => setStageState("playing"));
els.video.addEventListener("waiting", () => {
  if (state.current) setStageState("loading");
});
els.video.addEventListener("pause", () => {
  if (state.current && els.stage.dataset.state !== "error") {
    setStageState("paused");
  }
});
els.video.addEventListener("error", () => {
  if (state.current && !state.hls) {
    showStreamError(state.current, state.currentUpgradedHttp);
  }
});

// Controls
els.nowFav.addEventListener("click", () => {
  if (state.current) toggleFav(state.current);
});
els.prevBtn.addEventListener("click", () => stepChannel(-1));
els.nextBtn.addEventListener("click", () => stepChannel(1));
els.retryBtn.addEventListener("click", () => {
  if (state.current) play(state.current);
});
els.copyUrlBtn?.addEventListener("click", async () => {
  if (!state.current) return;
  try {
    await navigator.clipboard.writeText(state.current.url);
    toast("Stream URL copied");
  } catch {
    toast("Could not copy URL");
  }
});
els.errorNextBtn.addEventListener("click", () => stepChannel(1));

function isPseudoFullscreen() {
  return els.stage.classList.contains("is-fullscreen");
}

function syncFullscreenIcon() {
  const active =
    Boolean(document.fullscreenElement || document.webkitFullscreenElement) ||
    isPseudoFullscreen();
  els.fullscreenBtn.textContent = active ? "✕" : "⛶";
  els.fullscreenBtn.setAttribute(
    "aria-label",
    active ? "Exit fullscreen" : "Enter fullscreen",
  );
}

async function toggleFullscreen() {
  const video = els.video;
  const stage = els.stage;

  // Exit if currently in any fullscreen mode
  if (document.fullscreenElement || document.webkitFullscreenElement) {
    try {
      await (document.exitFullscreen?.() || document.webkitExitFullscreen?.());
    } catch {
      // Ignore exit errors.
    }
    try {
      screen.orientation?.unlock?.();
    } catch {
      // Not supported on all devices.
    }
    syncFullscreenIcon();
    return;
  }

  if (isPseudoFullscreen()) {
    stage.classList.remove("is-fullscreen");
    try {
      screen.orientation?.unlock?.();
    } catch {
      // Not supported on all devices.
    }
    syncFullscreenIcon();
    return;
  }

  // Standard Fullscreen API (Android Chrome, desktop browsers)
  const reqFs = stage.requestFullscreen || stage.webkitRequestFullscreen;
  if (reqFs) {
    try {
      await reqFs.call(stage);
      try {
        await screen.orientation?.lock?.("landscape");
      } catch {
        // Orientation lock is optional (desktop / unsupported browsers).
      }
      syncFullscreenIcon();
      return;
    } catch {
      // Fall through to iOS video fullscreen or CSS fallback.
    }
  }

  // iOS Safari native video fullscreen (works like YouTube on iPhone)
  if (typeof video.webkitEnterFullscreen === "function" && video.readyState >= 1) {
    try {
      video.webkitEnterFullscreen();
      return;
    } catch {
      // Fall through to CSS fallback.
    }
  }

  // CSS pseudo-fullscreen fallback (mobile webviews / idle state)
  stage.classList.add("is-fullscreen");
  syncFullscreenIcon();
}

els.fullscreenBtn.addEventListener("click", toggleFullscreen);
document.addEventListener("fullscreenchange", () => {
  if (!document.fullscreenElement) {
    try {
      screen.orientation?.unlock?.();
    } catch {
      // Ignore.
    }
  }
  syncFullscreenIcon();
});
document.addEventListener("webkitfullscreenchange", syncFullscreenIcon);
els.video.addEventListener("webkitendfullscreen", syncFullscreenIcon);

if (document.pictureInPictureEnabled) {
  els.pipBtn.hidden = false;
  els.pipBtn.addEventListener("click", () => {
    if (document.pictureInPictureElement) {
      document.exitPictureInPicture().catch(() => {});
    } else if (els.video.readyState >= 1) {
      els.video.requestPictureInPicture().catch(() => {});
    }
  });
}

// Search & filters
let searchTimer;
els.search.addEventListener("input", () => {
  els.clearSearch.hidden = !els.search.value;
  clearTimeout(searchTimer);
  searchTimer = setTimeout(() => {
    state.query = els.search.value.trim().toLowerCase();
    applyFilters();
  }, 150);
});

els.clearSearch.addEventListener("click", () => {
  els.search.value = "";
  state.query = "";
  applyFilters();
  els.search.focus();
});

els.categoryFilter.addEventListener("change", () => {
  state.category = els.categoryFilter.value;
  saveFilters();
  applyFilters();
});

els.countryFilter.addEventListener("change", () => {
  state.country = els.countryFilter.value;
  saveFilters();
  applyFilters();
});

els.favFilterBtn.addEventListener("click", () => {
  state.favOnly = !state.favOnly;
  saveFilters();
  applyFilters();
});

els.topFavBtn?.addEventListener("click", () => {
  if (window.innerWidth <= 760) {
    setMobileTab("favorites");
    return;
  }
  state.favOnly = !state.favOnly;
  saveFilters();
  applyFilters();
});

// Favourites search (mobile)
let favSearchTimer;
els.favSearch?.addEventListener("input", () => {
  els.clearFavSearch.hidden = !els.favSearch.value;
  clearTimeout(favSearchTimer);
  favSearchTimer = setTimeout(() => {
    state.favQuery = els.favSearch.value.trim().toLowerCase();
    renderFavorites();
  }, 150);
});

els.clearFavSearch?.addEventListener("click", () => {
  els.favSearch.value = "";
  state.favQuery = "";
  renderFavorites();
  els.favSearch.focus();
});

// Infinite scroll via IntersectionObserver (works for inner panel scroll & mobile page scroll)
const observer = new IntersectionObserver(
  (entries) => {
    if (entries.some((e) => e.isIntersecting) && state.limit < state.filtered.length) {
      state.limit += PAGE_SIZE;
      renderChannelList();
    }
  },
  { rootMargin: "250px" },
);
observer.observe(els.sentinel);

// Lazy-load favourites grid below the player
const favObserver = new IntersectionObserver(
  (entries) => {
    if (entries.some((e) => e.isIntersecting) && state.favLimit < state.favChannels.length) {
      state.favLimit += FAV_PAGE_SIZE;
      renderFavorites({ resetLimit: false });
    }
  },
  { rootMargin: "250px" },
);
favObserver.observe(els.favSentinel);

// Playlist dialog
els.addPlaylistBtn.addEventListener("click", () => els.dialog.showModal());
els.closeDialog.addEventListener("click", () => els.dialog.close());
els.dialog.addEventListener("click", (e) => {
  if (e.target === els.dialog) els.dialog.close();
});

els.fileInput.addEventListener("change", async (e) => {
  const file = e.target.files?.[0];
  if (!file) return;
  const parsed = parseM3U(await file.text());
  state.category = "all";
  state.country = "";
  state.favOnly = false;
  saveFilters();
  loadChannels(parsed);
  els.dialog.close();
  els.fileInput.value = "";
  toast(`${parsed.length.toLocaleString()} channels loaded`);
});

els.loadUrl.addEventListener("click", async () => {
  const url = els.playlistUrl.value.trim();
  if (!url) return toast("Enter a playlist URL");
  try {
    const r = await fetch(url);
    if (!r.ok) throw new Error();
    const parsed = parseM3U(await r.text());
    state.category = "all";
    state.country = "";
    state.favOnly = false;
    saveFilters();
    loadChannels(parsed);
    els.dialog.close();
    toast(`${parsed.length.toLocaleString()} channels loaded`);
  } catch {
    toast("Could not load URL");
  }
});

// Keyboard shortcuts
document.addEventListener("keydown", (e) => {
  if (els.dialog.open) return;
  const tag = document.activeElement?.tagName;
  const typing = tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT";

  if (e.key === "Escape" && isPseudoFullscreen()) {
    toggleFullscreen();
    return;
  }
  if (e.key === "/" && !typing) {
    e.preventDefault();
    els.search.focus();
    return;
  }
  if (typing) return;

  switch (e.key) {
    case "ArrowDown":
      e.preventDefault();
      stepChannel(1);
      break;
    case "ArrowUp":
      e.preventDefault();
      stepChannel(-1);
      break;
    case " ":
      if (state.current) {
        e.preventDefault();
        els.video.paused ? els.video.play().catch(() => {}) : els.video.pause();
      }
      break;
    case "m":
    case "M":
      els.video.muted = !els.video.muted;
      break;
    case "f":
    case "F":
      els.fullscreenBtn.click();
      break;
    case "p":
    case "P":
      if (!els.pipBtn.hidden) els.pipBtn.click();
      break;
  }
});

// Mobile bottom tab navigation
function setMobileTab(tab) {
  document.body.dataset.mobileTab = tab;
  const isChannels = tab === "channels";
  els.tabChannels?.classList.toggle("is-active", isChannels);
  els.tabChannels?.setAttribute("aria-pressed", String(isChannels));
  els.tabFavorites?.classList.toggle("is-active", !isChannels);
  els.tabFavorites?.setAttribute("aria-pressed", String(!isChannels));
  window.scrollTo({ top: 0, behavior: "instant" });
}

els.tabChannels?.addEventListener("click", () => setMobileTab("channels"));
els.tabFavorites?.addEventListener("click", () => setMobileTab("favorites"));
els.brandBtn?.addEventListener("click", () => {
  state.category = "all";
  state.country = "";
  state.favOnly = false;
  state.query = "";
  els.search.value = "";
  els.categoryFilter.value = "all";
  els.countryFilter.value = "";
  saveFilters();
  applyFilters();
  if (window.innerWidth <= 760) {
    setMobileTab("channels");
  }
  els.channelList.scrollTo({ top: 0, behavior: "smooth" });
});

// Set full absolute URL for social preview image dynamically
function syncMetaImage() {
  const imageUrl = new URL("prasangas_iptv.webp", location.href).href;
  document.querySelector('meta[property="og:image"]')?.setAttribute("content", imageUrl);
  document.querySelector('meta[name="twitter:image"]')?.setAttribute("content", imageUrl);
}

// Init
syncMetaImage();
setMobileTab("channels");
loadSavedFilters();
fetchMetadata();
fetchDefaultPlaylist();
