import { mobileIcon } from "../../assets/icons.js";
import { storageService } from "../services/storageService.js";

const ROLES = [
  {
    value: "patient",
    title: "Patient",
    description: "Find open hospitals & clinics",
    icon: "user",
    tone: "patient"
  },
  {
    value: "rescue",
    title: "Ambulance Responder",
    description: "Dispatch & turn-by-turn routing",
    icon: "ambulance",
    tone: "rescue"
  },
  {
    value: "admin",
    title: "Admin",
    description: "Manage bed capacity & triage",
    icon: "shield",
    tone: "admin"
  }
];

export function renderAuth() {
  return `
    <section class="auth-page">
      <div class="auth-backdrop" aria-hidden="true"></div>
      <div class="auth-card-shell">
        <header class="auth-brand">
          <div class="auth-emblem" aria-hidden="true">${mobileIcon("heart-pulse", 26)}</div>
          <h1 class="auth-wordmark" aria-label="CareRoute">Care<span>Route</span></h1>
          <p class="auth-subtitle">Valenzuela City medical navigation</p>
        </header>

        <form id="signInForm" class="auth-form" novalidate>
          <input type="hidden" id="authRole" name="role" value="patient">

          <div class="auth-section">
            <span class="auth-section-label">Choose your role</span>
            <div class="auth-role-grid" role="radiogroup" aria-label="Workspace role">
              ${ROLES.map((item, index) => `
                <button
                  type="button"
                  class="auth-role-card ${index === 0 ? "is-active" : ""}"
                  data-role-option="${item.value}"
                  role="radio"
                  aria-checked="${index === 0 ? "true" : "false"}"
                >
                  <span class="auth-role-badge auth-role-badge--${item.tone}" aria-hidden="true">${mobileIcon(item.icon, 20)}</span>
                  <span class="auth-role-copy">
                    <strong>${item.title}</strong>
                    <small>${item.description}</small>
                  </span>
                  <span class="auth-role-check" aria-hidden="true">${mobileIcon("check", 14)}</span>
                </button>
              `).join("")}
            </div>
          </div>

          <div class="auth-fields">
            <div class="auth-field">
              <label for="authAccount">Account / Badge / Email</label>
              <div class="auth-input-wrap">
                <span class="auth-input-icon" aria-hidden="true">${mobileIcon("mail", 18)}</span>
                <input id="authAccount" name="account" autocomplete="username" required maxlength="80" placeholder="Enter account, badge, or email">
              </div>
            </div>

            <div class="auth-field">
              <label for="authPasscode">Passcode</label>
              <div class="auth-input-wrap auth-input-wrap--password">
                <span class="auth-input-icon" aria-hidden="true">${mobileIcon("lock", 18)}</span>
                <input id="authPasscode" name="passcode" type="password" autocomplete="current-password" required maxlength="80" placeholder="Enter passcode">
                <button id="togglePassword" type="button" class="auth-password-toggle" aria-label="Show passcode" aria-pressed="false">${mobileIcon("eye", 18)}</button>
              </div>
            </div>

            <div class="auth-field hidden" id="facilityField">
              <label for="authFacility">Assigned facility / rescue unit</label>
              <select id="authFacility" name="facility" class="auth-select"></select>
            </div>
          </div>

          <label class="auth-ack">
            <input id="privacyAck" name="privacyAck" type="checkbox" required>
            <span>I acknowledge the RA 10173 privacy notice and will not enter identifying patient details.</span>
          </label>

          <button type="submit" class="auth-submit-btn">Continue</button>

          <div class="auth-helper-row">
            <button id="autofillCredentials" type="button" class="auth-autofill-btn">Autofill demo credentials</button>
            <span class="auth-passcode-chip">Passcode: <strong>demo123</strong></span>
          </div>

          <p class="auth-desktop-footnote">Academic prototype for Valenzuela City emergency routing. Demo credentials are local-only.</p>
        </form>
      </div>
    </section>
  `;
}

export function initAuth(onSignIn) {
  const form = document.querySelector("#signInForm");
  const role = document.querySelector("#authRole");
  const roleButtons = Array.from(document.querySelectorAll("[data-role-option]"));
  const facilityField = document.querySelector("#facilityField");
  const facility = document.querySelector("#authFacility");
  const passcodeInput = document.querySelector("#authPasscode");
  const togglePasswordButton = document.querySelector("#togglePassword");

  const facilities = {
    rescue: [
      ["lgu-rescue-01", "Valenzuela LGU Rescue Unit 01"],
      ["lgu-rescue-02", "Valenzuela LGU Rescue Unit 02"],
      ["valenzuela-ambulance", "Valenzuela Medical Center Ambulance"]
    ],
    admin: storageService.getHospitals().map((hospital) => [hospital.id, hospital.name])
  };

  const refreshFacility = () => {
    const options = facilities[role.value];
    facilityField.classList.toggle("hidden", !options);
    facility.required = Boolean(options);
    facility.innerHTML = (options || []).map(([value, label]) => `<option value="${value}">${label}</option>`).join("");
  };

  const setActiveRole = (nextRole) => {
    role.value = nextRole;
    roleButtons.forEach((button) => {
      const isSelected = button.dataset.roleOption === nextRole;
      button.classList.toggle("is-active", isSelected);
      button.setAttribute("aria-checked", String(isSelected));
    });
    refreshFacility();
  };

  roleButtons.forEach((button) => {
    button.addEventListener("click", () => {
      setActiveRole(button.dataset.roleOption);
    });
  });

  role.addEventListener("change", () => setActiveRole(role.value));
  setActiveRole(role.value || "patient");

  togglePasswordButton.addEventListener("click", (event) => {
    const showing = passcodeInput.type === "password";
    passcodeInput.type = showing ? "text" : "password";
    event.currentTarget.innerHTML = mobileIcon(showing ? "eye-off" : "eye", 18);
    event.currentTarget.setAttribute("aria-label", showing ? "Hide passcode" : "Show passcode");
    event.currentTarget.setAttribute("aria-pressed", String(showing));
  });

  document.querySelector("#autofillCredentials").addEventListener("click", () => {
    const roleDefaults = {
      patient: ["public.demo@careroute.local", "demo123"],
      rescue: ["VAL-RESCUE-01", "demo123"],
      admin: ["triage.demo@careroute.local", "demo123"]
    };
    const [account, passcode] = roleDefaults[role.value] || roleDefaults.patient;
    document.querySelector("#authAccount").value = account;
    passcodeInput.value = passcode;
    document.querySelector("#privacyAck").checked = true;
  });

  form.addEventListener("submit", (event) => {
    event.preventDefault();
    passcodeInput.setCustomValidity("");
    if (!form.reportValidity()) return;
    const data = Object.fromEntries(new FormData(form));
    if (data.passcode !== "demo123") {
      passcodeInput.setCustomValidity("Use the demo passcode: demo123");
      passcodeInput.reportValidity();
      passcodeInput.setCustomValidity("");
      return;
    }
    onSignIn({
      role: data.role,
      account: data.account.trim(),
      facility: data.facility || ""
    });
  });
}
