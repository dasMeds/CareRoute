import { CONFIG } from "./config.js";
import { storageService } from "./services/storageService.js";
import { securityService } from "./services/securityService.js";
import { mapService } from "./services/mapService.js";
import { observeSelectDropdowns, setSelectDropdownValue } from "./components/selectDropdown.js";
import { renderAuth, initAuth } from "./views/authView.js";
import { renderPatient, initPatient } from "./views/patientView.js";
import { renderRescue, initRescue } from "./views/rescueView.js";
import { renderAdmin, initAdmin } from "./views/adminView.js";
import { mobileIcon } from "../assets/icons.js";

class CareRouteApp {
  constructor() {
    this.main = document.querySelector("#mainContent");
    this.modalRegion = document.querySelector("#modalRegion");
    this.mobileAccountButton = document.querySelector("#mobileAccountButton");
    this.mobileAccountPopover = document.querySelector("#mobileAccountPopover");
    document.querySelectorAll("[data-mobile-icon]").forEach((element) => {
      element.innerHTML = mobileIcon(element.dataset.mobileIcon, Number(element.dataset.iconSize));
    });
    observeSelectDropdowns();
    this.currentRole = null;
    this.lastToastedNotificationId = null;
    this.bindGlobalEvents();
    this.initializeData();
    const savedMode = storageService.get(storageService.keys.mapMode, "auto");
    mapService.setMode(savedMode);
    setSelectDropdownValue(document.querySelector("#mapModeSelect"), mapService.mode);
    this.updateNotificationBadge();
    this.restoreSession();
  }

  initializeData() {
    if (!storageService.getHospitals()?.length) {
      storageService.resetDemo();
    }
  }

  bindGlobalEvents() {
    document.querySelector("#brandButton").addEventListener("click", () => this.renderAuth());
    document.querySelector("#resetButton").addEventListener("click", () => this.resetDemoData());
    document.querySelector("#notificationsButton").addEventListener("click", () => this.openNotificationsDrawer());
    document.querySelector("#auditButton").addEventListener("click", () => this.openAuditDrawer());
    document.querySelector("#signOutButton").addEventListener("click", () => this.signOut());
    this.mobileAccountButton.addEventListener("click", () => {
      this.setMobileAccountMenuOpen(this.mobileAccountPopover.hidden);
    });
    this.mobileAccountPopover.addEventListener("click", (event) => {
      const action = event.target.closest("[data-mobile-account-action]")?.dataset.mobileAccountAction;
      if (!action) return;
      this.setMobileAccountMenuOpen(false);
      if (action === "switch" || action === "sign-out") this.signOut();
      else if (action === "reset") this.resetDemoData();
    });
    document.addEventListener("click", (event) => {
      if (!this.mobileAccountPopover.hidden && !event.target.closest("#mobileAccountButton, #mobileAccountPopover")) {
        this.setMobileAccountMenuOpen(false);
      }
    });
    document.addEventListener("keydown", (event) => {
      if (event.key === "Escape" && !this.mobileAccountPopover.hidden) {
        this.setMobileAccountMenuOpen(false);
        this.mobileAccountButton.focus();
      }
    });
    document.querySelector("#mapModeSelect").addEventListener("change", (event) => {
      mapService.setMode(event.target.value);
      storageService.set(storageService.keys.mapMode, mapService.mode);
      securityService.audit("MAP_MODE_CHANGED", this.currentRole || "public", mapService.mode);
      if (this.currentRole) this.navigate(this.currentRole);
    });
    window.addEventListener("storage", (event) => {
      if (event.key === storageService.keys.session && this.currentRole) {
        this.restoreSession();
      } else if (event.key?.startsWith("careroute.")) {
        window.dispatchEvent(new CustomEvent("careroute:data", { detail: { key: event.key } }));
      }
    });
    window.addEventListener("careroute:data", (event) => {
      if (event.detail?.key === storageService.keys.notifications) {
        this.updateNotificationBadge();
        const latest = storageService.getNotifications()[0];
        if (latest && !latest.read && latest.id !== this.lastToastedNotificationId && this.currentRole) {
          this.lastToastedNotificationId = latest.id;
          this.toast(`${latest.title}: ${latest.message}`, { duration: 4800 });
        }
      }
    });
  }

  moveMobileAccountControls(host) {
    if (!host) throw new Error("Mobile account controls require a destination element.");
    host.append(this.mobileAccountButton, this.mobileAccountPopover);
  }

