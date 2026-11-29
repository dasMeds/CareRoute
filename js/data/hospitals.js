export function resolveCapacityStatus(status, available = null) {
  if (available !== null && available !== undefined && Number.isFinite(Number(available)) && Number(available) <= 0) {
    return "full";
  }
  const normalized = String(status || "").trim().toLowerCase();
  if (!normalized || normalized === "default" || normalized === "unverified") return "default";
  if (normalized.includes("full") || normalized.includes("divert") || normalized.includes("critical")) return "full";
  if (normalized.includes("moderate") || normalized.includes("limited")) return "moderate";
  if (normalized.includes("available") || normalized.includes("open") || normalized.includes("accepting")) return "available";
  return "default";
}

const facility = (id, code, name, category, type, address, lat, lng, status, available, total, specialties, photoUrl = null) => ({
  id,
  code,
  name,
  category,
  type,
  address,
  lat,
  lng,
  status,
  capacityStatus: resolveCapacityStatus(status, available),
  available,
  total,
  specialties,
  photoUrl,
  specialtyAvailability: Object.fromEntries(specialties.map((specialty) => [specialty, true])),
  lastUpdated: new Date().toISOString()
});

export const HOSPITALS = [
  facility("vmc", "VMC", "Valenzuela Medical Center", "Hospital", "Public Tertiary (DOH)", "Padrigal St., Karuhatan, Valenzuela City", 14.68997, 120.97784, "Moderate", 6, 40, ["Emergency", "Trauma", "Cardiology", "Pediatrics", "Neurology", "OB-GYN", "General Surgery"], "https://commons.wikimedia.org/wiki/Special:FilePath/FvfValenzuela0151_06.JPG?width=200"),
  facility("vceh", "VCEH", "Valenzuela City Emergency Hospital", "Hospital", "Public Emergency", "G. Lazaro St., Dalandanan, Valenzuela City", 14.70920, 120.95814, "Available", 5, 16, ["Emergency", "Trauma", "General Medicine", "Pediatrics"], "https://commons.wikimedia.org/wiki/Special:FilePath/Valenzuela_City_Emergency_Hospital.JPG?width=200"),
  facility("acemc-val", "ACEMC", "Allied Care Experts (ACE) Medical Center - Valenzuela", "Hospital", "Private Medical Center", "548 MacArthur Highway, Malanday, Valenzuela City", 14.71529, 120.95734, "Available", 7, 24, ["Emergency", "Cardiology", "Pediatrics", "OB-GYN", "General Surgery"]),
  facility("fumc", "FUMC", "Fatima University Medical Center", "Hospital", "Private Tertiary", "120 MacArthur Highway, Marulas, Valenzuela City", 14.67808, 120.98047, "Moderate", 4, 28, ["Emergency", "Trauma", "Cardiology", "Pediatrics", "Neurology", "OB-GYN", "General Surgery"], "https://commons.wikimedia.org/wiki/Special:FilePath/09529jfTullahan_Fatima_University_MacArthur_Marulas_Valenzuela_Cityfvf_01.jpg?width=200"),
  facility("vcmc", "VCMC", "Valenzuela Citicare Medical Center", "Hospital", "Private Medical Center", "MacArthur Highway, Malinta, Valenzuela City", 14.69540, 120.96286, "Available", 5, 18, ["Emergency", "Cardiology", "Pediatrics", "OB-GYN", "General Medicine"], "https://commons.wikimedia.org/wiki/Special:FilePath/Valenzuela_CITICARE_Medical_Center_03.jpg?width=200"),
  facility("cgh", "CGH", "Calalang General Hospital", "Hospital", "Private General Hospital", "MacArthur Highway cor. R. Valenzuela St., Marulas, Valenzuela City", 14.67263, 120.98257, "Available", 4, 15, ["Emergency", "General Medicine", "Pediatrics", "OB-GYN"]),
  facility("srgh", "SRGH", "Sanctissimo Rosario General Hospital", "Hospital", "Private General Hospital", "2 Espiritu St., Marulas, Valenzuela City", 14.67524, 120.98424, "Moderate", 2, 12, ["Emergency", "General Medicine", "Pediatrics", "OB-GYN"], "https://commons.wikimedia.org/wiki/Special:FilePath/2606Marulas,_Valenzuela_City_landmarks_06.jpg?width=200"),
  facility("mv-romano", "MVRMH", "M.V. Romano Hospital", "Hospital", "Private Hospital", "Balubaran St., Malinta, Valenzuela City", 14.69706, 120.96453, "Available", 3, 10, ["Emergency", "General Medicine", "Pediatrics", "OB-GYN"]),
  facility("fm-cruz", "FMCOGH", "F.M. Cruz Orthopedic & General Hospital", "Hospital", "Private Specialty / General", "Prudencia St., Don Pedro, Karuhatan, Valenzuela City", 14.68104, 120.97281, "Available", 3, 10, ["Emergency", "Orthopedics", "Trauma", "General Surgery"]),
  facility("st-johns", "SJH", "St. John's Hospital", "Hospital", "Private Hospital", "MacArthur Highway, Malinta, Valenzuela City", 14.69316, 120.96562, "Full / Diverting", 0, 10, ["Emergency", "General Medicine", "Pediatrics"]),
  facility("hernandez-mat", "FPHMH", "F&P Hernandez Maternity & Lying-in Hospital", "Clinic / Lying-in", "Maternity & Lying-in", "17 MacArthur Highway, Marulas, Valenzuela City", 14.67185, 120.98282, "Available", 2, 8, ["OB-GYN", "Maternity", "Newborn Care"]),
  facility("pasolo-mat", "PMMC", "Pasolo Maternity and Medical Center", "Clinic / Lying-in", "Maternity & Medical", "87 Pasolo Road, Pasolo, Valenzuela City", 14.70620, 120.95353, "Available", 2, 8, ["OB-GYN", "Maternity", "General Medicine"]),
  facility("tmc-sm-val", "TMC-SM", "The Medical City Clinic - SM City Valenzuela", "Clinic / Lying-in", "Outpatient & Diagnostic Clinic", "G/F SM City Valenzuela, MacArthur Highway, Karuhatan, Valenzuela City", 14.68571, 120.97710, "Available", 2, 4, ["General Medicine", "Pediatrics", "Cardiology", "Diagnostics"], "https://commons.wikimedia.org/wiki/Special:FilePath/Facade_SM_City_Valenzuela.jpg?width=200"),
  facility("carlos-clinic", "CCLC", "Carlos Clinic", "Clinic / Lying-in", "Outpatient Clinic", "M.H. Del Pilar St., Palasan, Valenzuela City", 14.70660, 120.94665, "Available", 1, 4, ["General Medicine", "Pediatrics"]),
  facility("hc-maysan", "HC-MAY", "Maysan Health Station", "Health Center", "Barangay Health Station", "G. Marcelo St. cor. Maysan Rd., Maysan, Valenzuela City", 14.69774, 120.97923, "Available", 1, 3, ["Primary Care", "Maternal Care", "Immunization"]),
  facility("hc-malinta", "HC-MAL", "Malinta Health Center", "Health Center", "City Health Station", "A. Pablo St., Malinta, Valenzuela City", 14.69184, 120.96622, "Moderate", 1, 4, ["Primary Care", "Maternal Care", "Immunization"]),
  facility("hc-gen-t", "HC-GTL", "Gen. T. De Leon Health Station", "Health Center", "City Health Station", "Rafael Alba St., Gen. T. De Leon, Valenzuela City", 14.68595, 120.99564, "Available", 2, 4, ["Primary Care", "Maternal Care", "Immunization"]),
  facility("hc-ugong", "HC-UGG", "Ugong Health Station", "Health Center", "City Health Station", "Que Grande Rd., Ugong, Valenzuela City", 14.69424, 121.00905, "Available", 1, 3, ["Primary Care", "Maternal Care", "Immunization"])
];
