import { icon, mobileIcon } from "../../assets/icons.js";
import { isErAdmissionLocked } from "../data/hospitals.js";
import { mapService } from "../services/mapService.js";
import { storageService } from "../services/storageService.js";
import { securityService } from "../services/securityService.js";
import { areaService } from "../services/areaService.js";
import { riskService } from "../services/riskService.js";
import { VoiceNavigator, isArriveStep, resolveStepIndexByProgress } from "../services/voiceService.js";
import { setSelectDropdownValue } from "../components/selectDropdown.js";
import { attachMobileSheetDrag } from "../components/mobileSheet.js";

const transportStatuses = ["Dispatched", "En Route", "Arriving Soon", "Handed Over"];
const safeNumber = (value, fallback = 0) => Number.isFinite(Number(value)) ? Number(value) : fallback;

const maneuverSvg = (paths) => `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round">${paths}</svg>`;
const MANEUVER_ICONS = Object.freeze({
  straight: maneuverSvg('<path d="M12 19V5"/><path d="m5 12 7-7 7 7"/>'),
  left: maneuverSvg('<polyline points="9 14 4 9 9 4"/><path d="M20 20v-7a4 4 0 0 0-4-4H4"/>'),
  right: maneuverSvg('<polyline points="15 14 20 9 15 4"/><path d="M4 20v-7a4 4 0 0 1 4-4h12"/>'),
  slightLeft: maneuverSvg('<path d="M7 17V7h10"/><path d="M17 17 7 7"/>'),
  slightRight: maneuverSvg('<path d="M7 7h10v10"/><path d="M7 17 17 7"/>'),
  sharpLeft: maneuverSvg('<polyline points="9 10 4 15 9 20"/><path d="M20 4v7a4 4 0 0 1-4 4H4"/>'),
  sharpRight: maneuverSvg('<polyline points="15 10 20 15 15 20"/><path d="M4 4v7a4 4 0 0 0 4 4h12"/>'),
  uturn: maneuverSvg('<path d="M9 14 4 9l5-5"/><path d="M4 9h10.5a5.5 5.5 0 0 1 0 11H13"/>'),
  roundabout: maneuverSvg('<path d="M20 7v5h-5"/><path d="M4 17v-5h5"/><path d="M5.64 5.64A9 9 0 0 1 20 12"/><path d="M18.36 18.36A9 9 0 0 1 4 12"/>'),
  merge: maneuverSvg('<circle cx="18" cy="18" r="3"/><circle cx="6" cy="6" r="3"/><path d="M6 21V9a9 9 0 0 0 9 9h0a3 3 0 0 0 3-3"/>'),
  fork: maneuverSvg('<path d="M16 3h5v5"/><path d="M8 3H3v5"/><path d="M12 22v-7"/><path d="m8 11 4 4 4-4"/>'),
  arrive: maneuverSvg('<path d="M20 10c0 5-8 12-8 12S4 15 4 10a8 8 0 1 1 16 0Z"/><circle cx="12" cy="10" r="3"/>')
});

function maneuverIconMarkup(step) {
  const maneuver = String(step?.maneuver || "").toLowerCase();
  const type = String(step?.maneuverType || maneuver.split("-")[0] || "continue").toLowerCase();
  const rawModifier = step?.maneuverModifier || (maneuver.startsWith("turn-") ? maneuver.slice(5) : "");
  const modifier = String(rawModifier).replace(/-/g, " ").toLowerCase();
  if (type === "arrive") return MANEUVER_ICONS.arrive;
  if (["roundabout", "rotary", "roundabout turn", "exit roundabout", "exit rotary"].includes(type)) return MANEUVER_ICONS.roundabout;
  if (type === "merge") return MANEUVER_ICONS.merge;
  if (type === "fork") return MANEUVER_ICONS.fork;
  const modifierIcons = {
    left: "left",
    right: "right",
    "slight left": "slightLeft",
    "slight right": "slightRight",
    "sharp left": "sharpLeft",
    "sharp right": "sharpRight",
    uturn: "uturn",
    straight: "straight"
  };
  return MANEUVER_ICONS[modifierIcons[modifier]] || MANEUVER_ICONS.straight;
}

