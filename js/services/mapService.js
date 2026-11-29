// js/services/mapService.js

import { storageService } from "./storageService.js";
import { resolveCapacityStatus } from "../data/hospitals.js";
import { USER_LOCATION_ICON_URL } from "../../assets/icons.js";

const DEFAULT_TRAFFIC_API_KEY = "Td7NkxMVT7JOeJkDvMwLKPgnle0wtHrU";
const OVERPASS_API_URL = "https://overpass-api.de/api/interpreter";
const OVERPASS_RADIUS_METERS = 5000;
const OVERPASS_CACHE_TTL_MS = 5 * 60 * 1000;
const OSM_STREET_TILES_URL = "https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png";
const STREET_POSITRON_FILTER = "grayscale(0.82) contrast(0.94) brightness(1.05)";
const ESRI_WORLD_IMAGERY_URL = "https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}";
const ESRI_WORLD_TRANSPORTATION_URL = "https://server.arcgisonline.com/ArcGIS/rest/services/Reference/World_Transportation/MapServer/tile/{z}/{y}/{x}";
const ESRI_WORLD_PLACES_URL = "https://server.arcgisonline.com/ArcGIS/rest/services/Reference/World_Boundaries_and_Places/MapServer/tile/{z}/{y}/{x}";

function readInitialMapStyle() {
  try {
    const saved = typeof localStorage !== "undefined" ? localStorage.getItem("careroute.mapStyle") : "";
    return saved === "satellite" ? "satellite" : "street";
  } catch {
    return "street";
  }
}

const STARTING_POINTS = [
  { name: "PLV Maysan Campus", lat: 14.7113, lng: 120.9734 },
  { name: "Karuhatan", lat: 14.6889, lng: 120.9810 },
  { name: "Malinta", lat: 14.6962, lng: 120.9808 },
  { name: "Marulas", lat: 14.6756, lng: 120.9822 },
  { name: "Malanday", lat: 14.7165, lng: 120.9617 }
];

const NODES = {
  PLV: { lat: 14.7113, lng: 120.9734 },
  MAYSAN: { lat: 14.7052, lng: 120.9705 },
  KARUHATAN: { lat: 14.6910, lng: 120.9740 },
  MALANDAY: { lat: 14.7160, lng: 120.9620 },
  NLEX: { lat: 14.7190, lng: 120.9555 },
  POLO: { lat: 14.7280, lng: 120.9555 },
  PASO: { lat: 14.7070, lng: 120.9580 },
  MALINTA: { lat: 14.6960, lng: 120.9800 },
  MARULAS: { lat: 14.6810, lng: 120.9810 },
  SOUTH: { lat: 14.6700, lng: 120.9820 },
  GOV: { lat: 14.6910, lng: 120.9890 }
};

const EDGES = [
  ["PLV", "MAYSAN", "Maysan Rd", 32],
  ["MAYSAN", "MALANDAY", "Paso de Blas", 30],
  ["MAYSAN", "KARUHATAN", "Maysan Rd", 30],
  ["KARUHATAN", "MALANDAY", "MacArthur Highway", 35],
  ["MALANDAY", "NLEX", "NLEX", 55],
  ["NLEX", "POLO", "NLEX", 48],
  ["MALANDAY", "PASO", "Paso de Blas", 34],
  ["PASO", "POLO", "Paso de Blas", 30],
  ["KARUHATAN", "MALINTA", "MacArthur Highway", 36],
  ["MALINTA", "MARULAS", "MacArthur Highway", 34],
  ["MARULAS", "SOUTH", "MacArthur Highway", 38],
  ["KARUHATAN", "GOV", "Gov. I. Santiago St.", 32],
  ["GOV", "MALINTA", "Gov. I. Santiago St.", 30],
  ["GOV", "MARULAS", "R. Valenzuela St.", 28],
  ["PASO", "MALINTA", "Paso de Blas", 34]
];

function localTrafficScenario() {
  const hour = new Date().getHours();
  const weekday = new Date().getDay() > 0 && new Date().getDay() < 6;
  const rushHour = weekday && ((hour >= 7 && hour < 10) || (hour >= 16 && hour < 20));
  const shoulder = weekday && ((hour >= 6 && hour < 7) || (hour >= 10 && hour < 12) || (hour >= 15 && hour < 16));
  const base = rushHour ? 1.35 : shoulder ? 1.12 : 1;
  return {
    label: "Corridor traffic estimate",
    roads: {
      "MacArthur Highway": base * 1.08,
      NLEX: base,
      "Paso de Blas": base * 1.03,
      "Gov. I. Santiago St.": base * 0.96,
      "Maysan Rd": base * 0.98,
      "R. Valenzuela St.": base * 0.94
    },
    hotspots: []
  };
}

function congestionLabel(factor) {
  return factor > 1.5 ? "Heavy" : factor > 1.2 ? "Moderate" : "Smooth";
}

const finite = (value, fallback = 0) => (Number.isFinite(Number(value)) ? Number(value) : fallback);
const clamp = (value, min, max) => Math.min(max, Math.max(min, finite(value, min)));
const statusColor = (status) => (status === "Available" ? "#16a34a" : status === "Moderate" ? "#f59e0b" : "#dc2626");

function distanceKm(a, b) {
  const lat = (finite(a?.lat, 14.7011) + finite(b?.lat, 14.7011)) / 2;
  const dy = (finite(a?.lat, 14.7011) - finite(b?.lat, 14.7011)) * 111.32;
  const dx = (finite(a?.lng, 120.983) - finite(b?.lng, 120.983)) * 111.32 * Math.cos((lat * Math.PI) / 180);
  const result = Math.hypot(dx, dy);
  return Number.isFinite(result) ? result : 0.1;
}

function closestNode(point) {
  return Object.keys(NODES).reduce(
    (closest, id) => (distanceKm(point, NODES[id]) < distanceKm(point, NODES[closest]) ? id : closest),
    Object.keys(NODES)[0]
  );
}

function shortestPath(from, to, scenario, excludedEdge = "", penalizedRoads = {}) {
  const distances = Object.fromEntries(Object.keys(NODES).map((id) => [id, Infinity]));
  const previous = {};
  const visited = new Set();
  distances[from] = 0;

  while (visited.size < Object.keys(NODES).length) {
    let current = null;
    for (const id of Object.keys(NODES)) {
      if (!visited.has(id) && (current === null || distances[id] < distances[current])) current = id;
    }
    if (current === null || !Number.isFinite(distances[current]) || current === to) break;
    visited.add(current);

    EDGES.forEach(([a, b, road, speed]) => {
      if (a !== current && b !== current) return;
      const next = a === current ? b : a;
      const key = [a, b].sort().join(":");
      if (key === excludedEdge || visited.has(next)) return;
      const km = distanceKm(NODES[a], NODES[b]);
      const congestion = finite(scenario.roads?.[road], 1) * finite(penalizedRoads[road], 1);
      const weight = km / Math.max(10, finite(speed, 30) / congestion);
      const candidate = distances[current] + weight;
      if (candidate < distances[next]) {
        distances[next] = candidate;
        previous[next] = { node: current, edge: [a, b, road, speed] };
      }
    });
  }

  if (from !== to && !previous[to]) return { nodes: [from, to], edges: [], connected: false };

  const nodes = [to];
  const edges = [];
  let cursor = to;
  while (cursor !== from) {
    const step = previous[cursor];
    if (!step) break;
    edges.unshift(step.edge);
    cursor = step.node;
    nodes.unshift(cursor);
  }
  return { nodes, edges, connected: true };
}

function makeRoute(start, destination, scenario, excludedEdge = "", penalizedRoads = {}, label = "Primary route") {
  const originNode = closestNode(start);
  const destinationNode = closestNode(destination);
  const path = shortestPath(originNode, destinationNode, scenario, excludedEdge, penalizedRoads);

  if (!path.connected) {
    const directDistance = Math.max(0.2, distanceKm(start, destination) * 1.45);
    const eta = Math.max(1, Math.round((directDistance / 25) * 60));
    return {
      label,
      points: [
        { lat: finite(start?.lat, 14.7011), lng: finite(start?.lng, 120.983) },
        { lat: finite(destination?.lat, 14.7011), lng: finite(destination?.lng, 120.983) }
      ],
      segments: [{ road: "Local road", distanceKm: directDistance, speedKmh: 25, from: start, to: destination, congestion: "Smooth" }],
      distanceKm: Number(directDistance.toFixed(2)),
      eta,
      speedKmh: Number((directDistance / (eta / 60)).toFixed(1)),
      hasCongestion: false,
      steps: [{ maneuver: "depart", instruction: "Head along local road toward destination", road: "Local road", distanceKm: Number(directDistance.toFixed(2)), congestion: "Smooth" }]
    };
  }

  const points = [start, ...path.nodes.map((id) => NODES[id]), destination];
  const segments = [];
  let totalKm = 0;
  let weightedMinutes = 0;
  let hasCongestion = false;

  path.edges.forEach(([a, b, road, speed]) => {
    const km = distanceKm(NODES[a], NODES[b]);
    const congestion = finite(scenario.roads?.[road], 1);
    if (congestion > 1.2) hasCongestion = true;
    const actualSpeed = Math.max(10, finite(speed, 30) / congestion);
    totalKm += km;
    weightedMinutes += (km / actualSpeed) * 60;
    segments.push({
      road,
      distanceKm: km,
      speedKmh: actualSpeed,
      from: NODES[a],
      to: NODES[b],
      congestion: congestion > 1.45 ? "Heavy" : congestion > 1.15 ? "Moderate" : "Smooth"
    });
  });

  const connectors = distanceKm(start, NODES[originNode]) + distanceKm(destination, NODES[destinationNode]);
  totalKm += connectors;
  weightedMinutes += (connectors / 25) * 60;

  if (!Number.isFinite(totalKm) || totalKm < 0.1) totalKm = Math.max(0.3, distanceKm(start, destination) * 1.35);
  const eta = Math.max(1, Math.round(finite(weightedMinutes, totalKm * 2.5)));

  if (!segments.length) {
    segments.push({ road: "Local road", distanceKm: totalKm, speedKmh: totalKm / (eta / 60), from: start, to: destination, congestion: "Smooth" });
  }

  return {
    label,
    points: points.map((point) => ({ lat: finite(point.lat, 14.7011), lng: finite(point.lng, 120.983) })),
    segments,
    distanceKm: Number(totalKm.toFixed(2)),
    eta,
    speedKmh: Number((totalKm / Math.max(eta / 60, 1 / 60)).toFixed(1)),
    hasCongestion,
    steps: segments.map((segment, index) => ({
      maneuver: index === 0 ? "depart" : "straight",
      instruction: `${index === 0 ? "Head along" : "Continue on"} ${segment.road}`,
      road: segment.road,
      distanceKm: Number(segment.distanceKm.toFixed(2)),
      congestion: segment.congestion
    }))
  };
}

