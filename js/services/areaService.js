// Valenzuela City area-based emergency detection, barangay mapping, and hotspot tracking

const VALENZUELA_AREAS = Object.freeze([
  { name: "Karuhatan", lat: 14.6899, lng: 120.9778 },
  { name: "Malinta", lat: 14.6954, lng: 120.9628 },
  { name: "Marulas", lat: 14.6752, lng: 120.9825 },
  { name: "Dalandanan", lat: 14.7092, lng: 120.9581 },
  { name: "Malanday", lat: 14.7153, lng: 120.9573 },
  { name: "Maysan", lat: 14.6977, lng: 120.9792 },
  { name: "Gen. T. De Leon", lat: 14.6860, lng: 120.9956 },
  { name: "Ugong", lat: 14.6942, lng: 121.0090 },
  { name: "Paso de Blas", lat: 14.7015, lng: 120.9912 },
  { name: "Pasolo", lat: 14.7062, lng: 120.9535 },
  { name: "Palasan", lat: 14.7066, lng: 120.9467 },
  { name: "Polo", lat: 14.7115, lng: 120.9450 }
]);

function distanceKm(aLat, aLng, bLat, bLng) {
  const toRad = (deg) => (deg * Math.PI) / 180;
  const dLat = toRad(bLat - aLat);
  const dLng = toRad(bLng - aLng);
  const s1 = Math.sin(dLat / 2);
  const s2 = Math.sin(dLng / 2);
  const h = s1 * s1 + Math.cos(toRad(aLat)) * Math.cos(toRad(bLat)) * s2 * s2;
  return 6371 * 2 * Math.atan2(Math.sqrt(h), Math.sqrt(1 - h));
}

export const areaService = {
  areas: VALENZUELA_AREAS,

  detectArea(lat, lng, fallbackLabel = "") {
    const labelMatch = VALENZUELA_AREAS.find((area) =>
      String(fallbackLabel || "").toLowerCase().includes(area.name.toLowerCase())
    );
    const numLat = Number(lat);
    const numLng = Number(lng);
    if (!Number.isFinite(numLat) || !Number.isFinite(numLng)) {
      return { area: labelMatch?.name || "Valenzuela City", distanceKm: 0 };
    }
    let nearest = VALENZUELA_AREAS[0];
    let bestKm = Infinity;
    for (const candidate of VALENZUELA_AREAS) {
      const km = distanceKm(numLat, numLng, candidate.lat, candidate.lng);
      if (km < bestKm) {
        bestKm = km;
        nearest = candidate;
      }
    }
    return {
      area: labelMatch && bestKm > 1.5 ? labelMatch.name : nearest.name,
      distanceKm: Number(bestKm.toFixed(2))
    };
  },

  getAreaHotspots(triageRecords = [], areaLogs = [], activeTransport = null) {
    const counts = new Map();
    const bump = (area, { active = false, highRisk = false } = {}) => {
      if (!area) return;
      const current = counts.get(area) || { area, total: 0, active: 0, highRisk: 0 };
      current.total += 1;
      if (active) current.active += 1;
      if (highRisk) current.highRisk += 1;
      counts.set(area, current);
    };

    triageRecords.forEach((record) => {
      const area = record.responseArea || "Valenzuela City";
      const isActive = record.status !== "Arrived";
      const isHigh = Number(record.esi) <= 2 || ["High Risk", "Critical Risk"].includes(record.mortalityRisk?.tier);
      bump(area, { active: isActive, highRisk: isHigh });
    });

    areaLogs.forEach((log) => {
      if (log.eventType === "DISPATCH_STARTED") {
        bump(log.area, { active: false, highRisk: false });
      }
    });

    if (activeTransport?.responseArea && activeTransport.status !== "Handed Over") {
      const existing = counts.get(activeTransport.responseArea);
      if (!existing) {
        bump(activeTransport.responseArea, { active: true, highRisk: false });
      }
    }

    return [...counts.values()]
      .map((item) => ({
        ...item,
        level: item.active >= 2 || item.highRisk >= 1 ? "Elevated" : "Normal"
      }))
      .sort((a, b) => b.active - a.active || b.total - a.total);
  }
};
