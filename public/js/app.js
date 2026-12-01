import { startRouter, registerRoute, canGoBack, goBack } from "./router.js";
import { loadFlatFile, loadMovie, loadUpcoming, saveMovie, updateMovie, deleteMovie, getSession, loadWatchlists, loadApprovedUsers, loadInvitations, respondToInvitation, loadRecommendationInbox, respondToRecommendation, sendRecommendation, logout } from "./data/storage.js";
import { createLibrary, findByTmdbId } from "./data/library.js";
import { homePage } from "./pages/home.js";
import { libraryPage } from "./pages/library.js";
import { wishlistPage } from "./pages/wishlist.js";
import { upcomingPage } from "./pages/upcoming.js";
import { movieModal } from "./components/movie-modal.js";
import { bindFilters, bindLibraryFilters } from "./components/filters.js";
import { bindMovieForm } from "./components/movie-form.js";
import { bindMovieEditForm } from "./components/movie-form.js";
import { recommendDialog } from "./components/recommend-dialog.js";
import { confirmDialog } from "./components/confirm-dialog.js";
import { bindEpisodeTracker, statusForProgress } from "./components/episodes.js";
import { createTmdbClient } from "./api/tmdb.js";
import { TMDB_READ_TOKEN, MOVIE_API_URL } from "./config.js";
import { createTheatreClient } from "./api/places.js";
import { authPage, bindAuth } from "./components/auth.js";
import { adminPage, bindAdmin } from "./components/admin.js";
import { listsPage, bindLists } from "./pages/lists.js";
import { profilePage, bindProfile } from "./pages/profile.js";
import { genreMovies, genrePage } from "./pages/genre.js";
import { watchedWithPage, bindWatchedWith } from "./pages/watched-with.js";
import { recommendationsPage, bindRecommendations, loadRecommendations, ownedKeys } from "./pages/recommendations.js";
import { personPage } from "./pages/person.js";
import { escapeHtml } from "./utils/escape.js";

const app = document.querySelector("#app");
let recommendationInbox = [];