  renderAuth() {
    this.currentRole = null;
    this.setMobileAccountMenuOpen(false);
    this.moveMobileAccountControls(document.querySelector(".topbar-controls"));
    document.body.classList.remove("map-experience-active");
    document.body.classList.remove("admin-view-active");
    document.body.classList.add("auth-experience-active");
    document.querySelector("#signOutButton").classList.add("hidden");
    document.querySelector("#sessionLabel").classList.add("hidden");
    document.querySelector("#auditButton").classList.add("hidden");
    document.querySelector("#notificationsButton").classList.add("hidden");
    this.main.innerHTML = renderAuth(this);
    initAuth((credentials) => this.login(credentials));
  }

  async login(credentials) {
    const tokenHash = await securityService.token();
    const session = securityService.createSession({ ...credentials, tokenHash });
    storageService.set(storageService.keys.session, session);
    securityService.audit("DEMO_LOGIN", session.role, `${session.account} signed in${session.facility ? ` at ${session.facility}` : ""}`);
    this.navigate(session.role);
  }

  restoreSession() {
    const session = storageService.get(storageService.keys.session, null);
    if (!session || !session.account || !session.tokenHash || securityService.isSessionLocked(session, CONFIG.sessionTimeoutMs)) {
      if (session) this.signOut(true);
      else this.renderAuth();
      return;
    }
    this.navigate(session.role);
  }

  signOut(expired = false) {
    this.setMobileAccountMenuOpen(false);
    const old = storageService.get(storageService.keys.session, null);
    if (old) securityService.audit(expired ? "SESSION_EXPIRED" : "SIGN_OUT", old.role, old.account || "");
    localStorage.removeItem(storageService.keys.session);
    this.renderAuth();
    if (expired) this.toast("Your demo session expired. Please sign in again.");
  }

  setMobileAccountMenuOpen(open) {
    this.mobileAccountPopover.hidden = !open;
    this.mobileAccountButton.setAttribute("aria-expanded", String(open));
    document.body.classList.toggle("mobile-account-menu-open", open);
    if (open) this.mobileAccountPopover.querySelector("button")?.focus();
  }

  resetDemoData() {
    storageService.resetDemo();
    securityService.audit("DEMO_RESET", this.currentRole || "public", "Demo hospitals and records restored");
    this.toast("Demo data reset across all local views.");
    if (this.currentRole) this.navigate(this.currentRole);
  }

  navigate(role) {
    this.setMobileAccountMenuOpen(false);
    const session = storageService.get(storageService.keys.session, null);
    if (!session || session.role !== role || securityService.isSessionLocked(session, CONFIG.sessionTimeoutMs)) {
      if (session) this.signOut(true);
      else this.renderAuth();
      return;
    }
    storageService.set(storageService.keys.session, securityService.touchSession(session));
    this.currentRole = role;
    document.body.classList.remove("auth-experience-active");
    document.body.classList.toggle("map-experience-active", role === "patient" || role === "rescue");
    document.body.classList.toggle("admin-view-active", role === "admin");
    const mode = storageService.get(storageService.keys.mapMode, "auto");
    mapService.setMode(mode);
    setSelectDropdownValue(document.querySelector("#mapModeSelect"), mapService.mode);
    document.querySelector("#signOutButton").classList.remove("hidden");
    document.querySelector("#notificationsButton").classList.remove("hidden");
    document.querySelector("#auditButton").classList.toggle("hidden", !securityService.can(role, "audit.view"));
    this.updateNotificationBadge();
    const roleNames = { patient: "Patient / Public", rescue: "Ambulance / Rescue", admin: "Hospital Administrator" };
    document.querySelector("#sessionLabel").textContent = `${roleNames[role]} · ${session.facility || session.account}`;
    document.querySelector("#sessionLabel").classList.remove("hidden");
    if (role === "patient") {
      this.main.innerHTML = renderPatient();
      this.moveMobileAccountControls(this.main.querySelector(".mobile-search-row"));
      initPatient(this);
    } else if (role === "rescue") {
      if (!securityService.require(role, "dispatch.manage")) return this.renderAuth();
      this.main.innerHTML = renderRescue();
      this.moveMobileAccountControls(this.main.querySelector(".mobile-account-anchor"));
      initRescue(this);
    } else if (role === "admin") {
      if (!securityService.require(role, "capacity.manage")) return this.renderAuth();
      this.main.innerHTML = renderAdmin();
      this.moveMobileAccountControls(document.querySelector(".topbar-controls"));
      initAdmin(this);
    }
  }

  openModal(html) {
    this.modalRegion.innerHTML = html;
    this.modalRegion.querySelector("[data-close-modal]")?.addEventListener("click", () => this.closeModal());
  }

  closeModal() {
    this.modalRegion.innerHTML = "";
  }

  updateNotificationBadge() {
    const badge = document.querySelector("#notificationBadge");
    if (!badge) return;
    const unread = storageService.getNotifications().filter((item) => !item.read).length;
    badge.textContent = String(unread);
    badge.classList.toggle("hidden", unread === 0);
  }

