import { imageUrl } from "../api/tmdb.js";
import { escapeAttr, escapeHtml } from "../utils/escape.js";

const SEED_LIMIT = 8;

function tmdbRef(entry) {
  const type = entry.mediaType === "tv" ? "tv" : entry.mediaType === "movie" ? "movie" : "";
  const source = String(entry.metadataSource || "TMDB").toLowerCase();
  const id = String(entry.externalIds?.tmdb || entry.tmdbId || "").replace(/^tmdb:(movie|tv):/, "");
  return type && source === "tmdb" && /^\d+$/.test(id) ? { type, id } : null;
}

export function ownedKeys(entries) {
  const keys = new Set();
  for (const entry of entries) {
    const ref = tmdbRef(entry);
    if (ref) keys.add(`${ref.type}:${ref.id}`);
  }
  return keys;
}

// Titles the user has finished or is watching, best-rated and most recent first.
export function buildSeeds(entries, limit = SEED_LIMIT) {
  return entries
    .filter((entry) => ["watched", "watching"].includes(entry.status) && tmdbRef(entry))
    .map((entry) => {
      const rating = Number(entry.rating);
      const weight = Number.isFinite(rating) && rating > 0 ? rating / 10 : 0.6;
      return { entry, ref: tmdbRef(entry), weight, date: entry.watchedDate || "" };
    })
    .filter((seed) => seed.weight >= 0.6)
    .sort((a, b) => b.weight - a.weight || b.date.localeCompare(a.date))
    .slice(0, limit);
}

export function scoreRecommendations(seedResults, owned, limit = 36) {
  const candidates = new Map();
  for (const { seed, results } of seedResults) {
    results.slice(0, 20).forEach((item, index) => {
      const key = `${item.media_type}:${item.id}`;
      if (owned.has(key) || !item.poster_path) return;
      const contribution = seed.weight * (1 - index / 40);
      const current = candidates.get(key) || { item, score: 0, hits: 0, best: 0, because: seed.entry.title };
      current.score += contribution;
      current.hits += 1;
      if (contribution > current.best) { current.best = contribution; current.because = seed.entry.title; }
      candidates.set(key, current);
    });
  }
  return [...candidates.values()]
    .map((candidate) => ({ ...candidate, score: candidate.score + (candidate.item.vote_average || 0) / 10 * 0.3 + (candidate.hits > 1 ? 0.2 * candidate.hits : 0) }))
    .sort((a, b) => b.score - a.score)
    .slice(0, limit)
    .map(({ item, because, hits }) => ({ item, reason: hits > 1 ? `Because you liked ${because} and ${hits - 1} more` : `Because you liked ${because}` }));
}

export async function loadRecommendations(tmdbClient, entries, owned) {
  const seeds = buildSeeds(entries);
  if (!seeds.length) {
    const trending = await tmdbClient.trending();
    return { personal: false, items: trending.filter((item) => item.poster_path && !owned.has(`${item.media_type}:${item.id}`)).slice(0, 24).map((item) => ({ item, reason: "Trending this week" })) };
  }
  const seedResults = (await Promise.all(seeds.map(async (seed) => {
    try { return { seed, results: await tmdbClient.recommendations(seed.ref.type, seed.ref.id) }; } catch { return null; }
  }))).filter(Boolean);
  return { personal: true, seedCount: seeds.length, items: scoreRecommendations(seedResults, owned) };
}

function card({ item, reason }) {
  const title = item.title || item.name || "Untitled";
  const year = (item.release_date || item.first_air_date || "").slice(0, 4);
  const type = item.media_type === "tv" ? "Series" : "Movie";
  return `<article class="movie-card recommendation-card" data-rec-type="${item.media_type}" data-rec-key="${item.media_type}:${item.id}"><div class="poster-wrap"><img src="${escapeAttr(imageUrl(item.poster_path, "w342"))}" alt="${escapeAttr(title)} poster" loading="lazy" /><span class="status-pill">${type}</span></div><div class="movie-meta"><div><h3>${escapeHtml(title)}</h3><p>${escapeHtml(year || "—")}</p><p class="watched-with-line">${escapeHtml(reason)}</p></div><span class="rating">${item.vote_average ? `TMDB ★ ${Number(item.vote_average).toFixed(1)}` : "—"}</span></div><div class="library-actions"><button type="button" class="button button-primary" data-rec-add="${item.media_type}:${item.id}">Add to wishlist</button></div></article>`;
}

export function recommendationsPage(state) {
  if (state.loading) return `<main class="library-page"><section class="page-heading"><p class="eyebrow">PICKED FOR YOU</p><h1>For you</h1><p>Finding titles you might like...</p></section></main>`;
  if (state.error) return `<main class="library-page"><section class="page-heading"><p class="eyebrow">PICKED FOR YOU</p><h1>For you</h1><p>${escapeHtml(state.error)}</p></section></main>`;
  const { items, personal } = state.data;
  const intro = personal ? `Based on ${state.data.seedCount} title${state.data.seedCount === 1 ? "" : "s"} you rated highly or watched recently. Rate more titles to sharpen these picks.` : "Watch and rate a few titles and this page will tailor itself to you. Until then, here is what is trending.";
  const filters = `<div class="filter-bar"><button class="filter-button is-active" data-rec-filter="all">All</button><button class="filter-button" data-rec-filter="movie">Movies</button><button class="filter-button" data-rec-filter="tv">Series</button></div>`;
  return `<main class="library-page"><section class="page-heading"><p class="eyebrow">PICKED FOR YOU</p><h1>For you</h1><p>${intro}</p>${items.length ? filters : ""}<p class="mutation-status" data-rec-status role="status"></p></section><section class="movie-grid movie-grid-large" data-rec-grid>${items.length ? items.map(card).join("") : `<div class="empty-state">No recommendations yet. Add and rate a few titles first.</div>`}</section></main>`;
}

export function bindRecommendations(root, items, onAdd) {
  const status = root.querySelector("[data-rec-status]");
  const byKey = new Map(items.map((entry) => [`${entry.item.media_type}:${entry.item.id}`, entry.item]));
  root.querySelectorAll("[data-rec-filter]").forEach((button) => button.addEventListener("click", () => {
    root.querySelectorAll("[data-rec-filter]").forEach((item) => item.classList.toggle("is-active", item === button));
    root.querySelectorAll("[data-rec-type]").forEach((cardNode) => { cardNode.hidden = button.dataset.recFilter !== "all" && cardNode.dataset.recType !== button.dataset.recFilter; });
  }));
  root.querySelectorAll("[data-rec-add]").forEach((button) => button.addEventListener("click", async () => {
    const item = byKey.get(button.dataset.recAdd);
    if (!item) return;
    button.disabled = true;
    button.textContent = "Adding...";
    try {
      await onAdd(item);
      button.textContent = "Added to wishlist ✓";
      if (status) status.textContent = `${item.title || item.name} was added to your wishlist.`;
    } catch (error) {
      button.disabled = false;
      button.textContent = "Add to wishlist";
      if (status) status.textContent = error.message;
    }
  }));
}