async function boot() {
  try {
    const session = MOVIE_API_URL ? await getSession(MOVIE_API_URL) : { authenticated: true, login: "local" };
    if (!session.authenticated) {
      app.innerHTML = authPage(session.sessionExpired ? "Your session expired. Sign in again to continue." : "");
      bindAuth(app, MOVIE_API_URL);
      return;
    }
    // Start every request together instead of one after another.
    const libraryRequest = loadFlatFile(MOVIE_API_URL ? `${MOVIE_API_URL}/api/movies` : "");
    const listsRequest = MOVIE_API_URL ? loadWatchlists(MOVIE_API_URL) : Promise.resolve([]);
    let library;
    let watchlists = [];
    let libraryLoadedAt = Date.now();
    let listsLoadedAt = Date.now();
    let upcomingLoadedAt = Date.now();
    let movieDetail = null;
    let fetchedMovieDetail = false;
    let curatedUpcoming = [];
    let invitations = [];
    let invitationError = "";
    let invitationsLoadedAt = 0;
    const refreshInvitations = async () => {
      if (!MOVIE_API_URL) return;
      try {
        const [inbox, pending] = await Promise.all([
          loadRecommendationInbox(MOVIE_API_URL).catch(() => recommendationInbox),
          loadInvitations(MOVIE_API_URL),
        ]);
        recommendationInbox = inbox;
        invitations = pending;
        invitationError = "";
        invitationsLoadedAt = Date.now();
        const pendingTotal = invitations.length + recommendationInbox.length;
        const trigger = app.querySelector(".account-trigger");
        trigger?.querySelector(".invitation-count")?.remove();
        if (trigger && pendingTotal) {
          const count = document.createElement("span");
          count.className = "invitation-count";
          count.setAttribute("aria-label", `${pendingTotal} pending inbox items`);
          count.textContent = pendingTotal;
          trigger.insertBefore(count, trigger.lastElementChild);
        }
      } catch {
        invitationError = "Could not load invitations.";
      }
    };
    // Upcoming titles load in the background; the pages that need them wait for this.
    const upcomingReady = (async () => {
      try {
        curatedUpcoming = await loadUpcoming(MOVIE_API_URL);
      } catch {
        try { curatedUpcoming = await loadUpcoming(); } catch { /* the Upcoming page shows an empty state */ }
      }
      upcomingLoadedAt = Date.now();
    })();
    const [libraryRecords, listRecords] = await Promise.all([libraryRequest, listsRequest, refreshInvitations()]);
    library = createLibrary(libraryRecords);
    watchlists = listRecords;
    libraryLoadedAt = Date.now();
    listsLoadedAt = Date.now();
    // Poll gently, and only while the tab is visible.
    if (MOVIE_API_URL) window.setInterval(() => { if (!document.hidden) refreshInvitations(); }, 120_000);
    const tmdbClient = TMDB_READ_TOKEN || MOVIE_API_URL ? createTmdbClient({ token: TMDB_READ_TOKEN, apiUrl: MOVIE_API_URL }) : null;
    const theatreClient = createTheatreClient();
    const render = (content, active) => {
      app.innerHTML = shell(content, active, library, session, invitations.length + recommendationInbox.length);
      bindNavigation();
      if (active === "/admin") bindAdmin(app, MOVIE_API_URL);
      else if (active === "/invitations") {
        app.querySelectorAll("[data-invitation-action]").forEach((button) => button.addEventListener("click", async () => {
          button.closest("[data-invitation-id]").querySelectorAll("button").forEach((actionButton) => { actionButton.disabled = true; });
          try {
            await respondToInvitation(MOVIE_API_URL, button.closest("[data-invitation-id]").dataset.invitationId, button.dataset.invitationAction);
            if (button.dataset.invitationAction === "accept") libraryLoadedAt = 0;
            await refreshInvitations();
            render(invitationsPage(invitations, invitationError), "/invitations");
          } catch (error) {
            app.querySelector("[data-invitation-error]").textContent = error.message;
            button.closest("[data-invitation-id]").querySelectorAll("button").forEach((actionButton) => { actionButton.disabled = false; });
          }
        }));
        app.querySelectorAll("[data-recommendation-action]").forEach((button) => button.addEventListener("click", async () => {
          const item = button.closest("[data-recommendation-id]");
          item.querySelectorAll("button").forEach((actionButton) => { actionButton.disabled = true; });
          try {
            await respondToRecommendation(MOVIE_API_URL, item.dataset.recommendationId, button.dataset.recommendationAction);
            if (button.dataset.recommendationAction === "accept") libraryLoadedAt = 0;
            await refreshInvitations();
            render(invitationsPage(invitations, invitationError), "/invitations");
          } catch (error) {
            app.querySelector("[data-invitation-error]").textContent = error.message;
            item.querySelectorAll("button").forEach((actionButton) => { actionButton.disabled = false; });
          }
        }));
        app.querySelector("[data-invitation-retry]")?.addEventListener("click", async () => {
          await refreshInvitations();
          render(invitationsPage(invitations, invitationError), "/invitations");
        });
      }
      else if (active === "/lists") {
        const listView = app.querySelector("[data-lists]");
        bindLists(app, MOVIE_API_URL, (lists) => {
          if (listView.isConnected) {
            watchlists = lists;
            listsLoadedAt = Date.now();
          }
        });
      }
      else if (active === "/watched-with") bindWatchedWith(app);
      else if (active === "/profile") bindProfile(app, MOVIE_API_URL);
      else if (active === "/upcoming") bindUpcoming(app, curatedUpcoming, library, render, watchlists);
      else bindShelfControls(library, render, tmdbClient, theatreClient, active, watchlists);
    };

    registerRoute("/", () => render(homePage(library, watchlists), "/"));
    registerRoute("/watching", () => render(libraryPage(library, ["watching"], "Watching now"), "/watching"));
    registerRoute("/library", () => render(libraryPage(library, ["watched", "watching"], "Watched & Watching"), "/library"));
    registerRoute("/watched-with", () => render(watchedWithPage(library), "/watched-with"));
    let recommendationCache = null;
    registerRoute("/recommendations", async () => {
      const bindPage = (data) => {
        render(recommendationsPage({ data }), "/recommendations");
        bindRecommendations(app, data.items, async (item) => {
          const details = await tmdbClient.details(item);
          const record = { ...details, status: "wishlist", tags: ["recommended"], notes: "", rating: null, watchedDate: null, watchedWith: [] };
          const saved = await saveMovie(record, `${MOVIE_API_URL}/api/movies`);
          library.add(saved || record);
          recommendationCache = null;
        });
      };
      if (!tmdbClient) return render(recommendationsPage({ error: "Recommendations need a TMDB connection." }), "/recommendations");
      const entries = library.all();
      const owned = ownedKeys([...entries, ...watchlists.flatMap((list) => list.items || [])]);
      const signature = `${entries.map((entry) => `${entry.tmdbId}:${entry.status}:${entry.rating ?? ""}`).join(",")}|${owned.size}`;
      if (recommendationCache?.signature === signature && Date.now() - recommendationCache.at < 30 * 60_000) return bindPage(recommendationCache.data);
      render(recommendationsPage({ loading: true }), "/recommendations");
      try {
        const data = await loadRecommendations(tmdbClient, entries, owned);
        recommendationCache = { signature, data, at: Date.now() };
        if (window.location.hash.slice(1) === "/recommendations") bindPage(data);
      } catch {
        if (window.location.hash.slice(1) === "/recommendations") render(recommendationsPage({ error: "Could not load recommendations right now. Try again shortly." }), "/recommendations");
      }
    });
    registerRoute("/wishlist", () => render(wishlistPage(library, "wishlist", "Wishlist"), "/wishlist"));
    registerRoute("/upcoming", async () => {
      await upcomingReady;
      render(upcomingPage(curatedUpcoming, watchlists), "/upcoming");
    });
    registerRoute("/admin", () => render(adminPage(), "/admin"));
    registerRoute("/lists", () => render(listsPage(library), "/lists"));
    registerRoute("/profile", () => render(profilePage(session), "/profile"));
    registerRoute("/invitations", () => render(invitationsPage(invitations, invitationError), "/invitations"));
    registerRoute("/genre", (path) => {
      let genre = "";
      try { genre = decodeURIComponent(path.slice("/genre/".length)); } catch { return render(genrePage("Genre", []), ""); }
      render(genrePage(genre, genreMovies(genre, library.all(), watchlists)), "");
    });
    registerRoute("/person", (path) => {
      const [, , source, encodedId] = path.split("/");
      let id = "";
      try { id = decodeURIComponent(encodedId || ""); } catch { return render(personPage(null, "This person profile is unavailable."), ""); }
      if (!tmdbClient || !id || !["tmdb", "wikidata"].includes(source)) return render(personPage(null, "This person profile is unavailable."), "");
      render(personPage(null), "");
      tmdbClient.person(id, source === "wikidata" ? "Wikidata" : "TMDB")
        .then((person) => { if (window.location.hash.slice(1) === path) render(personPage(person), ""); })
        .catch(() => { if (window.location.hash.slice(1) === path) render(personPage(null, "Person details are unavailable right now."), ""); });
    });
    registerRoute("/movie", async (path) => {
      const tmdbId = path.split("/").pop();
      const find = () => fetchedMovieDetail
        ? movieDetail || findByTmdbId(curatedUpcoming, tmdbId)
        : library.find(tmdbId) || findByTmdbId(watchlists.flatMap((list) => list.items || []), tmdbId)
          || findByTmdbId(curatedUpcoming, tmdbId);
      let movie = find();
      if (!movie) {
        await upcomingReady;
        movie = find();
      }
      render(movieModal(movie, Boolean(library.find(tmdbId))), "");
    });
    let firstRoute = true;
    let routeRequest = 0;
    startRouter(async (route, path) => {
      const request = ++routeRequest;
      if (firstRoute || !MOVIE_API_URL) {
        firstRoute = false;
        route(path);
        return;
      }
      const now = Date.now();
      if (path === "/invitations" || Date.now() - invitationsLoadedAt > 30_000) await refreshInvitations();
      if (request !== routeRequest) return;
      const needsLibrary = (path === "/" || path === "/library" || path === "/watching" || path === "/watched-with" || path === "/recommendations" || path === "/wishlist" || path.startsWith("/genre/")) && now - libraryLoadedAt > 60_000;
      const needsLists = (path === "/" || path === "/recommendations" || path === "/upcoming" || path.startsWith("/genre/")) && now - listsLoadedAt > 60_000;
      const needsUpcoming = path === "/upcoming" && now - upcomingLoadedAt > 300_000;
      const movieId = path.startsWith("/movie/") ? path.split("/").pop() : null;
      if (!needsLibrary && !needsLists && !needsUpcoming && !movieId) {
        movieDetail = null;
        fetchedMovieDetail = false;
        route(path);
        return;
      }
      app.querySelector("main")?.replaceWith(Object.assign(document.createElement("main"), {
        className: "loading-screen",
        textContent: "Refreshing your vault...",
      }));
      try {
        const [movies, lists, upcoming, movie] = await Promise.all([
          needsLibrary ? loadFlatFile(`${MOVIE_API_URL}/api/movies`) : null,
          needsLists ? loadWatchlists(MOVIE_API_URL) : null,
          needsUpcoming ? loadUpcoming(MOVIE_API_URL) : null,
          movieId ? loadMovie(MOVIE_API_URL, movieId) : null,
        ]);
        if (request !== routeRequest) return;
        if (movies) {
          library = createLibrary(movies);
          libraryLoadedAt = Date.now();
        }
        if (lists) {
          watchlists = lists;
          listsLoadedAt = Date.now();
        }
        if (upcoming) {
          curatedUpcoming = upcoming;
          upcomingLoadedAt = Date.now();
        }
        movieDetail = movie;
        fetchedMovieDetail = Boolean(movieId);
        if (movie && library.find(movieId)) library.update(movieId, movie);
        route(path);
      } catch {
        if (request !== routeRequest) return;
        app.querySelector("main")?.replaceWith(Object.assign(document.createElement("main"), {
          className: "error-state",
          innerHTML: `<p>Could not refresh your vault.</p><button class="text-link" data-retry>Retry</button>`,
        }));
        app.querySelector("[data-retry]").addEventListener("click", () => window.location.reload());
      }
    });

  } catch (error) {
    app.innerHTML = `<main class="error-state"><p>Could not open the vault.</p><code>${error.message}</code></main>`;
  }
}

