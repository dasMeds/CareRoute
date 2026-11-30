import { icon, mobileIcon } from "../../assets/icons.js";
import { isErAdmissionLocked } from "../data/hospitals.js";
import { mapService } from "../services/mapService.js";
import { storageService } from "../services/storageService.js";
import { securityService } from "../services/securityService.js";
import { areaService } from "../services/areaService.js";
import { createVoiceSearchController, VoiceNavigator, isArriveStep, resolveStepIndexByProgress } from "../services/voiceService.js";
import { setSelectDropdownValue } from "../components/selectDropdown.js";
import { attachMobileSheetDrag } from "../components/mobileSheet.js";

const COMPLAINTS = ["Chest pain", "Breathing difficulty", "Trauma / injury", "Fever / infection", "Neurologic concern", "Pregnancy / maternity", "Other"];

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

function complaintSpecialty(complaint, age) {
  if (complaint === "Chest pain") return "Cardiology";
  if (complaint === "Breathing difficulty") return "Emergency";
  if (complaint === "Trauma / injury") return "Trauma";
  if (complaint === "Fever / infection") return Number(age) < 18 ? "Pediatrics" : "General Medicine";
  if (complaint === "Neurologic concern") return "Neurology";
  if (complaint === "Pregnancy / maternity") return "OB-GYN";
  return "";
}

export function renderPatient() {
  const hospitals = storageService.getHospitals();
  const specialties = [...new Set(hospitals.flatMap((hospital) => hospital.specialties || []))].sort();
  const diagnostics = [...new Set(hospitals.flatMap((hospital) => hospital.diagnostics || []))].sort();
  return `
    <section class="page" data-role-page="patient">
      <div class="page-header">
        <div><h1>Public Capacity Search</h1><p>Compare listed Valenzuela facilities and prepare a privacy-minimized pre-arrival record.</p></div>
        <button type="button" class="secondary-button" data-open-triage>${icon("shield", 16)} Basic patient triage</button>
      </div>
      <div class="filter-bar" aria-label="Facility filters">
        <div class="mobile-search-row">
          <div class="mobile-search-field">
            <span class="mobile-search-icon">${mobileIcon("search", 18)}</span>
            <input id="patientSearch" type="search" placeholder="Search facility, address, or specialty" aria-label="Search facilities">
            <button type="button" class="mobile-search-clear" aria-label="Clear facility search" hidden>${mobileIcon("x", 16)}</button>
            <button type="button" class="voice-search-button" id="patientVoiceSearch" data-voice-search aria-label="Voice search facilities" aria-pressed="false" title="Voice search">${mobileIcon("mic", 18)}</button>
          </div>
          <button type="button" class="mobile-triage-button" data-open-triage aria-label="Basic patient triage" title="Basic patient triage">${mobileIcon("shield-check", 20)}</button>
        </div>
        <div class="mobile-filter-pills" role="group" aria-label="Quick facility filters">
          <button type="button" class="mobile-filter-pill is-active" data-quick-filter="all" aria-pressed="true">All</button>
          <button type="button" class="mobile-filter-pill" data-quick-filter="hospital" aria-pressed="false">Hospital</button>
          <button type="button" class="mobile-filter-pill" data-quick-filter="trauma" aria-pressed="false">ER / Trauma</button>
          <button type="button" class="mobile-filter-pill" data-quick-filter="clinic" aria-pressed="false">Clinic</button>
          <button type="button" class="mobile-filter-pill" data-quick-filter="ct-scan" aria-pressed="false">CT Scan</button>
        </div>
        <div class="filter-select"><select id="patientCategory" aria-label="Filter by category"><option value="">All categories</option><option>Hospital</option><option>Clinic / Lying-in</option><option>Health Center</option></select></div>
        <div class="filter-select"><select id="patientSpecialty" aria-label="Filter by specialty"><option value="">All specialties</option>${specialties.map((specialty) => `<option>${securityService.sanitize(specialty)}</option>`).join("")}</select></div>
        <div class="filter-select"><select id="patientEquipment" aria-label="Filter by equipment or diagnostics"><option value="">All equipment & diagnostics</option>${diagnostics.map((item) => `<option>${securityService.sanitize(item)}</option>`).join("")}</select></div>
        <div class="filter-select"><select id="patientStatus" aria-label="Filter by availability"><option value="">All availability</option><option>Available</option><option>Moderate</option><option>Full / Diverting</option></select></div>
        <div class="filter-select"><select id="patientSort" aria-label="Sort facilities"><option value="recommended">Recommended</option><option value="closest">Closest · fastest ETA</option><option value="least-occupied">Least occupied</option></select></div>
      </div>
      <div class="mobile-navigation-banner" id="patientMobileBanner" aria-live="polite" aria-hidden="true"></div>
      <div class="toolbar map-workflow-bar">
        <label class="inline-field start-point-field" aria-label="Starting point">
          <span class="start-pin-icon" aria-hidden="true">${mobileIcon("map-pin", 16)}</span>
          <select id="patientStart" aria-label="Starting point"><option value="gps">My Current GPS Location</option>${mapService.startingPoints.map((point, index) => `<option value="${index}">${securityService.sanitize(point.name)}</option>`).join("")}</select>
        </label>
        <span class="traffic-note">Route services receive coordinates only. Do not enter identifying patient details in notes.</span>
      </div>
      <div class="map-layout">
        <div>
          <div id="patientMap" class="map-container"></div>
          <div class="navigation-summary panel" id="patientRoutePreview"></div>
        </div>
        <aside class="panel route-panel">
          <button type="button" class="route-panel-handle" aria-label="Drag down to collapse route panel" aria-expanded="true"></button>
          <div class="mobile-sheet-summary is-hidden" id="patientMobileRouteSummary">
            <div class="mobile-route-metrics">
              <div><small>ARRIVAL</small><strong data-patient-route-arrival>—</strong></div>
              <div><small>MINUTES</small><strong data-patient-route-minutes>—</strong></div>
              <div><small>DISTANCE</small><strong data-patient-route-distance>—</strong></div>
            </div>
            <div class="mobile-route-actions">
              <button type="button" class="primary-button" id="patientMobileRouteToggle"><span data-patient-toggle-icon>${mobileIcon("navigation", 18)}</span><span data-patient-toggle-label>Start Navigation</span></button>
              <button type="button" class="secondary-button" id="patientMobileSheetListToggle">${mobileIcon("route", 18)}<span>Facilities</span></button>
            </div>
          </div>
          <div class="panel-header"><h2>Facilities</h2><span id="patientCount" class="status-badge available">0 results</span></div>
          <div id="patientHospitalList" class="panel-body hospital-list"></div>
        </aside>
      </div>
      <button type="button" class="nav-recenter-pill" id="patientNavRecenterPill" aria-label="Re-center navigation camera" hidden>${mobileIcon("locate-fixed", 16)}<span>Re-center</span></button>
      <div class="mobile-map-controls" role="group" aria-label="Map controls">
        <button type="button" class="mobile-map-control voice-mute-button" id="patientVoiceMute" data-voice-mute aria-label="Mute voice navigation" aria-pressed="false" title="Voice navigation on">${mobileIcon("volume-2", 20)}</button>
        <button type="button" class="mobile-map-control" data-mobile-map-gps aria-label="Re-center on GPS location" title="Re-center GPS">${mobileIcon("locate-fixed", 20)}</button>
        <button type="button" class="mobile-map-control ${mapService.mapStyle === "satellite" ? "is-active" : ""}" data-mobile-map-layer aria-label="Switch map layer" aria-pressed="${mapService.mapStyle === "satellite"}" title="Map layer">${mobileIcon("layers", 20)}</button>
        <button type="button" class="mobile-map-control" data-mobile-sheet-toggle aria-label="Open facility overview" aria-expanded="false" title="Route overview">${mobileIcon("route", 20)}</button>
      </div>
    </section>
  `;
}