export function renderRescue() {
  return `
    <section class="page" data-role-page="rescue">
      <div class="page-header">
        <div><h1>Ambulance & LGU Rescue</h1><p>Dispatch planning, diversion intelligence, and pre-arrival clinical readiness.</p></div>
        <button type="button" class="secondary-button" data-open-advanced>${icon("shield", 16)} Advanced triage</button>
      </div>
      <div class="panel dispatch-toolbar">
        <div class="field"><label for="rescueStart">Starting location</label><select id="rescueStart"><option value="gps">My Current GPS Location</option>${mapService.startingPoints.map((point, index) => `<option value="${index}">${point.name}</option>`).join("")}</select></div>
        <button type="button" id="useGps" class="secondary-button">${icon("map", 16)} Use GPS</button>
        <button type="button" id="trafficToggle" class="secondary-button">Traffic Overlay: On</button>
        <span id="trafficStatus" class="status-badge moderate">Offline Estimate</span>
        <span id="rescueAreaBadge" class="status-badge available">Area: Karuhatan</span>
      </div>
      <div class="mobile-account-anchor" aria-label="Account options"></div>
      <div class="mobile-navigation-banner" id="mobileNavigationBanner" aria-live="polite" aria-hidden="true"></div>
      <div class="map-layout" style="margin-top:12px">
        <section>
          <div id="rescueMap" class="map-container"></div>
          <div class="navigation-summary panel" id="navigationSummary"></div>
        </section>
        <aside class="panel route-panel">
          <button type="button" class="route-panel-handle" aria-label="Drag down to collapse route panel" aria-expanded="true"></button>
          <div class="panel-header"><h2>Route & diversion</h2></div>
          <div class="mobile-sheet-summary is-hidden" id="mobileRouteSummary">
            <div class="mobile-route-metrics">
              <div><small>ARRIVAL</small><strong data-route-arrival>—</strong></div>
              <div><small>MINUTES</small><strong data-route-minutes>—</strong></div>
              <div><small>DISTANCE</small><strong data-route-distance>—</strong></div>
            </div>
            <div class="mobile-route-actions">
              <button type="button" class="primary-button" id="mobileRouteToggle"><span data-route-toggle-icon>${mobileIcon("navigation", 18)}</span><span data-route-toggle-label>Start Route</span></button>
              <button type="button" class="secondary-button" id="mobileStepsToggle">${mobileIcon("route", 18)}<span>Steps</span></button>
            </div>
            <button type="button" class="mobile-advanced-button" data-open-advanced>${mobileIcon("shield", 16)} Pre-arrival triage</button>
          </div>
          <div class="panel-body" id="rescueRoutePanel"></div>
        </aside>
      </div>
      <button type="button" class="nav-recenter-pill" id="navRecenterPill" aria-label="Re-center navigation camera" hidden>${mobileIcon("locate-fixed", 16)}<span>Re-center</span></button>
      <div class="mobile-map-controls" role="group" aria-label="Map controls">
        <button type="button" class="mobile-map-control voice-mute-button" id="mobileVoiceMute" data-voice-mute aria-label="Mute voice navigation" aria-pressed="false" title="Voice navigation on">${mobileIcon("volume-2", 20)}</button>
        <button type="button" class="mobile-map-control" data-mobile-map-gps aria-label="Re-center on GPS location" title="Re-center GPS">${mobileIcon("locate-fixed", 20)}</button>
        <button type="button" class="mobile-map-control ${mapService.mapStyle === "satellite" ? "is-active" : ""}" data-mobile-map-layer aria-label="Switch map layer" aria-pressed="${mapService.mapStyle === "satellite"}" title="Map layer">${mobileIcon("layers", 20)}</button>
        <button type="button" class="mobile-map-control" data-mobile-sheet-toggle aria-label="Open route overview" aria-expanded="false" title="Route overview">${mobileIcon("route", 20)}</button>
      </div>
    </section>
  `;
}

