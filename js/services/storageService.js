// src/services/storageService.js

import { HOSPITALS, isErAdmissionLocked, resolveCapacityStatus } from "../data/hospitals.js";

const KEYS = Object.freeze({
  hospitals: "careroute.hospitals",
  triage: "careroute.triage",
  transport: "careroute.transport",
  audit: "careroute.audit",
  notifications: "careroute.notifications",
  areaLogs: "careroute.areaLogs",
  session: "careroute.session",
  mapMode: "careroute.mapMode"
});

function clone(value) {
  return JSON.parse(JSON.stringify(value));
}

export const storageService = {
  keys: KEYS,
  get(key, fallback) {
    try {
      const value = localStorage.getItem(key);
      return value === null ? clone(fallback) : JSON.parse(value);
    } catch {
      return clone(fallback);
    }
  },
  set(key, value) {
    try {
      localStorage.setItem(key, JSON.stringify(value));
      window.dispatchEvent(new CustomEvent("careroute:data", { detail: { key } }));
      return true;
    } catch {
      return false;
    }
  },
  resetDemo() {
    localStorage.removeItem(KEYS.triage);
    localStorage.removeItem(KEYS.transport);
    localStorage.removeItem(KEYS.audit);
    localStorage.removeItem(KEYS.notifications);
    localStorage.removeItem(KEYS.areaLogs);
    localStorage.removeItem(KEYS.mapMode);
    this.set(KEYS.hospitals, clone(HOSPITALS));
  },
  getHospitals() {
    const saved = this.get(KEYS.hospitals, HOSPITALS);
    if (!Array.isArray(saved)) return clone(HOSPITALS);
    const byId = new Map(saved.map((hospital) => [hospital.id, hospital]));
    const merged = HOSPITALS.map((defaults) => {
      const current = byId.get(defaults.id);
      if (!current) return clone(defaults);
      byId.delete(defaults.id);
      const available = Number.isFinite(Number(current.available)) ? Number(current.available) : defaults.available;
      const status = available <= 0 ? "Full / Diverting" : (current.status || defaults.status);
      return {
        ...defaults,
        ...current,
        name: defaults.name,
        code: defaults.code,
        category: defaults.category,
        type: defaults.type,
        address: defaults.address,
        barangay: defaults.barangay,
        lat: defaults.lat,
        lng: defaults.lng,
        available,
        status,
        capacityStatus: resolveCapacityStatus(status, available),
        erLocked: isErAdmissionLocked({ ...current, available, status }),
        photoUrl: current.photoUrl || current.image || defaults.photoUrl || defaults.image || null,
        specialties: Array.isArray(current.specialties) ? current.specialties : defaults.specialties,
        diagnostics: Array.isArray(current.diagnostics) ? current.diagnostics : defaults.diagnostics,
        specialtyAvailability: {
          ...defaults.specialtyAvailability,
          ...(current.specialtyAvailability || {})
        },
        diagnosticAvailability: {
          ...defaults.diagnosticAvailability,
          ...(current.diagnosticAvailability || {})
        },
        lastUpdated: current.lastUpdated || defaults.lastUpdated
      };
    });
    const additional = [...byId.values()].map((hospital) => ({
      ...hospital,
      erLocked: isErAdmissionLocked(hospital),
      specialties: Array.isArray(hospital.specialties) ? hospital.specialties : [],
      diagnostics: Array.isArray(hospital.diagnostics) ? hospital.diagnostics : [],
      specialtyAvailability: hospital.specialtyAvailability || {},
      diagnosticAvailability: hospital.diagnosticAvailability || {},
      lastUpdated: hospital.lastUpdated || new Date().toISOString()
    }));
    return merged.concat(additional);
  },
  setHospitals(hospitals) {
    const previous = this.get(KEYS.hospitals, null);
    const prevById = Array.isArray(previous) ? new Map(previous.map((h) => [h.id, h])) : null;
    const normalized = hospitals.map((hospital) => {
      const available = Math.max(0, Number(hospital.available ?? 0));
      const status = available === 0 ? "Full / Diverting" : hospital.status;
      const erLocked = isErAdmissionLocked({ ...hospital, available, status });
      return {
        ...hospital,
        available,
        status,
        capacityStatus: resolveCapacityStatus(status, available),
        erLocked
      };
    });
    const ok = this.set(KEYS.hospitals, normalized);
    if (ok && prevById) {
      normalized.forEach((next) => {
        const prev = prevById.get(next.id);
        if (!prev) return;
        const wasLocked = isErAdmissionLocked(prev);
        const nowLocked = isErAdmissionLocked(next);
        if (!wasLocked && nowLocked) {
          this.addNotification({
            type: "er-lock",
            severity: "full",
            hospitalId: next.id,
            title: `${next.code || next.name} ER Admission Locked`,
            message: `${next.name} reached 0 available ER beds (${next.status}). New ER admissions are locked; independent diagnostics remain separately tracked.`
          });
        } else if (wasLocked && !nowLocked) {
          this.addNotification({
            type: "er-reopen",
            severity: "available",
            hospitalId: next.id,
            title: `${next.code || next.name} ER Reopened`,
            message: `${next.name} now lists ${next.available}/${next.total} ER beds (${next.status}).`
          });
        } else if (prev.status !== next.status) {
          this.addNotification({
            type: "capacity-change",
            severity: resolveCapacityStatus(next.status, next.available),
            hospitalId: next.id,
            title: `${next.code || next.name} Status: ${next.status}`,
            message: `${next.name} updated to ${next.available}/${next.total} ER beds (${next.status}).`
          });
        }
      });
    }
    return ok;
  },
  getTriage() {
    return this.get(KEYS.triage, []);
  },
  addTriage(entry) {
    const list = this.getTriage();
    list.unshift(entry);
    return this.set(KEYS.triage, list);
  },
  getTransport() {
    return this.get(KEYS.transport, null);
  },
  setTransport(value) {
    this.set(KEYS.transport, value);
  },
  getAudit() {
    return this.get(KEYS.audit, []);
  },
  getNotifications() {
    return this.get(KEYS.notifications, []);
  },
  addNotification({ type = "capacity-change", severity = "moderate", hospitalId = null, title, message }) {
    const list = this.getNotifications();
    const item = {
      id: `NTF-${Date.now().toString(36).toUpperCase()}-${Math.floor(Math.random() * 100)}`,
      type,
      severity,
      hospitalId,
      title,
      message,
      read: false,
      createdAt: new Date().toISOString()
    };
    list.unshift(item);
    return this.set(KEYS.notifications, list.slice(0, 50));
  },
  markNotificationsRead() {
    const list = this.getNotifications().map((item) => ({ ...item, read: true }));
    return this.set(KEYS.notifications, list);
  },
  getAreaLogs() {
    return this.get(KEYS.areaLogs, []);
  },
  addAreaLog({ area, eventType, actor = "system", facilityName = "", detail = "", lat = null, lng = null }) {
    const list = this.getAreaLogs();
    list.unshift({
      id: `AREA-${Date.now().toString(36).toUpperCase()}-${Math.floor(Math.random() * 100)}`,
      area: area || "Valenzuela City",
      eventType,
      actor,
      facilityName,
      detail,
      lat,
      lng,
      timestamp: new Date().toISOString()
    });
    return this.set(KEYS.areaLogs, list.slice(0, 100));
  }
};