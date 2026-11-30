import { escapeAttr, escapeHtml } from "../utils/escape.js";

// Themed dialog: pick one or more vault members and add an optional note.
// Resolves { recipients, message } or null when cancelled.
export function recommendDialog({ title, searchUsers }) {
  return new Promise((resolve) => {
    const previous = document.activeElement;
    const selected = new Set();
    const overlay = document.createElement("div");
    overlay.className = "modal-overlay";
    overlay.innerHTML = `<div class="modal-panel recommend-panel" role="dialog" aria-modal="true" aria-labelledby="rec-title"><p class="eyebrow">RECOMMEND</p><h2 id="rec-title">Recommend ${escapeHtml(title)}</h2><p class="modal-message">Pick people from the vault. They'll see it in their inbox and can add it to their wishlist.</p><label class="rec-field">Send to<input type="search" data-rec-search autocomplete="off" placeholder="Search people..." /></label><div class="search-results" data-rec-results role="listbox" aria-label="People"></div><div class="watched-with-selected" data-rec-selected></div><p class="search-status" data-rec-status role="status">Type at least 2 characters.</p><label class="rec-field">Note (optional)<textarea data-rec-message rows="2" maxlength="200" placeholder="You'd love this one..."></textarea></label><div class="modal-actions"><button type="button" class="button button-quiet" data-rec-cancel>Cancel</button><button type="button" class="button button-primary" data-rec-send disabled>Send recommendation</button></div></div>`;
    const input = overlay.querySelector("[data-rec-search]");
    const results = overlay.querySelector("[data-rec-results]");
    const chips = overlay.querySelector("[data-rec-selected]");
    const status = overlay.querySelector("[data-rec-status]");
    const sendButton = overlay.querySelector("[data-rec-send]");
    let timer;
    let requestId = 0;
    const finish = (value) => {
      document.removeEventListener("keydown", onKey, true);
      clearTimeout(timer);
      overlay.remove();
      document.body.classList.remove("modal-open");
      previous?.focus?.();
      resolve(value);
    };
    const onKey = (event) => { if (event.key === "Escape") { event.preventDefault(); finish(null); } };
    const renderChips = () => {
      chips.innerHTML = [...selected].map((username) => `<span class="watched-with-chip"><span class="watched-with-name">@${escapeHtml(username)}</span><button type="button" class="watched-with-remove" data-rec-remove="${escapeAttr(username)}" aria-label="Remove @${escapeAttr(username)}">×</button></span>`).join("");
      sendButton.disabled = selected.size === 0;
    };
    input.addEventListener("input", () => {
      clearTimeout(timer);
      const current = ++requestId;
      const query = input.value.trim();
      results.replaceChildren();
      if (query.length < 2) { status.textContent = "Type at least 2 characters."; return; }
      status.textContent = "Searching...";
      timer = setTimeout(async () => {
        try {
          const matches = (await searchUsers(query)).filter((username) => !selected.has(username));
          if (current !== requestId) return;
          results.innerHTML = matches.map((username) => `<button type="button" class="search-result" data-rec-user="${escapeAttr(username)}"><span><strong>@${escapeHtml(username)}</strong><small>Movie Vault member</small></span></button>`).join("");
          status.textContent = matches.length ? `${matches.length} matching user${matches.length === 1 ? "" : "s"}.` : "No matching approved users.";
        } catch {
          if (current === requestId) status.textContent = "User search is unavailable. Try again.";
        }
      }, 250);
    });
    results.addEventListener("click", (event) => {
      const option = event.target.closest("[data-rec-user]");
      if (!option) return;
      selected.add(option.dataset.recUser);
      renderChips();
      input.value = "";
      results.replaceChildren();
      status.textContent = "Add another person or send.";
      input.focus();
    });
    chips.addEventListener("click", (event) => {
      const remove = event.target.closest("[data-rec-remove]");
      if (!remove) return;
      selected.delete(remove.dataset.recRemove);
      renderChips();
    });
    overlay.addEventListener("click", (event) => { if (event.target === overlay) finish(null); });
    overlay.querySelector("[data-rec-cancel]").addEventListener("click", () => finish(null));
    sendButton.addEventListener("click", () => finish({ recipients: [...selected], message: overlay.querySelector("[data-rec-message]").value.trim() }));
    document.addEventListener("keydown", onKey, true);
    document.body.append(overlay);
    document.body.classList.add("modal-open");
    input.focus();
  });
}
