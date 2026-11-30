import { escapeAttr, escapeHtml } from "../utils/escape.js";

const countEpisodes = (watched) => Object.values(watched).reduce((sum, episodes) => sum + episodes.length, 0);

export function tmdbTvId(movie) {
  if (movie.mediaType !== "tv" || String(movie.metadataSource || "TMDB").toLowerCase() !== "tmdb") return "";
  return String(movie.externalIds?.tmdb || movie.tmdbId || "").replace(/^tmdb:tv:/, "");
}

export function episodeTrackerShell(movie) {
  const tvId = tmdbTvId(movie);
  if (!tvId) return "";
  return `<section class="episode-tracker" data-episode-tracker="${escapeAttr(movie.tmdbId)}" data-tv-id="${escapeAttr(tvId)}"><h2>Episodes</h2><p class="search-status" data-episode-summary>Loading seasons...</p><div class="episode-search" data-episode-search hidden><label class="search-box"><span>Search episodes</span><input data-episode-query type="search" placeholder="Episode title or number (e.g. 5 or E5)" /></label><label class="search-box"><span>Show</span><select data-episode-filter><option value="all">All episodes</option><option value="unwatched">Unwatched</option><option value="watched">Watched</option></select></label></div><p class="search-status" data-episode-search-status role="status"></p><div data-episode-seasons></div><p class="search-status tmdb-attribution">Episode data from TMDB. This product uses the TMDB API but is not endorsed or certified by TMDB.</p></section>`;
}

