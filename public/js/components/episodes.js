import { escapeAttr, escapeHtml } from "../utils/escape.js";

const countEpisodes = (watched) => Object.values(watched).reduce((sum, episodes) => sum + episodes.length, 0);

export function tmdbTvId(movie) {
  if (movie.mediaType !== "tv" || String(movie.metadataSource || "TMDB").toLowerCase() !== "tmdb") return "";
  return String(movie.externalIds?.tmdb || movie.tmdbId || "").replace(/^tmdb:tv:/, "");
}

export function statusForProgress(status, count, total) {
  if (count > 0 && total > 0 && count >= total) return "watched";
  if (count > 0 && ["wishlist", "upcoming"].includes(status)) return "watching";
  return status;
}

export function episodeTrackerShell(movie) {
  const tvId = tmdbTvId(movie);
  if (!tvId) return "";
  return `<section class="episode-tracker" data-episode-tracker="${escapeAttr(movie.tmdbId)}" data-tv-id="${escapeAttr(tvId)}"><h2>Episodes</h2><p class="search-status ep-note" data-ep-note role="status"></p><div data-ep-root></div></section>`;
}

// Reusable episode picker: renders seasons/episodes into `root` and reports every change.
export async function mountEpisodePicker(root, { tvId, tmdbClient, watched: initial = {}, onChange = () => {} }) {
  root.innerHTML = `<div class="ep-head"><div class="ep-progress"><div class="ep-bar"><span data-ep-bar></span></div><p class="ep-summary" data-ep-summary>Loading seasons...</p></div><div class="ep-quick"><button type="button" class="button button-primary" data-ep-next hidden></button><button type="button" class="button button-quiet" data-ep-all-seasons hidden>Select all seasons</button><button type="button" class="button button-quiet" data-ep-clear-seasons hidden>Clear all</button></div></div><div class="ep-tools" data-ep-tools hidden><input type="search" data-ep-query placeholder="Search episodes by title or number" aria-label="Search episodes" /><select data-ep-filter aria-label="Filter episodes"><option value="all">All episodes</option><option value="unwatched">Unwatched</option><option value="watched">Watched</option></select></div><p class="search-status" data-ep-search-status role="status"></p><div class="ep-seasons" data-ep-seasons></div><p class="search-status tmdb-attribution">Episode data from TMDB. This product uses the TMDB API but is not endorsed or certified by TMDB.</p>`;
  const summary = root.querySelector("[data-ep-summary]");
  const bar = root.querySelector("[data-ep-bar]");
  const nextButton = root.querySelector("[data-ep-next]");
  const container = root.querySelector("[data-ep-seasons]");
  const watched = {};
  for (const [season, episodes] of Object.entries(initial || {})) watched[season] = [...new Set(episodes)].sort((a, b) => a - b);
  let seasons = [];
  const loaded = new Map();
  let pending = Promise.resolve();
  const track = (promise) => { pending = Promise.all([pending, promise]).then(() => {}); return promise; };
  const controller = { getWatched: () => structuredClone(watched), getTotal: () => 0, ready: null, settled: () => pending };

  const total = () => seasons.reduce((sum, season) => sum + season.episodeCount, 0);
  controller.getTotal = total;
  const has = (season, number) => (watched[season] || []).includes(number);
  const nextEpisode = () => {
    for (const season of seasons) for (let number = 1; number <= season.episodeCount; number += 1) if (!has(season.seasonNumber, number)) return { season: season.seasonNumber, number };
    return null;
  };

  const refresh = () => {
    const count = countEpisodes(watched);
    const all = total();
    bar.style.width = all ? `${Math.min(100, Math.round((count / all) * 100))}%` : "0%";
    summary.textContent = `${count} of ${all} episodes watched${all && count >= all ? " · completed" : ""}`;
    const next = nextEpisode();
    nextButton.hidden = !next;
    if (next) { nextButton.textContent = `Mark S${next.season} E${next.number} watched`; nextButton.dataset.season = next.season; nextButton.dataset.episode = next.number; }
    for (const season of seasons) {
      const done = (watched[season.seasonNumber] || []).length;
      container.querySelector(`[data-season-count="${season.seasonNumber}"]`).textContent = `${done}/${season.episodeCount}`;
      container.querySelector(`[data-season-bar="${season.seasonNumber}"]`).style.width = `${season.episodeCount ? Math.min(100, Math.round((done / season.episodeCount) * 100)) : 0}%`;
      container.querySelector(`details[data-season="${season.seasonNumber}"]`).classList.toggle("is-complete", done >= season.episodeCount);
      const check = container.querySelector(`[data-season-check="${season.seasonNumber}"]`);
      check.checked = done >= season.episodeCount;
      check.indeterminate = done > 0 && done < season.episodeCount;
    }
    container.querySelectorAll("[data-episode]").forEach((box) => { box.checked = has(Number(box.closest("details.season").dataset.season), Number(box.dataset.episode)); box.closest("li").classList.toggle("is-watched", box.checked); });
  };
  const changed = () => { refresh(); onChange(controller.getWatched(), total()); };

  const setEpisodes = (seasonNumber, numbers, on) => {
    const current = new Set(watched[seasonNumber] || []);
    for (const number of numbers) on ? current.add(number) : current.delete(number);
    if (current.size) watched[seasonNumber] = [...current].sort((a, b) => a - b);
    else delete watched[seasonNumber];
  };
  const range = (from, to) => Array.from({ length: Math.max(0, to - from + 1) }, (_, index) => from + index);

  const seasonData = (season) => {
    if (!loaded.has(season.seasonNumber)) {
      loaded.set(season.seasonNumber, tmdbClient.seasonEpisodes(tvId, season.seasonNumber).catch(() => { loaded.delete(season.seasonNumber); return null; }));
    }
    return loaded.get(season.seasonNumber);
  };
  const episodeNumbers = async (season) => {
    const episodes = await seasonData(season);
    return episodes?.length ? episodes.map((episode) => episode.episodeNumber) : range(1, season.episodeCount);
  };
  const loadSeason = async (season, body) => {
    body.innerHTML = `<p class="search-status">Loading episodes...</p>`;
    const episodes = await seasonData(season);
    if (!episodes) body.innerHTML = `<p class="search-status">Could not load episodes. Close and reopen to retry.</p>`;
    return episodes;
  };
  const renderEpisodes = (episodes, body) => {
    body.innerHTML = `<div class="episode-actions"><button type="button" class="button button-quiet" data-season-all>Mark season watched</button><button type="button" class="button button-quiet" data-season-none>Clear season</button></div><ul class="episode-list">${episodes.map((episode) => `<li class="episode-item"><label class="episode-row"><input type="checkbox" data-episode="${episode.episodeNumber}" />${episode.still ? `<img class="episode-still" src="${escapeAttr(episode.still)}" alt="" loading="lazy" />` : ""}<span class="episode-info"><strong>E${episode.episodeNumber} · ${escapeHtml(episode.name)}</strong><small>${escapeHtml([episode.airDate, episode.runtime ? `${episode.runtime} min` : "", episode.rating ? `★ ${episode.rating.toFixed(1)}` : ""].filter(Boolean).join(" · "))}</small>${episode.overview ? `<span class="episode-overview">${escapeHtml(episode.overview)}</span>` : ""}</span></label><div class="episode-links"><button type="button" class="button button-primary" data-episode-upto="${episode.episodeNumber}">Watched up to here</button><button type="button" class="button button-quiet" data-episode-more="${episode.episodeNumber}">Details</button></div><div class="episode-credits" data-episode-credits hidden></div></li>`).join("")}</ul>`;
  };
  const ensureSeason = async (details) => {
    const season = seasons.find((item) => item.seasonNumber === Number(details.dataset.season));
    const body = details.querySelector("[data-season-body]");
    if (body.dataset.ready) return true;
    const episodes = await loadSeason(season, body);
    if (!episodes) return false;
    body.dataset.ready = "true";
    renderEpisodes(episodes, body);
    refresh();
    return true;
  };

  const run = async () => {
    try {
      const all = await tmdbClient.tvSeasons(tvId);
      seasons = all.filter((season) => season.seasonNumber > 0 && season.episodeCount > 0);
      if (!seasons.length) seasons = all.filter((season) => season.episodeCount > 0);
    } catch {
      summary.textContent = "Episode details are unavailable right now.";
      return;
    }
    if (!seasons.length) { summary.textContent = "No episode information found for this series."; return; }
    container.innerHTML = seasons.map((season) => `<details class="season" data-season="${season.seasonNumber}"><summary><input type="checkbox" class="season-check" data-season-check="${season.seasonNumber}" aria-label="Mark ${escapeAttr(season.name)} as watched" /><span class="season-name">${escapeHtml(season.name)}</span><span class="season-meta"><span class="season-bar"><i data-season-bar="${season.seasonNumber}"></i></span><span data-season-count="${season.seasonNumber}"></span></span></summary><div class="season-body" data-season-body></div></details>`).join("");
    root.querySelector("[data-ep-tools]").hidden = false;
    root.querySelectorAll("[data-ep-all-seasons], [data-ep-clear-seasons]").forEach((button) => { button.hidden = false; });
    refresh();
    container.addEventListener("toggle", (event) => { if (event.target.matches?.("details.season") && event.target.open) ensureSeason(event.target); }, true);
  };

  const selectSeasons = (targets, on) => track((async () => {
    const lists = await Promise.all(targets.map(episodeNumbers));
    targets.forEach((season, index) => setEpisodes(season.seasonNumber, lists[index], on));
    changed();
  })());
  container.addEventListener("change", (event) => {
    const seasonCheck = event.target.closest("[data-season-check]");
    if (seasonCheck) {
      const season = seasons.find((item) => item.seasonNumber === Number(seasonCheck.dataset.seasonCheck));
      selectSeasons([season], seasonCheck.checked);
      return;
    }
    const box = event.target.closest("[data-episode]");
    if (!box) return;
    setEpisodes(Number(box.closest("details.season").dataset.season), [Number(box.dataset.episode)], box.checked);
    changed();
  });

  container.addEventListener("click", async (event) => {
    const details = event.target.closest("details.season");
    const seasonNumber = Number(details?.dataset.season);
    const more = event.target.closest("[data-episode-more]");
    if (more) {
      const box = more.closest("li").querySelector("[data-episode-credits]");
      if (!box.hidden) { box.hidden = true; return; }
      box.hidden = false;
      if (box.dataset.loaded) return;
      box.textContent = "Loading...";
      try {
        const info = await tmdbClient.episodeDetails(tvId, seasonNumber, more.dataset.episodeMore);
        const line = (label, values) => values.length ? `<span>${label}: ${escapeHtml(values.join(", "))}</span>` : "";
        const episode = (await loaded.get(seasonNumber))?.find((item) => String(item.episodeNumber) === more.dataset.episodeMore);
        box.innerHTML = [episode?.overview ? `<span>${escapeHtml(episode.overview)}</span>` : "", line("Director", info.directors), line("Writers", info.writers), line("Guest stars", info.guestStars.map((person) => person.character ? `${person.name} (${person.character})` : person.name))].join("") || "No cast or crew listed for this episode.";
        box.dataset.loaded = "true";
      } catch {
        box.textContent = "Could not load details.";
      }
      return;
    }
    const upto = event.target.closest("[data-episode-upto]");
    if (upto) {
      for (const season of seasons) {
        if (season.seasonNumber < seasonNumber) setEpisodes(season.seasonNumber, range(1, season.episodeCount), true);
      }
      setEpisodes(seasonNumber, range(1, Number(upto.dataset.episodeUpto)), true);
      changed();
      return;
    }
    const bulk = event.target.closest("[data-season-all], [data-season-none]");
    if (!bulk) return;
    const season = seasons.find((item) => item.seasonNumber === seasonNumber);
    const on = bulk.hasAttribute("data-season-all");
    setEpisodes(seasonNumber, range(1, season.episodeCount), on);
    changed();
  });

  root.querySelector("[data-ep-all-seasons]").addEventListener("click", () => selectSeasons(seasons, true));
  root.querySelector("[data-ep-clear-seasons]").addEventListener("click", () => selectSeasons(seasons, false));
  nextButton.addEventListener("click", () => {
    setEpisodes(Number(nextButton.dataset.season), [Number(nextButton.dataset.episode)], true);
    changed();
  });

  const queryInput = root.querySelector("[data-ep-query]");
  const filterSelect = root.querySelector("[data-ep-filter]");
  const searchStatus = root.querySelector("[data-ep-search-status]");
  let searchRun = 0;
  let searchTimer;
  const applySearch = async () => {
    const runId = ++searchRun;
    const query = queryInput.value.trim().toLowerCase().replace(/^e(?=\d)/, "");
    const filter = filterSelect.value;
    const sections = [...container.querySelectorAll("details.season")];
    if (!query && filter === "all") {
      sections.forEach((details) => { details.hidden = false; details.querySelectorAll(".episode-item").forEach((item) => { item.hidden = false; }); });
      searchStatus.textContent = "";
      return;
    }
    searchStatus.textContent = "Searching episodes...";
    await Promise.all(sections.map(ensureSeason));
    if (runId !== searchRun) return;
    let matches = 0;
    sections.forEach((details) => {
      let seasonMatches = 0;
      details.querySelectorAll(".episode-item").forEach((item) => {
        const box = item.querySelector("[data-episode]");
        const matchesQuery = !query || item.textContent.toLowerCase().includes(query) || box.dataset.episode === query;
        const matchesFilter = filter === "all" || (filter === "watched") === box.checked;
        item.hidden = !(matchesQuery && matchesFilter);
        if (!item.hidden) seasonMatches += 1;
      });
      details.hidden = seasonMatches === 0;
      if (seasonMatches) details.open = true;
      matches += seasonMatches;
    });
    searchStatus.textContent = `${matches} matching episode${matches === 1 ? "" : "s"}.`;
  };
  queryInput.addEventListener("input", () => { clearTimeout(searchTimer); searchTimer = setTimeout(applySearch, 250); });
  filterSelect.addEventListener("change", applySearch);

  controller.ready = run();
  await controller.ready;
  return controller;
}

// Detail-page tracker: every tick is saved immediately.
export async function bindEpisodeTracker(root, movie, tmdbClient, save) {
  if (!movie) return;
  let current = movie;
  let queue = Promise.resolve();
  const note = root.querySelector("[data-ep-note]");
  await mountEpisodePicker(root.querySelector("[data-ep-root]"), {
    tvId: root.dataset.tvId,
    tmdbClient,
    watched: movie.watchedEpisodes,
    onChange: (watched, total) => {
      const count = countEpisodes(watched);
      const changes = { watchedEpisodes: watched, totalEpisodes: total };
      const status = statusForProgress(current.status, count, total);
      if (status !== current.status) changes.status = status;
      if (status === "watched" && !current.watchedDate) changes.watchedDate = new Date().toISOString().slice(0, 10);
      note.textContent = "Saving...";
      queue = queue.then(() => save(changes)).then((updated) => {
        if (updated) current = updated;
        note.textContent = `Saved · status: ${current.status}`;
      }).catch((error) => { note.textContent = `Could not save: ${error.message}`; });
    },
  });
}