function shell(content, active, library, session, invitationCount = 0) {
  const stats = library.stats();
  const adminLink = session.role === "admin" ? navItem("/admin", "Admin", active) : "";
  const backButton = canGoBack() ? `<button type="button" class="back-button" data-back aria-label="Go back" title="Go back"><span aria-hidden="true">&larr;</span></button>` : "";
  return `<header class="topbar"><div class="brand-group">${backButton}<a class="brand" href="#/">MOVIE <span>VAULT</span></a></div><nav>${navItem("/", "Overview", active)}${navItem("/watching", "Watching now", active)}${navItem("/library", "Watched", active)}${navItem("/watched-with", "Watched with", active)}${navItem("/recommendations", "For you", active)}${navItem("/lists", "Watchlists", active)}${navItem("/upcoming", "Upcoming", active)}${adminLink}</nav><details class="account-menu"><summary class="account-trigger"><span class="account-avatar" aria-hidden="true">${escapeHtml(session.login.slice(0, 1).toUpperCase())}</span><span class="account-name">${escapeHtml(session.login)}</span>${invitationCount ? `<span class="invitation-count" aria-label="${invitationCount} pending invitations">${invitationCount}</span>` : ""}<span aria-hidden="true">⌄</span></summary><div class="account-menu-panel"><a class="account-menu-item" href="#/invitations" data-route="/invitations">Invitations</a><a class="account-menu-item" href="#/profile" data-route="/profile">Profile &amp; settings</a><button class="account-menu-item" data-logout>Sign out</button></div></details></header>${content}<footer><span>PERSONAL CINEMA ARCHIVE</span><span>${stats.total} TITLES / DATABASE STORAGE</span></footer>`;
}

