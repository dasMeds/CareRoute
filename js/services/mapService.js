// js/services/mapService.js

import * as maplibreModule from "maplibre-gl";
import { CONFIG } from "../config.js";
import { storageService } from "./storageService.js";
import { resolveCapacityStatus } from "../data/hospitals.js";
import { mobileIcon, USER_LOCATION_ICON_URL } from "../../assets/icons.js";
import { attachMobileSheetDrag } from "../components/mobileSheet.js";

const DEFAULT_TRAFFIC_API_KEY = "Td7NkxMVT7JOeJkDvMwLKPgnle0wtHrU";
const VALENZUELA_CENTER_LNGLAT = [120.9830, 14.7011];
const OVERPASS_API_URL = "https://overpass-api.de/api/interpreter";
const OVERPASS_RADIUS_METERS = 5000;
const OVERPASS_CACHE_TTL_MS = 5 * 60 * 1000;

const OPENFREEMAP_STREET_STYLE = "https://tiles.openfreemap.org/styles/liberty";
const ESRI_WORLD_IMAGERY_TILES = [
  "https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}"
];

const SOURCE_IDS = Object.freeze({
  satellite: "careroute-satellite-source",
  tomtomTraffic: "careroute-tomtom-traffic-source",
  altRoute: "careroute-alt-route",
  primaryRoute: "careroute-primary-route",
  trafficRoute: "careroute-traffic-route",
  routeArrows: "careroute-route-arrows",
  gpsAccuracy: "careroute-gps-accuracy"
});

const LAYER_IDS = Object.freeze({
  satellite: "careroute-satellite-layer",
  tomtomTraffic: "careroute-tomtom-traffic-layer",
  buildings3d: "careroute-3d-buildings",
  gpsAccuracyFill: "careroute-gps-accuracy-fill",
  gpsAccuracyLine: "careroute-gps-accuracy-line",
  altRoute: "careroute-alt-route-line",
  routeCasing: "careroute-route-casing",
  routeCore: "careroute-route-core",
  trafficRoute: "careroute-traffic-line",
  routeArrows: "careroute-route-arrows-layer"
});

const ROUTE_ARROW_IMAGE_ID = "careroute-turn-arrow";

function getMapLibre() {
  if (typeof window !== "undefined" && window.maplibregl) {
    return window.maplibregl;
  }
  return maplibreModule;
}

function readInitialMapStyle() {
  try {
    const saved = typeof localStorage !== "undefined" ? localStorage.getItem("careroute.mapStyle") : "";
    return saved === "satellite" ? "satellite" : "street";
  } catch {
    return "street";
  }
}

const STARTING_POINTS = [
  { name: "PLV Maysan Campus", lat: 14.69810, lng: 120.97882 },
  { name: "Karuhatan", lat: 14.68995, lng: 120.97400 },
  { name: "Malinta", lat: 14.69480, lng: 120.96450 },
  { name: "Marulas", lat: 14.67377, lng: 120.98174 },
  { name: "Malanday", lat: 14.71523, lng: 120.95750 }
];

const NODES = {
  PLV: { lat: 14.69810, lng: 120.97882 },
  MAYSAN: { lat: 14.69774, lng: 120.97923 },
  KARUHATAN: { lat: 14.68995, lng: 120.97400 },
  MALANDAY: { lat: 14.71523, lng: 120.95750 },
  NLEX: { lat: 14.70250, lng: 120.99500 },
  POLO: { lat: 14.70660, lng: 120.94665 },
  PASO: { lat: 14.70620, lng: 120.95353 },
  MALINTA: { lat: 14.69480, lng: 120.96450 },
  MARULAS: { lat: 14.67808, lng: 120.98047 },
  SOUTH: { lat: 14.67185, lng: 120.98282 },
  GOV: { lat: 14.68595, lng: 120.99564 }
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

export function toLngLat(point) {
  if (Array.isArray(point) && point.length >= 2) {
    return [
      finite(point[0], VALENZUELA_CENTER_LNGLAT[0]),
      finite(point[1], VALENZUELA_CENTER_LNGLAT[1])
    ];
  }
  return [
    finite(point?.lng ?? point?.lon, VALENZUELA_CENTER_LNGLAT[0]),
    finite(point?.lat, VALENZUELA_CENTER_LNGLAT[1])
  ];
}

function emptyFeatureCollection() {
  return { type: "FeatureCollection", features: [] };
}

function createCirclePolygonGeoJSON(centerPoint, radiusMeters, steps = 40) {
  const [lng, lat] = toLngLat(centerPoint);
  const km = Math.max(0.01, finite(radiusMeters, 20) / 1000);
  const dLat = km / 111.32;
  const dLng = km / (111.32 * Math.max(0.1, Math.cos((lat * Math.PI) / 180)));
  const ring = [];
  for (let i = 0; i <= steps; i += 1) {
    const theta = (i / steps) * Math.PI * 2;
    ring.push([lng + Math.cos(theta) * dLng, lat + Math.sin(theta) * dLat]);
  }
  return {
    type: "FeatureCollection",
    features: [{ type: "Feature", properties: {}, geometry: { type: "Polygon", coordinates: [ring] } }]
  };
}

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
      points: [NODES[a], NODES[b]],
      congestion: congestion > 1.45 ? "Heavy" : congestion > 1.15 ? "Moderate" : "Smooth"
    });
  });

  const connectors = distanceKm(start, NODES[originNode]) + distanceKm(destination, NODES[destinationNode]);
  totalKm += connectors;
  weightedMinutes += (connectors / 25) * 60;

  if (!Number.isFinite(totalKm) || totalKm < 0.1) totalKm = Math.max(0.3, distanceKm(start, destination) * 1.35);
  const eta = Math.max(1, Math.round(finite(weightedMinutes, totalKm * 2.5)));

  if (!segments.length) {
    segments.push({ road: "Local road", distanceKm: totalKm, speedKmh: totalKm / (eta / 60), from: start, to: destination, points: [start, destination], congestion: "Smooth" });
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
      points: segment.points,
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
  const safeName = String(clinicName || "Hospital");
  const tier = resolveCapacityStatus(status);
  const modifierClass = `pin-teardrop--${tier}`;
  const pillLabel = escapeHTML(derivePinCodeLabel(safeName, code));
  const pinInnerHtml = `<div class="pin-teardrop ${modifierClass}"><div class="pin-inner"><span class="pin-cross" aria-hidden="true"></span></div></div><span class="pin-code-pill">${pillLabel}</span>`;

  if (typeof document !== "undefined" && typeof document.createElement === "function") {
    const hostEl = document.createElement("div");
    hostEl.className = "hospital-marker-host";
    hostEl.title = safeName;
    if (photoUrl) hostEl.dataset.photoUrl = String(photoUrl);

    const buttonHtml = `<button type="button" class="custom-hospital-pin" aria-label="${escapeHTML(safeName)}">${pinInnerHtml}</button>`;
    if (typeof hostEl.appendChild === "function") {
      const btn = document.createElement("button");
      btn.type = "button";
      btn.className = "custom-hospital-pin";
      btn.title = safeName;
      btn.setAttribute("aria-label", safeName);
      btn.innerHTML = pinInnerHtml;
      hostEl.appendChild(btn);
    } else {
      hostEl.innerHTML = buttonHtml;
    }
    return hostEl;
  }

  return { className: "hospital-marker-host", html: `<button type="button" class="custom-hospital-pin">${pinInnerHtml}</button>`, title: safeName };
}

export function createUserLocationIcon(bearingDeg = 0, isNavigating = false) {
  const angle = finite(bearingDeg, 0);
  const innerHtml = isNavigating
    ? `<div class="nav-chevron-puck" aria-hidden="true">
        <span class="nav-chevron-halo"></span>
        <svg class="nav-chevron-svg" width="44" height="44" viewBox="0 0 44 44" fill="none" xmlns="http://www.w3.org/2000/svg">
          <defs>
            <linearGradient id="careRouteNavPuckGrad" x1="22" y1="4" x2="22" y2="38" gradientUnits="userSpaceOnUse">
              <stop offset="0%" stop-color="#38BDF8"/>
              <stop offset="100%" stop-color="#2563EB"/>
            </linearGradient>
          </defs>
          <path d="M22 4L37 36L22 29.5L7 36L22 4Z" fill="url(#careRouteNavPuckGrad)" stroke="#FFFFFF" stroke-width="3.2" stroke-linejoin="round"/>
        </svg>
      </div>`
    : `<div class="user-location-pin"><div class="user-location-marker"><span class="user-location-pulse" aria-hidden="true"></span><div class="user-location-arrow" style="transform: rotate(${angle.toFixed(1)}deg)"><img src="${escapeHTML(USER_LOCATION_ICON_URL)}" alt="" aria-hidden="true"></div></div></div>`;

  if (typeof document !== "undefined" && typeof document.createElement === "function") {
    const hostEl = document.createElement("div");
    hostEl.className = isNavigating ? "user-marker-host is-navigating" : "user-marker-host";
    hostEl.innerHTML = innerHtml;
    return hostEl;
  }

  return { className: isNavigating ? "user-marker-host is-navigating" : "user-marker-host", html: innerHtml };
}