export function initRescue(app) {
  let destination = storageService.getHospitals()[0];
  let start = mapService.startingPoints[0];
  let routeResult = null;
  let timer = null;
  let navigationState = "idle";
  let stepIndex = 0;
  let lastSpokenStepIndex = -1;
  let arrivalSpoken = false;
  let activeTriageId = null;
  let lastTransportWriteAt = 0;
  let routeRequest = 0;
  let mobileBannerMarkup = "";
  const voiceNavigator = new VoiceNavigator();
  const map = document.querySelector("#rescueMap");
  const panel = document.querySelector("#rescueRoutePanel");
  const summary = document.querySelector("#navigationSummary");
  const mobileBanner = document.querySelector("#mobileNavigationBanner");
  const mobileRouteSummary = document.querySelector("#mobileRouteSummary");
  const routePanel = document.querySelector(".route-panel");
  const page = routePanel.closest(".page");
  const routePanelHandle = routePanel.querySelector(".route-panel-handle");
  const setRoutePanelCollapsed = (collapsed) => {
    routePanel.classList.toggle("is-collapsed", collapsed);
    routePanel.classList.toggle("is-expanded", !collapsed);
    page.classList.toggle("is-sheet-expanded", !collapsed);
    routePanelHandle.setAttribute("aria-expanded", String(!collapsed));
    routePanelHandle.setAttribute("aria-label", `Drag to ${collapsed ? "expand" : "collapse"} route panel`);
    document.querySelector("[data-mobile-sheet-toggle]")?.setAttribute("aria-expanded", String(!collapsed));
    const bannerExpandButton = mobileBanner.querySelector("[data-sheet-expand]");
    bannerExpandButton?.setAttribute("aria-expanded", String(!collapsed));
    bannerExpandButton?.setAttribute("aria-label", `${collapsed ? "Show" : "Hide"} route steps`);
  };
  attachMobileSheetDrag(routePanelHandle, routePanel, (offsetY, threshold) => {
    if (offsetY > threshold) setRoutePanelCollapsed(true);
    else if (offsetY < -threshold) setRoutePanelCollapsed(false);
  }, () => setRoutePanelCollapsed(!routePanel.classList.contains("is-collapsed")));
  if (window.matchMedia("(max-width: 1023px)").matches) setRoutePanelCollapsed(true);
  setSelectDropdownValue(document.querySelector("#rescueStart"), "0");
  const storedTransport = storageService.getTransport();
  if (storedTransport?.hospitalId === destination.id) {
    navigationState = storedTransport.status === "Handed Over" ? "complete" : "paused";
  }

  function closestOpenHospital(excludedId) {
    const available = storageService.getHospitals().filter((hospital) => hospital.available > 0 && hospital.status !== "Full / Diverting" && hospital.id !== excludedId);
    available.sort((a, b) => mapService.route(start, a).primary.eta - mapService.route(start, b).primary.eta);
    return available[0] || null;
  }

  function updateAreaBadge() {
    const badge = document.querySelector("#rescueAreaBadge");
    if (!badge) return;
    const detected = areaService.detectArea(start?.lat, start?.lng, start?.name);
    const hotspots = areaService.getAreaHotspots(storageService.getTriage(), storageService.getAreaLogs(), storageService.getTransport());
    const areaStat = hotspots.find((item) => item.area === detected.area);
    const isElevated = areaStat?.level === "Elevated";
    badge.className = `status-badge ${isElevated ? "full" : "available"}`;
    badge.textContent = `Area: ${detected.area}${areaStat ? ` (${areaStat.active} active · ${areaStat.level})` : ""}`;
  }

  function setTransportStatus(status, force = false) {
    if (!force && status === "En Route" && Date.now() - lastTransportWriteAt < 10000) return;
    const previous = storageService.getTransport();
    const progress = mapService.currentNavigation?.progress || 0;
    const detected = areaService.detectArea(start?.lat, start?.lng, start?.name);
    const saved = storageService.set(storageService.keys.transport, {
      ...(previous || {}),
      hospitalId: destination.id,
      hospitalName: destination.name,
      responseArea: detected.area,
      triageId: activeTriageId || (previous?.hospitalId === destination.id ? previous.triageId : null),
      status,
      etaRemaining: routeResult ? Math.max(0, Math.ceil(routeResult.primary.eta * (1 - progress))) : null,
      updatedAt: new Date().toISOString()
    });
    if (saved) lastTransportWriteAt = Date.now();
  }

  function syncVoiceMuteButtons() {
    const muted = voiceNavigator.isMuted();
    const label = muted ? "Unmute voice navigation" : "Mute voice navigation";
    const title = muted ? "Voice muted" : "Voice navigation on";
    const mobileButton = document.querySelector("#mobileVoiceMute");
    if (mobileButton) {
      mobileButton.innerHTML = mobileIcon(muted ? "volume-x" : "volume-2", 20);
      mobileButton.classList.toggle("is-muted", muted);
      mobileButton.setAttribute("aria-pressed", String(muted));
      mobileButton.setAttribute("aria-label", label);
      mobileButton.title = title;
    }
    const desktopButton = document.querySelector("#voiceMuteToggle");
    if (desktopButton) {
      desktopButton.innerHTML = `${mobileIcon(muted ? "volume-x" : "volume-2", 16)}<span>${muted ? "Muted" : "Voice"}</span>`;
      desktopButton.classList.toggle("is-muted", muted);
      desktopButton.setAttribute("aria-pressed", String(muted));
      desktopButton.setAttribute("aria-label", label);
      desktopButton.title = title;
    }
  }

  function toggleVoiceMute() {
    voiceNavigator.toggleMute();
    syncVoiceMuteButtons();
  }

  function routeActions() {
    const muted = voiceNavigator.isMuted();
    const locked = isErAdmissionLocked(destination) && navigationState !== "running";
    return `
      <div class="navigation-controls">
        <button type="button" class="primary-button" id="navigationToggle" ${locked ? "disabled title=\"ER admission locked at full capacity\"" : ""}>${navigationState === "running" ? "Pause Navigation" : locked ? "ER Locked" : "Start Route"}</button>
        <button type="button" class="secondary-button" id="stepForward">Step Forward</button>
        <button type="button" class="secondary-button" id="resetRoute">${navigationState === "running" || mapService.isNavigating ? "End Route" : "Reset Route"}</button>
        <button type="button" class="secondary-button voice-mute-inline ${muted ? "is-muted" : ""}" id="voiceMuteToggle" data-voice-mute aria-label="${muted ? "Unmute" : "Mute"} voice navigation" aria-pressed="${muted}" title="${muted ? "Voice muted" : "Voice navigation on"}">${mobileIcon(muted ? "volume-x" : "volume-2", 16)}<span>${muted ? "Muted" : "Voice"}</span></button>
      </div>`;
  }

  function renderCurrentInstruction() {
    const instruction = document.querySelector("#currentInstruction");
    if (!instruction || !routeResult?.primary?.steps?.length) return;
    const direction = routeResult.primary.steps[Math.min(stepIndex, routeResult.primary.steps.length - 1)];
    instruction.innerHTML = `
      <span class="maneuver-icon" aria-hidden="true">${maneuverIconMarkup(direction)}</span>
      <div>
        <small>NEXT STEP</small>
        <strong>${securityService.sanitize(direction.instruction)}</strong>
        <small>${securityService.sanitize(direction.road)} · ${direction.distanceKm.toFixed(1)} km</small>
      </div>`;
  }

  function renderPanel() {
    const baseFacilities = storageService.getHospitals();
    const facilities = baseFacilities.some((h) => h.id === destination.id)
      ? baseFacilities
      : [destination, ...baseFacilities];
    const acceptingRoutes = facilities
      .filter((hospital) => hospital.available > 0 && hospital.status !== "Full / Diverting")
      .map((hospital) => ({ hospital, route: mapService.route(start, hospital).primary }))
      .sort((a, b) => a.route.eta - b.route.eta);
    const recommended = acceptingRoutes[0];
    const isFull = isErAdmissionLocked(destination);
    updateAreaBadge();

    panel.innerHTML = `
      <div class="field"><label for="rescueDestination">Destination hospital</label>
        <select id="rescueDestination">${facilities.map((hospital) => `<option value="${hospital.id}" ${hospital.id === destination.id ? "selected" : ""}>${hospital.name} — ${hospital.available}/${hospital.total} beds · ${hospital.status}</option>`).join("")}</select>
      </div>
      ${isFull ? `<div class="diversion-warning"><strong>ER ADMISSION LOCKED · DIVERSION ALERT</strong><br>${destination.name} is at full ER capacity (0 beds). ER admissions &amp; dispatches are locked. ${recommended && recommended.hospital.id !== destination.id ? `Nearest open facility: <button type="button" class="link-button" id="chooseRecommendation">${recommended.hospital.name} (${recommended.route.eta} min)</button>` : "No open alternatives."}</div>` : ""}
      ${routeResult?.rerouted ? `<div class="reroute-pill" style="margin-top:10px">Redirected: ${securityService.sanitize(routeResult.rerouteReason)}</div>` : ""}
      ${routeResult ? `
        <div class="route-option recommended-route">
          <div class="session-row"><strong>${securityService.sanitize(routeResult.primary.label || "Primary route")}</strong><span class="status-badge ${routeResult.recommended ? "available" : "full"}">${routeResult.recommended ? "Accepting" : "Divert"}</span></div>
          <div class="grid-2" style="margin-top:8px">
            <div class="metric"><span>Distance</span><strong>${routeResult.primary.distanceKm.toFixed(1)} km</strong></div>
            <div class="metric"><span>ETA</span><strong>${routeResult.primary.eta} min</strong></div>
          </div>
        </div>
        ${routeResult.alternative ? `<div class="route-option alternative-route">
          <div class="session-row"><strong>${securityService.sanitize(routeResult.alternative.label || "Alternate route")}</strong><span>${routeResult.alternative.distanceKm.toFixed(1)} km · ${routeResult.alternative.eta} min</span></div>
        </div>` : ""}
        <div class="current-instruction" id="currentInstruction"></div>
        <ol class="step-list directions-list" id="directionsList">${routeResult.primary.steps.map((step, index) => `
          <li class="${index === stepIndex ? "current-step" : ""}" data-direction-step="${index}">
            <span class="maneuver-icon" aria-hidden="true">${maneuverIconMarkup(step)}</span>
            <span>${securityService.sanitize(step.instruction)}<small>${securityService.sanitize(step.road)} · ${step.distanceKm.toFixed(1)} km</small></span>
          </li>`).join("")}</ol>
        ${routeActions()}
      ` : '<p class="notice">Calculating route…</p>'}
    `;

    renderCurrentInstruction();

    document.querySelector("#rescueDestination").addEventListener("change", (event) => {
      const selected = facilities.find((hospital) => hospital.id === event.target.value);
      if (!selected) return;
      destination = selected;
      stepIndex = 0;
      routeResult = null;
      renderRoute({ showCard: true });
    });
    document.querySelector("#chooseRecommendation")?.addEventListener("click", () => {
      const pick = recommended?.hospital || closestOpenHospital(destination.id);
      if (pick) {
        destination = pick;
        routeResult = null;
        securityService.audit("DIVERSION_ACCEPTED", "rescue", `Selected ${pick.name}`);
        renderRoute({ showCard: true });
      }
    });
    document.querySelector("#navigationToggle")?.addEventListener("click", toggleNavigation);
    document.querySelector("#stepForward")?.addEventListener("click", stepForward);
    document.querySelector("#resetRoute")?.addEventListener("click", resetNavigation);
    document.querySelector("#voiceMuteToggle")?.addEventListener("click", toggleVoiceMute);
    renderNavigationSummary();
  }

  function renderMobileNavigationBanner() {
    if (!routeResult?.primary?.steps?.length) {
      mobileBanner.classList.remove("is-visible");
      mobileBanner.setAttribute("aria-hidden", "true");
      if (mobileBannerMarkup) mobileBanner.innerHTML = "";
      mobileBannerMarkup = "";
      return;
    }
    const currentStep = routeResult.primary.steps[Math.min(stepIndex, routeResult.primary.steps.length - 1)];
    const previewSteps = routeResult.primary.steps.slice(stepIndex + 1, stepIndex + 4);
    const markup = `
      <div class="mobile-next-step-main">
        <span class="maneuver-icon" aria-hidden="true">${maneuverIconMarkup(currentStep)}</span>
        <div class="mobile-next-step-copy">
          <small>NEXT STEP · ${currentStep.distanceKm.toFixed(1)} km</small>
          <strong>${securityService.sanitize(currentStep.instruction || "Continue to destination")}</strong>
          <span>${securityService.sanitize(currentStep.road || "Local road")}</span>
        </div>
        <button type="button" class="mobile-navigation-expand" data-sheet-expand aria-label="Show route steps" aria-expanded="${!routePanel.classList.contains("is-collapsed")}">${mobileIcon("chevron-up", 18)}</button>
      </div>
      <div class="mobile-maneuver-preview" aria-label="Upcoming route steps">
        ${previewSteps.map((step) => `<span class="maneuver-icon" aria-hidden="true">${maneuverIconMarkup(step)}</span>`).join("")}
      </div>`;
    if (markup !== mobileBannerMarkup) mobileBanner.innerHTML = markup;
    mobileBannerMarkup = markup;
    mobileBanner.classList.add("is-visible");
    mobileBanner.setAttribute("aria-hidden", "false");
  }

  function renderMobileRouteSummary() {
    if (!routeResult?.primary) {
      mobileRouteSummary.classList.add("is-hidden");
      return;
    }
    const progress = mapService.currentNavigation?.progress || 0;
    const remainingMinutes = Math.max(0, Math.ceil(routeResult.primary.eta * (1 - progress)));
    const remainingDistance = Math.max(0, routeResult.primary.distanceKm * (1 - progress));
    const arrival = new Date(Date.now() + remainingMinutes * 60000).toLocaleTimeString([], { hour: "numeric", minute: "2-digit" });
    mobileRouteSummary.querySelector("[data-route-arrival]").textContent = arrival;
    mobileRouteSummary.querySelector("[data-route-minutes]").textContent = `${remainingMinutes} min`;
    mobileRouteSummary.querySelector("[data-route-distance]").textContent = `${remainingDistance.toFixed(1)} km`;
    const toggle = mobileRouteSummary.querySelector("#mobileRouteToggle");
    const locked = isErAdmissionLocked(destination) && navigationState !== "running";
    const actionLabel = navigationState === "running" ? "End Route" : locked ? "ER Locked" : "Start Route";
    toggle.disabled = locked;
    toggle.querySelector("[data-route-toggle-label]").textContent = actionLabel;
    toggle.setAttribute("aria-label", `${actionLabel} to ${destination.name}`);
    mobileRouteSummary.classList.remove("is-hidden");
  }

  function renderNavigationSummary() {
    if (!routeResult) {
      summary.innerHTML = `<div class="panel-body">Choose a destination to preview a route and begin navigation.</div>`;
      renderMobileNavigationBanner();
      renderMobileRouteSummary();
      return;
    }
    const progress = mapService.currentNavigation?.progress || 0;
    const currentStatus = navigationState === "complete" ? transportStatuses[3] :
      navigationState === "idle" ? transportStatuses[0] : progress >= .85 ? transportStatuses[2] : transportStatuses[1];
    const remainKm = Math.max(0, routeResult.primary.distanceKm * (1 - progress));
    const remainEta = Math.max(0, Math.ceil(routeResult.primary.eta * (1 - progress)));
    const currentStep = routeResult.primary.steps[Math.min(stepIndex, routeResult.primary.steps.length - 1)];
    summary.innerHTML = `
      <div class="panel-body">
        <div class="session-row"><div><strong>Navigation ${navigationState === "running" ? "in progress" : navigationState === "paused" ? "paused" : navigationState === "complete" ? "complete" : "ready"}</strong><small>${destination.name}</small></div><span class="status-badge ${currentStatus === "Handed Over" ? "available" : "moderate"}">${currentStatus}</span></div>
        <div class="grid-3" style="margin-top:10px">
          <div class="metric"><span>Remaining</span><strong>${remainKm.toFixed(1)} km</strong></div>
          <div class="metric"><span>ETA remaining</span><strong>${remainEta} min</strong></div>
          <div class="metric"><span>Progress</span><strong>${Math.round(progress * 100)}%</strong></div>
        </div>
        <div class="occupancy"><div class="occupancy-fill" style="width:${Math.round(progress * 100)}%"></div></div>
        <div class="current-instruction"><span class="maneuver-icon" aria-hidden="true">${maneuverIconMarkup(currentStep)}</span><div><small>UP NEXT</small><strong>${currentStep?.instruction || "Arrived at facility"}</strong></div></div>
        <div class="transport-steps">${transportStatuses.map((status, index) => {
          const currentIndex = transportStatuses.indexOf(currentStatus);
          return `<div class="transport-step ${index <= currentIndex ? "active" : ""}">${status}</div>`;
        }).join("")}</div>
      </div>`;
    renderMobileNavigationBanner();
    renderMobileRouteSummary();
  }

  document.querySelector("#mobileRouteToggle").addEventListener("click", () => {
    if (navigationState === "running") resetNavigation();
    else toggleNavigation();
  });
  document.querySelector("#mobileStepsToggle").addEventListener("click", () => {
    setRoutePanelCollapsed(false);
    panel.querySelector("#directionsList")?.scrollIntoView({ block: "start", behavior: "smooth" });
  });
  mobileBanner.addEventListener("click", (event) => {
    if (event.target.closest("[data-sheet-expand]")) {
      setRoutePanelCollapsed(!routePanel.classList.contains("is-collapsed"));
    }
  });
  const navRecenterPill = document.querySelector("#navRecenterPill");
  const syncRecenterPill = (isNavigating, isFollowingUser) => {
    page.classList.toggle("is-navigating", Boolean(isNavigating));
    if (!navRecenterPill) return;
    const shouldShow = Boolean(isNavigating && !isFollowingUser);
    navRecenterPill.hidden = !shouldShow;
    navRecenterPill.classList.toggle("is-visible", shouldShow);
  };
  navRecenterPill?.addEventListener("click", () => {
    mapService.recenterChaseCamera();
  });
  const handleNavigationFollow = (event) => {
    if (!map.isConnected || app.currentRole !== "rescue") {
      window.removeEventListener("careroute:navigation-follow", handleNavigationFollow);
      return;
    }
    syncRecenterPill(event.detail?.isNavigating, event.detail?.isFollowingUser);
  };
  window.addEventListener("careroute:navigation-follow", handleNavigationFollow);
  syncRecenterPill(mapService.isNavigating, mapService.isFollowingUser);

  document.querySelector("#mobileVoiceMute").addEventListener("click", toggleVoiceMute);
  document.querySelector("[data-mobile-map-gps]").addEventListener("click", acquireGps);
  document.querySelector("[data-mobile-map-layer]").addEventListener("click", (event) => {
    const nextStyle = mapService.mapStyle === "satellite" ? "street" : "satellite";
    mapService.setMapStyle(nextStyle);
    event.currentTarget.setAttribute("aria-label", `Switch map layer, currently ${nextStyle}`);
    event.currentTarget.setAttribute("aria-pressed", String(nextStyle === "satellite"));
    event.currentTarget.classList.toggle("is-active", nextStyle === "satellite");
  });
  document.querySelector("[data-mobile-sheet-toggle]").addEventListener("click", () => {
    setRoutePanelCollapsed(!routePanel.classList.contains("is-collapsed"));
  });

  async function renderRoute(options = {}) {
    const request = ++routeRequest;
    const wasRunning = navigationState === "running";
    pauseNavigation();
    voiceNavigator.cancel();
    lastSpokenStepIndex = -1;
    arrivalSpoken = false;
    let result = await mapService.calculateRoute(start, destination);
    if (request !== routeRequest) return;
    if (wasRunning && (destination.available <= 0 || destination.status === "Full / Diverting")) {
      const alternate = closestOpenHospital(destination.id);
      if (alternate) {
        destination = alternate;
        app.toast(`Diversion alert: automatically rerouted to ${alternate.name}.`);
        securityService.audit("AUTOMATIC_REROUTE", "rescue", `Rerouted to ${alternate.name} after destination became unavailable`);
        result = await mapService.calculateRoute(start, destination);
        if (request !== routeRequest) return;
      }
    }
    if (request !== routeRequest || app.currentRole !== "rescue" || !map.isConnected) return;
    routeResult = result;
    if (!routeResult.primary.steps.length) {
      routeResult.primary.steps = [{ maneuver: "depart", instruction: "Proceed to the destination", road: "Local roads", distanceKm: routeResult.primary.distanceKm }];
    }
    stepIndex = Math.min(stepIndex, routeResult.primary.steps.length - 1);
    await mapService.render(map, { start, destination, showCard: Boolean(options.showCard) });
    if (request !== routeRequest) return;
    const trafficStatus = document.querySelector("#trafficStatus");
    if (trafficStatus) {
      trafficStatus.textContent = routeResult.trafficMode === "live" ? "Live Traffic Active" : "Offline Estimate";
      trafficStatus.className = `status-badge ${routeResult.trafficMode === "live" ? "available" : "moderate"}`;
    }
    renderPanel();
  }

  function syncProgress() {
    const progress = mapService.currentNavigation?.progress || 0;
    const previousStepIndex = stepIndex;
    stepIndex = resolveStepIndexByProgress(routeResult.primary.steps, routeResult.primary.distanceKm, progress);
    document.querySelectorAll("[data-direction-step]").forEach((item, index) => item.classList.toggle("current-step", index === stepIndex));
    const direction = routeResult.primary.steps[stepIndex];
    const instruction = document.querySelector("#currentInstruction");
    if (instruction) instruction.innerHTML = `<span class="maneuver-icon" aria-hidden="true">${maneuverIconMarkup(direction)}</span><div><small>TURN-BY-TURN</small><strong>${securityService.sanitize(direction.instruction)}</strong><small>${securityService.sanitize(direction.road)} · ${direction.distanceKm.toFixed(1)} km</small></div>`;
    renderNavigationSummary();
    const status = progress >= 1 ? transportStatuses[3] : progress >= .85 ? transportStatuses[2] : progress > 0 ? transportStatuses[1] : transportStatuses[0];
    setTransportStatus(status);
    if (progress >= 1) {
      navigationState = "complete";
      pauseNavigation(false);
      mapService.stopGpsTracking();
      mapService.stopNavigationCamera({ fitOverview: true });
      if (!arrivalSpoken) {
        arrivalSpoken = true;
        voiceNavigator.announceArrival(destination.name);
      }
      securityService.audit("TRANSPORT_HANDOVER", "rescue", `${destination.name} reached`);
      renderPanel();
    } else if (stepIndex !== previousStepIndex && stepIndex !== lastSpokenStepIndex && direction && !isArriveStep(direction)) {
      lastSpokenStepIndex = stepIndex;
      voiceNavigator.announceStep(direction);
    }
  }

  function toggleNavigation() {
    if (!routeResult) return;
    if (navigationState !== "running" && isErAdmissionLocked(destination)) {
      app.toast(`${destination.name} ER admission is locked at full capacity. Select an accepting hospital.`);
      return;
    }
    if (navigationState === "running") {
      pauseNavigation();
      voiceNavigator.cancel();
      navigationState = "paused";
      setTransportStatus(transportStatuses[Math.min(3, Math.floor((mapService.currentNavigation.progress || 0) * 4))]);
      renderPanel();
      return;
    }
    navigationState = "running";
    arrivalSpoken = false;
    if (window.matchMedia("(max-width: 1023px)").matches) setRoutePanelCollapsed(true);
    if ((mapService.currentNavigation?.progress || 0) >= 1) {
      mapService.updateProgress(0);
      stepIndex = 0;
    }
    setTransportStatus(transportStatuses[1]);
    const detectedArea = areaService.detectArea(start?.lat, start?.lng, start?.name);
    storageService.addAreaLog({
      area: detectedArea.area,
      eventType: "DISPATCH_STARTED",
      actor: "rescue",
      facilityName: destination.name,
      detail: `Ambulance dispatched from ${detectedArea.area} to ${destination.name}`,
      lat: start?.lat ?? null,
      lng: start?.lng ?? null
    });
    securityService.audit("NAVIGATION_STARTED", "rescue", `${destination.name} from ${detectedArea.area}, ${routeResult.primary.distanceKm} km`);
    const prior = mapService.currentNavigation?.progress || 0;
    const increment = 1 / 28;
    if (prior === 0) mapService.updateProgress(0.005);
    const activeProgress = mapService.currentNavigation?.progress || 0;
    stepIndex = resolveStepIndexByProgress(routeResult.primary.steps, routeResult.primary.distanceKm, activeProgress);
    lastSpokenStepIndex = stepIndex;
    const remainingEta = Math.max(1, Math.ceil(routeResult.primary.eta * (1 - activeProgress)));
    if (document.querySelector("#rescueStart")?.value === "gps") {
      mapService.startGpsTracking();
    }
    mapService.startNavigationCamera({ duration: 850 });
    voiceNavigator.announceStart(destination.name, remainingEta, routeResult.primary.steps[stepIndex]);
    renderPanel();
    timer = setInterval(() => {
      if (!map.isConnected || app.currentRole !== "rescue") {
        pauseNavigation(false);
        voiceNavigator.cancel();
        mapService.stopGpsTracking();
        mapService.stopNavigationCamera({ fitOverview: false });
        return;
      }
      const progress = Math.min(1, (mapService.currentNavigation?.progress || 0) + increment);
      mapService.updateProgress(progress);
      syncProgress();
    }, 1000);
  }

  function pauseNavigation(update = true) {
    if (timer) clearInterval(timer);
    timer = null;
    if (navigationState === "running" && update) navigationState = "paused";
  }

  function stepForward() {
    if (!routeResult) return;
    pauseNavigation();
    navigationState = "paused";
    const current = mapService.currentNavigation?.progress || 0;
    const next = Math.min(1, Math.max(current + .04, (stepIndex + 1) / Math.max(1, routeResult.primary.steps.length)));
    mapService.updateProgress(next);
    syncProgress();
    renderPanel();
  }

  function resetNavigation() {
    pauseNavigation(false);
    voiceNavigator.cancel();
    mapService.stopGpsTracking();
    navigationState = "idle";
    stepIndex = 0;
    lastSpokenStepIndex = -1;
    arrivalSpoken = false;
    mapService.updateProgress(0);
    mapService.stopNavigationCamera({ fitOverview: true });
    setTransportStatus(transportStatuses[0]);
    securityService.audit("NAVIGATION_RESET", "rescue", `Route reset for ${destination.name}`);
    renderPanel();
  }

  function acquireGps() {
    if (!navigator.geolocation) return app.toast("GPS is unavailable in this browser. Choose a Valenzuela landmark.");
    navigator.geolocation.getCurrentPosition((position) => {
      start = { name: "My Current GPS Location", lat: safeNumber(position.coords.latitude, NaN), lng: safeNumber(position.coords.longitude, NaN) };
      if (!Number.isFinite(start.lat) || !Number.isFinite(start.lng)) return app.toast("GPS returned invalid coordinates.");
      setSelectDropdownValue(document.querySelector("#rescueStart"), "gps");
      resetNavigation();
      renderRoute();
    }, () => {
      const landmarkIndex = mapService.startingPoints.indexOf(start);
      setSelectDropdownValue(document.querySelector("#rescueStart"), String(landmarkIndex >= 0 ? landmarkIndex : 0));
      app.toast("GPS permission denied or unavailable. Using the selected Valenzuela landmark.");
    }, { enableHighAccuracy: true, timeout: 10000, maximumAge: 30000 });
  }
  document.querySelector("#rescueStart").addEventListener("change", (event) => {
    if (event.target.value === "gps") return acquireGps();
    start = mapService.startingPoints[safeNumber(event.target.value)];
    resetNavigation();
    renderRoute();
  });
  document.querySelector("#useGps").addEventListener("click", acquireGps);
  document.querySelector("#trafficToggle").addEventListener("click", (event) => {
    mapService.setTrafficEnabled(!mapService.trafficEnabled);
    event.currentTarget.textContent = `Traffic Overlay: ${mapService.trafficEnabled ? "On" : "Off"}`;
    renderRoute();
  });
  document.querySelectorAll("[data-open-advanced]").forEach((button) => button.addEventListener("click", () =>
    openAdvanced(app, destination, start, routeResult?.primary.eta, (entry) => {
      activeTriageId = entry.id;
      setTransportStatus("En Route", true);
    })));
  map.addEventListener("hospital:select", (event) => {
    const localMatch = storageService.getHospitals().find((item) => item.id === event.detail.id);
    const hospital = localMatch ? { ...localMatch, photoUrl: event.detail.photoUrl || localMatch.photoUrl } : event.detail;
    if (!hospital) return;
    destination = hospital;
    stepIndex = 0;
    renderRoute({ showCard: true });
  });
  window.addEventListener("careroute:data", (event) => {
    if (app.currentRole !== "rescue" || !map.isConnected) return;
    if (event.detail.key !== storageService.keys.hospitals) return;
    const latest = storageService.getHospitals().find((hospital) => hospital.id === destination.id);
    if (!latest) return;
    destination = latest;
    renderRoute();
  });
  renderRoute();
  if (navigator.geolocation) {
    navigator.geolocation.getCurrentPosition((position) => {
      start = { name: "My Current GPS Location", lat: position.coords.latitude, lng: position.coords.longitude };
      setSelectDropdownValue(document.querySelector("#rescueStart"), "gps");
      renderRoute();
    }, () => {
      setSelectDropdownValue(document.querySelector("#rescueStart"), "0");
    }, { enableHighAccuracy: true, timeout: 10000, maximumAge: 30000 });
  }
}