function escapeHTML(value) {
  return String(value ?? "").replace(/[&<>"']/g, (character) => ({
    "&": "&amp;",
    "<": "&lt;",
    ">": "&gt;",
    '"': "&quot;",
    "'": "&#39;"
  }[character]));
}

export function resolveOsmPhotoUrl(tags) {
  if (!tags || typeof tags !== "object") return null;

  const rawImage = typeof tags.image === "string" ? tags.image.trim() : "";
  if (rawImage.startsWith("http")) {
    return rawImage;
  }

  const rawCommons = typeof tags.wikimedia_commons === "string" ? tags.wikimedia_commons.trim() : "";
  if (rawCommons) {
    const fileName = rawCommons.replace(/^File:/i, "").trim();
    if (fileName && !/^Category:/i.test(fileName)) {
      return `https://commons.wikimedia.org/wiki/Special:FilePath/${encodeURIComponent(fileName)}?width=200`;
    }
  }

  return null;
}

export function derivePinCodeLabel(clinicName = "Hospital", code = "") {
  const cleanCode = String(code || "").trim();
  if (cleanCode && cleanCode.toUpperCase() !== "OSM") {
    return cleanCode.slice(0, 10);
  }
  const cleanName = String(clinicName || "Hospital").trim();
  const parenMatch = cleanName.match(/\(([A-Z0-9-]{2,8})\)/);
  if (parenMatch) return parenMatch[1];

  const words = cleanName
    .replace(/[^A-Za-z0-9\s]/g, " ")
    .split(/\s+/)
    .filter(Boolean);
  if (words.length >= 2) {
    const initials = words
      .filter((w) => !/^(of|the|and|in|at|de|city)$/i.test(w))
      .map((w) => w[0].toUpperCase())
      .join("")
      .slice(0, 6);
    if (initials.length >= 2) return initials;
  }
  return (words[0] || "HOSP").slice(0, 8).toUpperCase();
}

export function computeBearingDeg(from, to) {
  if (!from || !to) return 0;
  const lat1 = (finite(from.lat, 0) * Math.PI) / 180;
  const lat2 = (finite(to.lat, 0) * Math.PI) / 180;
  const dLng = ((finite(to.lng, 0) - finite(from.lng, 0)) * Math.PI) / 180;
  if (Math.abs(lat2 - lat1) < 1e-9 && Math.abs(dLng) < 1e-9) return 0;
  const y = Math.sin(dLng) * Math.cos(lat2);
  const x = Math.cos(lat1) * Math.sin(lat2) - Math.sin(lat1) * Math.cos(lat2) * Math.cos(dLng);
  return ((Math.atan2(y, x) * 180) / Math.PI + 360) % 360;
}

export function createHospitalPin(photoUrl, clinicName = "Hospital", status = "default", code = "") {
  const L = window.L;
  const safeName = escapeHTML(clinicName || "Hospital");
  const tier = resolveCapacityStatus(status);
  const modifierClass = `pin-teardrop--${tier}`;
  const pillLabel = escapeHTML(derivePinCodeLabel(clinicName, code));
  const trimmedUrl = typeof photoUrl === "string" ? photoUrl.trim() : "";
  const innerHtml = trimmedUrl
    ? `<img src="${escapeHTML(trimmedUrl)}" alt="${safeName}" loading="lazy" onerror="this.onerror=null;const fallback=document.createElement('span');fallback.className='pin-cross';fallback.setAttribute('aria-hidden','true');this.replaceWith(fallback);">`
    : `<span class="pin-cross" aria-hidden="true"></span>`;

  return L.divIcon({
    className: "custom-hospital-pin",
    html: `<div class="pin-teardrop ${modifierClass}"><div class="pin-inner">${innerHtml}</div></div><span class="pin-code-pill">${pillLabel}</span>`,
    iconSize: [56, 68],
    iconAnchor: [28, 66],
    popupAnchor: [0, -64]
  });
}

export function createUserLocationIcon(bearingDeg = 0) {
  const angle = finite(bearingDeg, 0);
  return window.L.divIcon({
    className: "user-location-pin",
    html: `<div class="user-location-marker"><span class="user-location-pulse" aria-hidden="true"></span><div class="user-location-arrow" style="transform: rotate(${angle.toFixed(1)}deg)"><img src="${escapeHTML(USER_LOCATION_ICON_URL)}" alt="" aria-hidden="true"></div></div>`,
    iconSize: [56, 56],
    iconAnchor: [28, 28],
    popupAnchor: [0, -28]
  });
}

function normalizeHospitalName(name) {
  return String(name || "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, " ")
    .trim();
}

const GENERIC_HOSPITAL_WORDS = new Set([
  "hospital", "medical", "center", "centre", "general", "clinic", "health", "station", "city", "the", "of", "and", "in"
]);

function significantHospitalTokens(name) {
  return normalizeHospitalName(name)
    .split(" ")
    .filter((token) => token.length > 1 && !GENERIC_HOSPITAL_WORDS.has(token));
}

function getLocalFacilityPhotoUrl(facility) {
  if (!facility || typeof facility !== "object") return null;
  if (typeof facility.photoUrl === "string" && facility.photoUrl.trim()) {
    return facility.photoUrl.trim();
  }
  if (typeof facility.image === "string" && facility.image.trim()) {
    return facility.image.trim();
  }
  return resolveOsmPhotoUrl(facility.tags);
}

export async function fetchWikipediaHospitalPhoto(hospitalName) {
  const cleanName = String(hospitalName || "").trim();
  if (!cleanName || /^(unnamed\s+)?hospital$/i.test(cleanName)) return null;

  const url = `https://en.wikipedia.org/w/api.php?action=query&format=json&origin=*&generator=search&gsrsearch=${encodeURIComponent(cleanName)}&gsrlimit=1&prop=pageimages&pithumbsize=200`;
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 10000);

  try {
    const response = await fetch(url, { signal: controller.signal });
    if (response.status === 429) {
      const err = new Error("Wikipedia rate limited");
      err.rateLimited = true;
      throw err;
    }
    if (!response.ok) return null;
    const payload = await response.json();
    const pages = payload?.query?.pages ? Object.values(payload.query.pages) : [];
    const thumbnailUrl = pages[0]?.thumbnail?.source;
    return typeof thumbnailUrl === "string" && thumbnailUrl.trim() ? thumbnailUrl.trim() : null;
  } finally {
    clearTimeout(timeout);
  }
}

function maneuverInstruction(type, modifier, road) {
  const direction = modifier ? ` ${modifier.replace(/-/g, " ")}` : "";
  const cleanRoad = road && road !== "Unnamed road" ? road : "local road";
  const location = ` onto ${cleanRoad}`;
  if (type === "depart") return `Head${direction}${location}`;
  if (type === "arrive") return "Arrive at destination";
  if (type === "turn") return `Turn${direction}${location}`;
  if (type === "merge") return `Merge${direction}${location}`;
  if (type === "on ramp") return `Take ramp${direction}${location}`;
  if (type === "off ramp") return `Take exit${direction}${location}`;
  if (type === "roundabout" || type === "rotary") return `Enter roundabout${direction}${location}`;
  if (type === "fork") return `Keep${direction}${location}`;
  if (type === "end of road") return `Turn${direction}${location}`;
  if (type === "new name") return `Continue${location}`;
  return `Continue on ${cleanRoad}`;
}

function normalizeOsrmRoute(route) {
  const points = (route.geometry?.coordinates || [])
    .filter((coordinate) => Array.isArray(coordinate) && Number.isFinite(Number(coordinate[0])) && Number.isFinite(Number(coordinate[1])))
    .map(([lng, lat]) => ({ lat: Number(lat), lng: Number(lng) }));

  const steps = (route.legs || []).flatMap((leg) =>
    (leg.steps || []).map((step) => {
      const type = String(step.maneuver?.type || "continue");
      const modifier = String(step.maneuver?.modifier || "");
      const road = String(step.name || "Local road");
      const meters = Math.max(0, finite(step.distance, 0));
      const durationSeconds = Math.max(0, finite(step.duration, 0));
      const speedKmh = durationSeconds > 0 ? (meters / 1000) / (durationSeconds / 3600) : 30;
      const congestionFactor = 30 / Math.max(5, speedKmh);
      const geometry = (step.geometry?.coordinates || [])
        .filter((coordinate) => Array.isArray(coordinate) && Number.isFinite(Number(coordinate[0])) && Number.isFinite(Number(coordinate[1])))
        .map(([lng, lat]) => ({ lat: Number(lat), lng: Number(lng) }));

      return {
        maneuver: type === "turn" && modifier ? `turn-${modifier}` : type,
        maneuverType: type,
        maneuverModifier: modifier,
        instruction: maneuverInstruction(type, modifier, road),
        road,
        distanceKm: Number((meters / 1000).toFixed(2)),
        durationSeconds,
        congestion: congestionLabel(congestionFactor),
        points: geometry
      };
    })
  );

  const distanceKm = Math.max(0.1, finite(route.distance, 0) / 1000);
  const eta = Math.max(1, Math.round(Math.max(0, finite(route.duration, 0)) / 60));
  const speedKmh = Number((distanceKm / (eta / 60)).toFixed(1));
  const hasCongestion = steps.some((step) => step.congestion !== "Smooth");

  return {
    points,
    segments: steps.map((step) => ({
      road: step.road,
      distanceKm: step.distanceKm,
      points: step.points,
      congestion: step.congestion
    })),
    distanceKm: Number(distanceKm.toFixed(2)),
    eta,
    speedKmh: Number.isFinite(speedKmh) ? speedKmh : 0,
    hasCongestion,
    steps: steps.length
      ? steps
      : [{
          maneuver: "arrive",
          maneuverType: "arrive",
          maneuverModifier: "",
          instruction: "Arrive at destination",
          road: "Destination",
          distanceKm: 0,
          points: []
        }]
  };
}