function invitationsPage(invitations, error) {
  const invitationItems = error ? "" : invitations.map((invitation) => `<article class="invitation-item" data-invitation-id="${escapeHtml(invitation.id)}"><div><h2>${escapeHtml(invitation.title || "Untitled")}${invitation.year ? ` <small>(${escapeHtml(invitation.year)})</small>` : ""}</h2><p>${escapeHtml(invitation.inviter)} watched this with you.</p></div><div class="invitation-actions"><button type="button" class="button button-primary" data-invitation-action="accept">Accept</button><button type="button" class="button button-quiet" data-invitation-action="decline">Decline</button></div></article>`).join("");
  const recommendationItems = recommendationInbox.map((rec) => `<article class="invitation-item" data-recommendation-id="${escapeHtml(rec.id)}"><div><h2>${escapeHtml(rec.title || "Untitled")}${rec.year ? ` <small>(${escapeHtml(rec.year)})</small>` : ""}</h2><p>@${escapeHtml(rec.sender)} recommends this ${rec.media_type === "tv" ? "series" : "movie"}.</p>${rec.message ? `<p class="invitation-message">“${escapeHtml(rec.message)}”</p>` : ""}</div><div class="invitation-actions"><button type="button" class="button button-primary" data-recommendation-action="accept">Add to wishlist</button><button type="button" class="button button-quiet" data-recommendation-action="dismiss">Dismiss</button></div></article>`).join("");
  return `<main><section class="page-heading"><p class="eyebrow">YOUR INBOX</p><h1>Invitations</h1></section><section class="invitation-list"><p class="form-error" data-invitation-error role="alert">${escapeHtml(error)}</p>${error ? `<button type="button" class="button button-quiet" data-invitation-retry>Retry</button>` : invitationItems || `<div class="empty-state">No pending invitations.</div>`}</section><section class="invitation-list"><h2 class="inbox-section-title">Recommendations for you</h2>${recommendationItems || `<div class="empty-state">No recommendations yet.</div>`}</section></main>`;
}