export async function bindEpisodeTracker(root, movie, tmdbClient, save) {
  if (!movie) return;
  const tvId = root.dataset.tvId;
  const summary = root.querySelector("[data-episode-summary]");
  const container = root.querySelector("[data-episode-seasons]");
  const watched = {};
  for (const [season, episodes] of Object.entries(movie.watchedEpisodes || {})) watched[season] = [...new Set(episodes)].sort((a, b) => a - b);
  let status = movie.status;
  let seasons = [];
  const loaded = new Map();
  let queue = Promise.resolve();

  const total = () => seasons.reduce((sum, season) => sum + season.episodeCount, 0);
  const renderSummary = (message = "") => {
    summary.textContent = message || `${countEpisodes(watched)} of ${total()} episodes watched${status ? ` · ${status}` : ""}`;
  };
  const renderSeasonCount = (season) => {
    const node = container.querySelector(`[data-season-count="${season.seasonNumber}"]`);
    if (node) node.textContent = `${(watched[season.seasonNumber] || []).length}/${season.episodeCount}`;
  };

  const persist = () => {
    const count = countEpisodes(watched);
    const all = total();
    const changes = { watchedEpisodes: structuredClone(watched), totalEpisodes: all };
    if (count > 0 && all > 0 && count >= all) {
      changes.status = "watched";
      if (!movie.watchedDate) changes.watchedDate = new Date().toISOString().slice(0, 10);
    } else if (count > 0 && ["wishlist", "upcoming"].includes(status)) {
      changes.status = "watching";
    }
    queue = queue.then(() => save(changes)).then((updated) => {
      if (updated) { status = updated.status; movie = updated; }
      renderSummary();
    }).catch((error) => renderSummary(`Could not save: ${error.message}`));
    return queue;
  };

  const setEpisodes = (seasonNumber, numbers, on) => {
    const current = new Set(watched[seasonNumber] || []);
    for (const number of numbers) on ? current.add(number) : current.delete(number);
    if (current.size) watched[seasonNumber] = [...current].sort((a, b) => a - b);
    else delete watched[seasonNumber];
  };

  const loadSeason = async (season, body) => {
    if (loaded.has(season.seasonNumber)) return loaded.get(season.seasonNumber);
    body.innerHTML = `<p class="search-status">Loading episodes...</p>`;
    try {
      const episodes = await tmdbClient.seasonEpisodes(tvId, season.seasonNumber);
      loaded.set(season.seasonNumber, episodes);
      return episodes;
    } catch {
      body.innerHTML = `<p class="search-status">Could not load episodes. Close and reopen to retry.</p>`;
      return null;
    }
  };

  const renderEpisodes = (season, body, episodes) => {
    const done = new Set(watched[season.seasonNumber] || []);
    body.innerHTML = `<div class="episode-actions"><button type="button" class="button button-quiet" data-season-all>Mark season watched</button><button type="button" class="button button-quiet" data-season-none>Clear season</button></div><ul class="episode-list">${episodes.map((episode) => `<li><label class="episode-row"><input type="checkbox" data-episode="${episode.episodeNumber}"${done.has(episode.episodeNumber) ? " checked" : ""} />${episode.still ? `<img class="episode-still" src="${escapeAttr(episode.still)}" alt="" loading="lazy" />` : ""}<span><strong>E${episode.episodeNumber} · ${escapeHtml(episode.name)}</strong><small>${escapeHtml([episode.airDate, episode.runtime ? `${episode.runtime} min` : "", episode.rating ? `★ ${episode.rating.toFixed(1)}` : ""].filter(Boolean).join(" · "))}</small>${episode.overview ? `<span class="episode-overview">${escapeHtml(episode.overview)}</span>` : ""}<button type="button" class="text-link episode-more" data-episode-more="${episode.episodeNumber}">Cast &amp; crew</button><span class="episode-credits" data-episode-credits hidden></span></span></label></li>`).join("")}</ul>`;
  };

  try {
    const all = await tmdbClient.tvSeasons(tvId);
    seasons = all.filter((season) => season.seasonNumber > 0 && season.episodeCount > 0);
    if (!seasons.length) seasons = all.filter((season) => season.episodeCount > 0);
  } catch {
    renderSummary("Episode details are unavailable right now.");
    return;
  }
  if (!seasons.length) return renderSummary("No episode information found for this series.");
  container.innerHTML = seasons.map((season) => `<details class="season" data-season="${season.seasonNumber}"><summary>${escapeHtml(season.name)} <span data-season-count="${season.seasonNumber}"></span></summary><div class="season-body" data-season-body></div></details>`).join("");
  seasons.forEach(renderSeasonCount);
  renderSummary();

  const ensureSeason = async (details) => {
    const season = seasons.find((item) => item.seasonNumber === Number(details.dataset.season));
    const body = details.querySelector("[data-season-body]");
    if (body.dataset.ready) return true;
    const episodes = await loadSeason(season, body);
    if (!episodes) return false;
    body.dataset.ready = "true";
    renderEpisodes(season, body, episodes);
    return true;
  };

  container.addEventListener("toggle", (event) => {
    const details = event.target;
    if (details.matches?.("details.season") && details.open) ensureSeason(details);
  }, true);

  const queryInput = root.querySelector("[data-episode-query]");
  const filterSelect = root.querySelector("[data-episode-filter]");
  const searchStatus = root.querySelector("[data-episode-search-status]");
  let searchRun = 0;
  const applySearch = async () => {
    const run = ++searchRun;
    const query = queryInput.value.trim().toLowerCase().replace(/^e(?=\d)/, "");
    const filter = filterSelect.value;
    const sections = [...container.querySelectorAll("details.season")];
    if (!query && filter === "all") {
      sections.forEach((details) => { details.hidden = false; details.querySelectorAll(".episode-list li").forEach((item) => { item.hidden = false; }); });
      searchStatus.textContent = "";
      return;
    }
    searchStatus.textContent = "Searching episodes...";
    await Promise.all(sections.map(ensureSeason));
    if (run !== searchRun) return;
    let matches = 0;
    sections.forEach((details) => {
      let seasonMatches = 0;
      details.querySelectorAll(".episode-list li").forEach((item) => {
        const box = item.querySelector("[data-episode]");
        const text = item.textContent.toLowerCase();
        const number = box.dataset.episode;
        const matchesQuery = !query || text.includes(query) || number === query;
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
  root.querySelector("[data-episode-search]").hidden = false;
  let searchTimer;
  queryInput.addEventListener("input", () => { clearTimeout(searchTimer); searchTimer = setTimeout(applySearch, 250); });
  filterSelect.addEventListener("change", applySearch);

  container.addEventListener("change", (event) => {
    const box = event.target.closest("[data-episode]");
    if (!box) return;
    const details = box.closest("details.season");
    const season = seasons.find((item) => item.seasonNumber === Number(details.dataset.season));
    setEpisodes(season.seasonNumber, [Number(box.dataset.episode)], box.checked);
    renderSeasonCount(season);
    persist();
  });

  container.addEventListener("click", async (event) => {
    const more = event.target.closest("[data-episode-more]");
    if (more) {
      event.preventDefault();
      const box = more.closest("li").querySelector("[data-credits-target]") || more.closest("li").querySelector("[data-episode-credits]");
      if (!box.hidden) { box.hidden = true; return; }
      box.hidden = false;
      if (box.dataset.loaded) return;
      box.textContent = "Loading...";
      const seasonNumber = Number(more.closest("details.season").dataset.season);
      try {
        const info = await tmdbClient.episodeDetails(tvId, seasonNumber, more.dataset.episodeMore);
        const line = (label, values) => values.length ? `<span>${label}: ${escapeHtml(values.join(", "))}</span>` : "";
        box.innerHTML = [line("Director", info.directors), line("Writers", info.writers), line("Guest stars", info.guestStars.map((person) => person.character ? `${person.name} (${person.character})` : person.name))].join("") || "No cast or crew listed for this episode.";
        box.dataset.loaded = "true";
      } catch {
        box.textContent = "Could not load details.";
      }
      return;
    }
    const bulk = event.target.closest("[data-season-all], [data-season-none]");
    if (!bulk) return;
    const details = bulk.closest("details.season");
    const season = seasons.find((item) => item.seasonNumber === Number(details.dataset.season));
    const on = bulk.hasAttribute("data-season-all");
    setEpisodes(season.seasonNumber, (loaded.get(season.seasonNumber) || []).map((episode) => episode.episodeNumber), on);
    details.querySelectorAll("[data-episode]").forEach((box) => { box.checked = on; });
    renderSeasonCount(season);
    persist();
  });
}
