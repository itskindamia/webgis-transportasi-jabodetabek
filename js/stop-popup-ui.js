/* Shared popup presentation for BRT, MRT, LRT and rail stops.
   The original engine owns all data and handlers. */
(() => {
  function textElement(tag, className, text) {
    const element = document.createElement(tag);
    element.className = className;
    element.textContent = text;
    return element;
  }

  // Shared mobile shell for every mode. The engine remains the source
  // of data, badges, integration links, navigation and click handlers.
  function enhanceShared(root) {
    if (!root) return root;
    root.classList.add("stop-popup-ui");
    if (root.dataset.stopUiEnhanced || root.classList.contains("lrt-popup")
        || !matchMedia("(max-width: 767px)").matches) return root;

    const scroll = root.querySelector(".stop-popup-scroll");
    if (!scroll) return root;
    const header = document.createElement("header");
    header.className = "stop-popup-ui-header";
    for (const selector of [".stop-popup-eyebrow", ".stop-popup-title",
      ".stop-popup-station-code", ".stop-popup-meta-row"]) {
      const node = scroll.querySelector(selector);
      if (node) header.append(node);
    }
    if (header.childElementCount) scroll.prepend(header);
    root.dataset.stopUiEnhanced = "true";
    return root;
  }

  function enhance(root, feature, routeId) {
    if (!root) return root;
    const activeColor = getRouteColor(routeId);
    if (CSS.supports("color", activeColor)) root.style.setProperty("--tl-popup-accent", activeColor);
    if (normalizeMode(feature?.properties?.MODE) !== "LRT") {
      return enhanceShared(root);
    }
    if (root.dataset.lrtEnhanced) return enhanceShared(root);
    root.dataset.lrtEnhanced = "true";
    root.classList.add("lrt-popup", "stop-popup-ui");
    const activeRoute = getRouteById(routeId);
    root.dataset.lrtOperator = cleanText(feature.properties.OPERATOR) || cleanText(activeRoute?.properties?.OPERATOR);
    if (CSS.supports("color", activeColor)) root.style.setProperty("--lrt-accent", activeColor);
    const content = root.querySelector(".stop-popup-scroll");
    if (!content) return root;
    const header = document.createElement("header");
    header.className = "lrt-popup-header stop-popup-ui-header";
    for (const selector of [".stop-popup-eyebrow", ".stop-popup-title", ".stop-popup-station-code", ".stop-popup-meta-row"]) {
      const node = content.querySelector(selector);
      if (node) header.append(node);
    }
    content.prepend(header);

    // Brand with the real local operator asset, never an approximate icon.
    const operator = String(root.dataset.lrtOperator || "").toLowerCase();
    const isJabodebek = operator.includes("jabodebek") || String(routeId).toUpperCase().startsWith("LRT_JB");
    const isJakarta = operator.includes("jakarta") || String(routeId).toUpperCase().startsWith("LRT_JKT");
    const logoPath = isJabodebek ? TRANSIT_LOGOS.LRT_JB : (isJakarta ? TRANSIT_LOGOS.LRT_JKT : "");
    if (logoPath) {
      const brand = document.createElement("img");
      brand.className = "lrt-popup-brand-logo";
      brand.src = logoPath;
      brand.alt = isJabodebek ? "LRT Jabodebek" : "LRT Jakarta";
      brand.setAttribute("data-optional-logo", "");
      header.prepend(brand);
    }

    // Reuse each original route button, including its data-route-switch,
    // disabled state and accessibility label. The engine binds it normally.
    for (const button of root.querySelectorAll(".stop-popup-direct-routes .stop-popup-route-button[data-route-switch]")) {
      const id = button.dataset.routeSwitch;
      const route = getRouteById(id);
      if (!route || getRouteMode(route) !== "LRT") continue;
      const metadata = route.properties;
      const symbol = button.querySelector("img[alt]")?.alt?.trim()
        || button.querySelector(".rail-line-badge-fallback")?.textContent.trim()
        || cleanText(metadata.LINE_CODE) || String(getRouteId(route)).split("_").pop();
      const card = button.closest(".stop-popup-route-option") || button.parentElement;
      card.classList.add("lrt-service-card");
      card.dataset.operator = cleanText(metadata.OPERATOR) || root.dataset.lrtOperator;
      const color = getRouteColor(id);
      if (CSS.supports("color", color)) card.style.setProperty("--lrt-line-color", color);
      button.classList.add("lrt-service-button");
      const copy = document.createElement("span");
      copy.className = "lrt-service-copy";
      copy.append(textElement("strong", "lrt-service-operator", card.dataset.operator),
        textElement("span", "lrt-service-name", cleanText(metadata.LINE_NAME) || getRouteTitle(route)));
      // Preserve the actual line image, its text fallback and the original
      // route-switch button.
      const badge = button.querySelector(".rail-line-badge-wrap, .rail-line-badge-fallback");
      const visual = badge || textElement("span", "lrt-line-symbol", symbol);
      if (!badge) visual.setAttribute("aria-hidden", "true");
      button.replaceChildren(visual, copy);
    }
    root.querySelectorAll(".integration-group").forEach(group => group.classList.add("lrt-integration-card"));
    // One scroll surface keeps long integrations, sources and navigation
    // reachable even in short landscape viewports. Preserve original nodes.
    const body = document.createElement("div");
    body.className = "lrt-popup-body stop-popup-ui-scroll";
    body.tabIndex = 0;
    body.setAttribute("aria-label", "Informasi stasiun, gulir untuk melihat seluruh isi");
    const main = document.createElement("div");
    main.className = "lrt-popup-main";
    body.append(header);
    main.append(...root.childNodes);
    // Keep previous/next controls outside the only scrolling area.
    const navigation = main.querySelector(".stop-popup-navigation");
    body.append(main);
    root.append(body);
    if (navigation) root.append(navigation);
    const hint = textElement("div", "lrt-popup-scroll-hint", "Gulir untuk info lainnya ↓");
    hint.setAttribute("aria-hidden", "true");
    root.append(hint);
    return root;
  }

  function decorateQuickGlance(root, feature) {
    if (!root) return;
    const operatorLogo = {
      BRT: TRANSIT_LOGOS.TJ,
      MRT: TRANSIT_LOGOS.MRT,
      KRL: TRANSIT_LOGOS.KRL,
      KA_BANDARA: TRANSIT_LOGOS.KAI_BANDARA
    }[normalizeMode(feature?.properties?.MODE)];
    const eyebrow = root.querySelector(".stop-popup-eyebrow");
    if (operatorLogo && eyebrow) {
      const logo = document.createElement("img");
      logo.className = "tl-stop-operator-logo";
      logo.src = operatorLogo;
      logo.alt = "";
      logo.setAttribute("data-optional-logo", "");
      eyebrow.prepend(logo);
    }
    // Keep the original operator groups and every destination in the DOM.
    // Only the desktop popup limits which rows are visible.
    const integrationRows = [...root.querySelectorAll(".integration-place-row")];
    const compactLimit = 3;
    if (integrationRows.length > compactLimit) {
      integrationRows.slice(compactLimit).forEach(row => {
        row.dataset.quickGlanceOverflow = "true";
      });
      const integration = root.querySelector(".stop-popup-section--integration");
      if (integration) {
        const note = textElement("span", "tl-integration-more-note",
          `+${integrationRows.length - compactLimit} integrasi lainnya di panel`);
        integration.append(note);
      }
    }
    const maps = root.querySelector(".stop-popup-maps-link");
    const source = root.querySelector(".stop-source-summary");
    if (maps) {
      maps.setAttribute("aria-label", "Buka lokasi di Google Maps");
      maps.setAttribute("title", "Google Maps");
      // Symbol-only quick action with a distinct local map-pin icon.
      const visual = maps.querySelector(".stop-popup-external-link-icon");
      if (visual) {
        const svg = document.createElementNS("http://www.w3.org/2000/svg", "svg");
        svg.setAttribute("class", "tl-quick-action-svg");
        svg.setAttribute("aria-hidden", "true");
        const use = document.createElementNS("http://www.w3.org/2000/svg", "use");
        use.setAttribute("href", "assets/icons/tabler.svg#map-pin");
        svg.append(use);
        const externalGlyph = textElement("span", "tl-maps-external-indicator", visual.textContent.trim());
        visual.replaceChildren(externalGlyph, svg);
      }
    }
    if (source) {
      source.setAttribute("aria-label", "Sumber Data");
      source.setAttribute("title", "Sumber Data");
      source.setAttribute("aria-expanded", String(source.parentElement.open));
    }
  }

  // D5.12 — Let the native <details> remain the accessible trigger, while
  // rendering its original source body in the browser top layer. Leaflet
  // clips all children of its popup scroll surface; that is what caused
  // the clipped fragment below Integrasi in previous mobile screenshots.
  // A single synchronization path handles native <details>, the top-layer
  // popover and its position. This is also invoked by the delegated click
  // handler, which works even when Leaflet serializes/replaces popup markup.
  function syncMobileSourcePopover(details) {
    const content = details?.querySelector(".stop-source-body");
    const trigger = details?.querySelector(".stop-source-summary");
    if (!content || !trigger) return;
    const mobile = matchMedia("(max-width: 767px)").matches;
    const open = mobile && details.open && details.isConnected;
    trigger.setAttribute("aria-expanded", String(open));
    if (!mobile) {
      if (content.matches(":popover-open")) content.hidePopover();
      content.removeAttribute("popover");
      return;
    }
    if (!("showPopover" in content)) return;
    content.setAttribute("popover", "manual");
    if (open) {
      const rect = trigger.getBoundingClientRect();
      const width = Math.min(270, innerWidth - 32);
      const left = Math.max(12, Math.min(innerWidth - width - 12, rect.right - width));
      const height = Math.min(270, innerHeight * .42);
      content.style.left = left + "px";
      content.style.top = Math.max(8, Math.min(rect.bottom + 6, innerHeight - height - 12)) + "px";
      if (!content.matches(":popover-open")) content.showPopover();
    } else if (content.matches(":popover-open")) {
      content.hidePopover();
    }
  }

  function configureMobileSourcePopover(root) {
    const details = root?.querySelector(".stop-source-card");
    const content = details?.querySelector(".stop-source-body");
    if (!details || !content) return;
    if (!matchMedia("(max-width: 767px)").matches) {
      details.open = false;
      syncMobileSourcePopover(details);
      return;
    }
    content.setAttribute("popover", "manual");
    // Detached HTML templates are serialized; listen only on real nodes.
    if (!root.isConnected || details.dataset.mobileSourceBound === "yes") return;
    details.dataset.mobileSourceBound = "yes";
    details.addEventListener("toggle", () => syncMobileSourcePopover(details));
    content.addEventListener("keydown", event => {
      if (event.key === "Escape") {
        details.open = false;
        syncMobileSourcePopover(details);
        details.querySelector(".stop-source-summary")?.focus({ preventScroll: true });
      }
    });
    syncMobileSourcePopover(details);
  }

  // D5.11 — The same Maps link and native source disclosure move into
  // the upper-right mobile header. No cloned controls or new click handlers.
  // Restoring them on a desktop viewport keeps the original panel layout.
  function positionMobileHeaderUtilities(root) {
    if (!root) return false;
    const actionRow = root.querySelector(".stop-popup-action-row");
    if (!actionRow) return false;
    const toolbar = root.querySelector(".tl-mobile-popup-header-actions");
    configureMobileSourcePopover(root);
    if (!matchMedia("(max-width: 767px)").matches) {
      if (!toolbar) return false;
      const panelButton = actionRow.querySelector(".tl-show-stop-in-panel");
      for (const cell of [...toolbar.querySelectorAll(":scope > .stop-popup-action-cell")]) {
        actionRow.insertBefore(cell, panelButton);
      }
      toolbar.remove();
      actionRow.classList.remove("tl-mobile-actions-relocated");
      return true;
    }

    const header = root.querySelector(".stop-popup-ui-header");
    if (!header || toolbar) return false;
    const cells = [...actionRow.querySelectorAll(":scope > .stop-popup-action-cell")];
    if (!cells.length) return false;
    const holder = document.createElement("div");
    holder.className = "tl-mobile-popup-header-actions";
    holder.setAttribute("role", "group");
    holder.setAttribute("aria-label", "Google Maps dan sumber data");
    holder.append(...cells);
    header.append(holder);
    actionRow.classList.add("tl-mobile-actions-relocated");
    return true;
  }

  // The stop-popup engine is integrity-pinned. Keep geometry/data code
  // untouched and adapt Leaflet's existing popup on mobile after it opens.
  function keepMobilePopupClearOfSearch(popup) {
    if (!popup?.isOpen() || !matchMedia("(max-width: 767px)").matches) return;
    const mapRect = map.getContainer().getBoundingClientRect();
    const coveredBottom = ["#globalSearchPanel", ".tl-map-caption"]
      .map(selector => document.querySelector(selector))
      .filter(node => node && node.getClientRects().length &&
        getComputedStyle(node).visibility !== "hidden")
      .reduce((bottom, node) => Math.max(bottom, node.getBoundingClientRect().bottom), 0);
    const safeTop = Math.min(
      Math.max(120, innerHeight - 84 - 218),
      Math.max(64, Math.ceil(coveredBottom - mapRect.top + 16))
    );
    popup.options.autoPanPaddingTopLeft = L.point(14, safeTop);
    popup.options.autoPanPaddingBottomRight = L.point(14, 84);
    requestAnimationFrame(() => {
      if (popup.isOpen()) popup.update();
    });
  }

  window.addEventListener("webgis:map-ready", () => {
    const engineRenderer = buildStopPopup;
    buildStopPopup = (feature, routeId) => {
      const html = engineRenderer(feature, routeId);
      const template = document.createElement("template");
      template.innerHTML = html;
      const root = enhance(template.content.querySelector(".stop-popup"), feature, routeId);
      decorateQuickGlance(root, feature);
      const actions = root?.querySelector(".stop-popup-action-row");
      if (actions) {
        const button = textElement("button", "tl-show-stop-in-panel", "Tampilkan di panel");
        button.type = "button";
        // The original desktop row stays intact outside mobile viewport.
        actions.append(button);
      }
      positionMobileHeaderUtilities(root);
      return template.innerHTML;
    };
    map.on("popupopen", ({ popup }) => {
      const shell = popup.getElement();
      const root = shell?.querySelector(".stop-popup");
      if (!root) return;
      const alreadyEnhanced = Boolean(root.dataset.lrtEnhanced);
      const feature = getStopByKey(root.dataset.stopKey);
      enhance(root, feature, currentSelectedRouteId);
      positionMobileHeaderUtilities(root);
      keepMobilePopupClearOfSearch(popup);
      shell.classList.toggle("lrt-popup-shell", root.classList.contains("lrt-popup"));
      const wasShared = shell.classList.contains("stop-popup-ui-shell");
      shell.classList.toggle("stop-popup-ui-shell", root.classList.contains("stop-popup-ui"));
      if (!wasShared && root.classList.contains("stop-popup-ui") && !root.classList.contains("lrt-popup")) {
        popup.update();
      }
      if (root.classList.contains("lrt-popup")) {
        shell.querySelector(".leaflet-popup-close-button")?.setAttribute("aria-label", "Tutup popup stasiun");
        if (!alreadyEnhanced) popup.update();
      }
    });
    map.on("popupclose", ({ popup }) => {
      const content = popup.getElement()?.querySelector(".stop-source-body[popover]");
      if (content?.matches(":popover-open")) content.hidePopover();
    });
    // Delegate in the capture phase: Leaflet regenerates popup contents
    // from HTML, so a summary-local click listener can disappear while the
    // native <details> still opens. Always synchronize the real top-layer
    // popover on the same user gesture.
    document.addEventListener("click", event => {
      if (!matchMedia("(max-width: 767px)").matches) return;
      const trigger = event.target.closest?.(".leaflet-popup .stop-source-summary");
      if (!trigger) return;
      const details = trigger.closest(".stop-source-card");
      if (!details) return;
      event.preventDefault();
      event.stopPropagation();
      details.open = !details.open;
      syncMobileSourcePopover(details);
    }, true);
    // Close the disclosure on an outside pointer press; its native
    // details/summary trigger remains keyboard accessible.
    document.addEventListener("pointerdown", event => {
      const details = document.querySelector(".leaflet-popup .stop-source-card[open]");
      if (details && !details.contains(event.target)) details.open = false;
    }, true);
    matchMedia("(max-width: 767px)").addEventListener("change", () => {
      const popup = map._popup;
      // Leaflet may briefly clear map._popup while adapting the viewport.
      // Reuse the currently rendered popup if it is still in the map pane.
      const shell = popup?.getElement() || document.querySelector("#map .leaflet-popup");
      const root = shell?.querySelector(".stop-popup");
      if (!root) return;
      const feature = getStopByKey(root.dataset.stopKey);
      enhance(root, feature, currentSelectedRouteId);
      const relocated = positionMobileHeaderUtilities(root);
      if (relocated && popup?.isOpen()) popup.update();
    });
  }, { once: true });
})();