function navItem(route, label, active) {
  return `<a data-route="${route}" class="nav-link ${active === route ? "is-active" : ""}" href="#${route}">${label}</a>`;
}

function bindNavigation() {
  document.querySelector("[data-back]")?.addEventListener("click", goBack);
  document.querySelectorAll("[data-route]").forEach((link) => link.addEventListener("click", () => { window.location.hash = link.dataset.route; }));
  document.querySelector("[data-logout]")?.addEventListener("click", async () => {
    await logout(MOVIE_API_URL);
    window.location.reload();
  });
}

function bindShelfControls(library, render, tmdbClient, theatreClient, active, watchlists) {
  const root = document.querySelector("main");
  if (!root) return;
  bindFilters(root);
  bindLibraryFilters(root);
  const more = root.querySelector("[data-library-more]");
  more?.addEventListener("click", () => {
    const hidden = [...root.querySelectorAll("[data-paged-card][hidden]")].slice(0, 24);
    hidden.forEach((card) => { card.hidden = false; });
    more.textContent = hidden.length ? "Load more titles" : "All titles loaded";
    more.hidden = !hidden.length;
    const count = root.querySelector("[data-library-count]");
    if (count) count.textContent = `Showing ${root.querySelectorAll(".movie-card:not([hidden])").length} of ${root.querySelectorAll(".movie-card").length} titles`;
  });
  bindMovieForm(root, async (formData, metadata, kind) => {
    const record = library.add({
      ...metadata,
      ...(kind === "series" ? { mediaType: "tv" } : {}),
      metadataSource: metadata.metadataSource || "manual",
      title: formData.title.trim(),
      year: metadata.year || null,
      poster: formData.poster.trim(),
      genres: metadata.genres || ["Uncategorized"],
      runtime: metadata.runtime || 0,
      status: kind === "series" && formData.watchedEpisodes ? statusForProgress(formData.status, Object.values(formData.watchedEpisodes).reduce((sum, list) => sum + list.length, 0), formData.totalEpisodes) : formData.status,
      ...(kind === "series" && formData.watchedEpisodes ? { watchedEpisodes: formData.watchedEpisodes, totalEpisodes: formData.totalEpisodes } : {}),
      rating: formData.rating ? Number(formData.rating) : null,
      watchedDate: formData.watchedDate || null,
      notes: formData.notes.trim(),
      tags: formData.tags.split(",").map((tag) => tag.trim()).filter(Boolean),
      watchingMode: formData.watchingMode,
      ottPlatform: formData.ottPlatform.trim(),
      ottAvailability: formData.ottAvailability,
      theatreName: formData.theatreName.trim(),
      listId: formData.listId,
      watchedWith: formData.status === "watched" ? formData.watchedWith : [],
    });
    try {
      const saved = await saveMovie(record, MOVIE_API_URL ? `${MOVIE_API_URL}/api/movies` : "");
      library.remove(record.tmdbId);
      library.add(saved || record);
      if (kind === "series") {
        window.location.hash = `#/movie/${(saved || record).tmdbId}`;
        return;
      }
      const shelf = formData.status === "wishlist" ? "/wishlist" : formData.status === "upcoming" ? "/upcoming" : formData.status === "watching" ? "/watching" : "/library";
      const page = shelf === "/wishlist" ? wishlistPage(library, "wishlist", "Wishlist") : shelf === "/upcoming" ? upcomingPage(library, "upcoming", "Upcoming") : shelf === "/watching" ? libraryPage(library, ["watching"], "Watching now") : libraryPage(library, ["watched", "watching"], "Watched & Watching");
      render(page, shelf);
    } catch (error) {
      library.remove(record.tmdbId);
      window.alert(error.message);
    }
  }, tmdbClient, theatreClient, watchlists, (query) => loadApprovedUsers(MOVIE_API_URL, query));
  const search = root.querySelector("[data-search]");
  if (search) search.addEventListener("input", () => {
    const query = search.value.toLowerCase();
    root.querySelectorAll(".movie-card").forEach((card) => { card.hidden = !card.textContent.toLowerCase().includes(query); });
  });
  bindLibraryActions(root, library, render, active, (query) => loadApprovedUsers(MOVIE_API_URL, query), theatreClient, tmdbClient);
}

