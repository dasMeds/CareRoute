// Pre-hospital patient fatality / mortality risk assessment (NEWS2 / qSOFA-inspired)

function parseSystolicBp(bp) {
  const match = String(bp || "").match(/^(\d{2,3})\s*\/\s*(\d{2,3})$/);
  return match ? Number(match[1]) : null;
}

export const riskService = {
  assessMortalityRisk({ age, bp, hr, rr, spo2, temperatureC, gcs, avpu, esi } = {}) {
    let score = 0;
    const triggers = [];

    const sbp = parseSystolicBp(bp);
    if (sbp !== null) {
      if (sbp <= 90) { score += 3; triggers.push(`Hypotension (SBP ${sbp})`); }
      else if (sbp <= 100) { score += 2; triggers.push(`Low SBP (${sbp})`); }
      else if (sbp >= 220) { score += 2; triggers.push(`Severe HTN (SBP ${sbp})`); }
    }

    const numHr = Number(hr);
    if (Number.isFinite(numHr) && numHr > 0) {
      if (numHr <= 40 || numHr >= 131) { score += 3; triggers.push(`Critical HR (${numHr} bpm)`); }
      else if (numHr >= 111) { score += 2; triggers.push(`Tachycardia (${numHr} bpm)`); }
      else if (numHr <= 50 || numHr >= 91) { score += 1; }
    }

    const numRr = Number(rr);
    if (Number.isFinite(numRr) && numRr > 0) {
      if (numRr <= 8 || numRr >= 25) { score += 3; triggers.push(`Abnormal RR (${numRr}/min)`); }
      else if (numRr >= 21) { score += 2; triggers.push(`Tachypnea (${numRr}/min)`); }
      else if (numRr <= 11) { score += 1; }
    }

    const numSpo2 = Number(spo2);
    if (Number.isFinite(numSpo2) && numSpo2 > 0) {
      if (numSpo2 <= 91) { score += 3; triggers.push(`Hypoxia (SpO₂ ${numSpo2}%)`); }
      else if (numSpo2 <= 93) { score += 2; triggers.push(`Low SpO₂ (${numSpo2}%)`); }
      else if (numSpo2 <= 95) { score += 1; }
    }

    const numTemp = Number(temperatureC);
    if (Number.isFinite(numTemp) && numTemp > 0) {
      if (numTemp <= 35.0) { score += 3; triggers.push(`Hypothermia (${numTemp}°C)`); }
      else if (numTemp >= 39.1) { score += 2; triggers.push(`High fever (${numTemp}°C)`); }
      else if (numTemp <= 36.0 || numTemp >= 38.1) { score += 1; }
    }

    const numGcs = Number(gcs);
    if (Number.isFinite(numGcs) && numGcs >= 3) {
      if (numGcs <= 8) { score += 3; triggers.push(`Severe neuro deficit (GCS ${numGcs})`); }
      else if (numGcs <= 12) { score += 2; triggers.push(`Altered GCS (${numGcs})`); }
      else if (numGcs <= 14) { score += 1; }
    }

    const avpuNorm = String(avpu || "").toLowerCase();
    if (avpuNorm === "unresponsive") { score += 3; triggers.push("Unresponsive (AVPU)"); }
    else if (avpuNorm === "pain") { score += 2; triggers.push("Pain-responsive only"); }
    else if (avpuNorm === "voice") { score += 1; }

    const numEsi = Number(esi);
    if (numEsi === 1) { score += 3; triggers.push("ESI Level 1"); }
    else if (numEsi === 2) { score += 2; }

    const numAge = Number(age);
    if (Number.isFinite(numAge) && numAge >= 75) {
      score += 1;
    }

    let tier = "Low Risk";
    let badgeClass = "available";
    if (score >= 10 || numEsi === 1 || (Number.isFinite(numGcs) && numGcs > 0 && numGcs <= 8)) {
      tier = "Critical Risk";
      badgeClass = "full";
    } else if (score >= 6 || numEsi === 2) {
      tier = "High Risk";
      badgeClass = "full";
    } else if (score >= 3) {
      tier = "Moderate Risk";
      badgeClass = "moderate";
    }

    return {
      score,
      tier,
      badgeClass,
      triggers: triggers.slice(0, 4)
    };
  }
};