export function buildTurnArrowFeatures(route) {
  const features = [];
  const points = Array.isArray(route?.points) ? route.points : [];
  if (points.length < 2) return features;

  const placed = [];
  const pushArrow = (pt, bearing) => {
    if (!pt || !Number.isFinite(bearing)) return;
    const tooClose = placed.some((existing) => distanceKm(existing, pt) < 0.08);
    if (tooClose) return;
    placed.push(pt);
    features.push({
      type: "Feature",
      properties: { bearing: Number(bearing.toFixed(1)) },
      geometry: { type: "Point", coordinates: toLngLat(pt) }
    });
  };

  if (Array.isArray(route?.steps)) {
    route.steps.forEach((step, idx) => {
      if (idx === 0) return;
      const stepPts = Array.isArray(step?.points) ? step.points : [];
      if (stepPts.length < 2) return;
      const startPt = stepPts[0];
      const nextPt = stepPts.find((p, i) => i > 0 && distanceKm(startPt, p) > 0.005) || stepPts[1];
      pushArrow(startPt, computeBearingDeg(startPt, nextPt));
    });
  }

  let accumKm = 0;
  for (let i = 1; i < points.length - 1; i += 1) {
    const prev = points[i - 1];
    const curr = points[i];
    const next = points[i + 1];
    accumKm += distanceKm(prev, curr);
    const b1 = computeBearingDeg(prev, curr);
    const b2 = computeBearingDeg(curr, next);
    const turnDelta = Math.abs((((b2 - b1) % 360) + 540) % 360 - 180);
    if (turnDelta >= 22 || accumKm >= 0.35) {
      pushArrow(curr, b2);
      accumKm = 0;
    }
  }

  return features;
}