export function initPatient(app) {
  let hospitals = storageService.getHospitals();
  let selected = hospitals[0];
  let start = mapService.startingPoints[0];
  let activeTriage = null;
  let routeRequest = 0;
  let routeResult = null;
  let timer = null;
  let navigationState = "idle";
  let stepIndex = 0;
  let lastSpokenStepIndex = -1;
  let arrivalSpoken = false;
  let mobileBannerMarkup = "";
  const voiceNavigator = new VoiceNavigator();
  const list = document.querySelector("#patientHospitalList");
  const map = document.querySelector("#patientMap");
  const routePreview = document.querySelector("#patientRoutePreview");
  const mobileBanner = document.querySelector("#patientMobileBanner");
  const mobileRouteSummary = document.querySelector("#patientMobileRouteSummary");
  const navRecenterPill = document.querySelector("#patientNavRecenterPill");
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
    const bannerExpandButton = mobileBanner?.querySelector("[data-patient-sheet-expand]");
    bannerExpandButton?.setAttribute("aria-expanded", String(!collapsed));
    bannerExpandButton?.setAttribute("aria-label", `${collapsed ? "Show" : "Hide"} facilities and route`);
  };
  attachMobileSheetDrag(routePanelHandle, routePanel, (offsetY, threshold) => {
    if (offsetY > threshold) setRoutePanelCollapsed(true);
    else if (offsetY < -threshold) setRoutePanelCollapsed(false);
  }, () => setRoutePanelCollapsed(!routePanel.classList.contains("is-collapsed")));
  if (window.matchMedia("(max-width: 1023px)").matches) setRoutePanelCollapsed(true);
  setSelectDropdownValue(document.querySelector("#patientStart"), "0");

  function getRoute(hospital) {
    return mapService.route(start, hospital).primary;
  }

  function availabilityStatus(hospital) {
    if (hospital.available <= 0) return "Full / Diverting";
    return hospital.status;
  }

  function hospitalCard(hospital) {
    const fill = hospital.total ? Math.round((hospital.available / hospital.total) * 100) : 0;
    const status = availabilityStatus(hospital);
    const statusClass = status === "Available" ? "available" : status === "Moderate" ? "moderate" : "full";
    const route = getRoute(hospital);
    const locked = isErAdmissionLocked(hospital);
    const openDiagnostics = (hospital.diagnostics || []).filter((item) => hospital.diagnosticAvailability?.[item] !== false);
    const matched = activeTriage && activeTriage.specialty &&
      hospital.specialties.includes(activeTriage.specialty) &&
      hospital.specialtyAvailability?.[activeTriage.specialty] !== false &&
      hospital.available > 0;
    return `
      <article class="hospital-card ${selected?.id === hospital.id ? "selected" : ""} ${matched ? "triage-match" : ""}" data-hospital-id="${securityService.sanitize(hospital.id)}">
        <div class="hospital-title"><div><h3>${securityService.sanitize(hospital.name)}</h3><div class="hospital-address">${securityService.sanitize(hospital.address)}</div></div><span class="status-badge ${statusClass}">${locked ? "ER Locked" : status}</span></div>
        ${matched ? '<span class="match-label">Matches triage specialty · accepting beds listed</span>' : ""}
        ${locked && openDiagnostics.length ? '<span class="match-label" style="background:#EFF6FF;color:#1D4ED8">ER Full · Diagnostics Open</span>' : ""}
        <div class="capacity-row"><strong>${hospital.available}/${hospital.total}</strong><span>${fill}% available · ${route.distanceKm.toFixed(1)} km · ${route.eta} min</span></div>
        <div class="occupancy"><div class="occupancy-fill ${statusClass}" style="width:${fill}%"></div></div>
        <small>${(hospital.specialties || []).map((item) => `${securityService.sanitize(item)}${hospital.specialtyAvailability?.[item] === false ? " · unavailable" : ""}`).join(" · ")}</small>
        ${(hospital.diagnostics || []).length ? `<small style="display:block;margin-top:4px;color:var(--slate)"><strong>Diagnostics:</strong> ${hospital.diagnostics.map((item) => `${securityService.sanitize(item)}${hospital.diagnosticAvailability?.[item] === false ? " (off)" : ""}`).join(" · ")}</small>` : ""}
      </article>`;
  }

  function renderList() {
    hospitals = storageService.getHospitals();
    const search = document.querySelector("#patientSearch").value.trim().toLowerCase();
    const category = document.querySelector("#patientCategory").value;
    const status = document.querySelector("#patientStatus").value;
    const specialty = document.querySelector("#patientSpecialty").value;
    const equipment = document.querySelector("#patientEquipment")?.value || "";
    const sort = document.querySelector("#patientSort").value;
    const results = hospitals.filter((hospital) =>
      (!search || `${hospital.name} ${hospital.address} ${hospital.barangay || ""} ${(hospital.specialties || []).join(" ")} ${(hospital.diagnostics || []).join(" ")}`.toLowerCase().includes(search)) &&
      (!category || hospital.category === category) &&
      (!status || availabilityStatus(hospital) === status) &&
      (!specialty || ((hospital.specialties || []).includes(specialty) && hospital.specialtyAvailability?.[specialty] !== false)) &&
      (!equipment || ((hospital.diagnostics || []).includes(equipment) && hospital.diagnosticAvailability?.[equipment] !== false))
    );
    const eta = (hospital) => getRoute(hospital).eta;
    if (sort === "closest") {
      results.sort((a, b) => eta(a) - eta(b) || getRoute(a).distanceKm - getRoute(b).distanceKm);
    } else if (sort === "least-occupied") {
      results.sort((a, b) => (b.available / Math.max(1, b.total)) - (a.available / Math.max(1, a.total)) || b.available - a.available);
    } else {
      const score = (hospital) => {
        const availability = hospital.available / Math.max(1, hospital.total);
        const freeBedScore = Math.min(1, hospital.available / 10);
        const etaScore = 1 / (1 + eta(hospital));
        const erWeight = hospital.category === "Hospital" ? 1 : 0.25;
        const triageMatch = activeTriage?.specialty && hospital.specialties.includes(activeTriage.specialty) ? 0.3 : 0;
        const open = hospital.available > 0 && availabilityStatus(hospital) !== "Full / Diverting";
        const bedAndRouteScore = availability * 0.4 + freeBedScore * 0.35 + etaScore * 0.25;
        return (open ? bedAndRouteScore * erWeight + etaScore * 0.15 * (1 - erWeight) : -1) + triageMatch;
      };
      results.sort((a, b) => score(b) - score(a));
    }
    list.innerHTML = results.map(hospitalCard).join("") || '<p>No facilities match the selected filters.</p>';
    document.querySelector("#patientCount").textContent = `${results.length} results`;
  }

  function syncVoiceMuteButtons() {
    const muted = voiceNavigator.isMuted();
    const label = muted ? "Unmute voice navigation" : "Mute voice navigation";
    const title = muted ? "Voice muted" : "Voice navigation on";
    const mobileButton = document.querySelector("#patientVoiceMute");
    if (mobileButton) {
      mobileButton.innerHTML = mobileIcon(muted ? "volume-x" : "volume-2", 20);
      mobileButton.classList.toggle("is-muted", muted);
      mobileButton.setAttribute("aria-pressed", String(muted));
      mobileButton.setAttribute("aria-label", label);
      mobileButton.title = title;
    }
    const desktopButton = document.querySelector("#patientVoiceMuteDesktop");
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

  function syncNavigationChrome(isNavigating, isFollowingUser) {
    page.classList.toggle("is-navigating", Boolean(isNavigating));
    if (!navRecenterPill) return;
    const shouldShow = Boolean(isNavigating && !isFollowingUser);
    navRecenterPill.hidden = !shouldShow;
    navRecenterPill.classList.toggle("is-visible", shouldShow);
  }

  function renderMobileNavigationBanner() {
    if (!mobileBanner) return;
    if (navigationState !== "running" || !routeResult?.primary?.steps?.length) {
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
          <small>NEXT STEP</small>
          <strong>${securityService.sanitize(currentStep.instruction)}</strong>
          <span>${securityService.sanitize(currentStep.road || "Valenzuela road")} · ${Number(currentStep.distanceKm || 0).toFixed(1)} km</span>
        </div>
        <button type="button" class="mobile-navigation-expand" data-patient-sheet-expand aria-label="Show facilities and route" aria-expanded="${String(!routePanel.classList.contains("is-collapsed"))}">${mobileIcon("chevron-up", 18)}</button>
      </div>
      <div class="mobile-maneuver-preview" aria-hidden="true">${previewSteps.map((step) => `<span class="maneuver-icon">${maneuverIconMarkup(step)}</span>`).join("")}</div>`;
    if (markup !== mobileBannerMarkup) {
      mobileBanner.innerHTML = markup;
      mobileBannerMarkup = markup;
    }
    mobileBanner.classList.add("is-visible");
    mobileBanner.setAttribute("aria-hidden", "false");
  }

  function renderMobileRouteSummary() {
    if (!mobileRouteSummary) return;
    if (!routeResult) {
      mobileRouteSummary.classList.add("is-hidden");
      return;
    }
    const progress = mapService.currentNavigation?.progress || 0;
    const remainKm = Math.max(0, routeResult.primary.distanceKm * (1 - progress));
    const remainEta = Math.max(0, Math.ceil(routeResult.primary.eta * (1 - progress)));
    const arrival = new Date(Date.now() + remainEta * 60000).toLocaleTimeString([], { hour: "numeric", minute: "2-digit" });
    mobileRouteSummary.querySelector("[data-patient-route-arrival]").textContent = arrival;
    mobileRouteSummary.querySelector("[data-patient-route-minutes]").textContent = `${remainEta}`;
    mobileRouteSummary.querySelector("[data-patient-route-distance]").textContent = `${remainKm.toFixed(1)} km`;
    const toggle = mobileRouteSummary.querySelector("#patientMobileRouteToggle");
    const running = navigationState === "running";
    toggle.className = running ? "danger-button" : "primary-button";
    toggle.querySelector("[data-patient-toggle-icon]").innerHTML = mobileIcon(running ? "rotate-ccw" : "navigation", 18);
    toggle.querySelector("[data-patient-toggle-label]").textContent = running ? "End Route" : "Start Navigation";
    mobileRouteSummary.classList.remove("is-hidden");
  }

  function renderPatientRoutePreview() {
    if (!routeResult) return;
    const progress = mapService.currentNavigation?.progress || 0;
    const remainKm = Math.max(0, routeResult.primary.distanceKm * (1 - progress));
    const remainEta = Math.max(0, Math.ceil(routeResult.primary.eta * (1 - progress)));
    const steps = routeResult.primary.steps || [];
    const currentStep = steps[Math.min(stepIndex, Math.max(0, steps.length - 1))];
    const diversion = selected.available <= 0 || selected.status === "Full / Diverting";
    const closest = storageService.getHospitals().filter((hospital) => hospital.available > 0 && hospital.id !== selected.id)
      .sort((a, b) => getRoute(a).eta - getRoute(b).eta)[0];
    const running = navigationState === "running";
    const muted = voiceNavigator.isMuted();

    routePreview.innerHTML = `
      <div class="panel-body">
        ${diversion ? `<div class="diversion-warning"><strong>Facility is Full / Diverting.</strong> ${closest ? `Nearest accepting alternative: ${securityService.sanitize(closest.name)} (${getRoute(closest).eta} min).` : "No accepting alternatives are listed."}</div>` : ""}
        <div class="session-row"><div><strong>Route to ${securityService.sanitize(selected.name)}</strong><small>${running ? "Turn-by-turn navigation active" : routeResult.source === "TomTom" ? `TomTom live traffic route${routeResult.primary.trafficDelayMin ? ` · +${routeResult.primary.trafficDelayMin} min delay` : ""}` : routeResult.source === "OSRM" ? "OSRM street route" : "Offline Valenzuela road-grid estimate"}</small></div><span class="status-badge ${routeResult.trafficMode === "live" ? "available" : "moderate"}">${routeResult.trafficMode === "live" ? "Live Traffic Active" : "Offline Estimate"}</span></div>
        <div class="grid-2 route-metrics" style="margin-top:8px"><div class="metric"><span>Distance</span><strong>${remainKm.toFixed(1)} km</strong></div><div class="metric"><span>ETA</span><strong>${remainEta} min</strong></div></div>
        ${running && currentStep ? `<div class="current-instruction"><span class="maneuver-icon" aria-hidden="true">${maneuverIconMarkup(currentStep)}</span><div><small>NEXT STEP</small><strong>${securityService.sanitize(currentStep.instruction)}</strong><small>${securityService.sanitize(currentStep.road || "Valenzuela road")} · ${Number(currentStep.distanceKm || 0).toFixed(1)} km</small></div></div>` : ""}
        <div class="navigation-controls">
          <button type="button" class="${running ? "danger-button" : "primary-button"}" id="patientNavToggle">${running ? "End Route" : "Start Navigation"}</button>
          <button type="button" class="secondary-button voice-mute-inline ${muted ? "is-muted" : ""}" id="patientVoiceMuteDesktop" data-voice-mute aria-label="${muted ? "Unmute" : "Mute"} voice navigation" aria-pressed="${muted}" title="${muted ? "Voice muted" : "Voice navigation on"}">${mobileIcon(muted ? "volume-x" : "volume-2", 16)}<span>${muted ? "Muted" : "Voice"}</span></button>
        </div>
        <small class="traffic-note">${routeResult.source === "TomTom" ? "Live traffic flow overlay and real-time ETA powered by TomTom Traffic API." : routeResult.trafficMode === "live" ? "Traffic flow enhanced with TomTom live speed telemetry." : "Traffic and route are estimates; offline mode uses time-of-day corridor telemetry."}</small>
        <ol class="step-list">${steps.slice(0, 4).map((step, idx) => `<li class="${running && idx === stepIndex ? "current-step" : ""}">${securityService.sanitize(step.instruction)} · ${Number(step.distanceKm || 0).toFixed(1)} km</li>`).join("")}</ol>
      </div>`;

    document.querySelector("#patientNavToggle")?.addEventListener("click", toggleNavigation);
    document.querySelector("#patientVoiceMuteDesktop")?.addEventListener("click", toggleVoiceMute);
    renderMobileNavigationBanner();
    renderMobileRouteSummary();
  }

  function clearNavigationTimer() {
    if (timer) clearInterval(timer);
    timer = null;
  }

  function syncNavigationProgress() {
    if (!routeResult) return;
    const progress = mapService.currentNavigation?.progress || 0;
    const steps = routeResult.primary.steps || [];
    const previousStepIndex = stepIndex;
    stepIndex = resolveStepIndexByProgress(steps, routeResult.primary.distanceKm, progress);
    const direction = steps[stepIndex];

    if (progress >= 1) {
      navigationState = "complete";
      clearNavigationTimer();
      mapService.stopGpsTracking();
      mapService.stopNavigationCamera({ fitOverview: true });
      if (!arrivalSpoken) {
        arrivalSpoken = true;
        voiceNavigator.announceArrival(selected.name);
      }
      renderPatientRoutePreview();
      return;
    }

    if (stepIndex !== previousStepIndex && stepIndex !== lastSpokenStepIndex && direction && !isArriveStep(direction)) {
      lastSpokenStepIndex = stepIndex;
      voiceNavigator.announceStep(direction);
    }
    renderPatientRoutePreview();
  }

  function stopNavigation({ fitOverview = true } = {}) {
    clearNavigationTimer();
    voiceNavigator.cancel();
    mapService.stopGpsTracking();
    navigationState = "idle";
    stepIndex = 0;
    lastSpokenStepIndex = -1;
    arrivalSpoken = false;
    mapService.updateProgress(0);
    mapService.stopNavigationCamera({ fitOverview });
    renderPatientRoutePreview();
  }

  function startNavigation() {
    if (!routeResult) return;
    navigationState = "running";
    arrivalSpoken = false;
    if (window.matchMedia("(max-width: 1023px)").matches) setRoutePanelCollapsed(true);
    if ((mapService.currentNavigation?.progress || 0) >= 1) {
      mapService.updateProgress(0);
      stepIndex = 0;
    }
    const prior = mapService.currentNavigation?.progress || 0;
    const increment = 1 / 28;
    if (prior === 0) mapService.updateProgress(0.005);
    const activeProgress = mapService.currentNavigation?.progress || 0;
    const steps = routeResult.primary.steps || [];
    stepIndex = resolveStepIndexByProgress(steps, routeResult.primary.distanceKm, activeProgress);
    lastSpokenStepIndex = stepIndex;
    const remainingEta = Math.max(1, Math.ceil(routeResult.primary.eta * (1 - activeProgress)));
    if (document.querySelector("#patientStart")?.value === "gps") {
      mapService.startGpsTracking();
    }
    mapService.startNavigationCamera({ duration: 850 });
    voiceNavigator.announceStart(selected.name, remainingEta, steps[stepIndex]);
    renderPatientRoutePreview();

    clearNavigationTimer();
    timer = setInterval(() => {
      if (!map.isConnected || app.currentRole !== "patient") {
        clearNavigationTimer();
        voiceNavigator.cancel();
        mapService.stopGpsTracking();
        mapService.stopNavigationCamera({ fitOverview: false });
        return;
      }
      const progress = Math.min(1, (mapService.currentNavigation?.progress || 0) + increment);
      mapService.updateProgress(progress);
      syncNavigationProgress();
    }, 1000);
  }

  function toggleNavigation() {
    if (navigationState === "running") stopNavigation({ fitOverview: true });
    else startNavigation();
  }

  async function updateRoute(options = {}) {
    const request = ++routeRequest;
    clearNavigationTimer();
    voiceNavigator.cancel();
    mapService.stopGpsTracking();
    if (mapService.isNavigating) {
      mapService.stopNavigationCamera({ fitOverview: false });
    }
    navigationState = "idle";
    stepIndex = 0;
    lastSpokenStepIndex = -1;
    arrivalSpoken = false;

    const route = await mapService.calculateRoute(start, selected);
    if (request !== routeRequest || !map.isConnected) return;
    if (!route.primary.steps?.length) {
      route.primary.steps = [{ maneuver: "depart", instruction: "Proceed to the destination", road: "Local roads", distanceKm: route.primary.distanceKm }];
    }
    routeResult = route;
    await mapService.render(map, { start, destination: selected, showCard: Boolean(options.showCard) });
    if (request !== routeRequest) return;
    renderPatientRoutePreview();
  }

  function selectStart(index) {
    start = mapService.startingPoints[index];
    renderList();
    updateRoute();
  }

  function useGps() {
    if (!navigator.geolocation) {
      app.toast("Location services are unavailable. Choose a Valenzuela landmark instead.");
      return;
    }
    navigator.geolocation.getCurrentPosition((position) => {
      start = { name: "My Current GPS Location", lat: position.coords.latitude, lng: position.coords.longitude };
      setSelectDropdownValue(document.querySelector("#patientStart"), "gps");
      renderList();
      updateRoute();
    }, () => {
      const landmarkIndex = mapService.startingPoints.indexOf(start);
      setSelectDropdownValue(document.querySelector("#patientStart"), String(landmarkIndex >= 0 ? landmarkIndex : 0));
      app.toast("Location permission denied or unavailable. Choose a Valenzuela landmark instead.");
    }, { enableHighAccuracy: true, timeout: 10000, maximumAge: 30000 });
  }

  function applyQuickFilter(filter) {
    const categorySelect = document.querySelector("#patientCategory");
    const specialtySelect = document.querySelector("#patientSpecialty");
    const equipmentSelect = document.querySelector("#patientEquipment");
    const category = filter === "hospital" || filter === "trauma" ? "Hospital" : filter === "clinic" ? "Clinic / Lying-in" : "";
    const traumaAvailable = Array.from(specialtySelect.options).some((option) => option.value === "Trauma" || option.textContent === "Trauma");
    const specialty = filter === "trauma" && traumaAvailable ? "Trauma" : "";
    const equipment = filter === "ct-scan" ? "CT Scan" : "";
    setSelectDropdownValue(categorySelect, category);
    setSelectDropdownValue(specialtySelect, specialty);
    if (equipmentSelect) setSelectDropdownValue(equipmentSelect, equipment);
    document.querySelectorAll("[data-quick-filter]").forEach((item) => {
      const isActive = item.dataset.quickFilter === filter;
      item.classList.toggle("is-active", isActive);
      item.setAttribute("aria-pressed", String(isActive));
    });
    renderList();
  }

  document.querySelectorAll("[data-quick-filter]").forEach((button) => {
    button.addEventListener("click", () => {
      applyQuickFilter(button.dataset.quickFilter);
    });
  });
  const patientSearch = document.querySelector("#patientSearch");
  const clearSearchButton = document.querySelector(".mobile-search-clear");
  const voiceSearchButton = document.querySelector("#patientVoiceSearch");
  patientSearch.addEventListener("input", () => {
    clearSearchButton.hidden = !patientSearch.value;
  });
  clearSearchButton.addEventListener("click", () => {
    patientSearch.value = "";
    clearSearchButton.hidden = true;
    patientSearch.focus();
    renderList();
  });
  createVoiceSearchController({
    inputEl: patientSearch,
    buttonEl: voiceSearchButton,
    onTranscript: (transcript, matchedFilter) => {
      clearSearchButton.hidden = !patientSearch.value;
      if (matchedFilter) {
        applyQuickFilter(matchedFilter);
      } else {
        renderList();
      }
    },
    onUnsupported: (message) => app.toast(message),
    onError: (message) => app.toast(message)
  });
  document.querySelector("#patientMobileRouteToggle")?.addEventListener("click", toggleNavigation);
  document.querySelector("#patientMobileSheetListToggle")?.addEventListener("click", () => {
    setRoutePanelCollapsed(false);
  });
  mobileBanner?.addEventListener("click", (event) => {
    if (event.target.closest("[data-patient-sheet-expand]")) {
      setRoutePanelCollapsed(!routePanel.classList.contains("is-collapsed"));
    }
  });
  navRecenterPill?.addEventListener("click", () => {
    mapService.recenterChaseCamera();
  });
  const handlePatientNavigationFollow = (event) => {
    if (!map.isConnected || app.currentRole !== "patient") {
      window.removeEventListener("careroute:navigation-follow", handlePatientNavigationFollow);
      return;
    }
    syncNavigationChrome(event.detail?.isNavigating, event.detail?.isFollowingUser);
  };
  window.addEventListener("careroute:navigation-follow", handlePatientNavigationFollow);
  syncNavigationChrome(mapService.isNavigating, mapService.isFollowingUser);
  document.querySelector("#patientVoiceMute")?.addEventListener("click", toggleVoiceMute);

  document.querySelector("[data-mobile-map-gps]").addEventListener("click", useGps);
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

  updateRoute();
  renderList();
  if (navigator.geolocation) {
    navigator.geolocation.getCurrentPosition((position) => {
      start = { name: "My Current GPS Location", lat: position.coords.latitude, lng: position.coords.longitude };
      setSelectDropdownValue(document.querySelector("#patientStart"), "gps");
      renderList();
      updateRoute();
    }, undefined, { enableHighAccuracy: true, timeout: 10000, maximumAge: 30000 });
  }

  ["patientSearch", "patientCategory", "patientStatus", "patientSpecialty", "patientEquipment", "patientSort"].forEach((id) =>
    document.querySelector(`#${id}`)?.addEventListener("input", renderList));
  document.querySelector("#patientStart").addEventListener("change", (event) => {
    if (event.target.value === "gps") useGps();
    else selectStart(Number(event.target.value));
  });
  list.addEventListener("click", (event) => {
    const card = event.target.closest("[data-hospital-id]");
    if (!card) return;
    selected = storageService.getHospitals().find((hospital) => hospital.id === card.dataset.hospitalId);
    renderList();
    updateRoute({ showCard: true });
  });
  map.addEventListener("hospital:select", (event) => {
    const localMatch = storageService.getHospitals().find((hospital) => hospital.id === event.detail.id);
    selected = localMatch ? { ...localMatch, photoUrl: event.detail.photoUrl || localMatch.photoUrl } : event.detail;
    renderList();
    updateRoute({ showCard: true });
  });
  window.addEventListener("careroute:data", (event) => {
    if (app.currentRole !== "patient" || !map.isConnected || event.detail.key !== storageService.keys.hospitals) return;
    hospitals = storageService.getHospitals();
    selected = hospitals.find((hospital) => hospital.id === selected.id) || hospitals[0];
    renderList();
    updateRoute();
  });
  document.querySelectorAll("[data-open-triage]").forEach((button) => button.addEventListener("click", () => openBasicTriage(app, selected, start, (triage) => {
    activeTriage = triage;
    renderList();
  })));
}

function openBasicTriage(app, hospital, startPoint, onTriage) {
  const locked = isErAdmissionLocked(hospital);
  const detected = areaService.detectArea(startPoint?.lat, startPoint?.lng, startPoint?.name);
  app.openModal(`
    <div class="modal-backdrop">
      <section class="panel triage-modal">
        <div class="panel-header"><h2>Basic Patient Triage</h2><button type="button" class="secondary-button" data-close-modal>Close</button></div>
        <form id="basicTriageForm" class="panel-body">
          ${locked ? `<div class="diversion-warning" style="margin-bottom:12px"><strong>ER Admission Locked:</strong> ${securityService.sanitize(hospital.name)} is at full ER capacity (0 beds). Select an accepting hospital before submitting an ER pre-arrival packet.</div>` : ""}
          <div class="field-grid">
            <div class="field"><label>Age (years)</label><input name="age" type="number" min="0" max="120" required></div>
            <div class="field"><label>Sex</label><select name="sex"><option>Prefer not to state</option><option>Female</option><option>Male</option><option>Other</option></select></div>
            <div class="field"><label>Weight (kg)</label><input name="weight" type="number" min="0.5" max="400" step="0.1"></div>
            <div class="field"><label>Height (cm)</label><input name="height" type="number" min="30" max="250" step="0.1"><small id="bmiValue">BMI not calculated</small></div>
            <div class="field full"><label>Chief complaint</label><select name="complaint">${COMPLAINTS.map((item) => `<option>${item}</option>`).join("")}</select></div>
            <div class="field"><label>Pain scale (1–10)</label><input name="pain" type="number" min="1" max="10" value="1"></div>
            <div class="field"><label>Consciousness (AVPU)</label><select name="avpu"><option>Alert</option><option>Voice</option><option>Pain</option><option>Unresponsive</option></select></div>
            <div class="field full"><label>Detected response area (Valenzuela City)</label><input name="responseArea" value="${securityService.sanitize(detected.area)}" readonly></div>
            <div class="field full"><label>Chief complaint notes (do not include name, ID, or address)</label><textarea name="notes" rows="3" maxlength="500" placeholder="Brief symptoms or relevant details"></textarea></div>
            <div class="field full"><label>Target facility</label><input value="${securityService.sanitize(hospital.name)}" readonly></div>
          </div>
          <p class="notice" style="margin:12px 0">This prototype does not provide medical advice or clinical triage decisions. For emergencies, contact local emergency services.</p>
          <button class="primary-button" type="submit" ${locked ? "disabled" : ""}>${locked ? "ER Admission Locked" : "Send pre-arrival packet"}</button>
        </form>
      </section>
    </div>
  `);
  const form = document.querySelector("#basicTriageForm");
  const updateBmi = () => {
    const data = new FormData(form);
    const weight = Number(data.get("weight"));
    const height = Number(data.get("height")) / 100;
    document.querySelector("#bmiValue").textContent = weight > 0 && height > 0 ? `BMI ${ (weight / (height * height)).toFixed(1) }` : "BMI not calculated";
  };
  form.elements.weight.addEventListener("input", updateBmi);
  form.elements.height.addEventListener("input", updateBmi);
  form.addEventListener("submit", (event) => {
    event.preventDefault();
    if (isErAdmissionLocked(hospital)) {
      app.toast(`${hospital.name} ER admission is locked. Please choose an open facility.`);
      return;
    }
    const data = Object.fromEntries(new FormData(form));
    const specialty = complaintSpecialty(data.complaint, data.age);
    const entry = {
      id: securityService.transactionNumber(),
      source: "Patient",
      hospitalId: hospital.id,
      hospitalName: hospital.name,
      responseArea: detected.area,
      age: Number(data.age),
      sex: data.sex,
      weightKg: data.weight ? Number(data.weight) : null,
      heightCm: data.height ? Number(data.height) : null,
      bmi: data.weight && data.height ? Number((Number(data.weight) / ((Number(data.height) / 100) ** 2)).toFixed(1)) : null,
      complaint: data.complaint,
      specialty,
      notes: data.notes.trim(),
      pain: Number(data.pain),
      avpu: data.avpu,
      severity: data.avpu === "Unresponsive" ? "High" : data.pain >= 8 ? "High" : data.pain >= 5 ? "Moderate" : "Low",
      eta: null,
      status: "Awaiting Bed",
      createdAt: new Date().toISOString()
    };
    if (!storageService.addTriage(entry)) {
      app.toast("Unable to save this packet in local storage. Please check browser storage availability.");
      return;
    }
    storageService.addAreaLog({
      area: detected.area,
      eventType: "PATIENT_TRIAGE",
      actor: "patient",
      facilityName: hospital.name,
      detail: `${entry.id} (${data.complaint})`,
      lat: startPoint?.lat ?? null,
      lng: startPoint?.lng ?? null
    });
    onTriage({ specialty });
    securityService.audit("TRIAGE_SUBMITTED", "patient", `${entry.id} submitted from ${detected.area} for ${hospital.name}`);
    app.closeModal();
    app.toast(`${entry.id} sent to ${hospital.name}.`);
  });
}
