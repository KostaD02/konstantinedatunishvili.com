const DIAGRAMS = "pre.mermaid";
const ZOOMABLE = ".kd-prose > p > img, .kd-diagram";

// * Colors come from the brand tokens, so a drawn diagram follows the theme switch without redrawing
const DIAGRAM_CSS = `
  .node rect, .node polygon, .node circle, .node path {
    fill: var(--kd-bg-elevated) !important;
    stroke: var(--kd-accent) !important;
    stroke-width: 2px !important;
    filter: none !important;
    rx: 10px;
    ry: 10px;
  }
  .cluster rect {
    fill: transparent !important;
    stroke: var(--kd-border-strong) !important;
    stroke-width: 1.5px !important;
    stroke-dasharray: 6 6;
    filter: none !important;
    rx: 12px;
    ry: 12px;
  }
  text, tspan {
    fill: var(--kd-text-bright) !important;
  }
  .cluster-label text, .cluster-label tspan {
    fill: var(--kd-text-muted) !important;
  }
  .flowchart-link, .edgePath .path {
    stroke: var(--kd-accent) !important;
    stroke-width: 2px !important;
  }
  .marker, .arrowheadPath {
    stroke: var(--kd-accent) !important;
    fill: var(--kd-accent) !important;
  }
  .edgeLabel .background {
    fill: var(--kd-bg) !important;
    opacity: 1 !important;
  }
  .edgeLabel text, .edgeLabel tspan {
    fill: var(--kd-text-muted) !important;
    font-size: 14px;
  }
`;

initDiagrams()
  .catch((error) => console.error("Diagrams could not be drawn", error))
  .finally(initLightbox);

async function initDiagrams() {
  if (!document.querySelector(DIAGRAMS)) {
    return;
  }

  // ? Labels are measured once, with a fallback font they would be cut when the real font arrives
  await document.fonts.ready;
  const { default: mermaid } =
    await import("/scripts/mermaid/mermaid.esm.min.mjs");
  const font = getComputedStyle(document.body)
    .getPropertyValue("--kd-font-secondary")
    .trim();

  // ! Configure right after the import, Mermaid draws with its defaults on page load otherwise
  mermaid.initialize({
    startOnLoad: false,
    securityLevel: "strict",
    theme: "base",
    fontFamily: font || "sans-serif",
    // ? SVG text is measured where it is drawn, HTML labels came out narrower than their text
    htmlLabels: false,
    flowchart: { htmlLabels: false, wrappingWidth: 260, padding: 16 },
    themeCSS: DIAGRAM_CSS,
  });
  await mermaid.run({ querySelector: DIAGRAMS });
}