function registerRouteArrowImage(activeMap) {
  if (!activeMap || typeof activeMap.hasImage !== "function" || activeMap.hasImage(ROUTE_ARROW_IMAGE_ID)) return;
  if (typeof document === "undefined" || typeof document.createElement !== "function") return;
  const size = 36;
  const canvas = document.createElement("canvas");
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext?.("2d");
  if (!ctx) return;

  ctx.clearRect(0, 0, size, size);
  ctx.save();
  ctx.shadowColor = "rgba(15, 23, 42, 0.42)";
  ctx.shadowBlur = 4;
  ctx.shadowOffsetY = 1;
  ctx.strokeStyle = "#FFFFFF";
  ctx.lineWidth = 4.5;
  ctx.lineCap = "round";
  ctx.lineJoin = "round";
  ctx.beginPath();
  ctx.moveTo(10, 23);
  ctx.lineTo(18, 12);
  ctx.lineTo(26, 23);
  ctx.stroke();
  ctx.restore();

  const imageData = ctx.getImageData(0, 0, size, size);
  activeMap.addImage?.(ROUTE_ARROW_IMAGE_ID, imageData, { pixelRatio: 2 });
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

  const distanceKmVal = Math.max(0.1, finite(route.distance, 0) / 1000);
  const eta = Math.max(1, Math.round(Math.max(0, finite(route.duration, 0)) / 60));
  const speedKmh = Number((distanceKmVal / (eta / 60)).toFixed(1));
  const hasCongestion = steps.some((step) => step.congestion !== "Smooth");

  return {
    points,
    segments: steps.map((step) => ({
      road: step.road,
      distanceKm: step.distanceKm,
      points: step.points,
      congestion: step.congestion
    })),
    distanceKm: Number(distanceKmVal.toFixed(2)),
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

function mapTomTomManeuver(rawManeuver) {
  const m = String(rawManeuver || "").toUpperCase();
  if (m.includes("ARRIVE")) return { type: "arrive", modifier: "" };
  if (m.includes("DEPART")) return { type: "depart", modifier: "" };
  if (m.includes("ROUNDABOUT")) return { type: "roundabout", modifier: "" };
  if (m.includes("UTURN")) return { type: "turn", modifier: "uturn" };
  if (m.includes("SHARP_LEFT")) return { type: "turn", modifier: "sharp left" };
  if (m.includes("SHARP_RIGHT")) return { type: "turn", modifier: "sharp right" };
  if (m.includes("BEAR_LEFT") || m.includes("KEEP_LEFT")) return { type: "turn", modifier: "slight left" };
  if (m.includes("BEAR_RIGHT") || m.includes("KEEP_RIGHT")) return { type: "turn", modifier: "slight right" };
  if (m.includes("LEFT")) return { type: "turn", modifier: "left" };
  if (m.includes("RIGHT")) return { type: "turn", modifier: "right" };
  if (m.includes("MERGE")) return { type: "merge", modifier: "" };
  return { type: "continue", modifier: "straight" };
}

function normalizeTomTomRoute(route) {
  const points = (route.legs || []).flatMap((leg) =>
    (leg.points || [])
      .filter((pt) => Number.isFinite(Number(pt?.latitude)) && Number.isFinite(Number(pt?.longitude)))
      .map((pt) => ({ lat: Number(pt.latitude), lng: Number(pt.longitude) }))
  );

  const summary = route.summary || {};
  const totalMeters = Math.max(100, finite(summary.lengthInMeters, 100));
  const travelSeconds = Math.max(60, finite(summary.travelTimeInSeconds, 60));
  const noTrafficSeconds = Math.max(1, finite(summary.noTrafficTravelTimeInSeconds, travelSeconds));
  const delaySeconds = Math.max(0, finite(summary.trafficDelayInSeconds, travelSeconds - noTrafficSeconds));
  const trafficFactor = clamp(travelSeconds / noTrafficSeconds, 0.85, 3.0);
  const routeCongestion = delaySeconds >= 240 || trafficFactor >= 1.45 ? "Heavy" : delaySeconds >= 90 || trafficFactor >= 1.18 ? "Moderate" : "Smooth";

  const instructions = route.guidance?.instructions || [];
  const steps = instructions.map((inst, index) => {
    const nextInst = instructions[index + 1];
    const startOffset = Math.max(0, finite(inst.routeOffsetInMeters, 0));
    const endOffset = nextInst ? Math.max(startOffset, finite(nextInst.routeOffsetInMeters, startOffset)) : totalMeters;
    const stepMeters = Math.max(0, endOffset - startOffset);
    const stepSeconds = Math.max(0, (nextInst ? finite(nextInst.travelTimeInSeconds, travelSeconds) : travelSeconds) - finite(inst.travelTimeInSeconds, 0));
    const { type, modifier } = mapTomTomManeuver(inst.maneuver);
    const road = String(inst.street || inst.roadNumbers?.[0] || "Valenzuela road");
    const stepRatio = stepMeters > 0 && stepSeconds > 0 ? 30 / Math.max(5, (stepMeters / 1000) / (stepSeconds / 3600)) : trafficFactor;
    const startPtIdx = Math.min(Math.max(0, points.length - 1), Math.floor((startOffset / totalMeters) * Math.max(0, points.length - 1)));
    const endPtIdx = Math.min(Math.max(0, points.length - 1), Math.max(startPtIdx + 1, Math.ceil((endOffset / totalMeters) * Math.max(0, points.length - 1))));
    const stepPoints = points.slice(startPtIdx, endPtIdx + 1);

    return {
      maneuver: type === "turn" && modifier ? `turn-${modifier}` : type,
      maneuverType: type,
      maneuverModifier: modifier,
      instruction: String(inst.message || maneuverInstruction(type, modifier, road)),
      road,
      distanceKm: Number((stepMeters / 1000).toFixed(2)),
      durationSeconds: stepSeconds,
      congestion: congestionLabel(Math.max(stepRatio, trafficFactor)),
      points: stepPoints.length >= 2 ? stepPoints : points.slice(0, 2)
    };
  });

  const distanceKmVal = Math.max(0.1, totalMeters / 1000);
  const eta = Math.max(1, Math.round(travelSeconds / 60));
  const speedKmh = Number((distanceKmVal / (eta / 60)).toFixed(1));
  const hasCongestion = routeCongestion !== "Smooth" || steps.some((step) => step.congestion !== "Smooth");

  return {
    points,
    segments: steps.map((step) => ({
      road: step.road,
      distanceKm: step.distanceKm,
      points: step.points,
      congestion: step.congestion
    })),
    distanceKm: Number(distanceKmVal.toFixed(2)),
    eta,
    trafficDelayMin: Math.round(delaySeconds / 60),
    speedKmh: Number.isFinite(speedKmh) ? speedKmh : 0,
    hasCongestion,
    trafficMode: "live",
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
  map: null,
  mapStyleReady: false,
  hospitalMarkers: [],
  hospitalMarkersById: new Map(),
  originTrailMarker: null,
  overpassCache: new Map(),
  overpassInFlight: new Map(),
  lastOverpassPlaces: [],
  wikipediaPhotoCache: new Map(),
  wikipediaInFlight: new Map(),
  wikipediaQueueChain: Promise.resolve(),
  activeCardHospital: null,
  activeCardEl: null,
  activeCardHome: null,
  activeCardPage: null,
  cardDismissToken: 0,
  resolveOsmPhotoUrl,
  createHospitalPin,
  createUserLocationIcon,
  computeBearingDeg,
  toLngLat,
  fetchWikipediaHospitalPhoto,
  vehicleMarker: null,
  vehicleMarkerNavMode: false,
  vehicleHeadingDeg: null,
  visualProgress: 0,
  isNavigating: false,
  isFollowingUser: true,
  lastCameraUpdateAt: 0,
  cameraTransitionUntil: 0,
  cameraBearingDeg: null,
  forceOffline: false,
  renderToken: 0,
  routeCalculationToken: 0,

  getTrafficApiKey() {
    const candidates = [
      this.trafficApiKey,
      CONFIG?.tomtomApiKey,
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

        const isSimulatedOrNavigating = Boolean(this.isNavigating || this.progressAnimation || (this.currentNavigation?.progress || 0) > 0);
        const isDeviceMoving = Number.isFinite(Number(coords.speedMps)) && Number(coords.speedMps) > 0.5;
        if (this.currentNavigation && !isSimulatedOrNavigating) {
          this.currentNavigation.start = { lat: coords.lat, lng: coords.lng };
          if (this.currentNavigation.destination && isDeviceMoving) {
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
        else this.updateMapVehicle();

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
    if (this.map && this.mapStyleReady) {
      this.map.getSource?.(SOURCE_IDS.gpsAccuracy)?.setData?.(emptyFeatureCollection());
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
      const distKm = Math.max(0.1, finite(route.distanceKm, 0.5));
      const baseEta = Math.max(1, finite(route.eta, Math.round((distKm / 30) * 60)));
      const liveEta = Math.max(1, Math.round(baseEta * avgFactor));
      const liveCongestion = congestionLabel(avgFactor);

      const updatedSteps = (route.steps || []).map((step) => ({
        ...step,
        congestion: step.congestion === "Heavy" ? "Heavy" : liveCongestion
      }));

      return {
        ...route,
        eta: liveEta,
        speedKmh: Number((distKm / Math.max(liveEta / 60, 1 / 60)).toFixed(1)),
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

  async loadMapLibre() {
    const lib = getMapLibre();
    if (lib?.Map) return true;
    return false;
  },

  async requestTomTomRoute(start, destination, apiKey = this.getTrafficApiKey()) {
    if (!apiKey || !navigator.onLine) return null;
    const [startLng, startLat] = toLngLat(start);
    const [destLng, destLat] = toLngLat(destination);
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 12000);

    try {
      const url = `https://api.tomtom.com/routing/1/calculateRoute/${startLat},${startLng}:${destLat},${destLng}/json?key=${encodeURIComponent(apiKey)}&traffic=true&travelMode=car&instructionsType=text&maxAlternatives=1`;
      const response = await fetch(url, { signal: controller.signal, headers: { Accept: "application/json" } });
      if (!response.ok) throw new Error(`TomTom Routing HTTP ${response.status}`);
      const payload = await response.json();
      if (!Array.isArray(payload.routes) || !payload.routes.length) {
        throw new Error("TomTom Routing returned no routes");
      }
      const routes = payload.routes.map((r) => normalizeTomTomRoute(r));
      if (routes[0].points.length < 2) throw new Error("No TomTom route geometry");
      return routes;
    } finally {
      clearTimeout(timeout);
    }
  },

  async requestOsrmRoute(start, destination) {
    const [startLng, startLat] = toLngLat(start);
    const [destLng, destLat] = toLngLat(destination);
    const coordinates = `${startLng},${startLat};${destLng},${destLat}`;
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

  clearHospitalMarkers() {
    this.hospitalMarkersById.forEach((record) => record.marker?.remove?.());
    this.hospitalMarkersById.clear();
    this.hospitalMarkers.forEach((marker) => marker?.remove?.());
    this.hospitalMarkers = [];
  },

  cleanupActiveMap() {
    this.cardDismissToken += 1;
    this.activeCardPage?.classList.remove("has-open-hospital-card");
    this.activeCardEl?.remove();
    this.activeCardEl = null;
    this.activeCardHome = null;
    this.activeCardPage = null;
    if (this.animation) cancelAnimationFrame(this.animation);
    this.animation = null;
    this.canvas = null;
    this.clearHospitalMarkers();
    if (this.vehicleMarker) {
      this.vehicleMarker.remove?.();
      this.vehicleMarker = null;
    }
    this.vehicleMarkerNavMode = false;
    if (this.originTrailMarker) {
      this.originTrailMarker.remove?.();
      this.originTrailMarker = null;
    }
    if (this.progressAnimation) {
      cancelAnimationFrame(this.progressAnimation);
      this.progressAnimation = null;
    }
    this.vehicleHeadingDeg = null;
    this.isNavigating = false;
    this.isFollowingUser = true;
    this.lastCameraUpdateAt = 0;
    this.cameraTransitionUntil = 0;
    this.cameraBearingDeg = null;
    this.mapStyleReady = false;
    this.activeCardHospital = null;
    if (this.map) {
      this.map.remove?.();
      this.map = null;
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
    const phoneNumber = String(item.phone || item.tags?.phone || item.tags?.["contact:phone"] || "").replace(/[^\d+]/g, "");
    const phoneAction = /^\+?\d{6,15}$/.test(phoneNumber)
      ? `<a class="map-card-phone-link" href="tel:${escapeHTML(phoneNumber)}" aria-label="Call ${escapeHTML(item.name || "hospital")}">${mobileIcon("phone", 16)}<span>Call</span></a>`
      : "";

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
      <button type="button" class="map-card-handle" aria-label="Drag down to close hospital preview"></button>
      <div class="map-card-banner">
        ${bannerContent}
        <button type="button" class="map-card-close" data-close-hospital-card aria-label="Close hospital preview"><span class="map-card-close-mobile-icon">${mobileIcon("x", 16)}</span></button>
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
          ${phoneAction}
          <button type="button" class="${isActiveDest ? "secondary-button" : "primary-button"} map-card-route-btn" data-route-hospital-card>
            ${isActiveDest ? "Center Route" : "Route Here"}
          </button>
        </div>
      </div>`;
  },

  syncHospitalMarkerHighlights() {
    const activeDestId = this.currentNavigation?.destination?.id || null;
    const previewId = this.activeCardHospital?.id || null;
    const highlightedId = previewId || activeDestId;

    this.hospitalMarkersById.forEach((record, id) => {
      const isPreview = Boolean(previewId && id === previewId);
      const isSelected = Boolean(highlightedId && id === highlightedId);
      record.hostEl?.classList?.toggle?.("is-previewed", isPreview);
      record.hostEl?.classList?.toggle?.("is-selected", isSelected);
      record.pinEl?.classList?.toggle?.("is-previewed", isPreview);
      record.pinEl?.classList?.toggle?.("is-selected", isSelected);
    });
  },

  openHospitalCard(hospital) {
    if (!hospital || !this.container) return;
    const cardEl = this.activeCardEl?.isConnected
      ? this.activeCardEl
      : this.container.querySelector(".map-hospital-card");
    if (!cardEl) return;

    this.activeCardEl = cardEl;
    const page = this.container.closest(".page[data-role-page]");
    if (page && window.matchMedia("(max-width: 1023px)").matches) {
      if (cardEl.parentElement !== page) {
        this.activeCardHome = this.container;
        this.activeCardPage = page;
        page.appendChild(cardEl);
      }
      page.classList.add("has-open-hospital-card");
    }

    this.cardDismissToken += 1;
    this.activeCardHospital = hospital;
    this.syncHospitalMarkerHighlights();
    cardEl.classList.remove("is-dragging", "is-dismissing", "is-expanded");
    cardEl.style.removeProperty("--sheet-drag-y");
    cardEl.hidden = false;
    cardEl.innerHTML = this.buildHospitalCardMarkup(hospital);

    const handle = cardEl.querySelector(".map-card-handle");
    attachMobileSheetDrag(handle, cardEl, (offsetY, threshold) => {
      if (offsetY > threshold) {
        cardEl.classList.add("is-dismissing");
        const dismissToken = ++this.cardDismissToken;
        const finishDismiss = () => {
          if (dismissToken === this.cardDismissToken && this.activeCardHospital?.id === hospital.id) {
            this.closeHospitalCard();
          }
        };
        const onTransitionEnd = (event) => {
          if (event.target !== cardEl || event.propertyName !== "transform") return;
          cardEl.removeEventListener("transitionend", onTransitionEnd);
          finishDismiss();
        };
        cardEl.addEventListener("transitionend", onTransitionEnd);
        window.setTimeout(finishDismiss, 360);
      } else if (offsetY < -threshold) {
        cardEl.classList.add("is-expanded");
      }
    }, () => cardEl.classList.toggle("is-expanded"));

    cardEl.querySelectorAll("[data-close-hospital-card]").forEach((button) => {
      button.addEventListener("click", (event) => {
        event.stopPropagation();
        this.closeHospitalCard();
      });
    });
    cardEl.querySelector("[data-route-hospital-card]")?.addEventListener("click", (event) => {
      event.stopPropagation();
      if (this.currentNavigation?.destination?.id === hospital.id) {
        this.recenter();
      } else {
        (this.activeCardHome || this.container).dispatchEvent(new CustomEvent("hospital:select", { detail: hospital }));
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
    const dismissToken = ++this.cardDismissToken;
    this.activeCardHospital = null;
    this.syncHospitalMarkerHighlights();
    const cardEl = this.activeCardEl || this.container?.querySelector?.(".map-hospital-card");
    if (!cardEl) return;
    const wasOpen = cardEl.classList.contains("is-open");
    const home = this.activeCardHome;
    const page = this.activeCardPage;
    cardEl.classList.remove("is-open", "is-dragging", "is-dismissing", "is-expanded");
    cardEl.style.removeProperty("--sheet-drag-y");
    const finishClose = () => {
      if (dismissToken !== this.cardDismissToken || this.activeCardHospital) return;
      page?.classList.remove("has-open-hospital-card");
      if (home?.isConnected && cardEl.parentElement !== home) home.appendChild(cardEl);
      if (this.activeCardEl === cardEl) {
        this.activeCardEl = null;
        this.activeCardHome = null;
        this.activeCardPage = null;
      }
    };
    if (wasOpen && home) window.setTimeout(finishClose, 300);
    else finishClose();
  },

  async fetchNearbyHospitals(centerLat, centerLng, radiusMeters = OVERPASS_RADIUS_METERS) {
    const lat = finite(centerLat, VALENZUELA_CENTER_LNGLAT[1]);
    const lng = finite(centerLng, VALENZUELA_CENTER_LNGLAT[0]);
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

  renderHospitalMarkers(activeMap, container, overpassPlaces = []) {
    const maplibregl = getMapLibre();
    if (!maplibregl?.Marker || this.map !== activeMap) return;

    const localHospitals = storageService.getHospitals();
    const matchedOsmByLocalId = new Map();
    const unmatchedOsmPlaces = [];

    for (const osmPlace of overpassPlaces) {
      const osmNorm = normalizeHospitalName(osmPlace.name);
      const osmTokens = significantHospitalTokens(osmPlace.name);
      const matchedLocal = localHospitals.find((local) => {
        if (matchedOsmByLocalId.has(local.id)) return false;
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
        matchedOsmByLocalId.set(matchedLocal.id, osmPlace);
      } else {
        unmatchedOsmPlaces.push(osmPlace);
      }
    }

    const desiredById = new Map();
    const mapCenter = activeMap.getCenter?.() || { lat: VALENZUELA_CENTER_LNGLAT[1], lng: VALENZUELA_CENTER_LNGLAT[0] };

    localHospitals.forEach((hospital) => {
      const isSelected = this.currentNavigation?.destination?.id === hospital.id || this.activeCardHospital?.id === hospital.id;
      if (overpassPlaces.length > 0 && !isSelected && distanceKm(hospital, mapCenter) > 8) return;

      const matchedOsm = matchedOsmByLocalId.get(hospital.id) || null;
      const localPhotoUrl = getLocalFacilityPhotoUrl(hospital);
      const cachedWikiUrl = this.getCachedWikipediaPhoto(hospital.name);
      const photoUrl = localPhotoUrl || matchedOsm?.photoUrl || matchedOsm?.wikipediaPhotoUrl || cachedWikiUrl || null;
      const pinStatus = resolveCapacityStatus(hospital.status, hospital.available);

      desiredById.set(hospital.id, {
        id: hospital.id,
        lat: hospital.lat,
        lng: hospital.lng,
        initialPhotoUrl: photoUrl,
        clinicName: hospital.name,
        pinStatus,
        pinCode: hospital.code,
        selectPayload: { ...hospital, lat: hospital.lat, lng: hospital.lng, photoUrl },
        allowWikiLookup: !localPhotoUrl && !matchedOsm?.photoUrl,
        sourceRecord: matchedOsm
      });
    });

    unmatchedOsmPlaces.forEach((osmPlace) => {
      const cachedWikiUrl = this.getCachedWikipediaPhoto(osmPlace.name);
      const photoUrl = osmPlace.photoUrl || osmPlace.wikipediaPhotoUrl || cachedWikiUrl || null;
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

      desiredById.set(osmPlace.osmId, {
        id: osmPlace.osmId,
        lat: osmPlace.lat,
        lng: osmPlace.lng,
        initialPhotoUrl: photoUrl,
        clinicName: osmPlace.name,
        pinStatus: "default",
        pinCode: osmHospitalPayload.code,
        selectPayload: osmHospitalPayload,
        allowWikiLookup: !osmPlace.photoUrl,
        sourceRecord: osmPlace
      });
    });

    for (const [existingId, record] of this.hospitalMarkersById.entries()) {
      if (!desiredById.has(existingId)) {
        record.marker?.remove?.();
        this.hospitalMarkersById.delete(existingId);
      }
    }

    for (const [id, spec] of desiredById.entries()) {
      const existing = this.hospitalMarkersById.get(id);
      if (existing) {
        existing.selectPayload = spec.selectPayload;
        if (existing.pinStatus !== spec.pinStatus) {
          const teardropEl = existing.hostEl?.querySelector?.(".pin-teardrop");
          if (teardropEl) {
            teardropEl.className = `pin-teardrop pin-teardrop--${spec.pinStatus}`;
          }
          existing.pinStatus = spec.pinStatus;
        }
        if (existing.lat !== spec.lat || existing.lng !== spec.lng) {
          existing.lat = spec.lat;
          existing.lng = spec.lng;
          existing.marker.setLngLat(toLngLat(spec));
        }
        if (spec.initialPhotoUrl && existing.hostEl?.dataset) {
          existing.hostEl.dataset.photoUrl = spec.initialPhotoUrl;
        }
        continue;
      }

      const hostEl = createHospitalPin(spec.initialPhotoUrl, spec.clinicName, spec.pinStatus, spec.pinCode);
      if (hostEl.dataset) {
        hostEl.dataset.hospitalId = String(id);
      }
      const pinEl = hostEl.querySelector?.(".custom-hospital-pin") || hostEl;

      const record = {
        id,
        lat: spec.lat,
        lng: spec.lng,
        pinStatus: spec.pinStatus,
        selectPayload: spec.selectPayload,
        hostEl,
        pinEl,
        marker: null
      };

      const handlePreview = (event) => {
        event?.stopPropagation?.();
        this.openHospitalCard(record.selectPayload);
      };
      hostEl.addEventListener?.("click", handlePreview);

      const marker = new maplibregl.Marker({ element: hostEl, anchor: "bottom" })
        .setLngLat(toLngLat(spec))
        .addTo(activeMap);
      record.marker = marker;
      this.hospitalMarkersById.set(id, record);

      if (!spec.initialPhotoUrl && spec.allowWikiLookup) {
        this.lookupWikipediaPhotoCached(spec.clinicName).then((thumbnailUrl) => {
          if (!thumbnailUrl) return;
          if (spec.sourceRecord) spec.sourceRecord.wikipediaPhotoUrl = thumbnailUrl;
          record.selectPayload = { ...record.selectPayload, photoUrl: thumbnailUrl };
          if (this.map !== activeMap || this.hospitalMarkersById.get(id) !== record) return;
          if (hostEl.dataset) hostEl.dataset.photoUrl = thumbnailUrl;
          if (this.activeCardHospital?.id === id) {
            this.openHospitalCard({ ...this.activeCardHospital, photoUrl: thumbnailUrl });
          }
        });
      }
    }

    this.hospitalMarkers = [...this.hospitalMarkersById.values()].map((r) => r.marker);
    this.syncHospitalMarkerHighlights();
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
    const canReuseMap =
      this.effectiveMode() === "free" &&
      this.container === container &&
      this.map &&
      Boolean(container.querySelector(".maplibre-map"));

    this.container = container;
    this.options = options;

    if (options.trackGps) {
      this.startGpsTracking(options.gpsOptions);
    }

    if (canReuseMap) {
      this.updateTopBarChips(container);
      this.drawMapRoute({ fitBounds: true });
      this.renderHospitalMarkers(this.map, container, this.lastOverpassPlaces || []);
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
      const loaded = await this.loadMapLibre();
      if (token !== this.renderToken || !container.isConnected) return;
      if (loaded) {
        try {
          this.renderMapLibre(container, options);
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
        if (!(await this.loadMapLibre())) throw new Error("MapLibre unavailable");
        if (request !== this.routeCalculationToken) return result;
        let routes = null;
        let routeSource = "OSRM";
        let liveTrafficActive = false;

        if (this.getTrafficApiKey()) {
          try {
            const tomtomRoutes = await this.requestTomTomRoute(safeStart, destination);
            if (request !== this.routeCalculationToken) return result;
            if (tomtomRoutes?.length) {
              routes = tomtomRoutes;
              routeSource = "TomTom";
              liveTrafficActive = true;
            }
          } catch {
            // Fall back seamlessly to OSRM
          }
        }

        if (!routes) {
          routes = await this.requestOsrmRoute(safeStart, destination);
          if (request !== this.routeCalculationToken) return result;
        }

        let primary = { ...routes[0], label: "Primary route" };
        let alternative = routes[1] ? { ...routes[1], label: "Alternate route" } : null;

        if (!liveTrafficActive) {
          const livePrimary = await this.fetchLiveTraffic(primary);
          if (request !== this.routeCalculationToken) return result;
          if (livePrimary) {
            primary = livePrimary;
            liveTrafficActive = true;
            if (alternative) {
              const liveAlt = await this.fetchLiveTraffic(alternative);
              if (request !== this.routeCalculationToken) return result;
              if (liveAlt) alternative = liveAlt;
            }
          }
        }

        const redirected = applyTrafficRedirect(primary, alternative, this.autoReroute);
        result = {
          ...result,
          primary: redirected.primary,
          alternative: redirected.alternative,
          rerouted: redirected.rerouted,
          rerouteReason: redirected.rerouteReason,
          source: routeSource,
          trafficMode: liveTrafficActive ? "live" : "estimated"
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

    if (this.map) this.drawMapRoute({ fitBounds: true });
    else if (this.canvas) this.drawCanvas();

    return result;
  },

  ensureMapSourcesAndLayers(activeMap = this.map) {
    if (!activeMap || !this.mapStyleReady) return;

    const styleLayers = activeMap.getStyle?.()?.layers || [];
    const firstSymbolId = styleLayers.find((layer) => layer.type === "symbol")?.id;

    if (!activeMap.getSource?.(SOURCE_IDS.satellite)) {
      activeMap.addSource?.(SOURCE_IDS.satellite, {
        type: "raster",
        tiles: ESRI_WORLD_IMAGERY_TILES,
        tileSize: 256,
        maxzoom: 19,
        attribution: "Tiles &copy; Esri"
      });
    }
    if (!activeMap.getLayer?.(LAYER_IDS.satellite)) {
      activeMap.addLayer?.(
        {
          id: LAYER_IDS.satellite,
          type: "raster",
          source: SOURCE_IDS.satellite,
          layout: { visibility: this.mapStyle === "satellite" ? "visible" : "none" },
          paint: { "raster-fade-duration": 200 }
        },
        firstSymbolId
      );
    }

    const tomtomKey = this.getTrafficApiKey();
    if (tomtomKey) {
      if (!activeMap.getSource?.(SOURCE_IDS.tomtomTraffic)) {
        activeMap.addSource?.(SOURCE_IDS.tomtomTraffic, {
          type: "raster",
          tiles: [
            `https://api.tomtom.com/traffic/map/4/tile/flow/relative0/{z}/{x}/{y}.png?key=${encodeURIComponent(tomtomKey)}`
          ],
          tileSize: 256,
          maxzoom: 22,
          attribution: "Traffic &copy; TomTom"
        });
      }
      if (!activeMap.getLayer?.(LAYER_IDS.tomtomTraffic)) {
        activeMap.addLayer?.(
          {
            id: LAYER_IDS.tomtomTraffic,
            type: "raster",
            source: SOURCE_IDS.tomtomTraffic,
            layout: { visibility: this.trafficEnabled ? "visible" : "none" },
            paint: { "raster-opacity": 0.78, "raster-fade-duration": 150 }
          },
          firstSymbolId
        );
      }
    }

    for (const sourceId of [SOURCE_IDS.gpsAccuracy, SOURCE_IDS.altRoute, SOURCE_IDS.primaryRoute, SOURCE_IDS.trafficRoute, SOURCE_IDS.routeArrows]) {
      if (!activeMap.getSource?.(sourceId)) {
        activeMap.addSource?.(sourceId, { type: "geojson", data: emptyFeatureCollection() });
      }
    }

    if (!activeMap.getLayer?.(LAYER_IDS.gpsAccuracyFill)) {
      activeMap.addLayer?.({
        id: LAYER_IDS.gpsAccuracyFill,
        type: "fill",
        source: SOURCE_IDS.gpsAccuracy,
        paint: { "fill-color": "#0284C7", "fill-opacity": 0.12 }
      });
    }
    if (!activeMap.getLayer?.(LAYER_IDS.gpsAccuracyLine)) {
      activeMap.addLayer?.({
        id: LAYER_IDS.gpsAccuracyLine,
        type: "line",
        source: SOURCE_IDS.gpsAccuracy,
        paint: { "line-color": "#0284C7", "line-width": 1.5, "line-opacity": 0.45 }
      });
    }
    if (!activeMap.getLayer?.(LAYER_IDS.altRoute)) {
      activeMap.addLayer?.({
        id: LAYER_IDS.altRoute,
        type: "line",
        source: SOURCE_IDS.altRoute,
        layout: { "line-cap": "round", "line-join": "round" },
        paint: { "line-color": "#64748B", "line-width": 5, "line-opacity": 0.62, "line-dasharray": [2, 2] }
      });
    }
    if (!activeMap.getLayer?.(LAYER_IDS.routeCasing)) {
      activeMap.addLayer?.({
        id: LAYER_IDS.routeCasing,
        type: "line",
        source: SOURCE_IDS.primaryRoute,
        layout: { "line-cap": "round", "line-join": "round" },
        paint: { "line-color": "#1e3a8a", "line-width": 12, "line-opacity": 0.94 }
      });
    }
    if (!activeMap.getLayer?.(LAYER_IDS.routeCore)) {
      activeMap.addLayer?.({
        id: LAYER_IDS.routeCore,
        type: "line",
        source: SOURCE_IDS.primaryRoute,
        layout: { "line-cap": "round", "line-join": "round" },
        paint: { "line-color": "#2563eb", "line-width": 8, "line-opacity": 1 }
      });
    }
    if (!activeMap.getLayer?.(LAYER_IDS.trafficRoute)) {
      activeMap.addLayer?.({
        id: LAYER_IDS.trafficRoute,
        type: "line",
        source: SOURCE_IDS.trafficRoute,
        layout: { "line-cap": "round", "line-join": "round" },
        paint: { "line-color": ["get", "color"], "line-width": 8, "line-opacity": 0.96 }
      });
    }

    registerRouteArrowImage(activeMap);
    if (!activeMap.getLayer?.(LAYER_IDS.routeArrows)) {
      activeMap.addLayer?.({
        id: LAYER_IDS.routeArrows,
        type: "symbol",
        source: SOURCE_IDS.routeArrows,
        layout: {
          "icon-image": ROUTE_ARROW_IMAGE_ID,
          "icon-size": 0.78,
          "icon-rotate": ["get", "bearing"],
          "icon-rotation-alignment": "map",
          "icon-pitch-alignment": "map",
          "icon-allow-overlap": true,
          "icon-ignore-placement": true
        }
      });
    }

    if (!activeMap.getLayer?.("building-3d") && !activeMap.getLayer?.(LAYER_IDS.buildings3d)) {
      const buildingLayer = styleLayers.find((layer) => layer["source-layer"] === "building" && layer.source);
      if (buildingLayer?.source) {
        activeMap.addLayer?.(
          {
            id: LAYER_IDS.buildings3d,
            type: "fill-extrusion",
            source: buildingLayer.source,
            "source-layer": "building",
            minzoom: 14.5,
            layout: { visibility: "none" },
            paint: {
              "fill-extrusion-color": "#cbd5e1",
              "fill-extrusion-height": ["coalesce", ["get", "render_height"], ["get", "height"], 12],
              "fill-extrusion-base": ["coalesce", ["get", "render_min_height"], ["get", "min_height"], 0],
              "fill-extrusion-opacity": 0.62
            }
          },
          firstSymbolId
        );
      }
    }

    this.applyBaseStyleVisibility(activeMap);
  },

  applyBaseStyleVisibility(activeMap = this.map) {
    const normalizedStyle = this.mapStyle === "satellite" ? "satellite" : "street";
    this.mapStyle = normalizedStyle;

    if (activeMap && this.mapStyleReady) {
      if (activeMap.getLayer?.(LAYER_IDS.satellite)) {
        activeMap.setLayoutProperty?.(LAYER_IDS.satellite, "visibility", normalizedStyle === "satellite" ? "visible" : "none");
      }
      const show3dBuildings = normalizedStyle === "street" && ((activeMap.getPitch?.() ?? 0) > 1 || this.isNavigating);
      if (activeMap.getLayer?.("building-3d")) {
        activeMap.setLayoutProperty?.("building-3d", "visibility", show3dBuildings ? "visible" : "none");
      }
      if (activeMap.getLayer?.(LAYER_IDS.buildings3d)) {
        activeMap.setLayoutProperty?.(LAYER_IDS.buildings3d, "visibility", show3dBuildings ? "visible" : "none");
      }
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
    if (this.map) {
      this.ensureMapSourcesAndLayers(this.map);
      this.applyBaseStyleVisibility(this.map);
    } else {
      this.syncMapStyleButtons();
    }
  },

  renderMapLibre(container, options = {}) {
    const maplibregl = getMapLibre();
    this.container = container;
    this.canvas = null;

    const mode = this.currentNavigation?.trafficMode;
    const trafficBadge = mode === "live" ? "Live Traffic" : mode === "estimated" ? "Traffic Estimate" : "Offline";
    const rerouteBanner = this.currentNavigation?.rerouted
      ? `<span class="reroute-pill">${escapeHTML(this.currentNavigation.rerouteReason)}</span>`
      : "";
    const currentStyle = this.mapStyle === "satellite" ? "satellite" : "street";

    container.innerHTML = `<div class="maplibre-map" role="application" aria-label="Map"></div>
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

    const mapElement = container.querySelector(".maplibre-map");
    const initial = this.liveGpsPosition || options.start || this.currentNavigation?.start || {
      lat: VALENZUELA_CENTER_LNGLAT[1],
      lng: VALENZUELA_CENTER_LNGLAT[0]
    };

    this.mapStyleReady = false;
    this.map = new maplibregl.Map({
      container: mapElement,
      style: OPENFREEMAP_STREET_STYLE,
      center: toLngLat(initial),
      zoom: 13.5,
      pitch: 0,
      bearing: 0,
      attributionControl: true
    });

    if (maplibregl.NavigationControl) {
      this.map.addControl?.(new maplibregl.NavigationControl({ showCompass: true, visualizePitch: true }), "bottom-left");
    }

    container.querySelector(".map-recenter")?.addEventListener("click", () => this.recenter());
    container.querySelectorAll("[data-map-style]").forEach((btn) => {
      btn.addEventListener("click", () => this.setMapStyle(btn.getAttribute("data-map-style")));
    });

    const activeMap = this.map;
    this.vehicleMarker = null;
    this.originTrailMarker = null;
    this.vehicleHeadingDeg = null;
    this.visualProgress = finite(this.visualProgress ?? this.currentNavigation?.progress, 0);

    const syncZoomLabels = () => {
      if (this.map !== activeMap) return;
      container.classList.toggle("map-zoom-labels", (activeMap.getZoom?.() ?? 13.5) >= 13.8);
    };

    let tileErrors = 0;
    activeMap.on?.("error", (event) => {
      if (this.map !== activeMap) return;
      if (event?.error && !this.mapStyleReady) {
        tileErrors += 1;
        if (tileErrors >= 4) this.switchToOffline("Vector map style unavailable");
      }
    });

    activeMap.on?.("load", () => {
      if (this.map !== activeMap) return;
      this.mapStyleReady = true;
      this.ensureMapSourcesAndLayers(activeMap);
      this.drawMapRoute({ fitBounds: true });
      syncZoomLabels();
    });

    activeMap.on?.("zoomend", syncZoomLabels);
    activeMap.on?.("pitchend", () => {
      if (this.map !== activeMap) return;
      this.applyBaseStyleVisibility(activeMap);
    });
    const handleManualCameraGesture = (event) => {
      if (this.map !== activeMap || !event?.originalEvent) return;
      if (this.isNavigating && this.isFollowingUser) {
        this.isFollowingUser = false;
        this.cameraTransitionUntil = 0;
        this.emitNavigationFollowState();
      }
    };
    activeMap.on?.("dragstart", handleManualCameraGesture);
    activeMap.on?.("rotatestart", handleManualCameraGesture);
    activeMap.on?.("click", () => this.closeHospitalCard());

    syncZoomLabels();
    this.updateMapVehicle();

    const initialCenter = activeMap.getCenter?.() || initial;
    let lastQueriedCenter = { lat: initialCenter.lat, lng: initialCenter.lng };
    this.lastOverpassPlaces = [];
    this.renderHospitalMarkers(activeMap, container, []);

    if (options.showCard && options.destination) {
      this.openHospitalCard(options.destination);
    }

    if (this.currentNavigation?.primary?.points?.length > 1) {
      this.frameRouteBounds(this.currentNavigation.primary.points, { animate: false });
    }

    const refreshOverpassHospitals = async (center) => {
      lastQueriedCenter = { lat: center.lat, lng: center.lng };
      try {
        const overpassPlaces = await this.fetchNearbyHospitals(center.lat, center.lng, OVERPASS_RADIUS_METERS);
        if (this.map !== activeMap) return;
        this.lastOverpassPlaces = overpassPlaces;
        this.renderHospitalMarkers(activeMap, container, overpassPlaces);
      } catch {
        if (this.map !== activeMap) return;
        this.lastOverpassPlaces = [];
        this.renderHospitalMarkers(activeMap, container, []);
      }
    };

    refreshOverpassHospitals(initialCenter);

    let moveTimer = null;
    activeMap.on?.("moveend", () => {
      if (this.map !== activeMap) return;
      if (moveTimer) clearTimeout(moveTimer);
      moveTimer = setTimeout(() => {
        if (this.map !== activeMap) return;
        const nextCenter = activeMap.getCenter?.();
        if (nextCenter && (!lastQueriedCenter || distanceKm(lastQueriedCenter, nextCenter) >= 1.8)) {
          refreshOverpassHospitals(nextCenter);
        }
      }, 550);
    });
  },

  frameRouteBounds(points, { animate = true, pitch = 0, bearing = 0 } = {}) {
    const maplibregl = getMapLibre();
    const map = this.map;
    if (!map || !maplibregl?.LngLatBounds || !Array.isArray(points) || points.length < 2) return;

    const bounds = new maplibregl.LngLatBounds();
    points.forEach((pt) => bounds.extend(toLngLat(pt)));

    const isMobile = typeof window !== "undefined" && window.innerWidth <= 900;
    const padding = isMobile
      ? { top: 58, bottom: 72, left: 36, right: 36 }
      : { top: 72, bottom: 72, left: 68, right: 88 };

    map.fitBounds?.(bounds, {
      padding,
      pitch,
      bearing,
      maxZoom: 15.8,
      duration: animate ? 850 : 0
    });
  },

  drawMapRoute({ fitBounds = true } = {}) {
    const map = this.map;
    if (!map) return;

    const result = this.currentNavigation;
    const route = result?.primary;

    if (this.mapStyleReady) {
      this.ensureMapSourcesAndLayers(map);

      const altCoords = Array.isArray(result?.alternative?.points) && result.alternative.points.length > 1
        ? result.alternative.points.map(toLngLat)
        : [];
      map.getSource?.(SOURCE_IDS.altRoute)?.setData?.(
        altCoords.length > 1
          ? {
              type: "FeatureCollection",
              features: [{ type: "Feature", properties: {}, geometry: { type: "LineString", coordinates: altCoords } }]
            }
          : emptyFeatureCollection()
      );

      this.syncActiveRouteSources();
    }

    if (fitBounds && !this.isNavigating && Array.isArray(route?.points) && route.points.length > 1) {
      this.frameRouteBounds(route.points, { animate: true, pitch: 0, bearing: 0 });
    }

    this.updateMapVehicle();
  },

  sliceRemainingRoutePoints(points, progress) {
    if (!Array.isArray(points) || points.length < 2) {
      return Array.isArray(points) ? points.slice() : [];
    }
    const p = clamp(finite(progress, 0), 0, 1);
    if (p <= 0) return points.slice();
    if (p >= 1) return [];

    const pose = this.positionAt(points, p);
    const tail = points.slice(pose.segmentIndex + 1);
    return [{ lat: pose.lat, lng: pose.lng }, ...tail];
  },

  syncActiveRouteSources(progressOverride = null) {
    const map = this.map;
    if (!map || !this.mapStyleReady) return;

    const route = this.currentNavigation?.primary;
    const fullPoints = Array.isArray(route?.points) ? route.points : [];
    const activeProgress = progressOverride !== null
      ? clamp(finite(progressOverride, 0), 0, 1)
      : clamp(finite(this.visualProgress ?? this.currentNavigation?.progress, 0), 0, 1);
    const shouldTrim = Boolean(this.isNavigating && activeProgress > 0);

    const activePoints = shouldTrim
      ? this.sliceRemainingRoutePoints(fullPoints, activeProgress)
      : fullPoints;
    const primaryCoords = activePoints.length > 1 ? activePoints.map(toLngLat) : [];
    map.getSource?.(SOURCE_IDS.primaryRoute)?.setData?.(
      primaryCoords.length > 1
        ? {
            type: "FeatureCollection",
            features: [{ type: "Feature", properties: {}, geometry: { type: "LineString", coordinates: primaryCoords } }]
          }
        : emptyFeatureCollection()
    );

    const steps = Array.isArray(route?.steps) ? route.steps : [];
    const remainingSteps = [];
    if (steps.length) {
      if (!shouldTrim) {
        remainingSteps.push(...steps);
      } else {
        const totalStepKm = steps.reduce((sum, st) => sum + Math.max(0, finite(st.distanceKm, 0)), 0);
        const traveledKm = activeProgress * totalStepKm;
        let cursorKm = 0;
        steps.forEach((step) => {
          const segKm = Math.max(0, finite(step.distanceKm, 0));
          const stepStartKm = cursorKm;
          const stepEndKm = cursorKm + segKm;
          cursorKm = stepEndKm;
          if (totalStepKm > 0 && stepEndKm <= traveledKm) return;
          if (totalStepKm > 0 && stepStartKm < traveledKm && segKm > 0 && Array.isArray(step.points) && step.points.length > 1) {
            const localFrac = clamp((traveledKm - stepStartKm) / segKm, 0, 1);
            const clippedPts = this.sliceRemainingRoutePoints(step.points, localFrac);
            if (clippedPts.length > 1) {
              remainingSteps.push({ ...step, points: clippedPts });
            }
          } else {
            remainingSteps.push(step);
          }
        });
      }
    }

    const trafficFeatures = [];
    if (this.trafficEnabled) {
      remainingSteps.forEach((step) => {
        if (!Array.isArray(step.points) || step.points.length < 2) return;
        if (step.congestion !== "Heavy" && step.congestion !== "Moderate") return;
        trafficFeatures.push({
          type: "Feature",
          properties: { color: step.congestion === "Heavy" ? "#EF4444" : "#F59E0B" },
          geometry: { type: "LineString", coordinates: step.points.map(toLngLat) }
        });
      });
    }
    map.getSource?.(SOURCE_IDS.trafficRoute)?.setData?.({
      type: "FeatureCollection",
      features: trafficFeatures
    });

    const arrowSourceRoute = activePoints.length > 1
      ? { points: activePoints, steps: remainingSteps }
      : { points: [], steps: [] };
    map.getSource?.(SOURCE_IDS.routeArrows)?.setData?.({
      type: "FeatureCollection",
      features: buildTurnArrowFeatures(arrowSourceRoute)
    });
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
    const lng = finite(point?.lng, 120.974);
    const lat = finite(point?.lat, 14.694);
    return {
      x: ((lng - 120.942) / 0.072) * width,
      y: ((14.722 - lat) / 0.056) * height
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
      return { lat: fallback.lat, lng: fallback.lng, bearingDeg: 0, segmentIndex: 0 };
    }
    const lengths = points.slice(1).map((point, index) => distanceKm(points[index], point));
    const total = lengths.reduce((sum, length) => sum + length, 0);
    if (!total) return { lat: points[0].lat, lng: points[0].lng, bearingDeg: 0, segmentIndex: 0 };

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
          bearingDeg: segmentBearing(index),
          segmentIndex: index
        };
      }
      remaining -= lengths[index];
    }
    const last = points[points.length - 1];
    return { lat: last.lat, lng: last.lng, bearingDeg: segmentBearing(points.length - 2), segmentIndex: Math.max(0, points.length - 2) };
  },

  updateProgress(progress) {
    if (!this.currentNavigation) return;
    const target = clamp(progress, 0, 1);
    const from = finite(this.visualProgress ?? this.currentNavigation.progress, 0);
    this.currentNavigation.progress = target;
    this.currentNavigation.transportStatus = this.getTransportStatus(target);

    if (this.progressAnimation) cancelAnimationFrame(this.progressAnimation);

    const started = performance.now();
    const duration = 1000;
    const animate = (now) => {
      const fraction = Math.min(1, (now - started) / duration);
      this.visualProgress = from + (target - from) * fraction;
      if (this.effectiveMode() === "offline") this.drawCanvas();
      else this.updateMapVehicle();
      if (fraction < 1) this.progressAnimation = requestAnimationFrame(animate);
      else this.progressAnimation = null;
    };
    this.progressAnimation = requestAnimationFrame(animate);
  },

  emitNavigationFollowState() {
    if (typeof window === "undefined") return;
    window.dispatchEvent(
      new CustomEvent("careroute:navigation-follow", {
        detail: {
          isNavigating: this.isNavigating,
          isFollowingUser: this.isFollowingUser
        }
      })
    );
  },

  getNavigationCameraPadding() {
    const height = this.container?.clientHeight || (typeof window !== "undefined" ? window.innerHeight : 720);
    if (height >= 480) {
      return { top: 220, bottom: 160, left: 0, right: 0 };
    }
    return {
      top: Math.round(height * 0.36),
      bottom: Math.round(height * 0.24),
      left: 0,
      right: 0
    };
  },

  getCurrentNavigationPose() {
    const points = this.currentNavigation?.primary?.points;
    const fallbackStart = this.currentNavigation?.start || this.options?.start || null;
    const destination = this.currentNavigation?.destination || this.options?.destination || null;
    const progress = finite(this.visualProgress ?? this.currentNavigation?.progress, 0);
    const routePose = points?.length
      ? this.positionAt(points, progress)
      : null;

    const useRoutePose = Boolean(routePose && (this.isNavigating || progress > 0));
    const point = useRoutePose
      ? { lat: routePose.lat, lng: routePose.lng }
      : this.liveGpsPosition
        ? { lat: this.liveGpsPosition.lat, lng: this.liveGpsPosition.lng }
        : routePose || fallbackStart;
    if (!point) return null;

    const hasGpsHeading =
      !useRoutePose &&
      this.liveGpsPosition?.heading !== null &&
      this.liveGpsPosition?.heading !== undefined &&
      Number.isFinite(Number(this.liveGpsPosition.heading)) &&
      Number(this.liveGpsPosition.speedMps ?? 1) > 0.5;

    const rawBearing = useRoutePose
      ? Number.isFinite(routePose.bearingDeg)
        ? routePose.bearingDeg
        : destination
          ? computeBearingDeg(point, destination)
          : 0
      : hasGpsHeading
        ? Number(this.liveGpsPosition.heading)
        : routePose && Number.isFinite(routePose.bearingDeg)
          ? routePose.bearingDeg
          : destination
            ? computeBearingDeg(point, destination)
            : 0;

    return { point, rawBearing };
  },

  followChaseCamera(point, bearingDeg, { duration = 300, force = false } = {}) {
    if (!this.map || !this.isNavigating || (!this.isFollowingUser && !force) || !point) return;
    const now = typeof performance !== "undefined" ? performance.now() : Date.now();
    const targetBearing = finite(bearingDeg, 0);
    const padding = this.getNavigationCameraPadding();

    if (force) {
      this.cameraBearingDeg = targetBearing;
      this.cameraTransitionUntil = now + Math.max(0, finite(duration, 0));
      this.lastCameraUpdateAt = now;
      this.map.easeTo?.({
        center: toLngLat(point),
        zoom: 17.5,
        pitch: 60,
        bearing: targetBearing,
        padding,
        duration,
        essential: true
      });
      return;
    }

    if (now < (this.cameraTransitionUntil || 0)) return;

    if (this.cameraBearingDeg === null || !Number.isFinite(this.cameraBearingDeg)) {
      this.cameraBearingDeg = targetBearing;
    } else {
      const delta = ((((targetBearing - this.cameraBearingDeg) % 360) + 540) % 360) - 180;
      this.cameraBearingDeg += delta * 0.14;
    }

    this.lastCameraUpdateAt = now;
    if (typeof this.map.jumpTo === "function") {
      this.map.jumpTo({
        center: toLngLat(point),
        zoom: 17.5,
        pitch: 60,
        bearing: this.cameraBearingDeg,
        padding
      });
    } else {
      this.map.easeTo?.({
        center: toLngLat(point),
        zoom: 17.5,
        pitch: 60,
        bearing: this.cameraBearingDeg,
        padding,
        duration: 0,
        essential: true
      });
    }
  },

  startNavigationCamera({ duration = 850 } = {}) {
    this.isNavigating = true;
    this.isFollowingUser = true;
    this.lastCameraUpdateAt = 0;
    this.cameraTransitionUntil = 0;
    this.cameraBearingDeg = null;
    this.closeHospitalCard();
    if (this.map && this.mapStyleReady) {
      this.applyBaseStyleVisibility(this.map);
    }
    this.updateMapVehicle({ forceCamera: true, cameraDuration: duration });
    this.emitNavigationFollowState();
  },

  recenterChaseCamera({ duration = 500 } = {}) {
    if (!this.isNavigating) {
      this.recenter();
      return;
    }
    this.isFollowingUser = true;
    this.lastCameraUpdateAt = 0;
    this.cameraTransitionUntil = 0;
    const pose = this.getCurrentNavigationPose();
    if (pose) {
      this.followChaseCamera(pose.point, this.vehicleHeadingDeg ?? pose.rawBearing, {
        duration,
        force: true
      });
    }
    this.emitNavigationFollowState();
  },

  stopNavigationCamera({ fitOverview = true } = {}) {
    this.isNavigating = false;
    this.isFollowingUser = true;
    this.lastCameraUpdateAt = 0;
    this.cameraTransitionUntil = 0;
    this.cameraBearingDeg = null;
    this.syncActiveRouteSources(0);
    this.updateMapVehicle();
    if (this.map) {
      this.map.easeTo?.({
        pitch: 0,
        bearing: 0,
        padding: { top: 0, bottom: 0, left: 0, right: 0 },
        duration: 650
      });
      const routePoints = this.currentNavigation?.primary?.points;
      if (fitOverview && Array.isArray(routePoints) && routePoints.length > 1) {
        this.frameRouteBounds(routePoints, { animate: true, pitch: 0, bearing: 0 });
      }
      if (this.mapStyleReady) {
        this.applyBaseStyleVisibility(this.map);
      }
    }
    this.emitNavigationFollowState();
  },

  updateMapVehicle({ forceCamera = false, cameraDuration = 300 } = {}) {
    const maplibregl = getMapLibre();
    if (!this.map || !maplibregl?.Marker) return;

    const pose = this.getCurrentNavigationPose();
    if (!pose) return;
    const { point, rawBearing } = pose;

    if (this.vehicleHeadingDeg === null || !Number.isFinite(this.vehicleHeadingDeg)) {
      this.vehicleHeadingDeg = rawBearing;
    } else {
      const delta = ((((rawBearing - this.vehicleHeadingDeg) % 360) + 540) % 360) - 180;
      this.vehicleHeadingDeg += delta;
    }

    const lngLat = toLngLat(point);
    const shouldBeNavMode = Boolean(this.isNavigating);
    if (!this.vehicleMarker || this.vehicleMarkerNavMode !== shouldBeNavMode) {
      this.vehicleMarker?.remove?.();
      const element = createUserLocationIcon(this.vehicleHeadingDeg, shouldBeNavMode);
      const markerOptions = shouldBeNavMode
        ? {
            element,
            anchor: "center",
            pitchAlignment: "map",
            rotationAlignment: "map",
            rotation: this.vehicleHeadingDeg
          }
        : { element, anchor: "center" };
      this.vehicleMarker = new maplibregl.Marker(markerOptions)
        .setLngLat(lngLat)
        .addTo(this.map);
      this.vehicleMarkerNavMode = shouldBeNavMode;
    } else {
      this.vehicleMarker.setLngLat(lngLat);
      if (shouldBeNavMode) {
        this.vehicleMarker.setRotation?.(this.vehicleHeadingDeg);
      } else {
        const arrowEl = this.vehicleMarker.getElement?.()?.querySelector?.(".user-location-arrow");
        if (arrowEl) {
          arrowEl.style.transform = `rotate(${this.vehicleHeadingDeg.toFixed(1)}deg)`;
        }
      }
    }

    if (this.isNavigating && (this.isFollowingUser || forceCamera)) {
      this.followChaseCamera(point, this.vehicleHeadingDeg, {
        duration: cameraDuration,
        force: forceCamera
      });
    }

    if (this.mapStyleReady) {
      if (this.isNavigating) {
        this.syncActiveRouteSources();
      }
      if (this.liveGpsPosition) {
        const radius = clamp(finite(this.liveGpsPosition.accuracy, 20), 10, 500);
        this.map.getSource?.(SOURCE_IDS.gpsAccuracy)?.setData?.(createCirclePolygonGeoJSON(point, radius));
      } else {
        this.map.getSource?.(SOURCE_IDS.gpsAccuracy)?.setData?.(emptyFeatureCollection());
      }
    }
  },

  recenter() {
    if (this.isNavigating) {
      this.recenterChaseCamera();
      return;
    }
    const routePoints = this.currentNavigation?.primary?.points;
    if (this.map) {
      if (Array.isArray(routePoints) && routePoints.length > 1) {
        this.frameRouteBounds(routePoints, { animate: true, pitch: 0, bearing: 0 });
      } else {
        const point = this.liveGpsPosition || this.currentNavigation?.start || this.options?.start || {
          lat: VALENZUELA_CENTER_LNGLAT[1],
          lng: VALENZUELA_CENTER_LNGLAT[0]
        };
        this.map.flyTo?.({
          center: toLngLat(point),
          zoom: 14.5,
          pitch: 0,
          bearing: 0,
          duration: 800
        });
      }
    } else if (this.canvas) {
      this.drawCanvas();
    }
  },

  setTrafficEnabled(enabled) {
    this.trafficEnabled = Boolean(enabled);
    if (this.map && this.mapStyleReady) {
      if (this.map.getLayer?.(LAYER_IDS.tomtomTraffic)) {
        this.map.setLayoutProperty?.(LAYER_IDS.tomtomTraffic, "visibility", this.trafficEnabled ? "visible" : "none");
      }
      this.syncActiveRouteSources?.();
      return;
    }
    if (this.container?.isConnected) this.render(this.container, this.options || {});
  },

  setMode(mode) {
    this.mode = mode === "google" ? "free" : ["auto", "free", "offline"].includes(mode) ? mode : "auto";
    this.forceOffline = false;
  }
};

window.addEventListener("resize", () => {
  if (mapService.canvas) mapService.drawCanvas();
  if (mapService.map) mapService.map.resize?.();
});
