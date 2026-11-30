/* Layout adapter only. The network engine and source data remain unchanged. */
(() => {
  const byId = id => document.getElementById(id);
  // Presentation-only notation; never rewrite canonical GeoJSON attributes.
  const routeTerminiLabel = value => String(value ?? "").replace(/\s+[-–]\s+/g, " ↔ ");
  function routeLabelWithTermini(label, relation) {
    if (!relation) return label;
    if (label === relation) return routeTerminiLabel(relation);
    const suffix = `(${relation})`;
    return label.endsWith(suffix)
      ? `${label.slice(0, -suffix.length)}(${routeTerminiLabel(relation)})`
      : label;
  }
  const body = document.body;
  const mobile = () => matchMedia("(max-width: 767px)").matches;
  const tablet = () => matchMedia("(min-width: 768px) and (max-width: 1023px)").matches;
  const desktopLayout = matchMedia("(min-width: 1024px)");
  const network = byId("filterPanel");
  const networkContent = network.querySelector(".filter-panel-content");
  const search = byId("globalSearchPanel");
  const headerActions = document.querySelector(".tl-header-actions");
  const routePicker = byId("routeSelect");
  const routeList = byId("tlRouteList");
  const detail = byId("tlDetailPanel");
  const selectedStopInfo = byId("selectedStopInfo");
  const stopInfoMode = byId("tlStopInfoMode");
  const returnToPopup = byId("tlReturnToPopup");
  const stopInfoPreference = "webgis.stopInfoMode";
  try {
    if (localStorage.getItem(stopInfoPreference) === "panel") stopInfoMode.value = "panel";
  } catch {
    // The native default also works when browser storage is unavailable.
  }
  const usesStopInfoPanel = () => desktopLayout.matches && stopInfoMode.value === "panel";
  let ready = false;
  let resizeFrame = 0;
  let syncFrame = 0;
  let lastRoute = "";
  let lastStop = "";
  let lastSelectedHeading = null;
  let detailBeforePanel = null;
  let lastTablet = tablet();
  let modeSignature = "";
  let routeListSignature = "";
  let stopPopup = null;
  let detailsOverPopup = false;
  let shelvedAutoPan = null;
  let sheetPosition = "half";
  let viewportFrame = 0;
  let attributionFrame = 0;
  let fullViewportHeight = innerHeight;
  let previousViewportWidth = innerWidth;
  let popupLayoutSignature = "";

  // One mobile envelope for BRT/MRT/LRT/KRL and other stop popups.
  // Only Leaflet presentation changes; route-specific data stays in the engine.
  function getPresentationPopupOptions() {
    const options = getStopPopupOptions();
    if (!mobile()) return options;
    const root = stopPopup?.getElement()?.querySelector(".stop-popup-ui");
    if (!root) return options;
    const viewportHeight = Math.round(window.visualViewport?.height || innerHeight);
    const viewportWidth = Math.round(window.visualViewport?.width || innerWidth);
    const compactPortrait = matchMedia("(orientation: portrait) and (min-height: 560px)").matches;
    if (compactPortrait) {
      // The actual map-aware limit is kept when smaller than 400px.
      options.maxHeight = Math.min(400, options.maxHeight, Math.max(240, viewportHeight - 160));
      options.maxWidth = Math.min(308, options.maxWidth, Math.max(220, viewportWidth - 52));
      options.minWidth = Math.min(238, options.maxWidth);
    } else if (root.classList.contains("lrt-popup")) {
      // Keep the existing short-landscape envelope for the LRT decorator.
      options.maxHeight = Math.min(730, Math.max(240, viewportHeight - 165));
      options.maxWidth = Math.min(354, Math.max(220, viewportWidth - 24));
      options.minWidth = Math.min(270, options.maxWidth);
    }
    options.autoPanPaddingTopLeft = [12, 112];
    options.autoPanPaddingBottomRight = [12, 56];
    return options;
  }

  function refreshPopupLayout() {
    if (!ready || !stopPopup?.isOpen() || detailsOverPopup || body.classList.contains("tl-popup-shelved")) return;
    const { autoPan, keepInView, ...dimensions } = getPresentationPopupOptions();
    const signature = JSON.stringify(dimensions);
    if (signature === popupLayoutSignature) return;
    popupLayoutSignature = signature;
    stopPopup.getElement()?.style.setProperty("--tl-popup-content-height", `${dimensions.maxHeight}px`);
    Object.assign(stopPopup.options, dimensions);
    stopPopup.update();
  }

  function queueAttribution() {
    if (!ready || attributionFrame) return;
    attributionFrame = requestAnimationFrame(() => { attributionFrame = 0; syncAttribution(); });
  }

  function updateViewport() {
    viewportFrame = 0;
    const viewport = window.visualViewport;
    const height = Math.round(viewport?.height || innerHeight);
    const focused = document.activeElement === byId("globalSearchInput");
    if (Math.abs(innerWidth - previousViewportWidth) > 40) fullViewportHeight = height;
    else if (!focused) fullViewportHeight = Math.max(height, innerHeight);
    previousViewportWidth = innerWidth;
    const keyboard = mobile() && focused && height < fullViewportHeight - 140;
    const root = document.documentElement;
    const values = { "--tl-viewport-height": `${height}px`, "--tl-viewport-top": `${viewport?.scale === 1 ? Math.round(viewport.offsetTop) : 0}px` };
    for (const [name, value] of Object.entries(values)) if (root.style.getPropertyValue(name) !== value) root.style.setProperty(name, value);
    body.classList.toggle("tl-keyboard-open", keyboard);
    body.classList.toggle("tl-short-viewport", mobile() && height < 560);
    body.classList.toggle("tl-short-landscape", innerWidth <= 1023 && innerWidth > height && height < 560);
    if (ready) { syncPopupPresentation(); resizeMap(); }
  }

  function queueViewport() {
    if (!viewportFrame) viewportFrame = requestAnimationFrame(updateViewport);
  }
  window.visualViewport?.addEventListener("resize", queueViewport);
  window.visualViewport?.addEventListener("scroll", queueViewport);
  window.addEventListener("resize", queueViewport);
  byId("globalSearchInput").addEventListener("focus", queueViewport);
  byId("globalSearchInput").addEventListener("blur", queueViewport);
  updateViewport();

  function syncPopupPresentation() {
    const compactLandscape = body.classList.contains("tl-short-landscape");
    const open = Boolean((mobile() || compactLandscape) && stopPopup?.isOpen());
    const overlay = body.classList.contains("mobile-filter-open") || body.classList.contains("mobile-info-open") || body.classList.contains("tl-keyboard-open") || (compactLandscape && body.classList.contains("tl-legend-open")) || !byId("basemapPanel").hidden;
    const shelved = open && (detailsOverPopup || overlay);
    const element = stopPopup?.getElement();
    body.classList.toggle("tl-stop-popup-open", open);
    body.classList.toggle("tl-popup-shelved", shelved);
    // Mobile LRT popup takes precedence over the condensed Detail sheet.
    // When the user opens Detail, the popup is shelved and the sheet returns.
    body.classList.toggle("tl-lrt-popup-open",
      open && Boolean(element?.querySelector(".lrt-popup")));
    // On phones, a visible stop popup owns the map reading surface.
    // Keep the existing Detail state, but remove its sheet from focus and
    // avoid highlighting the Detail dock item until the user opens it.
    const popupOwnsMobile = mobile() && open && !shelved;
    detail.inert = !body.classList.contains("tl-detail-open") || popupOwnsMobile;
    byId("tlMobileDetails").setAttribute("aria-expanded",
      String(body.classList.contains("tl-detail-open") && !popupOwnsMobile));
    if (element) {
      element.inert = shelved;
      element.setAttribute("aria-hidden", String(shelved));
      if (shelved && shelvedAutoPan === null) {
        shelvedAutoPan = stopPopup.options.autoPan;
        stopPopup.options.autoPan = false;
      } else if (!shelved && shelvedAutoPan !== null) {
        stopPopup.options.autoPan = shelvedAutoPan;
        shelvedAutoPan = null;
      }
    }
    syncReturnToPopup();
    queueAttribution();
  }

  function revealPopup() {
    detailsOverPopup = false;
    syncPopupPresentation();
    resizeMap();
  }

  function showPopupDetails() {
    detailsOverPopup = true;
    if (mobile() && detail.dataset.tab === "selected") setTab("stops");
    setDetail(true);
    setDetailExpanded(true);
    syncPopupPresentation();
    byId("tlDetailClose").focus({ preventScroll: true });
  }

  function resizeMap() {
    if (!ready || resizeFrame) return;
    resizeFrame = requestAnimationFrame(() => {
      resizeFrame = 0;
      // Leaflet's pixel pan compensates for the new container size and keeps
      // the center (within Leaflet's pixel rounding) and zoom. Do not refit
      // when closing chrome.
      const element = byId("map"), size = map.getSize();
      if (size.x !== element.clientWidth || size.y !== element.clientHeight) {
        map.invalidateSize({ animate: false, pan: true, debounceMoveend: true });
      }
      syncAttribution();
      refreshPopupLayout();
    });
  }

  function restoreCamera({ center, zoom }) {
    const popup = map._popup;
    const autoPan = popup?.options.autoPan;
    if (popup) popup.options.autoPan = false;
    try {
      // setView emits moveend itself. An older resize notification can pan
      // the popup after the exact camera has already been restored.
      clearTimeout(map._sizeTimer);
      map.invalidateSize({ animate: false, pan: false });
      map.setView(center, zoom, { animate: false, reset: true });
    } finally {
      if (popup) popup.options.autoPan = autoPan;
    }
  }

  function setTab(name) {
    // Mobile Detail is the network summary/stop list; the selected stop
    // stays in its map popup rather than duplicating the entire popup.
    if (name === "selected" && (mobile() || byId("selectedStopInfo").hidden)) name = "stops";
    detail.dataset.tab = name;
    document.querySelectorAll(".tl-detail-tabs [data-tab]").forEach(button => {
      const active = button.dataset.tab === name;
      button.classList.toggle("active", active);
      button.setAttribute("aria-selected", String(active));
      button.tabIndex = active ? 0 : -1;
    });
  }

  function setDetailExpanded(expanded) {
    setSheetPosition(expanded ? "expanded" : "half");
  }

  function setSheetPosition(position) {
    sheetPosition = ["collapsed", "half", "expanded"].includes(position) ? position : "half";
    const expanded = sheetPosition === "expanded";
    detail.dataset.sheetPosition = sheetPosition;
    body.classList.toggle("tl-detail-expanded", expanded);
    body.classList.toggle("tl-sheet-collapsed", sheetPosition === "collapsed");
    byId("tlDetailExpand").setAttribute("aria-expanded", String(expanded));
    byId("tlDetailExpand").setAttribute("aria-label", expanded ? "Perkecil panel detail" : "Perbesar panel detail");
    for (const [id, value] of [["tlDetailCollapse", "collapsed"], ["tlDetailHalf", "half"], ["tlDetailExpand", "expanded"]]) byId(id)?.setAttribute("aria-pressed", String(sheetPosition === value));
    queueAttribution();
  }

  function setDetail(open, { focus = false } = {}) {
    if (open && mobile() && ready) {
      setMobileFilterOpen(false);
      setMobileInfoOpen(false);
      setBasemapPanelOpen(false);
    }
    if (open && tablet() && ready) setDesktopPanelCollapsed("left", true);
    body.classList.toggle("tl-detail-open", open);
    if (!open) { setDetailExpanded(false); detailsOverPopup = false; }
    detail.inert = !open;
    for (const id of ["tlDetailsToggle", "tlMobileDetails"]) {
      byId(id).setAttribute("aria-expanded", String(open));
    }
    if (focus && open) byId("tlDetailClose").focus({ preventScroll: true });
    resizeMap();
    syncPopupPresentation();
    syncReturnToPopup();
  }

  function showSelectedStopInPanel() {
    if (!currentSelectedStopKey || selectedStopInfo.hidden) return;
    const selectedTab = byId("tlTabSelected");
    const focusWasInList = byId("stopList").contains(document.activeElement);
    selectedTab.disabled = false;
    detailBeforePanel ??= { open: !detail.inert, tab: detail.dataset.tab };
    // The bound popup already contains the engine's current station markup,
    // including the resolved transfers, original badges and route sequence.
    if (!selectedStopInfo.querySelector(".stop-popup-ui")) {
      const marker = stopMarkerByKey.get(currentSelectedStopKey);
      const content = marker?.getPopup()?.getContent();
      if (typeof content === "string") {
        const template = document.createElement("template");
        template.innerHTML = content;
        template.content.querySelectorAll(".tl-show-stop-in-panel, .tl-integration-more-note")
          .forEach(button => button.remove());
        const scrollBody = template.content.querySelector(".lrt-popup-body");
        scrollBody?.removeAttribute("tabindex");
        scrollBody?.removeAttribute("aria-label");
        selectedStopInfo.append(template.content);
      }
    }
    setTab("selected");
    setDetail(true);
    if (focusWasInList) selectedTab.focus({ preventScroll: true });
  }

  function applyStopInfoMode() {
    if (!ready) return;
    const zoom = map.getZoom();
    const camera = desktopLayout.matches && currentSelectedStopKey &&
      Number.isInteger(zoom) && !map._animatingZoom ? { center: map.getCenter(), zoom } : null;
    if (usesStopInfoPanel()) {
      const previousPopup = stopPopup;
      previousPopup?.close();
      // Leaflet normally keeps a fading popup in the DOM briefly. Detach
      // it during a presentation switch, before the panel takes focus.
      previousPopup?.getElement()?.remove();
      showSelectedStopInPanel();
      if (camera) restoreCamera(camera);
    } else if (detailBeforePanel) {
      const previous = detailBeforePanel;
      detailBeforePanel = null;
      selectedStopInfo.querySelector(".stop-popup-ui")?.remove();
      const marker = stopMarkerByKey.get(currentSelectedStopKey);
      if (!marker) return;
      if (desktopLayout.matches && detail.dataset.tab === "selected") {
        setTab(previous.tab);
        setDetail(previous.open && !detail.inert);
      }
      if (marker.isPopupOpen()) return;
      if (!desktopLayout.matches) {
        marker.openPopup();
        return;
      }
      // Fit Leaflet to the new grid cell before opening the same popup.
      // Switching presentation should preserve the current camera.
      if (camera) restoreCamera(camera);
      else map.invalidateSize({ animate: false, pan: true });
      const popup = marker.getPopup();
      const autoPan = popup.options.autoPan;
      Object.assign(popup.options, getStopPopupOptions(), { autoPan: false });
      marker.openPopup();
      requestAnimationFrame(() => { popup.options.autoPan = autoPan; });
    }
  }

  function syncReturnToPopup() {
    const desktopPanelReturn = usesStopInfoPanel() && currentSelectedStopKey
      && !selectedStopInfo.hidden && !detail.inert;
    const mobilePopupReturn = mobile() && detailsOverPopup && stopPopup?.isOpen()
      && body.classList.contains("tl-detail-open");
    returnToPopup.hidden = !(desktopPanelReturn || mobilePopupReturn);
  }

  function saveStopInfoMode() {
    try {
      localStorage.setItem(stopInfoPreference, stopInfoMode.value);
    } catch {
      // The choice still applies for this page.
    }
    applyStopInfoMode();
    syncReturnToPopup();
  }

  stopInfoMode.addEventListener("change", saveStopInfoMode);
  returnToPopup.addEventListener("click", () => {
    if (mobile() && detailsOverPopup && stopPopup?.isOpen()) {
      // Return without reselecting the stop or reloading any GeoJSON.
      setDetail(false);
      revealPopup();
      stopPopup.getElement()?.querySelector(".leaflet-popup-close-button")
        ?.focus({ preventScroll: true });
      return;
    }
    // The same state transition used by the Peta Dasar setting avoids a
    // second, divergent popup implementation and retains permalink/camera.
    if (!usesStopInfoPanel() || !currentSelectedStopKey || selectedStopInfo.hidden) return;
    stopInfoMode.value = "popup";
    saveStopInfoMode();
    requestAnimationFrame(() => {
      const marker = stopMarkerByKey.get(currentSelectedStopKey);
      marker?.getPopup()?.getElement()
        ?.querySelector(".leaflet-popup-close-button")
        ?.focus({ preventScroll: true });
    });
  });

  function syncPanelControls() {
    const networkOpen = mobile()
      ? body.classList.contains("mobile-filter-open")
      : !body.classList.contains("left-panel-collapsed");
    const legendOpen = mobile()
      ? body.classList.contains("mobile-info-open")
      : body.classList.contains("tl-legend-open");
    const searchAnchor = desktopLayout.matches && networkOpen ? networkContent : headerActions;
    let focused;
    if (search.nextElementSibling !== searchAnchor) {
      if (search.contains(document.activeElement)) focused = document.activeElement;
      searchAnchor.before(search);
    }
    network.inert = !networkOpen;
    focused?.focus({ preventScroll: true });
    byId("rightInfoPanel").inert = !legendOpen;
    byId("tlNetworkToggle").setAttribute("aria-expanded", String(networkOpen));
    byId("tlLegendToggle").setAttribute("aria-expanded", String(legendOpen));
    queueAttribution();
  }

  function syncAttribution() {
    const attribution = map.attributionControl?.getContainer();
    if (!attribution) return;
    let bottom = 0;
    if (mobile()) {
      for (const id of ["filterPanel", "rightInfoPanel", "basemapPanel", "tlDetailPanel"]) {
        const panel = byId(id);
        const style = getComputedStyle(panel);
        if (!panel.hidden && style.display !== "none" && style.visibility !== "hidden") bottom = Math.max(bottom, panel.getBoundingClientRect().height + 16);
      }
    }
    // Keep the original provider credits visible above mobile sheets.
    const values = { marginBottom: `${bottom}px`, maxWidth: mobile() ? `${innerWidth - 24}px` : "", marginRight: mobile() ? "12px" : "" };
    for (const [name, value] of Object.entries(values)) if (attribution.style[name] !== value) attribution.style[name] = value;
  }

  function toggleNetwork() {
    if (!ready) return;
    if (mobile()) setMobileFilterOpen(!body.classList.contains("mobile-filter-open"));
    else setDesktopPanelCollapsed("left", !body.classList.contains("left-panel-collapsed"));
  }

  function toggleLegend() {
    if (!ready) return;
    if (mobile()) setMobileInfoOpen(!body.classList.contains("mobile-info-open"));
    else {
      const open = !body.classList.contains("tl-legend-open");
      body.classList.toggle("tl-legend-open", open);
      if (open) setBasemapPanelOpen(false);
      syncPanelControls();
      if (open) byId("mobileInfoClose").focus({ preventScroll: true });
    }
  }

  byId("tlNetworkToggle").addEventListener("click", toggleNetwork);
  byId("tlNetworkCollapse").addEventListener("click", () => {
    if (ready) setDesktopPanelCollapsed("left", true);
    byId("tlNetworkToggle").focus({ preventScroll: true });
  });
  byId("tlLegendToggle").addEventListener("click", toggleLegend);
  for (const id of ["tlDetailsToggle", "tlMobileDetails"]) {
    byId(id).addEventListener("click", () => {
      if ((mobile() || body.classList.contains("tl-short-landscape")) && stopPopup?.isOpen() && !detailsOverPopup) showPopupDetails();
      else setDetail(!body.classList.contains("tl-detail-open"), { focus: true });
    });
  }
  byId("tlDetailResume").addEventListener("click", showPopupDetails);
  byId("tlDetailClose").addEventListener("click", () => {
    setDetail(false);
    byId(mobile() ? "tlMobileDetails" : "tlDetailsToggle").focus({ preventScroll: true });
  });
  byId("tlDetailExpand").addEventListener("click", () => {
    setDetailExpanded(!body.classList.contains("tl-detail-expanded"));
  });
  const positionBar = byId("tlDetailExpand").parentElement;
  for (const [id, label, position] of [["tlDetailCollapse", "Mini", "collapsed"], ["tlDetailHalf", "Sedang", "half"]]) {
    const button = document.createElement("button"); button.id = id; button.type = "button";
    button.className = "tl-sheet-position"; button.textContent = label;
    button.setAttribute("aria-label", `Posisi detail ${label.toLowerCase()}`);
    button.addEventListener("click", () => setSheetPosition(position));
    positionBar.insertBefore(button, byId("tlDetailExpand"));
  }
  byId("tlDetailExpand").classList.add("tl-sheet-position");
  byId("tlDetailExpand").replaceChildren(document.createTextNode("Penuh"));
  setSheetPosition("half");
  // Reuse the existing guide/disclaimer handlers rather than duplicating
  // modal and tour state for the compact map-dock controls.
  byId("tlDockGuide")?.addEventListener("click", () => {
    byId("rightInfoGuideButton")?.click();
  });
  byId("tlDockAbout")?.addEventListener("click", () => {
    byId("rightInfoAboutButton")?.click();
  });
  for (const id of ["tlAbout", "tlNetworkAbout"]) {
    byId(id).addEventListener("click", () => { if (ready) setInfoModalOpen(true); });
  }
  document.querySelectorAll(".tl-detail-tabs [data-tab]").forEach(button => {
    button.addEventListener("click", () => setTab(button.dataset.tab));
    button.addEventListener("keydown", event => {
      const buttons = [...document.querySelectorAll(".tl-detail-tabs [data-tab]:not(:disabled)")];
      const index = buttons.indexOf(button);
      let target;
      if (event.key === "ArrowRight") target = buttons[(index + 1) % buttons.length];
      if (event.key === "ArrowLeft") target = buttons[(index - 1 + buttons.length) % buttons.length];
      if (event.key === "Home") target = buttons[0];
      if (event.key === "End") target = buttons.at(-1);
      if (!target) return;
      event.preventDefault();
      target.click();
      target.focus();
    });
  });

  function syncModes() {
    const select = byId("modeSelect");
    const signature = [...select.options].map(option => `${option.value}:${option.text}:${option.disabled}`).join("|");
    if (signature !== modeSignature) {
      modeSignature = signature;
      const colors = { BRT: "#d63939", MRT: "#206bc4", LRT: "#2fb344", KRL: "#f59f00" };
      byId("tlModeChoices").replaceChildren(...[...select.options].map(option => {
        const button = document.createElement("button");
        button.type = "button";
        button.className = "tl-mode-button";
        button.dataset.mode = option.value;
        button.disabled = option.disabled;
        const dot = document.createElement("span");
        dot.className = "tl-mode-dot";
        dot.setAttribute("aria-hidden", "true");
        dot.style.setProperty("--mode-color", colors[option.value] || "#206bc4");
        const label = option.value === "ALL" ? "Semua layanan" : option.text;
        button.setAttribute("aria-label", label);
        const caption = document.createElement("span");
        caption.className = "tl-mode-label";
        if (option.value === "ALL") {
          const full = document.createElement("span");
          full.className = "tl-mode-all-full";
          full.textContent = label;
          const short = document.createElement("span");
          short.className = "tl-mode-all-compact";
          short.textContent = "Semua";
          short.setAttribute("aria-hidden", "true");
          caption.append(full, short);
        } else {
          caption.textContent = label;
        }
        button.append(dot, caption);
        button.addEventListener("click", () => {
          if (select.value === option.value) return;
          select.value = option.value;
          select.dispatchEvent(new Event("change", { bubbles: true }));
          scheduleSync();
        });
        return button;
      }));
    }
    byId("tlModeChoices").querySelectorAll("button").forEach(button => {
      button.setAttribute("aria-pressed", String(button.dataset.mode === select.value));
    });
  }

  routeList.addEventListener("click", event => {
    const button = event.target.closest("button[data-route-id]");
    if (!button || button.dataset.routeId === routePicker.value) return;
    routePicker.value = button.dataset.routeId;
    routePicker.dispatchEvent(new Event("change", { bubbles: true }));
  });

  function syncRouteList() {
    routeList.hidden = !desktopLayout.matches;
    if (routeList.hidden) return;

    // The native picker owns the filter results, order, and selection.
    const mode = byId("modeSelect").value;
    // Keep the existing overview option available for a mode with routes.
    const options = mode !== "ALL" && routePicker.options.length > 1 ? [...routePicker.options] : [];
    const signature = JSON.stringify([mode, ...options.map(option => [
      option.value, option.text, option.parentElement.label,
      option.disabled || option.parentElement.disabled, option.value === "ALL" ? "" : getRouteColor(option.value)
    ])]);
    if (signature !== routeListSignature) {
      const focusedRoute = routeList.contains(document.activeElement)
        ? document.activeElement.dataset.routeId : null;
      const rows = document.createDocumentFragment();
      let focusedRow;
      let group;
      for (const option of options) {
        if (option.parentElement !== group) {
          group = option.parentElement;
          if (group.label) {
            const heading = document.createElement("h3");
            heading.className = "tl-route-list-group";
            heading.textContent = group.label;
            rows.append(heading);
          }
        }
        const id = option.value;
        const parts = id === "ALL" ? null : getRouteHeadingParts(getRouteById(id));
        const button = document.createElement("button");
        button.type = "button";
        button.className = id === "ALL" ? "tl-route-choice tl-route-choice-all" : "tl-route-choice";
        button.dataset.routeId = id;
        button.disabled = option.disabled || group.disabled;
        button.title = option.text;
        button.setAttribute("aria-label", option.text);
        if (parts) {
          button.style.setProperty("--route-color", getRouteColor(id));
          const badge = document.createElement("span");
          badge.className = "tl-route-choice-badge";
          badge.setAttribute("aria-hidden", "true");
          badge.innerHTML = parts.badgeHTML;
          button.append(badge);
        }

        const label = document.createElement("span");
        const name = document.createElement("strong");
        const hasRelation = parts?.relation && option.text === `${parts.lineName} (${parts.relation})`;
        name.textContent = hasRelation ? parts.lineName : routeLabelWithTermini(option.text, parts?.relation);
        label.append(name);
        if (hasRelation) {
          const relation = document.createElement("span");
          relation.className = "tl-route-choice-relation";
          relation.textContent = routeTerminiLabel(parts.relation);
          label.append(relation);
        }
        button.append(label);
        rows.append(button);
        if (id === focusedRoute) focusedRow = button;
      }
      if (!options.length) {
        const empty = document.createElement("p");
        empty.className = "tl-route-list-empty";
        empty.textContent = mode === "ALL"
          ? "Pilih jenis layanan untuk melihat daftar."
          : "Tidak ada lin atau koridor pada filter ini.";
        rows.append(empty);
      }
      routeList.replaceChildren(rows);
      if (focusedRoute) {
        const nextFocus = focusedRow && !focusedRow.disabled ? focusedRow : byId("statusSelect");
        nextFocus.focus({ preventScroll: true });
      }
      routeListSignature = signature;
    }
    for (const button of routeList.querySelectorAll("button")) {
      button.setAttribute("aria-current", String(button.dataset.routeId === routePicker.value));
    }
  }

  function syncContent() {
    syncFrame = 0;
    syncModes();
    syncRouteList();
    const route = String(currentSelectedRouteId || "");
    const stop = String(currentSelectedStopKey || "");
    const routeChanged = route !== lastRoute;
    const stopChanged = stop !== lastStop;
    const selected = !byId("selectedStopInfo").hidden;
    byId("tlTabSelected").disabled = !selected;
    const option = routePicker.selectedOptions[0];
    const routeLabel = option?.text.trim() || "";
    const canonicalRelation = route ? getRouteHeadingParts(getRouteById(route)).relation : "";
    const fullLabel = desktopLayout.matches ? routeLabelWithTermini(routeLabel, canonicalRelation) : routeLabel;
    const fullName = byId("tlRouteFullName");
    routePicker.title = routeLabel;
    const descriptions = new Set((routePicker.getAttribute("aria-describedby") || "").split(/\s+/).filter(Boolean));
    descriptions.add(fullName.id);
    routePicker.setAttribute("aria-describedby", [...descriptions].join(" "));
    for (const item of routePicker.options) item.title = item.text;
    fullName.hidden = !route;
    if (fullName.textContent !== fullLabel) fullName.textContent = fullLabel;
    for (const name of byId("stopList").querySelectorAll(".stop-list-name")) name.title = name.textContent.trim().replace(/\s+/g, " ");
    const heading = byId("routeInfo").querySelector(".route-title, h2");
    const relation = byId("routeInfo").querySelector(".route-heading-relation");
    if (relation && canonicalRelation) {
      const label = desktopLayout.matches ? routeTerminiLabel(canonicalRelation) : canonicalRelation;
      if (relation.textContent.trim() !== label) relation.textContent = label;
    }
    const selectedHeading = byId("selectedStopInfo").querySelector(".selected-stop-title, .selected-stop-name, .stop-name, h3, h2");
    const count = new Set(getFilteredRoutes().map(getRouteId)).size;
    const status = byId("statusSelect").selectedOptions[0]?.text || "";
    const mode = byId("modeSelect").selectedOptions[0]?.text || "Semua layanan";
    byId("tlVisibleCount").textContent = `${count} lin / koridor pada filter aktif`;
    byId("tlMapContext").textContent = route ? (fullLabel || heading?.textContent || route) : mode;
    byId("tlMapContext").title = byId("tlMapContext").textContent;
    byId("tlMapStatus").textContent = status;
    byId("tlTabStops").textContent = ["ALL", "BRT"].includes(byId("modeSelect").value) ? "Daftar halte" : "Daftar stasiun";
    byId("tlDetailEyebrow").textContent = route ? "DETAIL JARINGAN" : "JARINGAN JABODETABEK";
    byId("tlDetailTitle").textContent = route ? (heading?.textContent.trim() || option?.text || route) : "Jelajahi jaringan";
    // The selected stop already has its own title in the Terpilih tab.
    // Keep the network heading concise and avoid duplicate stop names.
    byId("tlDetailSubtitle").hidden = Boolean(route);
    byId("tlDetailSubtitle").textContent = route
      ? ""
      : "Pilih lin atau koridor untuk melihat detail.";
    if (usesStopInfoPanel() && selected && (routeChanged || stopChanged || lastSelectedHeading !== selectedHeading)) {
      showSelectedStopInPanel();
    } else if (routeChanged && (!desktopLayout.matches || !selected)) {
      if (route) {
        setTab(selected ? "selected" : "stops");
        setDetail(true);
        if (!stop) requestAnimationFrame(() => {
          resizeMap();
          requestAnimationFrame(() => {
            if (currentSelectedRouteId === route && !currentSelectedStopKey) fitRouteToScreen({ animate: false });
          });
        });
      } else {
        setTab("route");
        setDetail(false);
      }
    } else if (stopChanged && selected && !desktopLayout.matches) {
      if (!mobile()) setTab("selected");
      else if (detail.dataset.tab === "selected") setTab("stops");
      setDetail(true);
    } else if (!selected && detail.dataset.tab === "selected") setTab("stops");
    lastRoute = route;
    lastStop = stop;
    lastSelectedHeading = selectedHeading;
    syncPanelControls();
    syncReturnToPopup();
  }

  function scheduleSync() {
    if (!syncFrame) syncFrame = requestAnimationFrame(syncContent);
  }

  // Padding reflects the map's actual container, rather than the viewport.
  function mapPadding() {
    const rect = byId("map").getBoundingClientRect();
    let left = 20, top = 70, right = 60, bottom = 72;
    if (mobile()) {
      left = 16; right = 16; top = Math.min(108, rect.height * .25); bottom = 28;
      if (body.classList.contains("tl-detail-open")) {
        bottom = Math.min(rect.height * .55, byId("tlDetailPanel").getBoundingClientRect().height + 24);
      }
    } else if (tablet()) {
      if (!body.classList.contains("left-panel-collapsed")) left = 312;
      if (body.classList.contains("tl-detail-open")) right = 352;
      // Only one side overlay is opened at a time, leaving usable map space.
    }
    return { paddingTopLeft: [left, top], paddingBottomRight: [right, bottom] };
  }

  window.addEventListener("webgis:map-ready", () => {
    if (ready) return;
    ready = true;
    // Responsive behavior is UI-only; align the legacy controls with the
    // shared CSS breakpoint while retaining all transport handlers.
    isMobileLayout = mobile;
    syncPanelModeAfterResize();

    // Retire the previous shell's measurements without modifying map.js.
    layoutDesktopRightCards = () => {};
    const clearOldMeasurements = () => {
      byId("globalSearchPanel").style.removeProperty("top");
      byId("rightInfoPanel").querySelector(".right-info-body").style.removeProperty("margin-top");
    };
    clearOldMeasurements();
    requestAnimationFrame(clearOldMeasurements);
    getRouteFitPadding = mapPadding;
    getStopPopupOptions = () => {
      const size = map.getSize();
      const padding = mapPadding();
      const mapElement = byId("map");
      const mapRect = mapElement.getBoundingClientRect();
      if (desktopLayout.matches) {
        // The map's grid cell already excludes the network and Detail panels.
        // Use its current bounds, which can change before Leaflet resizes.
        const caption = document.querySelector(".tl-map-caption").getBoundingClientRect();
        const rail = document.querySelector(".tl-map-actions").getBoundingClientRect();
        const dock = byId("bottomToolbar").getBoundingClientRect();
        const credits = map.attributionControl?.getContainer().getBoundingClientRect();
        const left = 12;
        const top = Math.max(12, Math.ceil(caption.bottom - mapRect.top) + 8);
        const right = Math.max(12, Math.ceil(mapRect.right - rail.left) + 8);
        const bottom = Math.ceil(Math.max(mapRect.bottom - dock.top, credits?.height || 0)) + 8;
        // Leaflet adds a pixel to the content width. Reserve that pixel
        // and the two wrapper borders in the available width.
        const width = Math.min(308, Math.max(160, mapElement.clientWidth - left - right - 3));
        return {
          minWidth: width,
          maxWidth: width,
          // The richer three-destination glance can use more room on tall
          // desktops, while smaller map cells still cap the scrolling body.
          maxHeight: Math.min(536, Math.max(64, mapElement.clientHeight - top - bottom - 30)),
          autoPan: true,
          keepInView: true,
          autoPanPaddingTopLeft: [left, top],
          autoPanPaddingBottomRight: [right, bottom]
        };
      }
      const compactLandscape = body.classList.contains("tl-short-landscape");
      if (compactLandscape) {
        padding.paddingTopLeft[1] = 10;
        padding.paddingBottomRight[1] = 10;
        // The short-landscape detail overlay yields to the popup. Its saved
        // state returns when Details is requested or the popup closes.
        padding.paddingBottomRight[0] = 60;
      }
      for (const selector of [".tl-map-actions", ".tl-map-navigation"]) {
        const control = document.querySelector(selector), style = getComputedStyle(control), rect = control.getBoundingClientRect();
        if (style.display !== "none" && style.visibility !== "hidden" && rect.right > mapRect.left && rect.left < mapRect.right) padding.paddingBottomRight[0] = Math.max(padding.paddingBottomRight[0], mapRect.right - rect.left + 12);
      }
      if (mobile()) {
        // Reserve the control rail and the visible provider credits as well
        // as the sheet. They must not cover popup actions.
        padding.paddingBottomRight[0] = Math.max(60, padding.paddingBottomRight[0]);
        padding.paddingTopLeft[1] = 16;
        for (const element of [byId("globalSearchPanel"), document.querySelector(".tl-map-caption")]) {
          const style = getComputedStyle(element), rect = element.getBoundingClientRect();
          if (style.display !== "none" && style.visibility !== "hidden" && rect.bottom > mapRect.top && rect.top < mapRect.bottom) padding.paddingTopLeft[1] = Math.max(padding.paddingTopLeft[1], rect.bottom - mapRect.top + 12);
        }
        const credits = map.attributionControl?.getContainer();
        if (credits) padding.paddingBottomRight[1] = Math.max(
          padding.paddingBottomRight[1],
          (Number.parseFloat(credits.style.marginBottom) || 0) + credits.getBoundingClientRect().height + 12
        );
      }
      if (compactLandscape) {
        const credits = map.attributionControl?.getContainer();
        if (credits) padding.paddingBottomRight[1] = Math.max(padding.paddingBottomRight[1], credits.getBoundingClientRect().height + 10);
      }
      const availableWidth = size.x - padding.paddingTopLeft[0] - padding.paddingBottomRight[0];
      // Mobile popup content also needs room for Leaflet's outside margins.
      const frameWidth = mobile() ? 48 : 12;
      const maxWidth = Math.min(compactLandscape ? 440 : 330, Math.max(160, availableWidth - frameWidth));
      return {
        maxWidth, minWidth: compactLandscape ? maxWidth : Math.min(245, maxWidth),
        // A larger fixed minimum can place actions outside a short map. Use
        // the actual available height; compact columns expose services early.
        maxHeight: Math.min(540, Math.max(64, size.y - padding.paddingTopLeft[1] - padding.paddingBottomRight[1] - (compactLandscape ? 32 : 40))),
        autoPan: true, keepInView: true, ...{
          autoPanPaddingTopLeft: padding.paddingTopLeft,
          autoPanPaddingBottomRight: padding.paddingBottomRight
        }
      };
    };
    setDesktopPanelCollapsed = (side, collapsed) => {
      if (side !== "left" || mobile()) return;
      if (!collapsed && tablet()) setDetail(false);
      body.classList.toggle("left-panel-collapsed", Boolean(collapsed));
      byId("leftPanelCollapse").hidden = Boolean(collapsed);
      byId("leftPanelRestore").hidden = !collapsed;
      syncPanelControls();
      resizeMap();
    };
    const originalFilter = setMobileFilterOpen;
    const originalInfo = setMobileInfoOpen;
    const originalBasemap = setBasemapPanelOpen;
    setMobileFilterOpen = open => {
      if (open && mobile()) setDetail(false);
      originalFilter(open);
      syncPanelControls();
      syncPopupPresentation();
      resizeMap();
    };
    setMobileInfoOpen = open => {
      if (open && mobile()) setDetail(false);
      if (!mobile()) body.classList.toggle("tl-legend-open", Boolean(open));
      originalInfo(open);
      syncPanelControls();
      syncPopupPresentation();
      resizeMap();
    };
    setBasemapPanelOpen = open => {
      if (open && mobile()) setDetail(false);
      if (open) body.classList.remove("tl-legend-open");
      originalBasemap(open);
      syncPanelControls();
      syncPopupPresentation();
      resizeMap();
    };
    setRouteDetailCollapsed(false, { persist: false });
    setTab("route");
    if (tablet()) setDesktopPanelCollapsed("left", true);

    const contentObserver = new MutationObserver(scheduleSync);
    for (const id of ["routeInfo", "selectedStopInfo", "stopList", "modeSelect", "routeSelect", "statusSelect"]) {
      contentObserver.observe(byId(id), { childList: true, subtree: true, attributes: true, attributeFilter: ["hidden"] });
    }
    for (const id of ["modeSelect", "routeSelect", "statusSelect"]) byId(id).addEventListener("change", scheduleSync);
    desktopLayout.addEventListener("change", () => {
      applyStopInfoMode();
      scheduleSync();
    });
    const revealStopPopup = event => {
      if (!mobile() || !event.target.closest(".stop-list-item[data-stop-key]")) return;
      if (event.type === "keydown" && !["Enter", " "].includes(event.key)) return;
      // The engine may reuse an already open popup when selecting the same
      // stop, so popupopen and a changed selection key are not guaranteed.
      revealPopup();
      syncAttribution();
    };
    byId("stopList").addEventListener("click", revealStopPopup, true);
    byId("stopList").addEventListener("keydown", revealStopPopup, true);
    new ResizeObserver(resizeMap).observe(byId("map"));
    const sheetObserver = new ResizeObserver(() => { queueAttribution(); resizeMap(); });
    for (const id of ["filterPanel", "rightInfoPanel", "basemapPanel", "tlDetailPanel"]) sheetObserver.observe(byId(id));
    for (const id of ["filterPanel", "rightInfoPanel", "basemapPanel", "tlDetailPanel"]) {
      const panel = byId(id);
      L.DomEvent.disableScrollPropagation(panel);
      for (const event of ["touchstart", "dblclick"]) panel.addEventListener(event, e => e.stopPropagation(), { passive: true });
    }
    map.on("popupopen", ({ popup }) => {
      if (!popup.getElement()?.querySelector(".stop-popup")) return;
      stopPopup = popup;
      detailsOverPopup = false;
      shelvedAutoPan = null;
      popupLayoutSignature = "";
      syncPopupPresentation();
      if (mobile()) {
        syncAttribution();
      }
      const { autoPan, keepInView, ...dimensions } = getPresentationPopupOptions();
      // Preserve the engine's navigation-specific autoPan setting.
      popup.getElement()?.style.setProperty("--tl-popup-content-height", `${dimensions.maxHeight}px`);
      Object.assign(popup.options, dimensions);
      popup.update();
      popupLayoutSignature = JSON.stringify(dimensions);
    });
    map.on("popupclose", ({ popup }) => {
      if (popup !== stopPopup) return;
      if (shelvedAutoPan !== null) popup.options.autoPan = shelvedAutoPan;
      popup.getElement()?.removeAttribute("aria-hidden");
      if (popup.getElement()) popup.getElement().inert = false;
      stopPopup = null;
      popupLayoutSignature = "";
      detailsOverPopup = false;
      shelvedAutoPan = null;
      syncPopupPresentation();
    });
    map.getContainer().addEventListener("click", event => {
      const button = event.target.closest(".tl-show-stop-in-panel");
      if (!desktopLayout.matches || !currentSelectedStopKey ||
          button?.closest(".stop-popup-ui")?.dataset.stopKey !== currentSelectedStopKey) return;
      event.stopPropagation();
      stopInfoMode.value = "panel";
      saveStopInfoMode();
      byId("tlTabSelected").focus({ preventScroll: true });
    }, true);
    document.addEventListener("toggle", ({ target }) => {
      if (!target.matches(".stop-source-card")) return;
      target.querySelector("summary").setAttribute("aria-expanded", String(target.open));
      if (!desktopLayout.matches || !target.open) return;
      if (!stopPopup?.isOpen() || !stopPopup.getElement().contains(target)) return;
      // A source disclosure can grow an open popup. Reapply Leaflet's pan
      // at the same anchor without rebuilding the disclosure or moving focus.
      stopPopup.setLatLng(stopPopup.getLatLng());
    }, true);
    window.addEventListener("resize", () => {
      if (tablet() !== lastTablet) {
        lastTablet = tablet();
        if (tablet()) setDesktopPanelCollapsed("left", true);
      }
      syncPanelControls();
      syncPopupPresentation();
      resizeMap();
    });
    document.addEventListener("keydown", event => {
      if (event.key !== "Escape" || event.defaultPrevented || !byId("productTour").hidden) return;
      if (body.classList.contains("mobile-filter-open")) setMobileFilterOpen(false);
      else if (body.classList.contains("mobile-info-open") || body.classList.contains("tl-legend-open")) setMobileInfoOpen(false);
      else if (!byId("basemapPanel").hidden) setBasemapPanelOpen(false);
      else if (detail.contains(document.activeElement)) {
        setDetail(false);
        byId(mobile() ? "tlMobileDetails" : "tlDetailsToggle").focus();
      }
    });
    scheduleSync();
    document.fonts?.ready.then(resizeMap);
    resizeMap();
    document.documentElement.dataset.layoutReady = "true";
    // UI-only bridge for the tour; no transport state setters are exposed.
    window.webgisLayout = Object.freeze({
      setDetail, setTab, setDetailExpanded, setSheetPosition, revealPopup, showPopupDetails,
      usesStopInfoPanel, restoreCamera,
      capture() {
        return {
          leftCollapsed: body.classList.contains("left-panel-collapsed"),
          detailOpen: body.classList.contains("tl-detail-open"), expanded: body.classList.contains("tl-detail-expanded"),
          tab: detail.dataset.tab, sheetPosition, detailsOverPopup,
          filter: body.classList.contains("mobile-filter-open"), info: body.classList.contains("mobile-info-open"),
          legend: body.classList.contains("tl-legend-open"), basemap: !byId("basemapPanel").hidden,
          scroll: [...document.querySelectorAll(".filter-panel-content, .tl-route-content, .stop-list-scroll, .right-info-body, .leaflet-popup-content, .stop-popup-scroll, .lrt-popup-body")].map(element => ({ element, top: element.scrollTop }))
        };
      },
      restore(state) {
        setMobileFilterOpen(false); setMobileInfoOpen(false); setBasemapPanelOpen(false);
        body.classList.toggle("left-panel-collapsed", state.leftCollapsed);
        setDetail(state.detailOpen); setTab(state.tab); setSheetPosition(state.sheetPosition || (state.expanded ? "expanded" : "half"));
        if (state.filter) setMobileFilterOpen(true);
        if (state.info) setMobileInfoOpen(true);
        if (state.basemap) setBasemapPanelOpen(true);
        body.classList.toggle("tl-legend-open", state.legend);
        detailsOverPopup = state.detailsOverPopup;
        syncPanelControls(); syncPopupPresentation(); resizeMap();
        for (const item of state.scroll) if (item.element.isConnected) item.element.scrollTop = item.top;
      }
    });
    window.dispatchEvent(new Event("webgis:layout-ready"));
  });
})();