function shelfPage(library, active) {
  return active === "/watching" ? libraryPage(library, ["watching"], "Watching now") : libraryPage(library, ["watched", "watching"], "Watched & Watching");
}

function bindLibraryActions(root, library, render, active, searchApprovedUsers, theatreClient, tmdbClient) {
  const status = root.querySelector("[data-mutation-status]");
  const tracker = root.querySelector("[data-episode-tracker]");
  if (tracker && tmdbClient) {
    const id = tracker.dataset.episodeTracker;
    bindEpisodeTracker(tracker, library.find(id), tmdbClient, async (changes) => {
      const updated = await updateMovie(id, changes, `${MOVIE_API_URL}/api/movies`);
      library.update(id, updated);
      return library.find(id);
    });
  }
  root.querySelectorAll("[data-edit-movie]").forEach((form) => bindMovieEditForm(form, async (changes) => {
    const editStatus = form.querySelector("[data-edit-status]");
    const saveButton = form.querySelector('button[type="submit"]');
    saveButton.disabled = true;
    editStatus.textContent = "Saving...";
    try {
      const id = form.dataset.editMovie;
      const updated = await updateMovie(id, changes, `${MOVIE_API_URL}/api/movies`);
      library.update(id, updated);
      if (root.querySelector(".detail")) render(movieModal(library.find(id), true), active);
      else render(shelfPage(library, active), active);
    } catch (error) {
      editStatus.textContent = error.message;
      saveButton.disabled = false;
    }
  }, searchApprovedUsers, theatreClient, tmdbClient));
  const deleteTitle = async (id, button, statusNode) => {
    const title = library.find(id)?.title || "this title";
    if (!(await confirmDialog({ eyebrow: "DELETE FROM VAULT", title: `Delete ${title}?`, message: "This removes it from your library, along with your rating, notes, watched with and episode progress. This can't be undone.", confirmLabel: "Delete", danger: true }))) return;
    button.disabled = true;
    statusNode.textContent = "Deleting...";
    try {
      await deleteMovie(id, `${MOVIE_API_URL}/api/movies`);
      library.remove(id);
      if (root.querySelector(".detail")) window.location.hash = "#/library";
      else render(shelfPage(library, active), active);
    } catch (error) {
      statusNode.textContent = error.message;
      button.disabled = false;
    }
  };
  root.querySelectorAll("[data-edit-movie]").forEach((form) => form.querySelector("[data-delete-movie]")?.addEventListener("click", (event) => deleteTitle(form.dataset.editMovie, event.currentTarget, form.querySelector("[data-edit-status]"))));
  root.querySelectorAll("[data-recommend-title]").forEach((button) => button.addEventListener("click", async () => {
    const id = button.dataset.recommendTitle;
    const statusNode = root.querySelector("[data-delete-status]");
    const choice = await recommendDialog({ title: library.find(id)?.title || "this title", searchUsers: searchApprovedUsers });
    if (!choice) return;
    button.disabled = true;
    statusNode.textContent = "Sending...";
    const sent = [];
    const failed = [];
    for (const recipient of choice.recipients) {
      try {
        await sendRecommendation(MOVIE_API_URL, { recipient, tmdbId: id, message: choice.message });
        sent.push(`@${recipient}`);
      } catch (error) {
        failed.push(`@${recipient}: ${error.message}`);
      }
    }
    statusNode.textContent = [sent.length ? `Recommended to ${sent.join(", ")}.` : "", ...failed].filter(Boolean).join(" ");
    button.disabled = false;
  }));
  root.querySelectorAll("[data-delete-title]").forEach((button) => button.addEventListener("click", () => deleteTitle(button.dataset.deleteTitle, button, root.querySelector("[data-delete-status]"))));
  root.querySelectorAll("[data-movie-action]").forEach((button) => button.addEventListener("click", async () => {
    const tmdbId = button.dataset.movieId;
    button.disabled = true;
    if (status) status.textContent = "Saving...";
    try {
      if (button.dataset.movieAction === "watched") {
        const changes = { status: "watched", watchedDate: new Date().toISOString().slice(0, 10) };
        const updated = await updateMovie(tmdbId, changes, `${MOVIE_API_URL}/api/movies`);
        library.update(tmdbId, updated);
        render(libraryPage(library, ["watched", "watching"], "Watched & Watching"), "/library");
      } else {
        const record = library.find(tmdbId);
        if (!(await confirmDialog({ eyebrow: "REMOVE FROM VAULT", title: "Remove this title?", message: "It will be removed from your library. You can undo right after.", confirmLabel: "Remove", danger: true }))) {
          button.disabled = false;
          if (status) status.textContent = "Ready.";
          return;
        }
        await deleteMovie(tmdbId, `${MOVIE_API_URL}/api/movies`);
        library.remove(tmdbId);
        button.closest(".movie-card")?.remove();
        if (status) {
          status.innerHTML = `Removed. <button class="text-link" data-undo>Undo</button>`;
          status.querySelector("[data-undo]").addEventListener("click", async () => {
            status.textContent = "Restoring...";
            await saveMovie(record, `${MOVIE_API_URL}/api/movies`);
            library.add(record);
            render(libraryPage(library, "wishlist", "Wishlist"), active);
          }, { once: true });
        }
      }
    } catch (error) {
      button.disabled = false;
      if (status) status.textContent = error.message;
    }
  }));
}

