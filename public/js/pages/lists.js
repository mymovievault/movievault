import { compareByWatchDate } from "../data/library.js";
import { movieCard } from "../components/movie-card.js";
import { escapeAttr, escapeHtml } from "../utils/escape.js";

export function listsPage(library) {
  return `<main><section class="page-heading"><p class="eyebrow">YOUR COLLECTIONS</p><h1>Watchlists</h1><p>Create private lists and share selected lists as read-only collections.</p><form class="list-create" data-create-list><input name="name" required maxlength="60" placeholder="New watchlist name" /><button class="button button-primary">Create list <span>+</span></button></form></section><section class="lists-grid" data-lists></section></main>`;
}

export async function bindLists(root, apiUrl, onListsChanged = () => {}) {
  const container = root.querySelector("[data-lists]");
  const request = async (url, options) => {
    const response = await fetch(url, { credentials: "include", ...options });
    const result = await response.json();
    if (!response.ok) throw new Error(result.error || "Could not update watchlist.");
    return result;
  };
  const load = async () => {
    const lists = await request(`${apiUrl}/api/lists`);
    onListsChanged(lists);
    const tabs = lists.map((list, index) => `<button type="button" class="list-tab${index === 0 ? " is-active" : ""}" data-list-tab="${escapeAttr(list.id)}">${escapeHtml(list.name)}<small>${list.is_owner ? "Your list" : "Shared"}</small></button>`).join("");
    const selectOptions = lists.map((list) => `<option value="${escapeAttr(list.id)}">${escapeHtml(list.name)}${list.is_owner ? "" : " (shared)"}</option>`).join("");
    const panels = lists.map((list, index) => {
      const cards = [...(list.items || [])].sort(compareByWatchDate).map((movie) => {
        const card = movieCard(movie);
        return list.is_owner ? card.replace("</article>", `<div class="library-actions"><button class="button button-primary" data-mark-watched="${list.id}" data-movie-id="${movie.tmdbId}">Mark watched</button><button class="button button-quiet" data-remove-item="${list.id}" data-movie-id="${movie.tmdbId}">Remove</button></div></article>`) : card;
      }).join("");
      const sharedWith = list.is_owner && list.shared_with?.length ? `<div class="list-shares"><p class="list-owner">Shared with</p>${list.shared_with.map((username) => `<span>${escapeHtml(username)}<button type="button" class="text-link" data-revoke-share="${escapeAttr(list.id)}" data-share-user="${escapeAttr(username)}">Revoke</button></span>`).join("")}</div>` : "";
      return `<article class="list-panel ${list.is_owner ? "is-owned" : "is-shared"}" data-list-panel="${escapeAttr(list.id)}"${index === 0 ? "" : " hidden"}><p class="eyebrow">${list.is_owner ? "YOUR LIST" : "SHARED WITH YOU"}</p><h2>${escapeHtml(list.name)}</h2><p class="list-owner">Owner: ${escapeHtml(list.owner_username)} / ${(list.items || []).length} title${(list.items || []).length === 1 ? "" : "s"}</p>${list.is_owner ? `<form data-share-list="${escapeAttr(list.id)}" class="share-form"><input name="username" required placeholder="Username to share with" /><button class="button button-quiet">Share read-only</button></form>${list.name !== "My Library" ? `<button class="button button-quiet list-delete" data-delete-list="${escapeAttr(list.id)}">Delete list</button>` : ""}${sharedWith}` : ""}<div class="movie-grid list-movie-grid">${cards || `<div class="empty-state">No movies in this list yet.</div>`}</div></article>`;
    }).join("");
    container.innerHTML = lists.length ? `<div class="list-tabs" role="tablist">${tabs}</div><label class="list-select">Show<select data-list-select>${selectOptions}</select></label><div class="list-panels">${panels}</div>` : `<div class="empty-state">No watchlists yet.</div>`;
    const selectList = (selected, source) => {
      container.querySelectorAll("[data-list-tab]").forEach((item) => item.classList.toggle("is-active", item.dataset.listTab === selected));
      const select = container.querySelector("[data-list-select]");
      if (select && source !== select) select.value = selected;
      container.querySelectorAll("[data-list-panel]").forEach((panel) => { panel.hidden = panel.dataset.listPanel !== selected; });
    };
    container.querySelectorAll("[data-list-tab]").forEach((tab) => tab.addEventListener("click", () => {
      selectList(tab.dataset.listTab, tab);
    }));
    container.querySelector("[data-list-select]")?.addEventListener("change", (event) => selectList(event.target.value, event.target));
    container.querySelectorAll("[data-share-list]").forEach((form) => form.addEventListener("submit", async (event) => {
      event.preventDefault();
      const data = Object.fromEntries(new FormData(form));
      try { await request(`${apiUrl}/api/lists`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ action: "share", listId: form.dataset.shareList, username: data.username }) }); form.reset(); await load(); } catch (error) { window.alert(error.message); }
    }));
    container.querySelectorAll("[data-revoke-share]").forEach((button) => button.addEventListener("click", async () => {
      try { await request(`${apiUrl}/api/lists`, { method: "DELETE", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ action: "revoke", listId: button.dataset.revokeShare, username: button.dataset.shareUser }) }); await load(); } catch (error) { window.alert(error.message); }
    }));
    container.querySelectorAll("[data-remove-item]").forEach((button) => button.addEventListener("click", async () => {
      try { await request(`${apiUrl}/api/lists`, { method: "DELETE", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ listId: button.dataset.removeItem, tmdbId: button.dataset.movieId }) }); await load(); } catch (error) { window.alert(error.message); }
    }));
    container.querySelectorAll("[data-mark-watched]").forEach((button) => button.addEventListener("click", async () => {
      try { await request(`${apiUrl}/api/lists`, { method: "PATCH", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ listId: button.dataset.markWatched, tmdbId: button.dataset.movieId, changes: { status: "watched", watchedDate: new Date().toISOString().slice(0, 10) } }) }); await load(); } catch (error) { window.alert(error.message); }
    }));
    container.querySelectorAll("[data-delete-list]").forEach((button) => button.addEventListener("click", async () => {
      if (!window.confirm("Delete this watchlist and its movies?")) return;
      try { await request(`${apiUrl}/api/lists`, { method: "DELETE", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ action: "delete-list", listId: button.dataset.deleteList }) }); await load(); } catch (error) { window.alert(error.message); }
    }));
  };
  root.querySelector("[data-create-list]").addEventListener("submit", async (event) => {
    event.preventDefault();
    const form = event.currentTarget;
    const data = Object.fromEntries(new FormData(form));
    try { await request(`${apiUrl}/api/lists`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(data) }); form.reset(); await load(); } catch (error) { window.alert(error.message); }
  });
  await load();
}