function initLightbox() {
  const targets = [...document.querySelectorAll(ZOOMABLE)];

  if (!targets.length) {
    return;
  }

  // * 1 is the picture fitted to the screen, the steps only ever go bigger than that
  const ZOOM_STEPS = [1, 1.5, 2, 3, 4];
  const icon = (path) =>
    `<svg viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" aria-hidden="true"><path d="${path}"/></svg>`;

  const dialog = document.createElement("dialog");
  dialog.className = "kd-lightbox";
  dialog.innerHTML = `
    <div class="kd-lightbox__toolbar">
      <button type="button" class="kd-lightbox__button" data-zoom="out" aria-label="Zoom out">${icon("M5 12h14")}</button>
      <output class="kd-lightbox__level" aria-live="polite">100%</output>
      <button type="button" class="kd-lightbox__button" data-zoom="in" aria-label="Zoom in">${icon("M12 5v14M5 12h14")}</button>
      <button type="button" class="kd-lightbox__button" data-close aria-label="Close full screen view">${icon("M18 6 6 18M6 6l12 12")}</button>
    </div>
    <div class="kd-lightbox__content" tabindex="-1"></div>`;
  document.body.append(dialog);

  const content = dialog.querySelector(".kd-lightbox__content");
  const level = dialog.querySelector(".kd-lightbox__level");
  const zoomOut = dialog.querySelector('[data-zoom="out"]');
  const zoomIn = dialog.querySelector('[data-zoom="in"]');
  let trigger = null;
  let picture = null;
  let natural = { width: 1, height: 1 };
  let step = 0;
  let drag = null;
  let dragged = false;

  dialog
    .querySelector("[data-close]")
    .addEventListener("click", () => dialog.close());
  zoomIn.addEventListener("click", () => zoomTo(step + 1));
  zoomOut.addEventListener("click", () => zoomTo(step - 1));

  dialog.addEventListener("keydown", (event) => {
    if (event.key === "+" || event.key === "=") {
      event.preventDefault();
      zoomTo(step + 1);
    } else if (event.key === "-") {
      event.preventDefault();
      zoomTo(step - 1);
    } else if (event.key === "0") {
      event.preventDefault();
      zoomTo(0);
    }
  });

  // ? The SVG box can be bigger than the drawing, so only the drawing itself counts as the picture
  dialog.addEventListener("click", (event) => {
    if (!picture || event.target.closest(".kd-lightbox__toolbar")) {
      return;
    }

    // ? Letting go of a drag also fires a click, that must not close the view
    if (dragged) {
      dragged = false;
      return;
    }

    const drawing =
      picture.tagName === "IMG"
        ? picture
        : picture.querySelector("g") || picture;
    const box = drawing.getBoundingClientRect();
    const isInside =
      event.clientX >= box.left &&
      event.clientX <= box.right &&
      event.clientY >= box.top &&
      event.clientY <= box.bottom;

    if (!isInside) {
      dialog.close();
    }
  });

  // * Touch screens already pan an overflowing box, a mouse needs to drag it
  content.addEventListener("pointerdown", (event) => {
    if (event.pointerType !== "mouse" || step === 0 || event.button !== 0) {
      return;
    }

    drag = {
      x: event.clientX,
      y: event.clientY,
      left: content.scrollLeft,
      top: content.scrollTop,
    };
    dragged = false;
    content.setPointerCapture(event.pointerId);
    content.classList.add("kd-lightbox__content--dragging");
  });
  content.addEventListener("pointermove", (event) => {
    if (!drag) {
      return;
    }

    const dx = event.clientX - drag.x;
    const dy = event.clientY - drag.y;

    if (Math.abs(dx) + Math.abs(dy) > 4) {
      dragged = true;
    }

    content.scrollLeft = drag.left - dx;
    content.scrollTop = drag.top - dy;
  });
  const endDrag = () => {
    drag = null;
    content.classList.remove("kd-lightbox__content--dragging");
  };
  content.addEventListener("pointerup", endDrag);
  content.addEventListener("pointercancel", endDrag);

  window.addEventListener("resize", () => {
    if (dialog.open) {
      applySize(false);
    }
  });

  dialog.addEventListener("close", () => {
    content.replaceChildren();
    picture = null;
    trigger?.focus();
  });

  targets.forEach((target) => {
    target.classList.add("kd-zoomable");
    target.tabIndex = 0;
    target.setAttribute("role", "button");
    target.setAttribute("aria-label", `Open full screen: ${describe(target)}`);
    target.addEventListener("click", () => open(target));
    target.addEventListener("keydown", (event) => {
      if (event.key === "Enter" || event.key === " ") {
        event.preventDefault();
        open(target);
      }
    });
  });

  function open(target) {
    const source =
      target.tagName === "IMG" ? target : target.querySelector("svg");

    // ? A diagram that failed to draw has nothing to enlarge
    if (!source) {
      return;
    }

    const copy = source.cloneNode(true);
    copy.removeAttribute("style");
    copy.removeAttribute("class");
    copy.removeAttribute("tabindex");
    copy.removeAttribute("role");

    if (copy.tagName === "IMG") {
      copy.alt = target.alt;
      copy.removeAttribute("aria-label");
      natural = { width: source.naturalWidth, height: source.naturalHeight };
    } else {
      const box = source.viewBox.baseVal;
      natural = { width: box.width, height: box.height };
      copy.removeAttribute("width");
      copy.removeAttribute("height");
    }

    trigger = target;
    picture = copy;
    step = 0;
    content.replaceChildren(copy);
    dialog.setAttribute("aria-label", describe(target));
    dialog.showModal();
    applySize(false);
  }

  function zoomTo(next) {
    const clamped = Math.min(Math.max(next, 0), ZOOM_STEPS.length - 1);

    if (!picture || clamped === step) {
      return;
    }

    step = clamped;
    applySize(true);
  }

  // * Sizes are set in pixels, so the content box can scroll when the picture outgrows the screen
  function applySize(keepCenter) {
    if (!picture) {
      return;
    }

    const centerX =
      (content.scrollLeft + content.clientWidth / 2) /
      Math.max(content.scrollWidth, 1);
    const centerY =
      (content.scrollTop + content.clientHeight / 2) /
      Math.max(content.scrollHeight, 1);
    const fit = Math.min(
      content.clientWidth / natural.width,
      content.clientHeight / natural.height,
    );
    const scale = fit * ZOOM_STEPS[step];

    picture.style.width = `${Math.round(natural.width * scale)}px`;
    picture.style.height = `${Math.round(natural.height * scale)}px`;

    if (keepCenter) {
      content.scrollLeft =
        centerX * content.scrollWidth - content.clientWidth / 2;
      content.scrollTop =
        centerY * content.scrollHeight - content.clientHeight / 2;
    }

    const isZoomed = step > 0;
    content.classList.toggle("kd-lightbox__content--zoomed", isZoomed);
    level.textContent = `${Math.round(ZOOM_STEPS[step] * 100)}%`;
    zoomOut.disabled = !isZoomed;
    zoomIn.disabled = step === ZOOM_STEPS.length - 1;
  }

  function describe(target) {
    if (target.tagName === "IMG") {
      return target.alt || "image";
    }

    const svg = target.querySelector("svg");
    const title = svg?.querySelector("title")?.textContent;

    return title || "diagram";
  }
}