function applyTrafficRedirect(primary, alternative, autoReroute) {
  if (!alternative) {
    return { primary, alternative: null, rerouted: false, rerouteReason: "" };
  }

  const primaryHasTraffic = Boolean(
    primary.hasCongestion || primary.steps?.some((s) => s.congestion === "Heavy" || s.congestion === "Moderate")
  );
  const altHasLessTraffic = !alternative.hasCongestion || alternative.eta < primary.eta;

  if (autoReroute && primaryHasTraffic && altHasLessTraffic) {
    const saved = Math.max(1, primary.eta - alternative.eta);
    return {
      primary: { ...alternative, label: "Redirected (Traffic Avoided)" },
      alternative: { ...primary, label: "Congested route" },
      rerouted: true,
      rerouteReason: saved > 0 ? `Traffic ahead · ${saved} min faster` : "Traffic ahead · clearer road"
    };
  }

  return { primary, alternative, rerouted: false, rerouteReason: "" };
}

export const mapService = {
  startingPoints: STARTING_POINTS,
  mode: "auto",
  mapStyle: readInitialMapStyle(),
  autoReroute: true,
  trafficEnabled: true,
  trafficApiKey: DEFAULT_TRAFFIC_API_KEY,
  gpsWatchId: null,
  liveGpsPosition: null,
  animation: null,
  progressAnimation: null,
  currentNavigation: null,
  markerListener: null,
  leafletLoader: null,
  leafletMap: null,
  leafletBaseLayers: [],
  leafletHospitalLayer: null,
  leafletRouteLayers: [],
  overpassCache: new Map(),
  overpassInFlight: new Map(),
  lastOverpassPlaces: [],
  wikipediaPhotoCache: new Map(),
  wikipediaInFlight: new Map(),
  wikipediaQueueChain: Promise.resolve(),
  activeCardHospital: null,
  resolveOsmPhotoUrl,
  createHospitalPin,
  createUserLocationIcon,
  computeBearingDeg,
  fetchWikipediaHospitalPhoto,
  vehicleMarker: null,
  vehicleHeadingDeg: null,
  gpsAccuracyCircle: null,
  visualProgress: 0,
  forceOffline: false,
  renderToken: 0,
  routeCalculationToken: 0,

  getTrafficApiKey() {
    const candidates = [
      this.trafficApiKey,
      typeof window !== "undefined" ? window.CAREROUTE_TRAFFIC_KEY : "",
      (() => {
        try {
          return typeof localStorage !== "undefined" ? localStorage.getItem("careroute.trafficApiKey") : "";
        } catch {
          return "";
        }
      })()
    ];
    for (const raw of candidates) {
      const cleaned = String(raw || "").trim();
      if (cleaned && cleaned !== "YOUR_TOMTOM_API_KEY") return cleaned;
    }
    return "";
  },

  setTrafficApiKey(apiKey) {
    this.trafficApiKey = String(apiKey || "").trim();
    try {
      if (this.trafficApiKey) localStorage.setItem("careroute.trafficApiKey", this.trafficApiKey);
      else localStorage.removeItem("careroute.trafficApiKey");
    } catch {}
  },

  effectiveMode() {
    return this.mode === "offline" || !navigator.onLine || this.forceOffline ? "offline" : "free";
  },

  getTransportStatus(progress = this.currentNavigation?.progress ?? 0) {
    const p = clamp(progress, 0, 1);
    if (p <= 0) return { label: "Dispatched", banner: "Ready for dispatch", badgeClass: "status-dispatched" };
    if (p < 0.8) return { label: "En Route", banner: "Navigation in progress", badgeClass: "status-enroute" };
    if (p < 1) return { label: "Arriving Soon", banner: "Approaching bay", badgeClass: "status-arriving" };
    return { label: "Handed Over", banner: "Complete", badgeClass: "status-complete" };
  },

  startGpsTracking(options = {}) {
    if (typeof navigator === "undefined" || !navigator.geolocation) {
      return { ok: false, reason: "GPS unavailable" };
    }
    if (this.gpsWatchId !== null) {
      return { ok: true, watchId: this.gpsWatchId, position: this.liveGpsPosition };
    }

    this.gpsWatchId = navigator.geolocation.watchPosition(
      (pos) => {
        const coords = {
          lat: finite(pos.coords?.latitude, STARTING_POINTS[0].lat),
          lng: finite(pos.coords?.longitude, STARTING_POINTS[0].lng),
          accuracy: finite(pos.coords?.accuracy, 15),
          heading: pos.coords?.heading ?? null,
          speedMps: pos.coords?.speed ?? null,
          timestamp: pos.timestamp || Date.now()
        };
        this.liveGpsPosition = coords;

        if (this.currentNavigation) {
          this.currentNavigation.start = { lat: coords.lat, lng: coords.lng };
          if (this.currentNavigation.destination) {
            const dest = this.currentNavigation.destination;
            const remainingKm = Math.max(0.05, distanceKm(coords, dest));
            const totalKm = Math.max(remainingKm, finite(this.currentNavigation.primary?.distanceKm, remainingKm));
            const progress = clamp(1 - remainingKm / totalKm, 0, 1);
            this.currentNavigation.progress = progress;
            this.currentNavigation.transportStatus = this.getTransportStatus(progress);
            this.visualProgress = progress;

            const offRoute = this.currentNavigation.primary?.points?.length
              ? this.currentNavigation.primary.points.every((pt) => distanceKm(coords, pt) > 0.25)
              : false;
            if (this.autoReroute && offRoute && !this._reroutingInFlight) {
              this._reroutingInFlight = true;
              this.calculateRoute({ lat: coords.lat, lng: coords.lng }, dest).finally(() => {
                this._reroutingInFlight = false;
              });
            }
          }
        }

        if (this.effectiveMode() === "offline") this.drawCanvas();
        else this.updateLeafletVehicle();

        window.dispatchEvent(new CustomEvent("careroute:gps", { detail: coords }));
      },
      (err) => {
        window.dispatchEvent(new CustomEvent("careroute:gps-error", { detail: { code: err?.code, message: err?.message || "GPS error" } }));
      },
      {
        enableHighAccuracy: options.enableHighAccuracy ?? true,
        maximumAge: options.maximumAge ?? 3000,
        timeout: options.timeout ?? 10000
      }
    );

    return { ok: true, watchId: this.gpsWatchId };
  },

  stopGpsTracking() {
    if (this.gpsWatchId !== null && typeof navigator !== "undefined" && navigator.geolocation) {
      navigator.geolocation.clearWatch(this.gpsWatchId);
      this.gpsWatchId = null;
    }
    if (this.gpsAccuracyCircle && this.leafletMap) {
      this.gpsAccuracyCircle.remove();
      this.gpsAccuracyCircle = null;
    }
  },

  async fetchLiveTraffic(route, apiKey = this.getTrafficApiKey()) {
    if (!apiKey || !navigator.onLine || !route?.points?.length) return null;

    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 8000);

    try {
      const sampleIndices = [0, Math.floor(route.points.length / 2), route.points.length - 1]
        .filter((idx, i, arr) => idx >= 0 && idx < route.points.length && arr.indexOf(idx) === i);

      const flowResponses = await Promise.all(
        sampleIndices.map(async (idx) => {
          const pt = route.points[idx];
          const url = `https://api.tomtom.com/traffic/services/4/flowSegmentData/relative0/14/json?key=${encodeURIComponent(apiKey)}&point=${finite(pt.lat)},${finite(pt.lng)}&unit=KMPH`;
          const res = await fetch(url, { signal: controller.signal, headers: { Accept: "application/json" } });
          if (!res.ok) throw new Error(`TomTom Flow HTTP ${res.status}`);
          return res.json();
        })
      );

      const ratios = flowResponses
        .map((data) => data?.flowSegmentData)
        .filter((seg) => seg && finite(seg.freeFlowSpeed, 0) > 0 && finite(seg.currentSpeed, 0) > 0)
        .map((seg) => clamp(finite(seg.freeFlowSpeed) / Math.max(5, finite(seg.currentSpeed)), 0.7, 3.0));

      const avgFactor = ratios.length ? ratios.reduce((a, b) => a + b, 0) / ratios.length : 1;
      const distanceKm = Math.max(0.1, finite(route.distanceKm, 0.5));
      const baseEta = Math.max(1, finite(route.eta, Math.round((distanceKm / 30) * 60)));
      const liveEta = Math.max(1, Math.round(baseEta * avgFactor));
      const liveCongestion = congestionLabel(avgFactor);

      const updatedSteps = (route.steps || []).map((step) => ({
        ...step,
        congestion: step.congestion === "Heavy" ? "Heavy" : liveCongestion
      }));

      return {
        ...route,
        eta: liveEta,
        speedKmh: Number((distanceKm / Math.max(liveEta / 60, 1 / 60)).toFixed(1)),
        hasCongestion: avgFactor > 1.2 || updatedSteps.some((s) => s.congestion !== "Smooth"),
        steps: updatedSteps,
        trafficMode: "live"
      };
    } catch {
      return null;
    } finally {
      clearTimeout(timeout);
    }
  },

  findNearestAcceptingHospital(origin, excludeId = null) {
    const hospitals = storageService.getHospitals().filter((h) => h.id !== excludeId);
    const accepting = hospitals.filter((h) => finite(h.available, 0) > 0 && h.status !== "Full / Diverting");
    const pool = accepting.length ? accepting : hospitals;
    if (!pool.length) return null;

    return pool
      .map((h) => {
        const r = makeRoute(origin, h, localTrafficScenario());
        return { hospital: h, distanceKm: r.distanceKm, eta: r.eta };
      })
      .sort((a, b) => a.eta - b.eta || a.distanceKm - b.distanceKm)[0]?.hospital || null;
  },

  async loadLeaflet() {
    if (window.L?.map) return true;
    if (!navigator.onLine) return false;
    if (this.leafletLoader) return this.leafletLoader;

    this.leafletLoader = new Promise((resolve) => {
      let settled = false;
      const finish = (loaded) => {
        if (settled) return;
        settled = true;
        clearTimeout(timeout);
        resolve(loaded);
      };
      const timeout = setTimeout(() => finish(false), 8000);

      if (!document.querySelector('link[href*="leaflet@1.9.4/dist/leaflet.css"]')) {
        const stylesheet = document.createElement("link");
        stylesheet.rel = "stylesheet";
        stylesheet.href = "https://unpkg.com/leaflet@1.9.4/dist/leaflet.css";
        stylesheet.onerror = () => {
          stylesheet.remove();
          finish(false);
        };
        document.head.appendChild(stylesheet);
      }

      const script = document.createElement("script");
      script.src = "https://unpkg.com/leaflet@1.9.4/dist/leaflet.js";
      script.async = true;
      script.onload = () => finish(Boolean(window.L?.map));
      script.onerror = () => finish(false);
      document.head.appendChild(script);
    });

    const loaded = await this.leafletLoader;
    if (!loaded) this.leafletLoader = null;
    return loaded;
  },

  async requestOsrmRoute(start, destination) {
    const coordinates = `${finite(start.lng, STARTING_POINTS[0].lng)},${finite(start.lat, STARTING_POINTS[0].lat)};${finite(destination.lng, 120.983)},${finite(destination.lat, 14.7011)}`;
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 12000);

    try {
      const response = await fetch(
        `https://router.project-osrm.org/route/v1/driving/${coordinates}?overview=full&geometries=geojson&steps=true&alternatives=true`,
        { signal: controller.signal, headers: { Accept: "application/json" } }
      );
      if (!response.ok) throw new Error(`OSRM HTTP ${response.status}`);
      const payload = await response.json();
      if (payload.code !== "Ok" || !Array.isArray(payload.routes) || !payload.routes.length) {
        throw new Error(`OSRM unavailable: ${payload.code || "no routes"}`);
      }
      const routes = payload.routes.map((r) => normalizeOsrmRoute(r));
      if (routes[0].points.length < 2) throw new Error("No route geometry");
      return routes;
    } finally {
      clearTimeout(timeout);
    }
  },

  switchToOffline(reason = "Map tiles unavailable") {
    this.forceOffline = true;
    if (this.currentNavigation) this.currentNavigation.fallbackReason = reason;
    if (this.container?.isConnected) this.renderOffline(this.container, this.options || {});
  },

  cleanupActiveMap() {
    if (this.animation) cancelAnimationFrame(this.animation);
    this.animation = null;
    this.canvas = null;
    this.vehicleMarker = null;
    this.vehicleHeadingDeg = null;
    this.gpsAccuracyCircle = null;
    this.leafletBaseLayers.forEach((layer) => layer.remove?.());
    this.leafletBaseLayers = [];
    this.leafletHospitalLayer = null;
    this.leafletRouteLayers = [];
    this.activeCardHospital = null;
    if (this.leafletMap) {
      this.leafletMap.off();
      this.leafletMap.remove();
      this.leafletMap = null;
    }
  },

  buildHospitalCardMarkup(hospital) {
    const latestLocal = !hospital?.isOsmOnly
      ? storageService.getHospitals().find((item) => item.id === hospital?.id) || hospital
      : hospital;
    const item = { ...hospital, ...(latestLocal || {}), photoUrl: hospital?.photoUrl || getLocalFacilityPhotoUrl(latestLocal) || null };
    const isOsmOnly = Boolean(item.isOsmOnly);
    const tier = isOsmOnly ? "default" : resolveCapacityStatus(item.status, item.available);
    const effectiveStatus = isOsmOnly
      ? "OSM Verified"
      : finite(item.available, 0) <= 0
        ? "Full / Diverting"
        : item.status || "Available";
    const statusBadgeClass = isOsmOnly
      ? "osm-verified"
      : tier === "available"
        ? "available"
        : tier === "moderate"
          ? "moderate"
          : "full";

    const codeLabel = derivePinCodeLabel(item.name, item.code);
    const typeLine = [item.type, item.category].filter(Boolean).filter((v, i, a) => a.indexOf(v) === i).join(" · ");
    const photoUrl = typeof item.photoUrl === "string" ? item.photoUrl.trim() : "";

    const fallbackBanner = `<div class="map-card-banner-fallback"><span class="map-card-cross-badge"><span class="pin-cross" aria-hidden="true"></span></span><span>CareRoute Facility</span></div>`;
    const bannerContent = photoUrl
      ? `<img src="${escapeHTML(photoUrl)}" alt="${escapeHTML(item.name)}" loading="lazy" onerror="this.onerror=null;const fb=document.createElement('div');fb.className='map-card-banner-fallback';fb.innerHTML='<span class=\\'map-card-cross-badge\\'><span class=\\'pin-cross\\' aria-hidden=\\'true\\'></span></span><span>CareRoute Facility</span>';this.replaceWith(fb);">`
      : fallbackBanner;

    const totalBeds = Math.max(0, finite(item.total, 0));
    const availBeds = Math.max(0, finite(item.available, 0));
    const fillPct = totalBeds > 0 ? clamp(Math.round((availBeds / totalBeds) * 100), 0, 100) : 0;

    const capacityHtml = isOsmOnly
      ? `<div class="map-card-capacity"><div class="map-card-capacity-row"><strong>OpenStreetMap Hospital</strong><span>Live bed feed unlinked</span></div></div>`
      : `<div class="map-card-capacity">
          <div class="map-card-capacity-row"><strong>${availBeds}/${totalBeds} beds</strong><span>${fillPct}% available</span></div>
          <div class="occupancy"><div class="occupancy-fill ${statusBadgeClass}" style="width:${fillPct}%"></div></div>
        </div>`;

    const specialties = Array.isArray(item.specialties) ? item.specialties : [];
    const tagsHtml = specialties.length
      ? `<div class="map-card-tags">${specialties.slice(0, 6).map((spec) => {
          const unavail = item.specialtyAvailability?.[spec] === false;
          return `<span class="map-card-tag ${unavail ? "is-unavailable" : ""}">${escapeHTML(spec)}</span>`;
        }).join("")}</div>`
      : "";

    const isActiveDest = this.currentNavigation?.destination?.id === item.id;
    const originPoint = this.liveGpsPosition || this.currentNavigation?.start || this.options?.start || STARTING_POINTS[0];
    const activePrimary = isActiveDest && this.currentNavigation?.primary ? this.currentNavigation.primary : this.route(originPoint, item).primary;
    const distText = `${finite(activePrimary?.distanceKm, 0).toFixed(1)} km`;
    const etaText = `${Math.max(1, Math.round(finite(activePrimary?.eta, 1)))} min ETA`;

    return `
      <div class="map-card-banner">
        ${bannerContent}
        <button type="button" class="map-card-close" data-close-hospital-card aria-label="Close hospital preview">&times;</button>
      </div>
      <div class="map-card-body">
        <div class="map-card-meta">
          <span class="map-card-code">${escapeHTML(codeLabel)}</span>
          <span class="status-badge ${statusBadgeClass}">${escapeHTML(effectiveStatus)}</span>
        </div>
        <h3 class="map-card-title">${escapeHTML(item.name || "Hospital")}</h3>
        ${typeLine ? `<div class="map-card-type">${escapeHTML(typeLine)}</div>` : ""}
        <p class="map-card-address">${escapeHTML(item.address || "Valenzuela City")}</p>
        ${capacityHtml}
        ${tagsHtml}
        <div class="map-card-footer">
          <div class="map-card-route-stats">
            <strong>${escapeHTML(distText)} · ${escapeHTML(etaText)}</strong>
            <small>${isActiveDest ? "Active route destination" : "Estimated from starting point"}</small>
          </div>
          <button type="button" class="${isActiveDest ? "secondary-button" : "primary-button"} map-card-route-btn" data-route-hospital-card>
            ${isActiveDest ? "Center Route" : "Route Here"}
          </button>
        </div>
      </div>`;
  },

  openHospitalCard(hospital) {
    if (!hospital || !this.container) return;
    const cardEl = this.container.querySelector(".map-hospital-card");
    if (!cardEl) return;

    this.activeCardHospital = hospital;
    cardEl.hidden = false;
    cardEl.innerHTML = this.buildHospitalCardMarkup(hospital);

    cardEl.querySelector("[data-close-hospital-card]")?.addEventListener("click", (event) => {
      event.stopPropagation();
      this.closeHospitalCard();
    });
    cardEl.querySelector("[data-route-hospital-card]")?.addEventListener("click", (event) => {
      event.stopPropagation();
      if (this.currentNavigation?.destination?.id === hospital.id) {
        this.recenter();
      } else {
        this.container.dispatchEvent(new CustomEvent("hospital:select", { detail: hospital }));
      }
    });

    if (!cardEl.classList.contains("is-open")) {
      requestAnimationFrame(() => {
        if (this.activeCardHospital?.id === hospital.id) {
          cardEl.classList.add("is-open");
        }
      });
    }
  },

  closeHospitalCard() {
    this.activeCardHospital = null;
    const cardEl = this.container?.querySelector?.(".map-hospital-card");
    if (!cardEl) return;
    cardEl.classList.remove("is-open");
  },

  async fetchNearbyHospitals(centerLat, centerLng, radiusMeters = OVERPASS_RADIUS_METERS) {
    const lat = finite(centerLat, 14.7011);
    const lng = finite(centerLng, 120.983);
    const cacheKey = `${lat.toFixed(2)},${lng.toFixed(2)},${radiusMeters}`;

    const cached = this.overpassCache.get(cacheKey);
    if (cached && Date.now() - cached.timestamp < OVERPASS_CACHE_TTL_MS) {
      return cached.places;
    }
    if (this.overpassInFlight.has(cacheKey)) {
      return this.overpassInFlight.get(cacheKey);
    }

    const overpassQuery = `[out:json][timeout:25];
(
  node["amenity"="hospital"](around:${radiusMeters},${lat},${lng});
  way["amenity"="hospital"](around:${radiusMeters},${lat},${lng});
  relation["amenity"="hospital"](around:${radiusMeters},${lat},${lng});
);
out center tags;`;

    const requestPromise = (async () => {
      const controller = new AbortController();
      const timeout = setTimeout(() => controller.abort(), 15000);
      try {
        const response = await fetch(OVERPASS_API_URL, {
          method: "POST",
          headers: {
            "Content-Type": "application/x-www-form-urlencoded;charset=UTF-8",
            Accept: "application/json"
          },
          body: `data=${encodeURIComponent(overpassQuery)}`,
          signal: controller.signal
        });
        if (!response.ok) throw new Error(`Overpass HTTP ${response.status}`);
        const payload = await response.json();
        const elements = Array.isArray(payload?.elements) ? payload.elements : [];

        const placesByKey = new Map();
        for (const place of elements) {
          const placeLat = place.lat ?? place.center?.lat;
          const placeLon = place.lon ?? place.center?.lon;
          if (!Number.isFinite(Number(placeLat)) || !Number.isFinite(Number(placeLon))) continue;

          const numericLat = Number(placeLat);
          const numericLon = Number(placeLon);
          const tags = place.tags || {};
          const clinicName = String(tags.name || tags["name:en"] || tags.official_name || "Hospital").trim();
          const photoUrl = resolveOsmPhotoUrl(tags);
          const dedupeKey = `${normalizeHospitalName(clinicName)}|${numericLat.toFixed(3)},${numericLon.toFixed(3)}`;

          const existing = placesByKey.get(dedupeKey);
          if (existing) {
            if (!existing.photoUrl && photoUrl) existing.photoUrl = photoUrl;
            continue;
          }

          const addressParts = [
            tags["addr:housenumber"],
            tags["addr:street"],
            tags["addr:suburb"] || tags["addr:quarter"] || tags["addr:neighbourhood"],
            tags["addr:city"] || tags["addr:municipality"]
          ].filter(Boolean);

          placesByKey.set(dedupeKey, {
            osmId: `osm-${place.type || "node"}-${place.id}`,
            name: clinicName,
            lat: numericLat,
            lng: numericLon,
            tags,
            photoUrl,
            address: tags["addr:full"] || addressParts.join(", ") || "OpenStreetMap Hospital"
          });
        }

        const places = [...placesByKey.values()];
        this.overpassCache.set(cacheKey, { timestamp: Date.now(), places });
        return places;
      } finally {
        clearTimeout(timeout);
        this.overpassInFlight.delete(cacheKey);
      }
    })();

    this.overpassInFlight.set(cacheKey, requestPromise);
    return requestPromise;
  },

  renderLeafletHospitalMarkers(activeMap, container, overpassPlaces = []) {
    const L = window.L;
    if (!L || this.leafletMap !== activeMap || !this.leafletHospitalLayer) return;

    this.leafletHospitalLayer.clearLayers();
    const localHospitals = storageService.getHospitals();
    const matchedLocalIds = new Set();

    const attachMarker = ({ lat, lng, initialPhotoUrl, clinicName, pinStatus, pinCode, selectPayload, isSelected, allowWikiLookup, sourceRecord }) => {
      const marker = L.marker([finite(lat, 14.7011), finite(lng, 120.983)], {
        icon: createHospitalPin(initialPhotoUrl, clinicName, pinStatus, pinCode),
        title: clinicName,
        alt: clinicName
      });

      if (isSelected) {
        marker.on("add", () => marker.getElement()?.classList.add("is-selected"));
      }
      marker.on("click", (event) => {
        L.DomEvent?.stopPropagation?.(event);
        this.container?.querySelectorAll?.(".custom-hospital-pin.is-selected")?.forEach((el) => el.classList.remove("is-selected"));
        marker.getElement()?.classList.add("is-selected");
        this.openHospitalCard(selectPayload);
        container.dispatchEvent(new CustomEvent("hospital:select", { detail: selectPayload }));
      });
      marker.addTo(this.leafletHospitalLayer);

      if (!initialPhotoUrl && allowWikiLookup) {
        this.lookupWikipediaPhotoCached(clinicName).then((thumbnailUrl) => {
          if (!thumbnailUrl) return;
          if (sourceRecord) sourceRecord.wikipediaPhotoUrl = thumbnailUrl;
          selectPayload.photoUrl = thumbnailUrl;
          if (this.leafletMap !== activeMap || !this.leafletHospitalLayer?.hasLayer(marker)) return;
          const currentlySelected = this.currentNavigation?.destination?.id === selectPayload.id || this.activeCardHospital?.id === selectPayload.id;
          marker.setIcon(createHospitalPin(thumbnailUrl, clinicName, pinStatus, pinCode));
          if (currentlySelected) {
            marker.getElement()?.classList.add("is-selected");
          }
          if (this.activeCardHospital?.id === selectPayload.id) {
            this.openHospitalCard({ ...this.activeCardHospital, photoUrl: thumbnailUrl });
          }
        });
      }
    };

    for (const osmPlace of overpassPlaces) {
      const osmNorm = normalizeHospitalName(osmPlace.name);
      const osmTokens = significantHospitalTokens(osmPlace.name);
      const matchedLocal = localHospitals.find((local) => {
        if (matchedLocalIds.has(local.id)) return false;
        const localNorm = normalizeHospitalName(local.name);
        if (osmNorm && localNorm && osmNorm === localNorm) return true;
        const dist = distanceKm(local, osmPlace);
        if (dist < 0.09) return true;
        if (dist < 0.35 && osmNorm && localNorm) {
          if (osmNorm.includes(localNorm) || localNorm.includes(osmNorm)) return true;
          const localTokens = significantHospitalTokens(local.name);
          const shared = osmTokens.filter((token) => localTokens.includes(token));
          if (shared.length >= 2 || (osmTokens.length === 1 && localTokens.includes(osmTokens[0]) && dist < 0.18)) {
            return true;
          }
        }
        return false;
      });

      if (matchedLocal) {
        matchedLocalIds.add(matchedLocal.id);
        const displayName = matchedLocal.name || osmPlace.name;
        const localPhotoUrl = getLocalFacilityPhotoUrl(matchedLocal);
        const cachedWikiUrl = this.getCachedWikipediaPhoto(displayName);
        const photoUrl = localPhotoUrl || osmPlace.photoUrl || osmPlace.wikipediaPhotoUrl || cachedWikiUrl || null;
        const pinStatus = resolveCapacityStatus(matchedLocal.status, matchedLocal.available);
        const isSelected = this.currentNavigation?.destination?.id === matchedLocal.id;
        attachMarker({
          lat: osmPlace.lat,
          lng: osmPlace.lng,
          initialPhotoUrl: photoUrl,
          clinicName: displayName,
          pinStatus,
          pinCode: matchedLocal.code,
          selectPayload: { ...matchedLocal, lat: osmPlace.lat, lng: osmPlace.lng, photoUrl },
          isSelected,
          allowWikiLookup: !localPhotoUrl && !osmPlace.photoUrl,
          sourceRecord: osmPlace
        });
      } else {
        const cachedWikiUrl = this.getCachedWikipediaPhoto(osmPlace.name);
        const photoUrl = osmPlace.photoUrl || osmPlace.wikipediaPhotoUrl || cachedWikiUrl || null;
        const isSelected = this.currentNavigation?.destination?.id === osmPlace.osmId;
        const osmHospitalPayload = {
          id: osmPlace.osmId,
          code: derivePinCodeLabel(osmPlace.name, "OSM"),
          name: osmPlace.name,
          category: "Hospital",
          type: "OpenStreetMap Hospital",
          address: osmPlace.address,
          lat: osmPlace.lat,
          lng: osmPlace.lng,
          status: "OSM Verified",
          available: 1,
          total: 1,
          specialties: ["Emergency"],
          specialtyAvailability: { Emergency: true },
          photoUrl,
          isOsmOnly: true
        };
        attachMarker({
          lat: osmPlace.lat,
          lng: osmPlace.lng,
          initialPhotoUrl: photoUrl,
          clinicName: osmPlace.name,
          pinStatus: "default",
          pinCode: osmHospitalPayload.code,
          selectPayload: osmHospitalPayload,
          isSelected,
          allowWikiLookup: !osmPlace.photoUrl,
          sourceRecord: osmPlace
        });
      }
    }

    const mapCenter = activeMap.getCenter();
    localHospitals.forEach((hospital) => {
      if (matchedLocalIds.has(hospital.id)) return;
      const isSelected = this.currentNavigation?.destination?.id === hospital.id;
      if (overpassPlaces.length > 0 && !isSelected && distanceKm(hospital, mapCenter) > 6) return;

      const localPhotoUrl = getLocalFacilityPhotoUrl(hospital);
      const cachedWikiUrl = this.getCachedWikipediaPhoto(hospital.name);
      const photoUrl = localPhotoUrl || cachedWikiUrl || null;
      const pinStatus = resolveCapacityStatus(hospital.status, hospital.available);
      attachMarker({
        lat: hospital.lat,
        lng: hospital.lng,
        initialPhotoUrl: photoUrl,
        clinicName: hospital.name,
        pinStatus,
        pinCode: hospital.code,
        selectPayload: { ...hospital, photoUrl },
        isSelected,
        allowWikiLookup: !localPhotoUrl,
        sourceRecord: null
      });
    });
  },

  getCachedWikipediaPhoto(hospitalName) {
    const key = normalizeHospitalName(hospitalName);
    return key && this.wikipediaPhotoCache.has(key) ? this.wikipediaPhotoCache.get(key) : null;
  },

  lookupWikipediaPhotoCached(hospitalName) {
    const key = normalizeHospitalName(hospitalName);
    if (!key || key === "hospital" || key === "unnamed hospital") return Promise.resolve(null);
    if (this.wikipediaPhotoCache.has(key)) {
      return Promise.resolve(this.wikipediaPhotoCache.get(key));
    }
    if (this.wikipediaInFlight.has(key)) {
      return this.wikipediaInFlight.get(key);
    }

    const task = new Promise((resolve) => {
      this.wikipediaQueueChain = this.wikipediaQueueChain
        .catch(() => {})
        .then(async () => {
          if (this.wikipediaPhotoCache.has(key)) {
            resolve(this.wikipediaPhotoCache.get(key));
            return;
          }
          try {
            const thumb = await fetchWikipediaHospitalPhoto(hospitalName);
            this.wikipediaPhotoCache.set(key, thumb);
            resolve(thumb);
          } catch (err) {
            if (err?.rateLimited) {
              await new Promise((r) => setTimeout(r, 600));
              try {
                const retryThumb = await fetchWikipediaHospitalPhoto(hospitalName);
                this.wikipediaPhotoCache.set(key, retryThumb);
                resolve(retryThumb);
              } catch {
                resolve(null);
              }
            } else {
              this.wikipediaPhotoCache.set(key, null);
              resolve(null);
            }
          } finally {
            this.wikipediaInFlight.delete(key);
          }
          await new Promise((r) => setTimeout(r, 140));
        });
    });

    this.wikipediaInFlight.set(key, task);
    return task;
  },

  updateTopBarChips(container = this.container) {
    if (!container) return;
    const topBar = container.querySelector(".map-top-bar");
    if (!topBar) return;
    const mode = this.currentNavigation?.trafficMode;
    const trafficBadge = mode === "live" ? "Live Traffic" : mode === "estimated" ? "Traffic Estimate" : "Offline";
    const rerouteBanner = this.currentNavigation?.rerouted
      ? `<span class="reroute-pill">${escapeHTML(this.currentNavigation.rerouteReason)}</span>`
      : "";
    topBar.innerHTML = `<span class="map-chip traffic-status">${trafficBadge}</span>${rerouteBanner}`;
  },

  async render(container, options = {}) {
    if (!container) return;
    const token = ++this.renderToken;
    const canReuseLeaflet =
      this.effectiveMode() === "free" &&
      this.container === container &&
      this.leafletMap &&
      Boolean(container.querySelector(".leaflet-map"));

    this.container = container;
    this.options = options;

    if (options.trackGps) {
      this.startGpsTracking(options.gpsOptions);
    }

    if (canReuseLeaflet) {
      this.updateTopBarChips(container);
      this.drawLeafletRoute();
      this.renderLeafletHospitalMarkers(this.leafletMap, container, this.lastOverpassPlaces || []);
      if (options.showCard && options.destination) {
        this.openHospitalCard(options.destination);
      } else if (this.activeCardHospital) {
        const refreshed = options.destination?.id === this.activeCardHospital.id
          ? options.destination
          : storageService.getHospitals().find((h) => h.id === this.activeCardHospital.id) || this.activeCardHospital;
        this.openHospitalCard(refreshed);
      }
      return;
    }

    this.cleanupActiveMap();

    if (this.effectiveMode() === "free") {
      const loaded = await this.loadLeaflet();
      if (token !== this.renderToken || !container.isConnected) return;
      if (loaded) {
        try {
          this.renderLeaflet(container, options);
          return;
        } catch (err) {
          this.switchToOffline(err?.message || "Map failed to load");
          return;
        }
      }
      if (this.mode !== "offline" && navigator.onLine) {
        this.forceOffline = true;
      }
    }

    this.renderOffline(container, options);
  },

  route(start, destination) {
    const baseOrigin = this.liveGpsPosition || start;
    const safeStart = { lat: finite(baseOrigin?.lat, STARTING_POINTS[0].lat), lng: finite(baseOrigin?.lng, STARTING_POINTS[0].lng) };
    const hospital = destination || { lat: 14.7011, lng: 120.983, available: 1 };
    const scenario = localTrafficScenario();

    const directRoute = makeRoute(safeStart, hospital, scenario, "", {}, "Primary route");
    const originNode = closestNode(safeStart);
    const destinationNode = closestNode(hospital);
    const primaryPath = shortestPath(originNode, destinationNode, scenario);
    const congestedEdge = primaryPath.edges.reduce((slowest, edge) => {
      const currentSpeed = Math.max(10, finite(edge[3], 30) / finite(scenario.roads?.[edge[2]], 1));
      const slowestSpeed = slowest ? Math.max(10, finite(slowest[3], 30) / finite(scenario.roads?.[slowest[2]], 1)) : Infinity;
      return currentSpeed < slowestSpeed ? edge : slowest;
    }, null);

    let alternative = null;
    if (congestedEdge) {
      const excludedEdge = congestedEdge.slice(0, 2).sort().join(":");
      const alternatePath = shortestPath(originNode, destinationNode, scenario, excludedEdge);
      if (alternatePath.connected && alternatePath.edges.length) {
        alternative = makeRoute(safeStart, hospital, scenario, excludedEdge, {}, "Alternate route");
      }
    }

    const redirected = applyTrafficRedirect(directRoute, alternative, this.autoReroute);
    const recommended = finite(hospital.available, 0) > 0 && hospital.status !== "Full / Diverting";
    return {
      primary: redirected.primary,
      alternative: redirected.alternative,
      recommended,
      scenario,
      rerouted: redirected.rerouted,
      rerouteReason: redirected.rerouteReason,
      trafficMode: "offline"
    };
  },

  async calculateRoute(start, destination) {
    const request = ++this.routeCalculationToken;
    if (this.progressAnimation) cancelAnimationFrame(this.progressAnimation);
    this.progressAnimation = null;

    const originInput = this.liveGpsPosition || start;
    let result = this.route(originInput, destination);
    const safeStart = { lat: finite(originInput?.lat, STARTING_POINTS[0].lat), lng: finite(originInput?.lng, STARTING_POINTS[0].lng) };

    if (this.effectiveMode() === "free" && destination) {
      try {
        if (!(await this.loadLeaflet())) throw new Error("Leaflet unavailable");
        if (request !== this.routeCalculationToken) return result;
        const routes = await this.requestOsrmRoute(safeStart, destination);
        if (request !== this.routeCalculationToken) return result;

        let primary = { ...routes[0], label: "Primary route" };
        let alternative = routes[1] ? { ...routes[1], label: "Alternate route" } : null;

        const livePrimary = await this.fetchLiveTraffic(primary);
        if (request !== this.routeCalculationToken) return result;
        if (livePrimary) {
          primary = livePrimary;
          if (alternative) {
            const liveAlt = await this.fetchLiveTraffic(alternative);
            if (request !== this.routeCalculationToken) return result;
            if (liveAlt) alternative = liveAlt;
          }
        }

        const redirected = applyTrafficRedirect(primary, alternative, this.autoReroute);
        result = {
          ...result,
          primary: redirected.primary,
          alternative: redirected.alternative,
          rerouted: redirected.rerouted,
          rerouteReason: redirected.rerouteReason,
          source: "OSRM",
          trafficMode: livePrimary ? "live" : "estimated"
        };
      } catch (error) {
        if (request !== this.routeCalculationToken) return result;
        this.forceOffline = true;
        result.source = "offline";
        result.trafficMode = "offline";
        result.fallbackReason = error?.message || "Offline fallback";
      }
    } else {
      result.source = "offline";
      result.trafficMode = "offline";
    }

    if (request !== this.routeCalculationToken) return result;
    this.visualProgress = 0;
    this.currentNavigation = {
      ...result,
      start: safeStart,
      destination,
      progress: 0,
      step: 0,
      transportStatus: this.getTransportStatus(0)
    };

    if (this.leafletMap) this.drawLeafletRoute();
    else if (this.canvas) this.drawCanvas();

    return result;
  },

  applyLeafletBaseLayer(activeMap = this.leafletMap) {
    const L = window.L;
    if (!L || !activeMap) return;

    this.leafletBaseLayers.forEach((layer) => layer.remove?.());
    this.leafletBaseLayers = [];

    const normalizedStyle = this.mapStyle === "satellite" ? "satellite" : "street";
    this.mapStyle = normalizedStyle;
    const tilePane = activeMap.getPane?.("tilePane");

    let tileErrors = 0;
    const attachTileErrorGuard = (layer) => {
      layer.on?.("tileerror", () => {
        if (this.leafletMap !== activeMap || !this.leafletBaseLayers.includes(layer)) return;
        tileErrors += 1;
        if (tileErrors >= 6) this.switchToOffline("Tiles unavailable");
      });
    };

    if (normalizedStyle === "satellite") {
      if (tilePane?.style) {
        tilePane.style.filter = "none";
      }
      if (activeMap.createPane && !activeMap.getPane?.("satelliteLabelsPane")) {
        const labelsPane = activeMap.createPane("satelliteLabelsPane");
        if (labelsPane?.style) {
          labelsPane.style.zIndex = "350";
          labelsPane.style.pointerEvents = "none";
        }
      }

      const imageryLayer = L.tileLayer(ESRI_WORLD_IMAGERY_URL, {
        maxZoom: 19,
        attribution: "Tiles &copy; Esri"
      });
      attachTileErrorGuard(imageryLayer);
      imageryLayer.addTo(activeMap);

      const referenceOptions = { maxZoom: 19 };
      if (activeMap.getPane?.("satelliteLabelsPane")) {
        referenceOptions.pane = "satelliteLabelsPane";
      }
      const roadsLayer = L.tileLayer(ESRI_WORLD_TRANSPORTATION_URL, { ...referenceOptions });
      const placesLayer = L.tileLayer(ESRI_WORLD_PLACES_URL, { ...referenceOptions });
      roadsLayer.addTo(activeMap);
      placesLayer.addTo(activeMap);

      this.leafletBaseLayers.push(imageryLayer, roadsLayer, placesLayer);
    } else {
      const streetLayer = L.tileLayer(OSM_STREET_TILES_URL, {
        maxZoom: 19,
        attribution: "&copy; OpenStreetMap contributors"
      });
      attachTileErrorGuard(streetLayer);
      streetLayer.addTo(activeMap);

      const streetContainer = streetLayer.getContainer?.();
      if (streetContainer?.style) {
        if (tilePane?.style) tilePane.style.filter = "none";
        streetContainer.style.filter = STREET_POSITRON_FILTER;
      } else if (tilePane?.style) {
        tilePane.style.filter = STREET_POSITRON_FILTER;
      }

      this.leafletBaseLayers.push(streetLayer);
    }

    this.syncMapStyleButtons();
  },

  syncMapStyleButtons(container = this.container) {
    if (!container?.querySelectorAll) return;
    const activeStyle = this.mapStyle === "satellite" ? "satellite" : "street";
    container.querySelectorAll("[data-map-style]").forEach((btn) => {
      const isMatch = btn.getAttribute("data-map-style") === activeStyle;
      btn.classList.toggle("active", isMatch);
      btn.setAttribute("aria-pressed", String(isMatch));
    });
  },

  setMapStyle(style) {
    const nextStyle = style === "satellite" ? "satellite" : "street";
    this.mapStyle = nextStyle;
    try {
      if (typeof localStorage !== "undefined") {
        localStorage.setItem("careroute.mapStyle", nextStyle);
      }
    } catch {}
    if (this.leafletMap) {
      this.applyLeafletBaseLayer(this.leafletMap);
    } else {
      this.syncMapStyleButtons();
    }
  },

  renderLeaflet(container, options = {}) {
    const L = window.L;
    this.container = container;
    this.canvas = null;
    const mode = this.currentNavigation?.trafficMode;
    const trafficBadge = mode === "live" ? "Live Traffic" : mode === "estimated" ? "Traffic Estimate" : "Offline";
    const rerouteBanner = this.currentNavigation?.rerouted
      ? `<span class="reroute-pill">${escapeHTML(this.currentNavigation.rerouteReason)}</span>`
      : "";
    const currentStyle = this.mapStyle === "satellite" ? "satellite" : "street";

    container.innerHTML = `<div class="leaflet-map" role="application" aria-label="Map"></div>
      <div class="map-top-bar">
        <span class="map-chip traffic-status">${trafficBadge}</span>
        ${rerouteBanner}
      </div>
      <div class="map-top-actions">
        <div class="map-style-toggle" role="group" aria-label="Map layer style">
          <button type="button" class="map-style-btn ${currentStyle === "street" ? "active" : ""}" data-map-style="street" aria-pressed="${currentStyle === "street"}">Street</button>
          <button type="button" class="map-style-btn ${currentStyle === "satellite" ? "active" : ""}" data-map-style="satellite" aria-pressed="${currentStyle === "satellite"}">Satellite</button>
        </div>
        <button type="button" class="map-recenter" aria-label="Re-center map">Re-center</button>
      </div>
      <div class="map-hospital-card" role="region" aria-label="Hospital details" hidden></div>`;

    const cardElement = container.querySelector(".map-hospital-card");
    if (cardElement) {
      L.DomEvent?.disableClickPropagation?.(cardElement);
      L.DomEvent?.disableScrollPropagation?.(cardElement);
    }
    const topActions = container.querySelector(".map-top-actions");
    if (topActions) {
      L.DomEvent?.disableClickPropagation?.(topActions);
    }

    const mapElement = container.querySelector(".leaflet-map");
    const initial = this.liveGpsPosition || options.start || this.currentNavigation?.start || { lat: 14.7011, lng: 120.983 };
    this.leafletMap = L.map(mapElement, { scrollWheelZoom: true, zoomControl: false }).setView([initial.lat, initial.lng], 13);
    L.control.zoom({ position: "bottomleft" }).addTo(this.leafletMap);
    container.querySelector(".map-recenter").addEventListener("click", () => this.recenter());
    container.querySelectorAll("[data-map-style]").forEach((btn) => {
      btn.addEventListener("click", () => this.setMapStyle(btn.getAttribute("data-map-style")));
    });

    const activeMap = this.leafletMap;
    this.vehicleMarker = null;
    this.vehicleHeadingDeg = null;
    this.gpsAccuracyCircle = null;
    this.visualProgress = finite(this.visualProgress ?? this.currentNavigation?.progress, 0);

    const syncZoomLabels = () => {
      if (this.leafletMap !== activeMap) return;
      container.classList.toggle("map-zoom-labels", activeMap.getZoom() >= 14);
    };
    activeMap.on("zoomend", syncZoomLabels);
    activeMap.on("click", () => this.closeHospitalCard());

    this.applyLeafletBaseLayer(activeMap);

    this.leafletHospitalLayer = L.layerGroup().addTo(activeMap);
    this.leafletRouteLayers = [];
    this.drawLeafletRoute();
    syncZoomLabels();

    const initialCenter = activeMap.getCenter();
    let lastQueriedCenter = { lat: initialCenter.lat, lng: initialCenter.lng };
    this.lastOverpassPlaces = [];
    this.renderLeafletHospitalMarkers(activeMap, container, []);

    if (options.showCard && options.destination) {
      this.openHospitalCard(options.destination);
    }

    const refreshOverpassHospitals = async (center) => {
      lastQueriedCenter = { lat: center.lat, lng: center.lng };
      try {
        const overpassPlaces = await this.fetchNearbyHospitals(center.lat, center.lng, OVERPASS_RADIUS_METERS);
        if (this.leafletMap !== activeMap) return;
        this.lastOverpassPlaces = overpassPlaces;
        this.renderLeafletHospitalMarkers(activeMap, container, overpassPlaces);
      } catch {
        if (this.leafletMap !== activeMap) return;
        this.lastOverpassPlaces = [];
        this.renderLeafletHospitalMarkers(activeMap, container, []);
      }
    };

    refreshOverpassHospitals(initialCenter);

    let moveTimer = null;
    activeMap.on("moveend", () => {
      if (this.leafletMap !== activeMap) return;
      if (moveTimer) clearTimeout(moveTimer);
      moveTimer = setTimeout(() => {
        if (this.leafletMap !== activeMap) return;
        const nextCenter = activeMap.getCenter();
        if (!lastQueriedCenter || distanceKm(lastQueriedCenter, nextCenter) >= 1.8) {
          refreshOverpassHospitals(nextCenter);
        }
      }, 550);
    });
  },

  drawLeafletRoute() {
    const L = window.L;
    const map = this.leafletMap;
    if (!L || !map) return;

    this.leafletRouteLayers.forEach((layer) => layer.remove());
    this.leafletRouteLayers = [];

    const result = this.currentNavigation;
    const addLine = (points, lineOptions) => {
      if (!Array.isArray(points) || points.length < 2) return null;
      const line = L.polyline(points.map((point) => [point.lat, point.lng]), lineOptions).addTo(map);
      this.leafletRouteLayers.push(line);
      return line;
    };

    if (result?.alternative?.points?.length > 1) {
      addLine(result.alternative.points, {
        color: "#64748B",
        weight: 4,
        opacity: 0.55,
        dashArray: "7 7",
        lineCap: "round",
        lineJoin: "round"
      });
    }

    const route = result?.primary;
    if (route?.points?.length > 1) {
      addLine(route.points, {
        color: "#0369A1",
        weight: 9,
        opacity: 0.9,
        lineCap: "round",
        lineJoin: "round"
      });
      addLine(route.points, {
        color: "#0EA5E9",
        weight: 5,
        opacity: 1,
        lineCap: "round",
        lineJoin: "round"
      });

      if (this.trafficEnabled && Array.isArray(route.steps)) {
        route.steps.forEach((step) => {
          if (!Array.isArray(step.points) || step.points.length < 2) return;
          if (step.congestion !== "Heavy" && step.congestion !== "Moderate") return;
          const color = step.congestion === "Heavy" ? "#EF4444" : "#F59E0B";
          addLine(step.points, {
            color,
            weight: 5,
            opacity: 0.96,
            lineCap: "round",
            lineJoin: "round"
          });
        });
      }

      const bounds = L.latLngBounds(route.points.map((point) => [point.lat, point.lng]));
      if (bounds.isValid()) map.fitBounds(bounds.pad(0.14), { maxZoom: 15 });
    }

    const currentProgress = finite(this.visualProgress ?? result?.progress, 0);
    const start = route?.points?.[0] || result?.start || this.options?.start;
    if (start && !this.liveGpsPosition && currentProgress > 0.01) {
      const origin = L.circleMarker([finite(start.lat, 14.7011), finite(start.lng, 120.983)], {
        radius: 6,
        color: "#FFFFFF",
        weight: 2,
        fillColor: "#0F172A",
        fillOpacity: 1
      })
        .bindTooltip("Start", { direction: "top" })
        .addTo(map);
      this.leafletRouteLayers.push(origin);
    }

    this.updateLeafletVehicle();
  },

  renderOffline(container, options = {}) {
    this.cleanupActiveMap();
    const mode = this.currentNavigation?.trafficMode;
    const trafficBadge = mode === "live" ? "Live Traffic" : mode === "estimated" ? "Traffic Estimate" : "Offline";
    const rerouteBanner = this.currentNavigation?.rerouted
      ? `<span class="reroute-pill">${escapeHTML(this.currentNavigation.rerouteReason)}</span>`
      : "";

    container.innerHTML = `<canvas class="offline-canvas" aria-label="Map"></canvas>
      <div class="map-top-bar">
        <span class="map-chip traffic-status">${trafficBadge}</span>
        ${rerouteBanner}
      </div>
      <button type="button" class="map-recenter" aria-label="Re-center map">Re-center</button>
      <div class="map-hospital-card" role="region" aria-label="Hospital details" hidden></div>`;

    const canvas = container.querySelector("canvas");
    this.canvas = canvas;
    container.querySelector(".map-recenter").addEventListener("click", () => this.recenter());
    this.visualProgress = finite(this.visualProgress ?? this.currentNavigation?.progress, 0);
    this.drawCanvas();
    if (options.showCard && options.destination) {
      this.openHospitalCard(options.destination);
    }

    if (this.markerListener) canvas.removeEventListener("click", this.markerListener);
    this.markerListener = (event) => {
      const rect = canvas.getBoundingClientRect();
      const x = event.clientX - rect.left;
      const y = event.clientY - rect.top;
      const hospital = storageService.getHospitals().find((item) => {
        const point = this.project(item);
        return Math.hypot(point.x - x, point.y - y) < 24;
      });
      if (hospital) {
        this.openHospitalCard(hospital);
        container.dispatchEvent(new CustomEvent("hospital:select", { detail: hospital }));
      } else {
        this.closeHospitalCard();
      }
    };
    canvas.addEventListener("click", this.markerListener);
  },

  project(point) {
    const bounds = this.canvas?.getBoundingClientRect();
    const width = Math.max(320, bounds?.width || 900);
    const height = Math.max(300, bounds?.height || 510);
    const lng = finite(point?.lng, 120.983);
    const lat = finite(point?.lat, 14.7011);
    return {
      x: ((lng - 120.945) / 0.055) * width,
      y: ((14.738 - lat) / 0.076) * height
    };
  },

  drawCanvas() {
    if (!this.canvas) return;
    const canvas = this.canvas;
    const bounds = canvas.getBoundingClientRect();
    const dpr = Math.max(1, finite(window.devicePixelRatio, 1));
    const cssWidth = Math.max(320, bounds.width || 900);
    const cssHeight = Math.max(300, bounds.height || 510);

    canvas.width = Math.round(cssWidth * dpr);
    canvas.height = Math.round(cssHeight * dpr);

    const ctx = canvas.getContext("2d");
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);

    const width = cssWidth;
    const height = cssHeight;
    const scenario = localTrafficScenario();

    ctx.fillStyle = "#F1F5F9";
    ctx.fillRect(0, 0, width, height);

    EDGES.forEach(([a, b, road]) => {
      const p1 = this.project(NODES[a]);
      const p2 = this.project(NODES[b]);
      ctx.beginPath();
      ctx.moveTo(p1.x, p1.y);
      ctx.lineTo(p2.x, p2.y);
      ctx.lineWidth = road === "MacArthur Highway" || road === "NLEX" ? 6 : 4;
      ctx.strokeStyle = "#FFFFFF";
      ctx.stroke();

      if (this.trafficEnabled) {
        const factor = finite(scenario.roads?.[road], 1);
        ctx.beginPath();
        ctx.moveTo(p1.x, p1.y);
        ctx.lineTo(p2.x, p2.y);
        ctx.lineWidth = factor > 1.45 ? 4 : 2.5;
        ctx.strokeStyle = factor > 1.45 ? "#EF4444" : factor > 1.15 ? "#F59E0B" : "#10B981";
        ctx.stroke();
      }
    });

    const route = this.currentNavigation;
    if (route?.alternative?.points?.length > 1) {
      ctx.beginPath();
      route.alternative.points.forEach((point, index) => {
        const p = this.project(point);
        index ? ctx.lineTo(p.x, p.y) : ctx.moveTo(p.x, p.y);
      });
      ctx.setLineDash([7, 7]);
      ctx.strokeStyle = "#64748B";
      ctx.lineWidth = 3;
      ctx.stroke();
      ctx.setLineDash([]);
    }

    if (route?.primary?.points?.length > 1) {
      ctx.beginPath();
      route.primary.points.forEach((point, index) => {
        const p = this.project(point);
        index ? ctx.lineTo(p.x, p.y) : ctx.moveTo(p.x, p.y);
      });
      ctx.strokeStyle = "#0284C7";
      ctx.lineWidth = 6;
      ctx.lineCap = "round";
      ctx.lineJoin = "round";
      ctx.stroke();
    }

    storageService.getHospitals().forEach((hospital) => {
      const p = this.project(hospital);
      ctx.beginPath();
      ctx.arc(p.x, p.y, 8, 0, Math.PI * 2);
      ctx.fillStyle = statusColor(hospital.status);
      ctx.fill();
      ctx.lineWidth = 2;
      ctx.strokeStyle = "#FFFFFF";
      ctx.stroke();
    });

    const trackerPos = this.liveGpsPosition
      ? this.liveGpsPosition
      : route?.primary?.points?.length
        ? this.positionAt(route.primary.points, this.visualProgress ?? route.progress ?? 0)
        : null;
    if (trackerPos) {
      const p = this.project(trackerPos);
      ctx.beginPath();
      ctx.arc(p.x, p.y, 8, 0, Math.PI * 2);
      ctx.fillStyle = "#0284C7";
      ctx.fill();
      ctx.lineWidth = 2;
      ctx.strokeStyle = "#FFFFFF";
      ctx.stroke();
    }
  },

  positionAt(points, progress) {
    if (!Array.isArray(points) || points.length < 2) {
      const fallback = points?.[0] || STARTING_POINTS[0];
      return { lat: fallback.lat, lng: fallback.lng, bearingDeg: 0 };
    }
    const lengths = points.slice(1).map((point, index) => distanceKm(points[index], point));
    const total = lengths.reduce((sum, length) => sum + length, 0);
    if (!total) return { lat: points[0].lat, lng: points[0].lng, bearingDeg: 0 };

    const segmentBearing = (idx) => {
      const origin = points[idx];
      for (let j = idx + 1; j < points.length; j += 1) {
        if (distanceKm(origin, points[j]) > 0.0005) {
          return computeBearingDeg(origin, points[j]);
        }
      }
      for (let j = idx - 1; j >= 0; j -= 1) {
        if (distanceKm(points[j], origin) > 0.0005) {
          return computeBearingDeg(points[j], origin);
        }
      }
      return 0;
    };

    let remaining = clamp(progress, 0, 1) * total;
    for (let index = 0; index < lengths.length; index += 1) {
      if (remaining <= lengths[index] || index === lengths.length - 1) {
        const fraction = lengths[index] ? remaining / lengths[index] : 0;
        const a = points[index];
        const b = points[index + 1];
        return {
          lat: a.lat + (b.lat - a.lat) * fraction,
          lng: a.lng + (b.lng - a.lng) * fraction,
          bearingDeg: segmentBearing(index)
        };
      }
      remaining -= lengths[index];
    }
    const last = points[points.length - 1];
    return { lat: last.lat, lng: last.lng, bearingDeg: segmentBearing(points.length - 2) };
  },

  updateProgress(progress) {
    if (!this.currentNavigation) return;
    const target = clamp(progress, 0, 1);
    const from = finite(this.visualProgress ?? this.currentNavigation.progress, 0);
    this.currentNavigation.progress = target;
    this.currentNavigation.transportStatus = this.getTransportStatus(target);

    if (this.progressAnimation) cancelAnimationFrame(this.progressAnimation);

    const started = performance.now();
    const duration = 850;
    const animate = (now) => {
      const fraction = Math.min(1, (now - started) / duration);
      this.visualProgress = from + (target - from) * fraction;
      if (this.effectiveMode() === "offline") this.drawCanvas();
      else this.updateLeafletVehicle();
      if (fraction < 1) this.progressAnimation = requestAnimationFrame(animate);
      else this.progressAnimation = null;
    };
    this.progressAnimation = requestAnimationFrame(animate);
  },

  updateLeafletVehicle() {
    if (!this.leafletMap || !window.L) return;
    const points = this.currentNavigation?.primary?.points;
    const fallbackStart = this.currentNavigation?.start || this.options?.start || null;
    const destination = this.currentNavigation?.destination || this.options?.destination || null;
    const routePose = points?.length
      ? this.positionAt(points, this.visualProgress ?? this.currentNavigation?.progress ?? 0)
      : null;

    const point = this.liveGpsPosition
      ? { lat: this.liveGpsPosition.lat, lng: this.liveGpsPosition.lng }
      : routePose || fallbackStart;
    if (!point) return;

    const hasGpsHeading = Number.isFinite(Number(this.liveGpsPosition?.heading)) && this.liveGpsPosition?.heading !== null;
    const rawBearing = hasGpsHeading
      ? Number(this.liveGpsPosition.heading)
      : routePose && Number.isFinite(routePose.bearingDeg)
        ? routePose.bearingDeg
        : destination
          ? computeBearingDeg(point, destination)
          : 0;

    if (this.vehicleHeadingDeg === null || !Number.isFinite(this.vehicleHeadingDeg)) {
      this.vehicleHeadingDeg = rawBearing;
    } else {
      const delta = ((((rawBearing - this.vehicleHeadingDeg) % 360) + 540) % 360) - 180;
      this.vehicleHeadingDeg += delta;
    }

    const label = this.liveGpsPosition ? "Live GPS Location" : "Current Location";
    if (!this.vehicleMarker) {
      this.vehicleMarker = window.L.marker([finite(point.lat, 14.7011), finite(point.lng, 120.983)], {
        icon: createUserLocationIcon(this.vehicleHeadingDeg),
        title: label,
        alt: label,
        zIndexOffset: 900
      });
      this.vehicleMarker.addTo(this.leafletMap);
    } else {
      this.vehicleMarker.setLatLng([finite(point.lat, 14.7011), finite(point.lng, 120.983)]);
      const arrowEl = this.vehicleMarker.getElement?.()?.querySelector?.(".user-location-arrow");
      if (arrowEl) {
        arrowEl.style.transform = `rotate(${this.vehicleHeadingDeg.toFixed(1)}deg)`;
      }
    }

    if (this.liveGpsPosition) {
      const radius = clamp(finite(this.liveGpsPosition.accuracy, 20), 10, 500);
      if (!this.gpsAccuracyCircle) {
        this.gpsAccuracyCircle = window.L.circle([point.lat, point.lng], {
          radius,
          color: "#0284C7",
          weight: 1,
          fillColor: "#0284C7",
          fillOpacity: 0.12
        }).addTo(this.leafletMap);
      } else {
        this.gpsAccuracyCircle.setLatLng([point.lat, point.lng]).setRadius(radius);
      }
    }
  },

  recenter() {
    const routePoints = this.currentNavigation?.primary?.points;
    if (this.leafletMap && window.L) {
      if (routePoints?.length > 1) {
        const bounds = window.L.latLngBounds(routePoints.map((point) => [point.lat, point.lng]));
        if (bounds.isValid()) this.leafletMap.flyToBounds(bounds.pad(0.14), { maxZoom: 15, duration: 0.8 });
      } else {
        const point = this.liveGpsPosition || this.currentNavigation?.start || this.options?.start || { lat: 14.7011, lng: 120.983 };
        this.leafletMap.flyTo([point.lat, point.lng], 14, { duration: 0.8 });
      }
    } else if (this.canvas) {
      this.drawCanvas();
    }
  },

  setTrafficEnabled(enabled) {
    this.trafficEnabled = Boolean(enabled);
    if (this.container?.isConnected) this.render(this.container, this.options || {});
  },

  setMode(mode) {
    this.mode = mode === "google" ? "free" : ["auto", "free", "offline"].includes(mode) ? mode : "auto";
    this.forceOffline = false;
  }
};

window.addEventListener("resize", () => {
  if (mapService.canvas) mapService.drawCanvas();
  if (mapService.leafletMap) mapService.leafletMap.invalidateSize();
});