function openAdvanced(app, hospital, startPoint, routeEta, onSubmitted) {
  const locked = isErAdmissionLocked(hospital);
  const detected = areaService.detectArea(startPoint?.lat, startPoint?.lng, startPoint?.name);
  app.openModal(`
    <div class="modal-backdrop">
      <section class="panel triage-modal">
        <div class="panel-header"><h2>Advanced Pre-Arrival Digital Triage</h2><button type="button" class="secondary-button" data-close-modal>Close</button></div>
        <form id="advancedTriageForm" class="panel-body">
          ${locked ? `<div class="diversion-warning" style="margin-bottom:12px"><strong>ER Admission Locked:</strong> ${securityService.sanitize(hospital.name)} is at full ER capacity. Select an open hospital before submitting an ER pre-arrival triage packet.</div>` : ""}
          <div class="field-grid">
            <div class="field"><label>Age (years)</label><input name="age" type="number" min="0" max="120" required></div>
            <div class="field"><label>Sex</label><select name="sex"><option>Prefer not to state</option><option>Female</option><option>Male</option><option>Other</option></select></div>
            <div class="field"><label>Weight (kg)</label><input name="weight" type="number" min="0.5" max="400" step="0.1"></div>
            <div class="field"><label>Height (cm)</label><input name="height" type="number" min="30" max="250" step="0.1"></div>
            <div class="field full"><label>Chief complaint</label><select name="complaint"><option>Chest pain</option><option>Breathing difficulty</option><option>Trauma / injury</option><option>Fever / infection</option><option>Neurologic concern</option><option>Pregnancy / maternity</option><option>Other</option></select></div>
            <div class="field"><label>Pain scale (1–10)</label><input name="pain" type="number" min="1" max="10" value="1"></div>
            <div class="field"><label>Consciousness (AVPU)</label><select name="avpu"><option>Alert</option><option>Voice</option><option>Pain</option><option>Unresponsive</option></select></div>
            <div class="field"><label>Blood pressure (mmHg)</label><input name="bp" pattern="[0-9]{2,3}/[0-9]{2,3}" placeholder="120/80" required></div>
            <div class="field"><label>Heart rate (bpm)</label><input name="hr" type="number" min="20" max="240" required></div>
            <div class="field"><label>Respiratory rate (/min)</label><input name="rr" type="number" min="1" max="80" required></div>
            <div class="field"><label>SpO₂ (%)</label><input name="spo2" type="number" min="50" max="100" required></div>
            <div class="field"><label>Temperature (°C)</label><input name="temperature" type="number" min="25" max="45" step="0.1" required></div>
            <div class="field"><label>Glasgow Coma Scale (3–15)</label><input name="gcs" type="number" min="3" max="15" required></div>
            <div class="field"><label>ESI / acuity level</label><select name="esi"><option value="1">Level 1 · Resuscitation</option><option value="2">Level 2 · Emergent</option><option value="3" selected>Level 3 · Urgent</option><option value="4">Level 4 · Less urgent</option><option value="5">Level 5 · Non-urgent</option></select></div>
            <div class="field"><label>Response area (Valenzuela)</label><input name="responseArea" value="${securityService.sanitize(detected.area)}" readonly></div>
            <div class="field full" id="mortalityRiskPreview" style="padding:10px 12px;border:1px solid var(--border-light);border-radius:8px;background:var(--surface)">
              <div class="session-row"><strong>Mortality / Fatality Risk Assessment</strong><span class="status-badge available">Low Risk (Score 0)</span></div>
              <small style="color:var(--slate)">Enter vitals and ESI level to compute real-time pre-hospital mortality risk.</small>
            </div>
            <div class="field full"><label>Pre-hospital interventions</label><textarea name="interventions" maxlength="500" rows="2" placeholder="Interventions performed"></textarea></div>
            <div class="field full"><label>Clinical handoff notes (no name, ID, or address)</label><textarea name="notes" maxlength="1000" rows="3" placeholder="Relevant clinical handoff details"></textarea></div>
            <div class="field full"><label>Target facility</label><input value="${securityService.sanitize(hospital.name)}" readonly></div>
          </div>
          <p class="notice" style="margin:12px 0">This prototype stores handoff data in this browser's local storage. Do not include patient identifiers.</p>
          <button class="primary-button" type="submit" ${locked ? "disabled" : ""}>${locked ? "ER Admission Locked" : "Submit pre-arrival triage"}</button>
        </form>
      </section>
    </div>
  `);
  const form = document.querySelector("#advancedTriageForm");
  const riskPreview = document.querySelector("#mortalityRiskPreview");
  const updateRiskPreview = () => {
    const data = Object.fromEntries(new FormData(form));
    const assessment = riskService.assessMortalityRisk({
      age: data.age,
      bp: data.bp,
      hr: data.hr,
      rr: data.rr,
      spo2: data.spo2,
      temperatureC: data.temperature,
      gcs: data.gcs,
      avpu: data.avpu,
      esi: data.esi
    });
    riskPreview.innerHTML = `
      <div class="session-row"><strong>Mortality / Fatality Risk Assessment</strong><span class="status-badge ${assessment.badgeClass}">${securityService.sanitize(assessment.tier)} (Score ${assessment.score})</span></div>
      <small style="color:var(--slate)">${assessment.triggers.length ? `Triggers: ${securityService.sanitize(assessment.triggers.join(" · "))}` : "No critical vital-sign triggers detected."}</small>
    `;
  };
  form.addEventListener("input", updateRiskPreview);
  form.addEventListener("change", updateRiskPreview);
  form.addEventListener("submit", (event) => {
    event.preventDefault();
    if (isErAdmissionLocked(hospital)) {
      app.toast(`${hospital.name} ER admission is locked. Select an accepting facility.`);
      return;
    }
    const data = Object.fromEntries(new FormData(event.currentTarget));
    const mortalityRisk = riskService.assessMortalityRisk({
      age: data.age,
      bp: data.bp,
      hr: data.hr,
      rr: data.rr,
      spo2: data.spo2,
      temperatureC: data.temperature,
      gcs: data.gcs,
      avpu: data.avpu,
      esi: data.esi
    });
    const entry = {
      id: securityService.transactionNumber(),
      source: "Ambulance",
      hospitalId: hospital.id,
      hospitalName: hospital.name,
      responseArea: detected.area,
      age: safeNumber(data.age),
      sex: data.sex,
      weightKg: data.weight ? safeNumber(data.weight) : null,
      heightCm: data.height ? safeNumber(data.height) : null,
      complaint: data.complaint,
      pain: safeNumber(data.pain),
      avpu: data.avpu,
      bp: data.bp,
      hr: safeNumber(data.hr),
      rr: safeNumber(data.rr),
      spo2: safeNumber(data.spo2),
      temperatureC: safeNumber(data.temperature),
      gcs: safeNumber(data.gcs),
      esi: safeNumber(data.esi),
      mortalityRisk,
      preHospitalInterventions: data.interventions.trim(),
      notes: data.notes.trim(),
      eta: safeNumber(routeEta),
      severity: `ESI ${data.esi}`,
      status: "En Route",
      createdAt: new Date().toISOString()
    };
    if (!storageService.addTriage(entry)) {
      app.toast("Unable to save the triage packet in local storage.");
      return;
    }
    storageService.addAreaLog({
      area: detected.area,
      eventType: "RESCUE_TRIAGE",
      actor: "rescue",
      facilityName: hospital.name,
      detail: `${entry.id} · ${mortalityRisk.tier} (Score ${mortalityRisk.score})`,
      lat: startPoint?.lat ?? null,
      lng: startPoint?.lng ?? null
    });
    onSubmitted?.(entry);
    securityService.audit("ADVANCED_TRIAGE_SUBMITTED", "rescue", `${entry.id} (${mortalityRisk.tier}) from ${detected.area} sent to ${hospital.name}`);
    app.closeModal();
    app.toast(`${entry.id} (${mortalityRisk.tier}) submitted to ${hospital.name}.`);
  });
}