  openNotificationsDrawer() {
    const items = storageService.getNotifications();
    this.modalRegion.innerHTML = `
      <div class="modal-backdrop drawer-backdrop">
        <aside class="drawer">
          <div class="session-row">
            <h2>Capacity Status Notifications</h2>
            <div style="display:flex;gap:8px">
              <button type="button" class="secondary-button" id="markAlertsRead">Mark all read</button>
              <button type="button" class="secondary-button" data-close-modal>Close</button>
            </div>
          </div>
          <p class="notice">Automated alerts broadcast whenever a Valenzuela facility changes capacity status or triggers an ER admission lock.</p>
          <div style="display:grid;gap:10px;margin-top:12px">
            ${items.length ? items.map((item) => `
              <div class="panel" style="padding:12px;border-left:4px solid var(--${item.severity === "full" ? "red" : item.severity === "available" ? "green" : "amber"})">
                <div class="session-row">
                  <strong>${securityService.sanitize(item.title)}</strong>
                  <span class="status-badge ${item.severity === "full" ? "full" : item.severity === "available" ? "available" : "moderate"}">${item.read ? "Read" : "New"}</span>
                </div>
                <p style="margin:6px 0 4px;font-size:13px">${securityService.sanitize(item.message)}</p>
                <small style="color:var(--slate)">${new Date(item.createdAt).toLocaleString()}</small>
              </div>
            `).join("") : "<p>No capacity notifications yet. Update bed counts in Hospital Command Center to trigger live alerts.</p>"}
          </div>
        </aside>
      </div>`;
    this.modalRegion.querySelector("[data-close-modal]")?.addEventListener("click", () => this.closeModal());
    this.modalRegion.querySelector("#markAlertsRead")?.addEventListener("click", () => {
      storageService.markNotificationsRead();
      this.openNotificationsDrawer();
    });
  }

  openAuditDrawer() {
    if (!securityService.require(this.currentRole, "audit.view")) {
      this.toast("Audit log access is limited to authorized hospital administrators.");
      return;
    }
    const entries = storageService.getAudit();
    this.modalRegion.innerHTML = `
      <div class="modal-backdrop drawer-backdrop">
        <aside class="drawer">
          <div class="session-row"><h2>Compliance Audit</h2><button type="button" class="secondary-button" data-close-modal>Close</button></div>
          <p class="notice"><strong>Prototype disclaimer:</strong> LocalStorage and this audit trail are not production medical records. Production requires server-side RBAC, HTTPS/TLS, encryption, signed agreements, retention controls, and NPC/DOH review.</p>
          <table class="table"><thead><tr><th>Time</th><th>Actor</th><th>Action</th><th>Detail</th></tr></thead>
          <tbody>${entries.map((entry) => `<tr><td>${new Date(entry.timestamp).toLocaleString()}</td><td>${entry.actor}</td><td>${entry.action}</td><td>${entry.detail}</td></tr>`).join("")}</tbody></table>
          ${!entries.length ? "<p>No audit entries yet.</p>" : ""}
        </aside>
      </div>`;
    this.modalRegion.querySelector("[data-close-modal]").addEventListener("click", () => this.closeModal());
  }

  toast(message, options = {}) {
    const text = String(message || "").trim();
    const region = document.querySelector("#toastRegion");
    if (!text || !region) return;
    if (this._toastTimer) {
      clearTimeout(this._toastTimer);
      this._toastTimer = null;
    }
    region.innerHTML = "";
    const isMobile = Boolean(
      typeof window !== "undefined" && window.matchMedia?.("(max-width: 1023px)").matches
    );
    const duration = Number.isFinite(options.duration) ? options.duration : (isMobile ? 2600 : 3800);
    const toast = document.createElement("button");
    toast.type = "button";
    toast.className = "toast";
    toast.setAttribute("role", "status");
    toast.setAttribute("aria-label", `${text} (Tap to dismiss)`);
    toast.title = "Tap to dismiss";
    toast.textContent = text;
    const dismiss = () => {
      if (this._toastTimer) {
        clearTimeout(this._toastTimer);
        this._toastTimer = null;
      }
      toast.remove();
    };
    toast.addEventListener("click", dismiss, { once: true });
    region.appendChild(toast);
    this._toastTimer = setTimeout(dismiss, duration);
  }
}

window.addEventListener("online", () => {
  if (window.careRouteApp?.currentRole) window.careRouteApp.navigate(window.careRouteApp.currentRole);
});
window.addEventListener("offline", () => {
  if (window.careRouteApp?.currentRole) {
    window.careRouteApp.toast("Network offline. Using the Valenzuela offline vector fallback.");
  }
});

window.careRouteApp = new CareRouteApp();
