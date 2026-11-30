import { escapeHtml } from "../utils/escape.js";

// Themed replacement for window.confirm. Resolves true when confirmed.
export function confirmDialog({ eyebrow = "PLEASE CONFIRM", title, message = "", confirmLabel = "Confirm", cancelLabel = "Cancel", danger = false }) {
  return new Promise((resolve) => {
    const previous = document.activeElement;
    const overlay = document.createElement("div");
    overlay.className = "modal-overlay";
    overlay.innerHTML = `<div class="modal-panel" role="alertdialog" aria-modal="true" aria-labelledby="modal-title" aria-describedby="modal-message"><p class="eyebrow">${escapeHtml(eyebrow)}</p><h2 id="modal-title">${escapeHtml(title)}</h2><p id="modal-message" class="modal-message">${escapeHtml(message)}</p><div class="modal-actions"><button type="button" class="button button-quiet" data-modal-cancel>${escapeHtml(cancelLabel)}</button><button type="button" class="button ${danger ? "button-danger-solid" : "button-primary"}" data-modal-confirm>${escapeHtml(confirmLabel)}</button></div></div>`;
    const finish = (result) => {
      document.removeEventListener("keydown", onKey, true);
      overlay.remove();
      document.body.classList.remove("modal-open");
      previous?.focus?.();
      resolve(result);
    };
    const onKey = (event) => {
      if (event.key === "Escape") { event.preventDefault(); finish(false); }
      if (event.key === "Tab") {
        const focusable = [...overlay.querySelectorAll("button")];
        const first = focusable[0];
        const last = focusable[focusable.length - 1];
        if (event.shiftKey && document.activeElement === first) { event.preventDefault(); last.focus(); }
        else if (!event.shiftKey && document.activeElement === last) { event.preventDefault(); first.focus(); }
      }
    };
    overlay.addEventListener("click", (event) => { if (event.target === overlay) finish(false); });
    overlay.querySelector("[data-modal-cancel]").addEventListener("click", () => finish(false));
    overlay.querySelector("[data-modal-confirm]").addEventListener("click", () => finish(true));
    document.addEventListener("keydown", onKey, true);
    document.body.append(overlay);
    document.body.classList.add("modal-open");
    overlay.querySelector("[data-modal-cancel]").focus();
  });
}