function bindUpcoming(root, entries, library, render, watchlists) {
  const applyUpcomingFilter = (selected, source) => {
    root.querySelectorAll("[data-upcoming-filter]").forEach((item) => item.classList.toggle("is-active", item.dataset.upcomingFilter === selected));
    const select = root.querySelector("[data-upcoming-select]");
    if (select && source !== select) select.value = selected;
    root.querySelectorAll("[data-upcoming-section]").forEach((section) => { section.hidden = selected !== "All" && section.dataset.upcomingSection !== selected; });
  };
  root.querySelectorAll("[data-upcoming-filter]").forEach((button) => button.addEventListener("click", () => applyUpcomingFilter(button.dataset.upcomingFilter, button)));
  root.querySelector("[data-upcoming-select]")?.addEventListener("change", (event) => applyUpcomingFilter(event.target.value, event.target));
  root.querySelectorAll("[data-add-upcoming]").forEach((button) => button.addEventListener("click", async () => {
    const source = entries.find((entry) => String(entry.tmdbId) === button.dataset.addUpcoming);
    if (!source) return;
    const listId = button.closest(".movie-card")?.querySelector("[data-upcoming-list]")?.value;
    if (!listId) return window.alert("Create a watchlist before adding this title.");
    const record = { ...source, mediaType: source.mediaType || "movie", metadataSource: source.metadataSource || "TMDB", externalIds: source.externalIds || { tmdb: String(source.tmdbId) }, status: "wishlist", tags: [...(source.tags || []), "curated upcoming"], notes: source.curatedNote || "" };
    button.disabled = true;
    try {
      const response = await fetch(`${MOVIE_API_URL}/api/lists`, { method: "POST", credentials: "include", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ action: "add-item", listId, record }) });
      if (!response.ok) throw new Error((await response.json()).error || "Could not add to watchlist.");
      render(listsPage(library), "/lists");
    } catch (error) {
      library.remove(record.tmdbId);
      button.disabled = false;
      window.alert(error.message);
    }
  }));
}

boot();
