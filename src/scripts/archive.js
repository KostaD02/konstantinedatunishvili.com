function initArchiveJs() {
  const storageKey = "kd-archive-view";
  const buttons = Array.from(
    document.querySelectorAll("button[data-archive-view]"),
  );

  if (!buttons.length) {
    return;
  }

  buttons.forEach((button) => {
    button.addEventListener("click", () => selectView(button));
  });

  const saved = buttons.find(
    (button) => button.dataset.archiveView === readView(),
  );

  if (saved) {
    selectView(saved);
  }

  function selectView(button) {
    buttons.forEach((item) => {
      const isCurrent = item === button;
      item.setAttribute("aria-pressed", String(isCurrent));
      // ? Inline display, since the hidden attribute loses to classes that set display
      document.getElementById(
        item.getAttribute("aria-controls"),
      ).style.display = isCurrent ? "" : "none";
    });

    writeView(button.dataset.archiveView);
  }

  // ? Storage can throw in private mode, the view then just resets on reload
  function readView() {
    try {
      return localStorage.getItem(storageKey);
    } catch {
      return null;
    }
  }

  function writeView(view) {
    try {
      localStorage.setItem(storageKey, view);
    } catch {}
  }
}

window.addEventListener("DOMContentLoaded", initArchiveJs);
