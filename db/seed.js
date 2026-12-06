require("dotenv").config();
const fs = require("fs");
const path = require("path");
const vm = require("vm");
const readline = require("readline");
const mysql = require("mysql2/promise");
const { computeRestorationStatus } = require("../services/restoration");
const { hashPassword } = require("../services/auth");

const SOURCES_META = {
  Municipal_Tap: { label: "Municipal Tap", color: "#2563eb", icon: "🚰", angle: 90 },
  Borewell: { label: "Borewell", color: "#92400e", icon: "⛏️", angle: 162 },
  Lake: { label: "Lake", color: "#0e9f6e", icon: "🏞️", angle: 234 },
  Reservoir: { label: "Reservoir", color: "#7c3aed", icon: "🌊", angle: 306 },
  River_Krishna_Godavari: {
    label: "River (Krishna/Godavari)",
    color: "#0891b2",
    icon: "〰️",
    angle: 18,
  },
};

const PARAMS = [
  "pH",
  "Hardness_mgL",
  "TDS_mgL",
  "Chloramines_mgL",
  "Sulfate_mgL",
  "Conductivity_uScm",
  "Organic_Carbon_mgL",
  "Trihalomethanes_ugL",
  "Turbidity_NTU",
];

const TELANGANA_DISTRICTS = [
  { name: "Adilabad", lat: 19.6641, lng: 78.532 },
  { name: "Bhadradri Kothagudem", lat: 17.5515, lng: 80.6197 },
  { name: "Hanumakonda", lat: 18.0072, lng: 79.5584 },
  { name: "Hyderabad", lat: 17.385, lng: 78.4867 },
  { name: "Jagtial", lat: 18.7895, lng: 78.912 },
  { name: "Jangaon", lat: 17.726, lng: 79.152 },
  { name: "Jayashankar Bhupalpally", lat: 18.438, lng: 79.86 },
  { name: "Jogulamba Gadwal", lat: 16.233, lng: 77.801 },
  { name: "Kamareddy", lat: 18.3204, lng: 78.3422 },
  { name: "Karimnagar", lat: 18.4386, lng: 79.1288 },
  { name: "Khammam", lat: 17.2473, lng: 80.1514 },
  { name: "Kumuram Bheem Asifabad", lat: 19.365, lng: 79.285 },
  { name: "Mahabubabad", lat: 17.597, lng: 80.002 },
  { name: "Mahabubnagar", lat: 16.7488, lng: 78.0035 },
  { name: "Mancherial", lat: 18.8756, lng: 79.4591 },
  { name: "Medak", lat: 18.0453, lng: 78.2608 },
  { name: "Medchal-Malkajgiri", lat: 17.629, lng: 78.481 },
  { name: "Mulugu", lat: 18.192, lng: 79.944 },
  { name: "Nagarkurnool", lat: 16.483, lng: 78.325 },
  { name: "Nalgonda", lat: 17.0575, lng: 79.2684 },
  { name: "Narayanpet", lat: 16.744, lng: 77.496 },
  { name: "Nirmal", lat: 19.0964, lng: 78.343 },
  { name: "Nizamabad", lat: 18.6725, lng: 78.0941 },
  { name: "Peddapalli", lat: 18.615, lng: 79.376 },
  { name: "Rajanna Sircilla", lat: 18.388, lng: 78.809 },
  { name: "Ranga Reddy", lat: 17.309, lng: 78.395 },
  { name: "Sangareddy", lat: 17.6194, lng: 78.0818 },
  { name: "Siddipet", lat: 18.1019, lng: 78.852 },
  { name: "Suryapet", lat: 17.1415, lng: 79.6236 },
  { name: "Vikarabad", lat: 17.336, lng: 77.905 },
  { name: "Wanaparthy", lat: 16.361, lng: 78.063 },
  { name: "Warangal", lat: 17.9689, lng: 79.5941 },
  { name: "Yadadri Bhuvanagiri", lat: 17.515, lng: 78.888 },
];

function loadStaticData() {
  const dataPath = path.join(__dirname, "..", "data", "data.js");
  const code = fs.readFileSync(dataPath, "utf8").replace(/\bconst\s+DATA\s*=/, "DATA =");
  const context = {};
  vm.createContext(context);
  vm.runInContext(code, context);
  if (!context.DATA) {
    throw new Error("Failed to parse DATA from data/data.js");
  }
  return context.DATA;
}

const TREATMENTS_DATA = [
  {
    condition_key: "HIGH_TURBIDITY",
    problem_title: "High Turbidity / Suspended Particulate Matter",
    affected_parameters: ["Turbidity_NTU"],
    possible_causes: [
      "Surface runoff and soil erosion carrying colloidal clay and mineral silt",
      "Algal blooms and seasonal aquatic organic suspended matter",
      "Disturbance of benthic sediment layers during heavy precipitation events",
      "Municipal stormwater or industrial non-point runoff"
    ],
    treatment_approach: "Coagulation, Flocculation, Multi-Media Sand Filtration",
    mechanism_description: "Colloidal turbidity particles exhibit negative surface zeta potentials (-15 to -30 mV) which electrostatically prevent natural gravity settling. Trivalent coagulant cations compress the electrical double layer and neutralize surface charges, allowing van der Waals attractions to agglomerate micro-particles into settleable macro-flocs.",
    step_by_step_procedure: [
      "1. Intake Screening & Pre-Sedimentation: Pass raw water through mechanical coarse and fine screens to arrest floating debris and coarse grit.",
      "2. Stoichiometric Jar Testing Protocol: Perform standard multi-beaker Jar Testing (ASTM D2035) on raw water samples to determine the site-specific stoichiometric coagulant demand (PAC or alum) without chemical overdosing.",
      "3. Rapid Flash Mixing: Mechanically or hydraulically flash-mix coagulant (velocity gradient G > 700 s^-1 for 30-60 seconds) to disperse coagulant and destabilize colloidal surface charges.",
      "4. Tapered Flocculation: Slowly agitate (tapering G from 50 down to 20 s^-1 over 15-20 minutes) to promote inter-particle contact and build dense flocs.",
      "5. Clarification & Multi-Media Filtration: Separate flocs in inclined plate clarifiers or sedimentation basins, then filter clarified water through dual-media (anthracite/sand) gravity filters.",
      "6. Differential-Pressure Backwashing: Initiate automated backwash upon reaching differential head loss or effluent turbidity thresholds."
    ],
    scientific_rationale: "Charge neutralization via aluminum/iron hydrolysis species destabilizes suspended colloidal suspensions. Subsequent depth filtration through graded anthracite and silica sand physically entraps micro-flocs, reliably reducing finished water turbidity to below 1.0 NTU.",
    why_appropriate: "Standard proven physical-chemical clarification barrier required by drinking water engineering standards to protect disinfection efficiency.",
    limitations: "Ineffective against dissolved ions, salts, or organic micropollutants. Generates chemical hydroxide sludge requiring authorized dewatering and disposal.",
    environmental_considerations: "Coagulant metal residuals in treated water must be verified against regulatory limits (Al < 0.2 mg/L, Fe < 0.3 mg/L). Prevent acidic coagulant shock in receiving water bodies with low buffering capacity.",
    alternative_approaches: [
      "Submerged Ultrafiltration (UF) hollow-fiber membrane systems (0.02 µm pore size)",
      "Direct contact dual-stage sand filtration with polymer filter aid",
      "Dissolved Air Flotation (DAF) for buoyant algae-rich flocs"
    ],
    verification_measurements: ["Turbidity_NTU", "pH", "Conductivity_uScm"],
    professional_verification_requirements: "Conduct on-site jar testing prior to initiating chemical dosing. Verify effluent turbidity with calibrated online turbidimeters and verify residual coagulant metals through an accredited laboratory."
  },
  {
    condition_key: "HIGH_SUSPENDED_SOLIDS",
    problem_title: "Elevated Dissolved Solids & Salinity",
    affected_parameters: ["TDS_mgL", "Conductivity_uScm"],
    possible_causes: [
      "Geological dissolution of mineral evaporites, gypsum, and halite deposits",
      "High groundwater residence time in saline or mineralized deep aquifers",
      "Intensive agricultural drainage and irrigation return flows",
      "Industrial effluent discharge or municipal wastewater mineral accumulation"
    ],
    treatment_approach: "Sedimentation Pre-treatment, Cartridge Microfiltration followed by Reverse Osmosis (RO) or Electrodialysis Reversal",
    mechanism_description: "Dissolved monovalent (Na+, Cl-) and multivalent (Ca2+, Mg2+, SO4 2-) ions have ionic radii in the 0.1-0.3 nm range. Applied hydraulic pressure exceeding osmotic pressure forces pure water across a semi-permeable polyamide thin-film composite membrane while rejecting ionic solutes.",
    step_by_step_procedure: [
      "1. Pre-filtration & Clarification: Filter raw water through 5-micron spun polypropylene depth filters to achieve Silt Density Index (SDI15) < 3.0.",
      "2. Anti-scalant Dosing Calibration: Calculate anti-scalant dosing using membrane projection software based on feed silica, sulfate, and calcium concentrations to prevent mineral precipitation.",
      "3. High-Pressure Pumping: Pressurize feed water to overcome natural osmotic pressure (proportional to total dissolved ion concentration).",
      "4. Tangential Cross-Flow Membrane Permeation: Direct pressurized water across spiral-wound polyamide composite membranes with continuous concentrate bleed.",
      "5. Permeate Post-Treatment & Stabilization: Decarbonate dissolved CO2 and remineralize permeate to achieve a stable calcium carbonate saturation index.",
      "6. Brine Stream Management: Route concentrate stream to authorized evaporation facilities or zero-liquid discharge (ZLD) concentrators."
    ],
    scientific_rationale: "Dense, non-porous polyamide membranes achieve 98-99.5% rejection of dissolved inorganic ions via steric hindrance and charge repulsion.",
    why_appropriate: "Reverse osmosis is the gold standard for desalination and comprehensive dissolved solids removal across brackish and saline water matrices.",
    limitations: "High electrical energy demand; subject to mineral scaling, organic fouling, and biofouling; generates high-salinity reject brine (15-30% of feed volume) requiring environmentally compliant management.",
    environmental_considerations: "Zero-Liquid-Discharge (ZLD) or regulated dilution is mandatory to prevent salinization of surrounding topsoil and groundwater tables.",
    alternative_approaches: [
      "Electrodialysis Reversal (EDR) utilizing ion-selective membranes under an electrical gradient",
      "Capacitive Deionization (CDI) for moderate brackish salinity (1,000 - 3,000 mg/L)",
      "Multi-Stage Flash (MSF) or mechanical vapor recompression for hypersaline effluents"
    ],
    verification_measurements: ["TDS_mgL", "Conductivity_uScm", "Hardness_mgL", "Sulfate_mgL"],
    professional_verification_requirements: "Water matrix complete cation-anion balance analysis required from an NABL/accredited laboratory. Anti-scalant selection and recovery rate modeling must be verified by a qualified membrane process engineer."
  },
  {
    condition_key: "EXCESSIVE_HARDNESS",
    problem_title: "Excessive Hardness (Calcium & Magnesium Carbonates/Sulfates)",
    affected_parameters: ["Hardness_mgL"],
    possible_causes: [
      "Percolation of groundwater through limestone (CaCO3) and dolomite (CaMg(CO3)2) strata",
      "Subsurface contact with sedimentary gypsum (CaSO4) layers",
      "Industrial alkaline effluent infiltration into surrounding aquifers"
    ],
    treatment_approach: "Strong Acid Cation (SAC) Ion-Exchange Softening or Lime-Soda Ash Precipitation Softening",
    mechanism_description: "Strong acid cation (SAC) polystyrene divinylbenzene resins carry negatively charged sulfonate groups (-SO3-) that exhibit higher electrostatic affinity for divalent calcium (Ca2+) and magnesium (Mg2+) ions than monovalent sodium (Na+), exchanging them stoichiometrically.",
    step_by_step_procedure: [
      "1. Raw Water Pre-filtration: 20-micron sediment pre-filter to prevent particulate fouling of ion-exchange polymer resin beads.",
      "2. Downflow Service Softening: Pass hard water downflow through a pressure vessel containing food-grade strong acid cation resin in sodium form.",
      "3. Continuous Hardness Monitoring: Monitor softening bed effluent; initiate regeneration cycle when hardness breakthrough approaches target threshold.",
      "4. Fluidizing Backwash: Fluidize resin bed with upflow backwash at 35-40% bed expansion to release trapped silt and eliminate resin channeling.",
      "5. Controlled Brine Regeneration: Regenerate resin capacity using high-purity sodium chloride brine per manufacturer resin bed volume guidelines.",
      "6. Displacement & Fast Rinse: Displacement and fast forward rinse with raw water until effluent conductivity returns to baseline before returning unit to service."
    ],
    scientific_rationale: "Selective ion displacement replaces polyvalent scaling cations with soluble sodium ions, eliminating calcium carbonate scaling in distribution pipes and heat-exchange systems.",
    why_appropriate: "Proven, highly efficient technology for removing carbonate and non-carbonate hardness to acceptable drinking and industrial standards.",
    limitations: "Elevates sodium concentration in product water in stoichiometric proportion to removed hardness (considerations for sodium-restricted diets); requires regular salt replenishment.",
    environmental_considerations: "Brine rinse wastewater must be discharged according to local environmental regulations; avoid uncontrolled release to freshwater aquifers.",
    alternative_approaches: [
      "Lime-Soda Ash precipitation softening for high-volume municipal treatment",
      "Nanofiltration membrane softening without salt addition",
      "Electrolytic scale prevention / physical seed crystallization"
    ],
    verification_measurements: ["Hardness_mgL", "Conductivity_uScm", "pH"],
    professional_verification_requirements: "Determine calcium versus magnesium hardness ratio by EDTA titration in an accredited laboratory before selecting resin or precipitation approach."
  },
  {
    condition_key: "ELEVATED_SULFATE",
    problem_title: "Elevated Sulfate Concentration",
    affected_parameters: ["Sulfate_mgL"],
    possible_causes: [
      "Oxidation of iron pyrite minerals in mineralized geological formations",
      "Dissolution of geological gypsum/anhydrite beds",
      "Industrial effluent from textile, chemical, or mining operations",
      "Intensive agricultural sulfate fertilizer runoff"
    ],
    treatment_approach: "Nanofiltration / Reverse Osmosis or Anion Exchange Demineralization",
    mechanism_description: "Divalent sulfate anions (SO4 2-) possess a strong negative charge and large hydrated ionic radius. Negatively charged nanofiltration membranes and strong base anion resins selectively reject sulfate through electrostatic Donnan exclusion and steric sieving.",
    step_by_step_procedure: [
      "1. Pre-treatment & Acidification: Adjust feed pH to prevent mineral scaling and dose threshold scale inhibitor per water chemistry calculation.",
      "2. Cartridge Polishing: Pass water through 1-micron absolute-rated cartridge filters to safeguard high-flux membrane elements.",
      "3. Membrane Separation: Feed pressurization through negatively charged polypiperazine nanofiltration or reverse osmosis elements.",
      "4. Permeate Degasification & Neutralization: Counter-current air stripping of carbon dioxide followed by mineral stabilization.",
      "5. Concentrate Containment: Safely store or treat high-sulfate concentrate to prevent anaerobic hydrogen sulfide formation."
    ],
    scientific_rationale: "Dense polymeric membranes with fixed negative surface charges provide >98% sulfate rejection via steric exclusion and electrical double-layer repulsion.",
    why_appropriate: "Directly targets high-sulfate mineralized groundwater without introducing corrosive chemical by-products.",
    limitations: "Calcium sulfate (gypsum) precipitation risk on membrane surfaces if recovery is set too high; produces concentrate stream requiring proper management.",
    environmental_considerations: "Stagnant high-sulfate waste streams must be aerated to avoid anaerobic sulfate-reducing bacteria generation of toxic, corrosive H2S gas.",
    alternative_approaches: [
      "Strong base anion (SBA) exchange in chloride cycle",
      "Biological sulfate-reducing bioreactors with elemental sulfur recovery",
      "Chemical precipitation using barium or aluminate salts (industrial streams only)"
    ],
    verification_measurements: ["Sulfate_mgL", "Conductivity_uScm", "TDS_mgL"],
    professional_verification_requirements: "Verify sulfate concentration via turbidimetric or ion chromatography (IC) analysis in an accredited laboratory."
  },
  {
    condition_key: "ABNORMAL_PH_ACIDIC",
    problem_title: "Acidic Water (pH < 6.5)",
    affected_parameters: ["pH"],
    possible_causes: [
      "Percolation through humic/peaty soils and dissolution of atmospheric/dissolved CO2",
      "Acid mine drainage or subsurface sulfide mineral oxidation",
      "Industrial acidic discharges or unbuffered stormwater infiltration"
    ],
    treatment_approach: "Calcite / Corosex Neutralization Bed Filtration or Controlled Alkaline Dosing",
    mechanism_description: "Granular calcium carbonate (calcite) media dissolves in acidic water proportionately to hydrogen ion concentration: CaCO3 + CO2 + H2O -> Ca2+ + 2HCO3-, self-limiting between pH 7.2 and 7.8 without risk of alkaline overshooting.",
    step_by_step_procedure: [
      "1. Raw Alkalinity & CO2 Titration: Measure raw pH, total alkalinity, and dissolved free carbon dioxide to calculate buffering requirements.",
      "2. Deep Bed Upflow Contact: Pass water through a pressurized vessel containing granular calcium carbonate (calcite) media.",
      "3. Contact Time Optimization: Maintain minimum 2.5 to 5.0 minutes empty bed contact time (EBCT) to establish carbonate-bicarbonate equilibrium.",
      "4. Auxiliary Alkaline Metering (if pH < 5.5): For severely acidic raw water, deploy automated proportional dosing of dilute sodium carbonate or sodium hydroxide.",
      "5. Media Bed Replenishment: Inspect and top up sacrificial calcite media periodically as it naturally dissolves."
    ],
    scientific_rationale: "Sacrificial alkaline media dissolves in proportion to acidity, converting aggressive carbonic acid into soluble bicarbonate alkalinity while raising pH to non-corrosive neutral equilibrium.",
    why_appropriate: "Self-governing, highly reliable natural buffering method that prevents aggressive leaching of lead and copper from pipes.",
    limitations: "Increases total water hardness (calcium content); requires periodic media replenishment as calcite dissolves.",
    environmental_considerations: "Eliminates pipe corrosion, heavy metal mobilization, and toxic metal ingestion in consumers.",
    alternative_approaches: [
      "Controlled sodium bicarbonate (NaHCO3) injection for zero-hardness addition",
      "Diffused aeration or packed-tower stripping if acidity is primarily caused by dissolved CO2",
      "Magnesium oxide (Corosex) media blending for high-flow rapid neutralization"
    ],
    verification_measurements: ["pH", "Hardness_mgL", "Conductivity_uScm"],
    professional_verification_requirements: "Perform laboratory base titration curve and Langelier Saturation Index (LSI) modeling before sizing contact vessels."
  },
  {
    condition_key: "ABNORMAL_PH_ALKALINE",
    problem_title: "Alkaline Water (pH > 8.5)",
    affected_parameters: ["pH"],
    possible_causes: [
      "Intense photosynthetic algal activity depleting dissolved CO2 in surface waters",
      "Industrial alkaline effluent discharge (textile, paper, chemical manufacturing)",
      "Contact with freshly poured concrete or cement mortar lining in newly laid pipelines"
    ],
    treatment_approach: "Controlled Carbon Dioxide (CO2) Recarbonation or Food-Grade Mineral Acid Dosing",
    mechanism_description: "Dissolved carbon dioxide (CO2) gas hydrolyzes to form carbonic acid: CO2 + H2O <-> H2CO3 <-> H+ + HCO3-, neutralizing excess hydroxide (OH-) ions safely with natural bicarbonate buffering.",
    step_by_step_procedure: [
      "1. Sensor Calibration: Verify dual glass electrode pH transmitters using fresh NIST standard buffer solutions (7.00 and 10.01).",
      "2. Diffused Gas Recarbonation: Inject food-grade CO2 gas through fine-bubble diffusers into a closed contact basin.",
      "3. Automated PID Feedback Loop: Modulate gas mass flow controller based on continuous downstream pH telemetry targeting 7.2 - 7.6.",
      "4. Alkalinity Balance Verification: Measure total alkalinity and carbonate species to ensure stable equilibrium without mineral precipitation.",
      "5. Downstream Disinfection Optimization: Optimize free chlorine dosing down-gradient to benefit from the higher proportion of active hypochlorous acid (HOCl) at neutral pH."
    ],
    scientific_rationale: "Acidification shifts the carbonate equilibrium from carbonate (CO3 2-) to bicarbonate (HCO3-), reducing pH while preserving natural buffering capacity and improving disinfection efficacy.",
    why_appropriate: "Gaseous recarbonation is self-buffering and avoids the handling risks of hazardous concentrated liquid acids.",
    limitations: "Requires pressurized gas cylinder storage or liquid CO2 vaporizers; automated PID control required to avoid over-acidification.",
    environmental_considerations: "Significantly safer than concentrated strong mineral acids; eliminates dangerous corrosive chemical storage on site.",
    alternative_approaches: [
      "Proportional dosing of dilute sulfuric acid or hydrochloric acid under certified containment",
      "Water blending with an accredited low-pH, non-alkaline source",
      "Split-stream weak acid cation (WAC) dealkalization"
    ],
    verification_measurements: ["pH", "Conductivity_uScm", "Chloramines_mgL"],
    professional_verification_requirements: "Conduct jar titration with food-grade CO2 or acid to establish buffering curve; verify that downstream disinfection residual is maintained."
  },
  {
    condition_key: "ELEVATED_CHLORAMINES",
    problem_title: "Excessive Disinfection By-Products / Chloramines",
    affected_parameters: ["Chloramines_mgL"],
    possible_causes: [
      "Excessive chlorination of raw water containing high background ammonia",
      "Over-dosing of chloramine secondary disinfectant in distribution networks",
      "Industrial chemical fertilizer or sewage infiltration into source water"
    ],
    treatment_approach: "Granular Activated Carbon (GAC) Filtration or High-Intensity Dechlorination Ultraviolet (UV) Irradiation",
    mechanism_description: "Catalytic activated carbon acts as a heterogeneous catalyst promoting chemical reduction: C* + NH2Cl + H2O -> C*O + NH4+ + Cl-, converting chloramines to harmless chloride and ammonium while oxidizing carbon active sites.",
    step_by_step_procedure: [
      "1. Pre-filtration: 5-micron pre-filtration to prevent particulate matter from fouling carbon granules.",
      "2. Catalytic Carbon Adsorption: Downflow contact through catalytic bituminous-coal or coconut-shell granular activated carbon with minimum 10-15 minutes empty bed contact time (EBCT).",
      "3. Speciation Monitoring: DPD colorimetric speciation at contactor midpoint and effluent to detect monochloramine/dichloramine breakthrough.",
      "4. Routine Fluidizing Backwash: Perform scheduled upflow water backwash to eliminate captured suspended particles and prevent bed compaction.",
      "5. Carbon Regeneration/Replacement: Thermally reactivate or replace carbon media upon reaching threshold breakthrough."
    ],
    scientific_rationale: "Catalytic carbon sites accelerate electron transfer, dissociating chloramine molecules into chloride ions without adding chemical reducing agents.",
    why_appropriate: "Highly reliable passive dechlorination and adsorption barrier that also removes taste and odor compounds.",
    limitations: "Carbon adsorption capacity exhausts over time; regular backwashing is required to avoid particulate fouling.",
    environmental_considerations: "Zero persistent chemical by-products introduced into the water; spent carbon can be recycled via commercial thermal reactivation.",
    alternative_approaches: [
      "High-intensity UV photolysis at 254 nm wavelength",
      "Stoichiometric sodium bisulfite (NaHSO3) chemical reduction",
      "Breakpoint chlorination under strict engineering oversight"
    ],
    verification_measurements: ["Chloramines_mgL", "Organic_Carbon_mgL", "pH"],
    professional_verification_requirements: "Perform DPD spectrophotometric speciation to distinguish free chlorine, monochloramine, and dichloramine before finalizing carbon bed empty bed contact time."
  },
  {
    condition_key: "ELEVATED_ORGANIC_CARBON",
    problem_title: "Elevated Total Organic Carbon (TOC)",
    affected_parameters: ["Organic_Carbon_mgL"],
    possible_causes: [
      "High concentrations of natural organic matter (NOM) like humic and fulvic acids",
      "Decomposition of aquatic vegetation and algal biomass in reservoir catchments",
      "Agricultural and urban storm runoff",
      "Domestic or industrial untreated wastewater inflow"
    ],
    treatment_approach: "Enhanced Coagulation, Granular Activated Carbon (GAC) Adsorption & Advanced Oxidation Process (AOP)",
    mechanism_description: "Organic carbon molecules serve as chemical precursors that react with chlorine disinfectants to form carcinogenic disinfection by-products (trihalomethanes and haloacetic acids). Precursor removal drastically lowers DBP formation potential.",
    step_by_step_procedure: [
      "1. Enhanced Coagulation Optimization: Adjust coagulant dosing and coagulation pH (5.5 - 6.2) to maximize precipitation of humic/fulvic acid macromolecules.",
      "2. Sedimentation & Clarification: Allow metal-humate flocs to settle in high-efficiency clarifiers.",
      "3. Dual-Media Filtration: Remove residual micro-flocs containing bound organics.",
      "4. Granular Activated Carbon (GAC) Polishing: Pass clarified water through deep-bed GAC contactors to adsorb low-molecular-weight refractory organics.",
      "5. Advanced Oxidation (if required): Deploy hydrogen peroxide with UV irradiation (UV/H2O2) or ozone to generate hydroxyl radicals for recalcitrant organic mineralization."
    ],
    scientific_rationale: "Enhanced coagulation hydrolyzes and precipitates high-molecular-weight hydrophobic organics, while GAC adsorption captures lower-molecular-weight hydrophilic fractions, reducing chlorine demand and DBP formation potential.",
    why_appropriate: "Essential multi-barrier strategy to prevent carcinogenic disinfection by-product formation in municipal drinking water.",
    limitations: "Enhanced coagulation increases chemical coagulant consumption and generates larger volumes of organic sludge.",
    environmental_considerations: "Minimizing TOC reduces subsequent chlorine demand and eliminates downstream halogenated by-product hazards.",
    alternative_approaches: [
      "Ozone-Biological Activated Carbon (O3-BAC) bio-filtration",
      "Nanofiltration membrane separation (MWCO 200 - 300 Da)",
      "Macroporous organic scavenger ion-exchange resins"
    ],
    verification_measurements: ["Organic_Carbon_mgL", "Trihalomethanes_ugL", "Turbidity_NTU"],
    professional_verification_requirements: "Perform SUVA (Specific UV Absorbance at 254 nm) testing and TOC fractionation in an accredited laboratory to determine the hydrophobic/hydrophilic organic balance."
  },
  {
    condition_key: "ELEVATED_TRIHALOMETHANES",
    problem_title: "Elevated Trihalomethanes (THM DBP Formation)",
    affected_parameters: ["Trihalomethanes_ugL"],
    possible_causes: [
      "Reaction between free chlorine disinfectant and high background organic matter (NOM/humic acids)",
      "Long water residence times and warm temperatures in distribution storage tanks",
      "Inadequate pre-filtration precursor removal prior to primary disinfection"
    ],
    treatment_approach: "Packed Tower Air Stripping, Granular Activated Carbon Adsorption, or Switching Disinfection Strategy to Pre-Ozonation / UV",
    mechanism_description: "Trihalomethanes (THMs: CHCl3, CHBrCl2, CHBr2Cl, CHBr3) are volatile halogenated hydrocarbons with high Henry's Law constants. Counter-current air-water contact drives rapid volatilization from the liquid phase into the gas phase.",
    step_by_step_procedure: [
      "1. Baseline THM Speciation: Measure individual concentrations of chloroform, bromodichloromethane, dibromochloromethane, and bromoform.",
      "2. Counter-Current Packed Tower Air Stripping: Cascade water downward through high-surface-area structured media packing while blowing forced air upward at 30:1 to 50:1 air-to-water ratio.",
      "3. Off-gas Vapor Adsorption: Route exhaust vapor through vapor-phase carbon filters to prevent atmospheric release of volatile organic chemicals.",
      "4. Liquid-Phase Carbon Polishing: Direct stripped effluent through liquid GAC vessels to capture less volatile brominated THM species.",
      "5. Disinfection Point Modification: Relocate chlorination injection point downstream of filtration, or deploy pre-UV / ozone to minimize free chlorine contact with raw organics."
    ],
    scientific_rationale: "Mass transfer across high-interfacial-area media strips volatile trihalomethanes, lowering cancer risk without forming secondary liquid by-products.",
    why_appropriate: "Effective post-formation remediation that targets volatile carcinogenic DBPs directly before distribution.",
    limitations: "Air stripping is highly effective for volatile chloroform but less efficient for heavier brominated species (bromoform); requires vapor-phase emissions control.",
    environmental_considerations: "Off-gas treatment prevents toxic VOC release into surrounding residential or occupational air.",
    alternative_approaches: [
      "Diffused aeration in distribution storage reservoirs",
      "Deep liquid-phase granular activated carbon contact",
      "Adoption of chloramination (combined chlorine) or chlorine dioxide as secondary disinfectant"
    ],
    verification_measurements: ["Trihalomethanes_ugL", "Organic_Carbon_mgL", "Chloramines_mgL"],
    professional_verification_requirements: "Collect EPA Method 524.2 / ISO 15680 GC-MS laboratory samples with ascorbic acid quenching to verify speciation and total THM concentration."
  }
];

async function seed() {
  const dbName = process.env.DB_NAME || "water_checker";
  const schemaSql = fs
    .readFileSync(path.join(__dirname, "schema.sql"), "utf8")
    .replace(/CREATE DATABASE IF NOT EXISTS\s+water_checker[^;]*;/i, "")
    .replace(/USE\s+water_checker\s*;/i, "");
  const data = loadStaticData();

  const conn = await mysql.createConnection({
    host: process.env.DB_HOST || "127.0.0.1",
    port: Number(process.env.DB_PORT || 3306),
    user: process.env.DB_USER || "water_app",
    password: process.env.DB_PASSWORD || "water_checker_pass",
    multipleStatements: true,
  });

  try {
    await conn.query(`CREATE DATABASE IF NOT EXISTS \`${process.env.DB_NAME || "water_checker"}\` CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci`);
    await conn.query(`USE \`${process.env.DB_NAME || "water_checker"}\``);

    console.log("Temporarily disabling foreign key checks for clean recreation...");
    await conn.query("SET FOREIGN_KEY_CHECKS = 0");

    const tablesToClean = [
      "alerts",
      "restoration_activities",
      "restoration_measurements",
      "restoration_projects",
      "sample_analyses",
      "water_samples",
      "water_bodies",
      "telangana_locations",
      "location_monthly_readings",
      "location_param_stats",
      "location_summaries",
      "districts",
      "water_sources",
      "treatment_knowledge_base",
      "overall_stats",
      "dataset_meta",
      "predictions",
      "users"
    ];

    for (const t of tablesToClean) {
      await conn.query(`DROP TABLE IF EXISTS \`${t}\``);
    }

    console.log("Applying complete schema from schema.sql...");
    await conn.query(schemaSql);
    await conn.query("SET FOREIGN_KEY_CHECKS = 1");

    console.log("1. Seeding dataset metadata and overall stats...");
    const metaEntries = [
      ["rows_total", String(data.rows_total)],
      ["overall_potable_pct", String(data.overall_potable_pct)],
      ["months", JSON.stringify(data.months)],
      ["period", JSON.stringify(data.period || {})],
      ["params", JSON.stringify(data.params || PARAMS)],
    ];
    for (const [k, v] of metaEntries) {
      await conn.query("INSERT INTO dataset_meta (meta_key, meta_value) VALUES (?, ?)", [k, v]);
    }
    for (const [param, val] of Object.entries(data.overall)) {
      await conn.query("INSERT INTO overall_stats (param_name, mean_val) VALUES (?, ?)", [param, val]);
    }

    console.log("2. Seeding water sources...");
    const sourceIdMap = {};
    for (const [key, meta] of Object.entries(SOURCES_META)) {
      const [res] = await conn.query(
        "INSERT INTO water_sources (source_key, label, color, icon, angle) VALUES (?, ?, ?, ?, ?)",
        [key, meta.label, meta.color, meta.icon, meta.angle]
      );
      sourceIdMap[key] = res.insertId;
    }

    console.log("3. Seeding 33 Telangana districts...");
    const distIdMap = {};
    for (const dist of TELANGANA_DISTRICTS) {
      const [res] = await conn.query(
        "INSERT INTO districts (name, lat, lng) VALUES (?, ?, ?)",
        [dist.name, dist.lat, dist.lng]
      );
      distIdMap[dist.name] = res.insertId;
    }

    console.log("4. Seeding location summaries, param stats, and monthly records...");
    for (const [distName, distObj] of Object.entries(data.districts)) {
      const districtId = distIdMap[distName];
      if (!districtId) continue;

      for (const [srcKey, srcObj] of Object.entries(distObj.sources)) {
        const sourceId = sourceIdMap[srcKey];
        if (!sourceId) continue;

        const [locRes] = await conn.query(
          "INSERT INTO location_summaries (district_id, source_id, sample_count, potable_pct) VALUES (?, ?, ?, ?)",
          [districtId, sourceId, srcObj.n, srcObj.potable_pct]
        );
        const locationId = locRes.insertId;

        for (const param of PARAMS) {
          const st = srcObj.stats[param];
          if (!st) continue;
          await conn.query(
            "INSERT INTO location_param_stats (location_id, param_name, mean_val, min_val, max_val, p05_val, p95_val) VALUES (?, ?, ?, ?, ?, ?, ?)",
            [locationId, param, st.mean, st.min, st.max, st.p05, st.p95]
          );
        }

        const monthly = srcObj.monthly;
        const monthRows = data.months.map((ym, idx) => [
          locationId,
          ym,
          monthly.n[idx] ?? 0,
          monthly.potable_pct[idx] ?? null,
          monthly.pH[idx] ?? null,
          monthly.Hardness_mgL[idx] ?? null,
          monthly.TDS_mgL[idx] ?? null,
          monthly.Chloramines_mgL[idx] ?? null,
          monthly.Sulfate_mgL[idx] ?? null,
          monthly.Conductivity_uScm[idx] ?? null,
          monthly.Organic_Carbon_mgL[idx] ?? null,
          monthly.Trihalomethanes_ugL[idx] ?? null,
          monthly.Turbidity_NTU[idx] ?? null,
        ]);

        if (monthRows.length > 0) {
          await conn.query(
            `INSERT INTO location_monthly_readings
              (location_id, month_ym, sample_count, potable_pct, pH, Hardness_mgL, TDS_mgL, Chloramines_mgL, Sulfate_mgL, Conductivity_uScm, Organic_Carbon_mgL, Trihalomethanes_ugL, Turbidity_NTU)
             VALUES ?`,
            [monthRows]
          );
        }
      }
    }

    console.log("5. Seeding water bodies (aggregated district-level monitoring locations)...");
    const [summaries] = await conn.query(`
      SELECT ls.district_id, ls.source_id, d.name AS district_name, d.lat, d.lng, ws.source_key, ws.label AS source_label
      FROM location_summaries ls
      JOIN districts d ON d.id = ls.district_id
      JOIN water_sources ws ON ws.id = ls.source_id
      ORDER BY d.name, ws.source_key
    `);

    const wbMap = new Map();
    for (const s of summaries) {
      const code = `AGG-${s.district_name.substring(0,3).toUpperCase()}-${s.source_key.substring(0,3).toUpperCase()}`;
      const name = `${s.district_name} District Aggregated Station (${s.source_label})`;
      const [res] = await conn.query(`
        INSERT INTO water_bodies (district_id, water_source_id, name, code, category, lat, lng, description)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?)
      `, [
        s.district_id,
        s.source_id,
        name,
        code,
        `${s.source_label} (District Aggregated)`,
        s.lat,
        s.lng,
        `Aggregated district-level monitoring station representing recorded ${s.source_label} measurements across ${s.district_name} district. Note: Coordinates represent approximate district administrative reference centroids for mapping, not specific water body GPS locations.`
      ]);
      wbMap.set(`${s.district_id}_${s.source_id}`, res.insertId);
    }
    console.log(`Seeded ${summaries.length} aggregated district monitoring locations.`);

    console.log("6. Seeding water samples from CSV (10,000 real samples)...");
    const csvPath = path.join(__dirname, "..", "data", "telangana_water_quality_comprehensive.csv");
    if (fs.existsSync(csvPath)) {
      const fileStream = fs.createReadStream(csvPath);
      const rl = readline.createInterface({ input: fileStream, crlfDelay: Infinity });

      let lineCount = 0;
      let headers = null;
      const batch = [];
      const maxRows = 10000;

      for await (const line of rl) {
        if (!headers) {
          headers = line.split(",");
          continue;
        }
        lineCount++;
        if (lineCount > maxRows) break;

        const parts = line.split(",");
        const sampleCode = parts[0];
        const timestamp = parts[1];
        const districtName = parts[2];
        const sourceKey = parts[3];
        const pH = parts[5] ? parseFloat(parts[5]) : null;
        const hardness = parts[6] ? parseFloat(parts[6]) : null;
        const tds = parts[7] ? parseFloat(parts[7]) : null;
        const chloramines = parts[8] ? parseFloat(parts[8]) : null;
        const sulfate = parts[9] ? parseFloat(parts[9]) : null;
        const cond = parts[10] ? parseFloat(parts[10]) : null;
        const toc = parts[11] ? parseFloat(parts[11]) : null;
        const thm = parts[12] ? parseFloat(parts[12]) : null;
        const turb = parts[13] ? parseFloat(parts[13]) : null;
        const potability = parts[14] ? parseInt(parts[14]) : null;

        const districtId = distIdMap[districtName] || null;
        const sourceId = sourceIdMap[sourceKey] || null;
        const wbId = (districtId && sourceId) ? wbMap.get(`${districtId}_${sourceId}`) : null;
        const sampleDate = timestamp ? timestamp.split(" ")[0] : "2024-01-01";

        batch.push([
          sampleCode, districtId, sourceId, wbId, `${districtName || "Telangana"} Sample ${sampleCode}`,
          sampleDate, "field_sensor", pH, hardness, tds, chloramines, sulfate,
          cond, toc, thm, turb, potability, "dataset_seed"
        ]);
      }

      if (batch.length > 0) {
        await conn.query(`
          INSERT INTO water_samples
          (sample_code, district_id, water_source_id, water_body_id, sample_name, sampling_date, measurement_method, pH, Hardness_mgL, TDS_mgL, Chloramines_mgL, Sulfate_mgL, Conductivity_uScm, Organic_Carbon_mgL, Trihalomethanes_ugL, Turbidity_NTU, potability_ground_truth, source_type)
          VALUES ?
        `, [batch]);
        console.log(`Seeded ${batch.length} real water samples linked to water bodies.`);
      }
    }

    console.log("7. Seeding treatment knowledge base (evidence-based procedures)...");
    for (const t of TREATMENTS_DATA) {
      await conn.query(`
        INSERT INTO treatment_knowledge_base
        (condition_key, problem_title, affected_parameters, possible_causes, treatment_approach, mechanism_description, step_by_step_procedure, scientific_rationale, why_appropriate, limitations, environmental_considerations, alternative_approaches, verification_measurements, professional_verification_requirements)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      `, [
        t.condition_key,
        t.problem_title,
        JSON.stringify(t.affected_parameters),
        JSON.stringify(t.possible_causes),
        t.treatment_approach,
        t.mechanism_description,
        JSON.stringify(t.step_by_step_procedure),
        t.scientific_rationale,
        t.why_appropriate,
        t.limitations,
        t.environmental_considerations,
        JSON.stringify(t.alternative_approaches),
        JSON.stringify(t.verification_measurements),
        t.professional_verification_requirements
      ]);
    }
    console.log(`Seeded ${TREATMENTS_DATA.length} structured treatment procedures.`);

    console.log("8. Seeding multi-project restoration dataset, time-series measurements & activity logs...");
    
    // Helper to get or fallback WB id
    const getWbId = (distName, srcKey) => {
      const dId = distIdMap[distName];
      const sId = sourceIdMap[srcKey];
      return wbMap.get(`${dId}_${sId}`) || 1;
    };

    const SEED_PROJECTS = [
      {
        dist: "Hyderabad",
        src: "Lake",
        code: "REST-TS-HYD-001",
        name: "Hyderabad District Aggregated Station (Lake)",
        lat: 17.4239,
        lng: 78.4738,
        status: "Treatment in progress",
        approach: "Aeration, Bio-remediation & Constructed Wetland Infiltration",
        techs: ["Micro-bubble Diffused Aeration", "Constructed Floating Wetlands", "Enzymatic Organic Digesters"],
        startDate: "2024-01-15",
        targetDate: "2025-06-30",
        nextDate: "2025-01-15",
        agency: "Telangana State Pollution Control Board & HMDA",
        progress: 72.0,
        notes: "Simulated Demonstration Data: Multi-stage diffused aeration and floating bio-wetlands to mitigate eutrophication and digest organic benthic sediment.",
        baseline: { pH: 8.92, Hardness_mgL: 285.4, TDS_mgL: 28400, Chloramines_mgL: 9.15, Sulfate_mgL: 412, Conductivity_uScm: 580, Organic_Carbon_mgL: 22.4, Trihalomethanes_ugL: 88.5, Turbidity_NTU: 8.65 },
        current: { pH: 7.65, Hardness_mgL: 210, TDS_mgL: 21500, Chloramines_mgL: 5.4, Sulfate_mgL: 290, Conductivity_uScm: 450, Organic_Carbon_mgL: 14.8, Trihalomethanes_ugL: 62, Turbidity_NTU: 6.8 },
        milestones: [
          { date: "2024-01-15", seq: 1, name: "Day 1 - Baseline Assessment", pH: 8.92, Hardness: 285.4, TDS: 28400, Chloramines: 9.15, Sulfate: 412, Cond: 580, TOC: 22.4, THM: 88.5, Turbidity: 8.65, label: "not_potable", is_anom: 1 },
          { date: "2024-04-20", seq: 2, name: "Day 95 - Diffused Aeration Start", pH: 8.55, Hardness: 260.0, TDS: 27000, Chloramines: 7.80, Sulfate: 370, Cond: 540, TOC: 19.5, THM: 78.0, Turbidity: 6.90, label: "not_potable", is_anom: 0 },
          { date: "2024-08-10", seq: 3, name: "Day 207 - Bio-Wetlands Deployment", pH: 8.15, Hardness: 235.0, TDS: 24800, Chloramines: 6.50, Sulfate: 330, Cond: 495, TOC: 17.0, THM: 70.0, Turbidity: 5.10, label: "not_potable", is_anom: 0 },
          { date: "2024-11-20", seq: 4, name: "Day 309 - Mid-Term Audit", pH: 7.65, Hardness: 210.0, TDS: 21500, Chloramines: 5.40, Sulfate: 290, Cond: 450, TOC: 14.8, THM: 62.0, Turbidity: 3.80, label: "potable", is_anom: 0 },
          { date: "2024-12-05", seq: 5, name: "Day 324 - Post-Monsoon Audit", pH: 7.65, Hardness: 210.0, TDS: 21500, Chloramines: 5.40, Sulfate: 290, Cond: 450, TOC: 14.8, THM: 62.0, Turbidity: 6.80, label: "not_potable", is_anom: 0 }
        ],
        activities: [
          { date: "2024-01-20", type: "Jar Testing", approach: "ASTM D2035 Jar Test", agency: "HMDA Lab", desc: "Conducted 6-beaker jar test; determined optimum coagulant dose for seasonal raw water.", outcome: "Optimum dose determined" },
          { date: "2024-04-18", type: "Aeration Setup", approach: "Diffused Aeration", agency: "Groundwater Dept", desc: "Installed 4 bottom fine-bubble diffusers to raise hypolimnetic dissolved oxygen.", outcome: "DO increased by 2.4 mg/L" },
          { date: "2024-08-05", type: "Bio-Remediation", approach: "Floating Wetlands", agency: "Wetland Ecology Cell", desc: "Anchored 120 sq.m of Canna indica floating islands for nutrient absorption.", outcome: "Nitrate and phosphate drop verified" }
        ],
        alerts: [
          {
            code: "REST-TS-HYD-001-2024-12-05",
            type: "PARAMETER_DETERIORATION",
            severity: "High",
            param: "Turbidity_NTU",
            prev: 3.8,
            curr: 6.8,
            target: "0 - 1 NTU",
            msg: "Turbidity_NTU deteriorated from 3.8 to 6.8 NTU following heavy runoff event.",
            causes: "Storm runoff sediment influx or temporary clarifier overload.",
            rec: "Engineering Alert: Inspect filtration equipment and perform follow-up jar test before chemical adjustment.",
            alt: ["Temporary diversion of storm weir", "Lamella clarifier flush"],
            next: ["Turbidity_NTU", "pH"]
          }
        ]
      },
      {
        dist: "Warangal",
        src: "Reservoir",
        code: "REST-TS-WAR-002",
        name: "Warangal District Aggregated Station (Reservoir)",
        lat: 17.9689,
        lng: 79.5941,
        status: "Monitoring in progress",
        approach: "Coagulation, Flocculation & Dual-Media Sand Filtration",
        techs: ["Hydraulic Flocculator", "Anthracite/Sand Gravity Filters", "Continuous Chloramination Tuning"],
        startDate: "2024-02-01",
        targetDate: "2025-04-30",
        nextDate: "2025-01-10",
        agency: "Mission Bhagiratha Water Works",
        progress: 84.5,
        restStatus: "Improving",
        notes: "Simulated Demonstration Data: High hardness and chloramine byproduct control via balanced coagulation and multi-media filtration.",
        baseline: { pH: 8.60, Hardness_mgL: 290.0, TDS_mgL: 24000, Chloramines_mgL: 9.80, Sulfate_mgL: 430, Conductivity_uScm: 520, Organic_Carbon_mgL: 19.5, Trihalomethanes_ugL: 84.0, Turbidity_NTU: 7.50 },
        current: { pH: 7.25, Hardness_mgL: 178.0, TDS_mgL: 16200, Chloramines_mgL: 4.10, Sulfate_mgL: 235, Conductivity_uScm: 380, Organic_Carbon_mgL: 11.2, Trihalomethanes_ugL: 48.0, Turbidity_NTU: 1.15 },
        milestones: [
          { date: "2024-02-01", seq: 1, name: "Day 1 - Baseline Assessment", pH: 8.60, Hardness: 290.0, TDS: 24000, Chloramines: 9.80, Sulfate: 430, Cond: 520, TOC: 19.5, THM: 84.0, Turbidity: 7.50, label: "not_potable", is_anom: 1 },
          { date: "2024-04-15", seq: 2, name: "Day 74 - Flocculator Optimization", pH: 8.10, Hardness: 255.0, TDS: 21500, Chloramines: 7.50, Sulfate: 360, Cond: 470, TOC: 16.5, THM: 71.0, Turbidity: 4.80, label: "not_potable", is_anom: 0 },
          { date: "2024-07-01", seq: 3, name: "Day 151 - Dual-Media Refurbishment", pH: 7.70, Hardness: 220.0, TDS: 19200, Chloramines: 5.90, Sulfate: 310, Cond: 425, TOC: 14.1, THM: 61.0, Turbidity: 2.90, label: "potable", is_anom: 0 },
          { date: "2024-09-20", seq: 4, name: "Day 232 - Secondary Stage Tuning", pH: 7.40, Hardness: 195.0, TDS: 17800, Chloramines: 4.80, Sulfate: 265, Cond: 395, TOC: 12.4, THM: 53.0, Turbidity: 1.80, label: "potable", is_anom: 0 },
          { date: "2024-11-28", seq: 5, name: "Day 301 - Routine Compliance Check", pH: 7.25, Hardness: 178.0, TDS: 16200, Chloramines: 4.10, Sulfate: 235, Cond: 380, TOC: 11.2, THM: 48.0, Turbidity: 1.15, label: "potable", is_anom: 0 }
        ],
        activities: [
          { date: "2024-02-15", type: "Filter Media", approach: "Dual-Media Sand/Anthracite", agency: "Mission Bhagiratha", desc: "Replaced degraded silica sand with graded anthracite coal and sub-angular garnet.", outcome: "Filter cycle run-time doubled" },
          { date: "2024-07-05", type: "Disinfection", approach: "Chloramination Ratio Adjustment", agency: "Municipal Corp", desc: "Adjusted chlorine to ammonia-N mass ratio to 4.5:1 to minimize di- and tri-chloramines.", outcome: "Chloramines reduced to 4.1 mg/L" }
        ],
        alerts: []
      },
      {
        dist: "Karimnagar",
        src: "River_Krishna_Godavari",
        code: "REST-TS-KAR-003",
        name: "Karimnagar District Aggregated Station (River)",
        lat: 18.4386,
        lng: 79.1288,
        status: "Verification pending",
        approach: "Riparian Buffer Remediation & Inline Coagulation-Sedimentation",
        techs: ["Sediment Settling Basins", "Bio-Engineered Riparian Embankments", "Automated Coagulant Injection"],
        startDate: "2024-01-10",
        targetDate: "2024-12-31",
        nextDate: "2025-01-05",
        agency: "Irrigation & CAD Dept, Govt of Telangana",
        progress: 92.0,
        restStatus: "Target Met",
        notes: "Simulated Demonstration Data: River intake restoration controlling suspended sediment load and organic run-off.",
        baseline: { pH: 8.70, Hardness_mgL: 270.0, TDS_mgL: 21000, Chloramines_mgL: 8.20, Sulfate_mgL: 380, Conductivity_uScm: 490, Organic_Carbon_mgL: 21.2, Trihalomethanes_ugL: 86.0, Turbidity_NTU: 9.40 },
        current: { pH: 7.20, Hardness_mgL: 165.0, TDS_mgL: 14100, Chloramines_mgL: 3.50, Sulfate_mgL: 205, Conductivity_uScm: 360, Organic_Carbon_mgL: 9.6, Trihalomethanes_ugL: 44.0, Turbidity_NTU: 1.05 },
        milestones: [
          { date: "2024-01-10", seq: 1, name: "Day 1 - Baseline River Intake Survey", pH: 8.70, Hardness: 270.0, TDS: 21000, Chloramines: 8.20, Sulfate: 380, Cond: 490, TOC: 21.2, THM: 86.0, Turbidity: 9.40, label: "not_potable", is_anom: 1 },
          { date: "2024-03-25", seq: 2, name: "Day 75 - Sediment Basin Commissioning", pH: 8.20, Hardness: 235.0, TDS: 19000, Chloramines: 6.90, Sulfate: 325, Cond: 450, TOC: 17.5, THM: 74.0, Turbidity: 5.60, label: "not_potable", is_anom: 0 },
          { date: "2024-06-18", seq: 3, name: "Day 160 - Riparian Planting Complete", pH: 7.75, Hardness: 205.0, TDS: 17200, Chloramines: 5.40, Sulfate: 280, Cond: 410, TOC: 14.0, THM: 62.0, Turbidity: 3.20, label: "potable", is_anom: 0 },
          { date: "2024-09-05", seq: 4, name: "Day 239 - Post-Flood Silt Test", pH: 7.45, Hardness: 180.0, TDS: 15400, Chloramines: 4.20, Sulfate: 235, Cond: 385, TOC: 11.5, THM: 51.0, Turbidity: 1.85, label: "potable", is_anom: 0 },
          { date: "2024-11-15", seq: 5, name: "Day 310 - Pre-Verification Audit", pH: 7.28, Hardness: 168.0, TDS: 14500, Chloramines: 3.70, Sulfate: 215, Cond: 368, TOC: 10.1, THM: 46.0, Turbidity: 1.20, label: "potable", is_anom: 0 },
          { date: "2024-12-01", seq: 6, name: "Day 326 - Final Verification Sample", pH: 7.20, Hardness: 165.0, TDS: 14100, Chloramines: 3.50, Sulfate: 205, Cond: 360, TOC: 9.6, THM: 44.0, Turbidity: 1.05, label: "potable", is_anom: 0 }
        ],
        activities: [
          { date: "2024-03-20", type: "Sediment Basin", approach: "Pre-Settling", agency: "Irrigation Dept", desc: "Constructed 3000 m3 trapezoidal desilting basin at intake.", outcome: "Coarse sediment load arrested by 85%" },
          { date: "2024-06-15", type: "Bio-Engineering", approach: "Vetiver Riparian Buffer", agency: "Forest & Ecology Dept", desc: "Planted 2.5 km of deep-rooted Vetiver grass along vulnerable river embankment.", outcome: "Erosion runoff eliminated" }
        ],
        alerts: []
      },
      {
        dist: "Hanumakonda",
        src: "Lake",
        code: "REST-TS-HNK-004",
        name: "Hanumakonda District Aggregated Station (Lake)",
        lat: 18.0072,
        lng: 79.5584,
        status: "Monitoring in progress",
        approach: "Ecological Biomanipulation & Sub-Surface Wetland Filtration",
        techs: ["Macrophyte Rafts", "Bottom Oxygenation Diffusers", "Biological Pond Aeration"],
        startDate: "2024-03-01",
        targetDate: "2025-05-31",
        nextDate: "2025-01-20",
        agency: "Greater Warangal Municipal Corporation",
        progress: 78.5,
        restStatus: "Improving",
        notes: "Simulated Demonstration Data: Algal bloom control and nutrient polishing for urban wetland restoration.",
        baseline: { pH: 8.45, Hardness_mgL: 280.0, TDS_mgL: 26000, Chloramines_mgL: 8.90, Sulfate_mgL: 395, Conductivity_uScm: 530, Organic_Carbon_mgL: 20.8, Trihalomethanes_ugL: 81.0, Turbidity_NTU: 8.10 },
        current: { pH: 7.30, Hardness_mgL: 182.0, TDS_mgL: 17200, Chloramines_mgL: 4.40, Sulfate_mgL: 245, Conductivity_uScm: 395, Organic_Carbon_mgL: 11.8, Trihalomethanes_ugL: 50.0, Turbidity_NTU: 1.35 },
        milestones: [
          { date: "2024-03-01", seq: 1, name: "Day 1 - Baseline Lake Survey", pH: 8.45, Hardness: 280.0, TDS: 26000, Chloramines: 8.90, Sulfate: 395, Cond: 530, TOC: 20.8, THM: 81.0, Turbidity: 8.10, label: "not_potable", is_anom: 1 },
          { date: "2024-05-15", seq: 2, name: "Day 75 - Macrophyte Rafts Setup", pH: 8.05, Hardness: 245.0, TDS: 22800, Chloramines: 7.10, Sulfate: 345, Cond: 480, TOC: 17.2, THM: 70.0, Turbidity: 5.40, label: "not_potable", is_anom: 0 },
          { date: "2024-08-01", seq: 3, name: "Day 153 - Aerator Grid Activation", pH: 7.65, Hardness: 215.0, TDS: 20100, Chloramines: 5.80, Sulfate: 300, Cond: 435, TOC: 14.5, THM: 61.0, Turbidity: 3.10, label: "potable", is_anom: 0 },
          { date: "2024-10-18", seq: 4, name: "Day 231 - Nutrient Polishing Audit", pH: 7.40, Hardness: 192.0, TDS: 18100, Chloramines: 4.80, Sulfate: 265, Cond: 405, TOC: 12.6, THM: 53.0, Turbidity: 1.80, label: "potable", is_anom: 0 },
          { date: "2024-11-25", seq: 5, name: "Day 269 - Winter Status Evaluation", pH: 7.30, Hardness: 182.0, TDS: 17200, Chloramines: 4.40, Sulfate: 245, Cond: 395, TOC: 11.8, THM: 50.0, Turbidity: 1.35, label: "potable", is_anom: 0 }
        ],
        activities: [
          { date: "2024-03-20", type: "Vegetation", approach: "Macrophyte Establishment", agency: "GWMC", desc: "Installed 40 modular floating bio-islands with native reeds (Phragmites australis).", outcome: "Phosphorus reduction verified" },
          { date: "2024-08-05", type: "Aeration", approach: "Solar Powered Aerators", agency: "Clean Energy Cell", desc: "Installed 2 solar-powered paddle-wheel surface aerators in central embayment.", outcome: "Circulation improved" }
        ],
        alerts: []
      },
      {
        dist: "Khammam",
        src: "Municipal_Tap",
        code: "REST-TS-KHM-005",
        name: "Khammam District Aggregated Station (Municipal Tap)",
        lat: 17.2473,
        lng: 80.1514,
        status: "Completed",
        approach: "Granular Activated Carbon (GAC) Filtration & Disinfection Byproduct Control",
        techs: ["GAC Adsorption Contactors", "Automated Chlorine Residual Analyzers", "Pipe Flushing Protocol"],
        startDate: "2023-11-01",
        targetDate: "2024-10-31",
        nextDate: null,
        verificationDate: "2024-10-25",
        agency: "Telangana Municipal Water Supply Department",
        progress: 96.0,
        restStatus: "Target Met",
        notes: "Simulated Demonstration Data: Successful control of trihalomethanes and high chloramines in municipal distribution network.",
        baseline: { pH: 7.95, Hardness_mgL: 230.0, TDS_mgL: 18500, Chloramines_mgL: 9.60, Sulfate_mgL: 310, Conductivity_uScm: 410, Organic_Carbon_mgL: 14.5, Trihalomethanes_ugL: 94.0, Turbidity_NTU: 4.20 },
        current: { pH: 7.15, Hardness_mgL: 155.0, TDS_mgL: 13200, Chloramines_mgL: 3.40, Sulfate_mgL: 195, Conductivity_uScm: 330, Organic_Carbon_mgL: 7.8, Trihalomethanes_ugL: 38.0, Turbidity_NTU: 0.85 },
        milestones: [
          { date: "2023-11-01", seq: 1, name: "Day 1 - Baseline Tap Quality Audit", pH: 7.95, Hardness: 230.0, TDS: 18500, Chloramines: 9.60, Sulfate: 310, Cond: 410, TOC: 14.5, THM: 94.0, Turbidity: 4.20, label: "not_potable", is_anom: 1 },
          { date: "2024-01-20", seq: 2, name: "Day 80 - GAC Contactor Installation", pH: 7.60, Hardness: 200.0, TDS: 16800, Chloramines: 7.20, Sulfate: 270, Cond: 385, TOC: 11.8, THM: 68.0, Turbidity: 2.50, label: "potable", is_anom: 0 },
          { date: "2024-04-10", seq: 3, name: "Day 161 - Main Line Unidirectional Flushing", pH: 7.35, Hardness: 180.0, TDS: 15200, Chloramines: 5.60, Sulfate: 240, Cond: 360, TOC: 9.8, THM: 52.0, Turbidity: 1.60, label: "potable", is_anom: 0 },
          { date: "2024-07-15", seq: 4, name: "Day 257 - Dosing Control Fine-Tuning", pH: 7.25, Hardness: 165.0, TDS: 14100, Chloramines: 4.20, Sulfate: 215, Cond: 345, TOC: 8.6, THM: 44.0, Turbidity: 1.10, label: "potable", is_anom: 0 },
          { date: "2024-10-25", seq: 5, name: "Day 359 - Comprehensive Final Verification", pH: 7.15, Hardness: 155.0, TDS: 13200, Chloramines: 3.40, Sulfate: 195, Cond: 330, TOC: 7.8, THM: 38.0, Turbidity: 0.85, label: "potable", is_anom: 0 }
        ],
        activities: [
          { date: "2024-01-15", type: "Adsorption", approach: "GAC Installation", agency: "TMWSSB", desc: "Installed 40 m3 virgin coconut-shell GAC adsorbers to scrub disinfection byproduct precursors.", outcome: "THM dropped from 94 to 38 ug/L" },
          { date: "2024-04-05", type: "Network Maintenance", approach: "Unidirectional Flushing", agency: "Municipal Staff", desc: "Scoured 18 km of trunk mains at scouring velocity > 1.8 m/s.", outcome: "Biofilm sloughing removed" }
        ],
        alerts: []
      },
      {
        dist: "Medchal-Malkajgiri",
        src: "Lake",
        code: "REST-TS-MED-006",
        name: "Medchal-Malkajgiri District Aggregated Station (Lake)",
        lat: 17.6290,
        lng: 78.4810,
        status: "Treatment in progress",
        approach: "Chemical Phosphorus Precipitation & Aerated Coagulation",
        techs: ["Alum Dosing Pump Stations", "Submerged Fine-Pore Aeration", "Bio-Swale Infiltration Benches"],
        startDate: "2024-04-01",
        targetDate: "2025-06-30",
        nextDate: "2025-01-25",
        agency: "PCB Regional Office, Hyderabad North",
        progress: 62.0,
        notes: "Simulated Demonstration Data: Industrial catchment runoff remediation with seasonal chemical phosphorus capture.",
        baseline: { pH: 8.85, Hardness_mgL: 295.0, TDS_mgL: 29500, Chloramines_mgL: 8.70, Sulfate_mgL: 425, Conductivity_uScm: 590, Organic_Carbon_mgL: 23.0, Trihalomethanes_ugL: 87.0, Turbidity_NTU: 9.10 },
        current: { pH: 7.85, Hardness_mgL: 235.0, TDS_mgL: 23400, Chloramines_mgL: 6.20, Sulfate_mgL: 325, Conductivity_uScm: 475, Organic_Carbon_mgL: 16.2, Trihalomethanes_ugL: 65.0, Turbidity_NTU: 4.20 },
        milestones: [
          { date: "2024-04-01", seq: 1, name: "Day 1 - Baseline Assessment", pH: 8.85, Hardness: 295.0, TDS: 29500, Chloramines: 8.70, Sulfate: 425, Cond: 590, TOC: 23.0, THM: 87.0, Turbidity: 9.10, label: "not_potable", is_anom: 1 },
          { date: "2024-06-20", seq: 2, name: "Day 80 - Aeration Grid Live", pH: 8.40, Hardness: 270.0, TDS: 26800, Chloramines: 7.60, Sulfate: 380, Cond: 535, TOC: 20.0, THM: 77.0, Turbidity: 6.80, label: "not_potable", is_anom: 0 },
          { date: "2024-09-15", seq: 3, name: "Day 167 - Chemical Phosphorus Dosing", pH: 8.05, Hardness: 250.0, TDS: 24800, Chloramines: 6.80, Sulfate: 350, Cond: 500, TOC: 17.8, THM: 70.0, Turbidity: 5.10, label: "not_potable", is_anom: 0 },
          { date: "2024-11-20", seq: 4, name: "Day 233 - Mid-Restoration Audit", pH: 7.85, Hardness: 235.0, TDS: 23400, Chloramines: 6.20, Sulfate: 325, Cond: 475, TOC: 16.2, THM: 65.0, Turbidity: 4.20, label: "not_potable", is_anom: 0 }
        ],
        activities: [
          { date: "2024-04-15", type: "Aeration", approach: "Bottom Aeration", agency: "PCB Team", desc: "Deployed 6 bottom diffusers to stimulate aerobic microbial respiration.", outcome: "BOD reduction 35%" },
          { date: "2024-09-10", type: "Chemical", approach: "Alum Precipitation", agency: "Contractor", desc: "Jar-test controlled liquid alum injection to precipitate reactive orthophosphate.", outcome: "Phosphate reduced below 0.05 mg/L" }
        ],
        alerts: []
      },
      {
        dist: "Ranga Reddy",
        src: "Reservoir",
        code: "REST-TS-RRD-007",
        name: "Ranga Reddy District Aggregated Station (Reservoir)",
        lat: 17.3090,
        lng: 78.3950,
        status: "Monitoring in progress",
        approach: "Hypolimnetic Oxygenation & Ultrasonic Cyanobacteria Suppression",
        techs: ["Sub-surface Pure Oxygen Injection", "Solar Ultrasonic Transducers", "Floating Bio-Filter Weirs"],
        startDate: "2024-02-15",
        targetDate: "2025-03-31",
        nextDate: "2025-01-18",
        agency: "Hyderabad Metropolitan Water Supply & Sewerage Board (HMWSSB)",
        progress: 76.0,
        restStatus: "Improving",
        notes: "Simulated Demonstration Data: Reservoir water clarity improvement and taste-and-odor compound mitigation.",
        baseline: { pH: 8.50, Hardness_mgL: 275.0, TDS_mgL: 25200, Chloramines_mgL: 8.40, Sulfate_mgL: 390, Conductivity_uScm: 510, Organic_Carbon_mgL: 18.9, Trihalomethanes_ugL: 79.0, Turbidity_NTU: 7.80 },
        current: { pH: 7.35, Hardness_mgL: 190.0, TDS_mgL: 17400, Chloramines_mgL: 4.60, Sulfate_mgL: 255, Conductivity_uScm: 405, Organic_Carbon_mgL: 12.0, Trihalomethanes_ugL: 51.0, Turbidity_NTU: 1.40 },
        milestones: [
          { date: "2024-02-15", seq: 1, name: "Day 1 - Baseline Reservoir Survey", pH: 8.50, Hardness: 275.0, TDS: 25200, Chloramines: 8.40, Sulfate: 390, Cond: 510, TOC: 18.9, THM: 79.0, Turbidity: 7.80, label: "not_potable", is_anom: 1 },
          { date: "2024-05-10", seq: 2, name: "Day 85 - Ultrasonic Transducers Live", pH: 8.10, Hardness: 245.0, TDS: 22600, Chloramines: 7.00, Sulfate: 345, Cond: 475, TOC: 16.4, THM: 69.0, Turbidity: 5.10, label: "not_potable", is_anom: 0 },
          { date: "2024-08-01", seq: 3, name: "Day 168 - Hypolimnetic Oxygenation", pH: 7.70, Hardness: 220.0, TDS: 20200, Chloramines: 5.90, Sulfate: 310, Cond: 440, TOC: 14.2, THM: 60.0, Turbidity: 3.20, label: "potable", is_anom: 0 },
          { date: "2024-10-15", seq: 4, name: "Day 243 - Post-Monsoon Verification", pH: 7.45, Hardness: 200.0, TDS: 18500, Chloramines: 5.00, Sulfate: 275, Cond: 418, TOC: 12.8, THM: 54.0, Turbidity: 1.90, label: "potable", is_anom: 0 },
          { date: "2024-11-28", seq: 5, name: "Day 287 - Routine Compliance Check", pH: 7.35, Hardness: 190.0, TDS: 17400, Chloramines: 4.60, Sulfate: 255, Cond: 405, TOC: 12.0, THM: 51.0, Turbidity: 1.40, label: "potable", is_anom: 0 }
        ],
        activities: [
          { date: "2024-02-25", type: "Algal Control", approach: "Ultrasonic Buoy Array", agency: "HMWSSB", desc: "Installed 4 solar ultrasonic buoys radiating frequencies disruptive to Microcystis gas vesicles.", outcome: "Cyanobacterial cell count down 80%" },
          { date: "2024-07-28", type: "Oxygenation", approach: "Hypolimnetic Speece Cone", agency: "Technical Consultant", desc: "Operated downflow bubble contact aerator to eliminate benthic anoxia.", outcome: "Hypolimnetic DO > 5.5 mg/L" }
        ],
        alerts: []
      },
      {
        dist: "Nalgonda",
        src: "Borewell",
        code: "REST-TS-NLG-008",
        name: "Nalgonda District Aggregated Station (Borewell)",
        lat: 17.0575,
        lng: 79.2684,
        status: "Treatment in progress",
        approach: "High-Recovery Reverse Osmosis & Activated Alumina De-fluoridation",
        techs: ["Spiral-Wound RO Modules", "Activated Alumina Adsorption Columns", "Automated Anti-scalant Dosing"],
        startDate: "2024-02-01",
        targetDate: "2025-08-31",
        nextDate: "2024-12-28",
        agency: "Rural Water Supply & Sanitation (RWSS) Dept",
        progress: 18.0,
        restStatus: "Deteriorating",
        notes: "Simulated Demonstration Data: Deep aquifer salinity and fluoride mobilization under severe mineral stress.",
        baseline: { pH: 7.80, Hardness_mgL: 260.0, TDS_mgL: 22000, Chloramines_mgL: 4.50, Sulfate_mgL: 320, Conductivity_uScm: 460, Organic_Carbon_mgL: 12.0, Trihalomethanes_ugL: 45.0, Turbidity_NTU: 2.80 },
        current: { pH: 8.35, Hardness_mgL: 345.0, TDS_mgL: 32500, Chloramines_mgL: 5.80, Sulfate_mgL: 475, Conductivity_uScm: 640, Organic_Carbon_mgL: 15.5, Trihalomethanes_ugL: 58.0, Turbidity_NTU: 7.80 },
        milestones: [
          { date: "2024-02-01", seq: 1, name: "Day 1 - Baseline Aquifer Assessment", pH: 7.80, Hardness: 260.0, TDS: 22000, Chloramines: 4.50, Sulfate: 320, Cond: 460, TOC: 12.0, THM: 45.0, Turbidity: 2.80, label: "not_potable", is_anom: 0 },
          { date: "2024-05-10", seq: 2, name: "Day 99 - RO Pilot Setup", pH: 7.90, Hardness: 275.0, TDS: 24500, Chloramines: 4.80, Sulfate: 350, Cond: 495, TOC: 12.8, THM: 48.0, Turbidity: 3.50, label: "not_potable", is_anom: 0 },
          { date: "2024-08-15", seq: 3, name: "Day 196 - Scaling Anomaly Identified", pH: 8.10, Hardness: 305.0, TDS: 28000, Chloramines: 5.20, Sulfate: 410, Cond: 560, TOC: 13.9, THM: 52.0, Turbidity: 5.20, label: "not_potable", is_anom: 1 },
          { date: "2024-10-30", seq: 4, name: "Day 272 - Membrane Fouling Surge", pH: 8.25, Hardness: 328.0, TDS: 30800, Chloramines: 5.50, Sulfate: 445, Cond: 610, TOC: 14.8, THM: 55.0, Turbidity: 6.70, label: "not_potable", is_anom: 1 },
          { date: "2024-12-02", seq: 5, name: "Day 305 - Urgent Retesting Audit", pH: 8.35, Hardness: 345.0, TDS: 32500, Chloramines: 5.80, Sulfate: 475, Cond: 640, TOC: 15.5, THM: 58.0, Turbidity: 7.80, label: "not_potable", is_anom: 1 }
        ],
        activities: [
          { date: "2024-05-15", type: "RO Pilot", approach: "Membrane Installation", agency: "RWSS Engineering", desc: "Installed 10 m3/hr brackish water RO system with anti-scalant phosphonate injection.", outcome: "Membrane fouling occurred after 60 days" },
          { date: "2024-11-05", type: "Diagnostic", approach: "Autopsy & Scaling Analysis", agency: "Specialized Lab", desc: "Conducted membrane autopsy; found severe calcium sulfate and silica scale.", outcome: "Anti-scalant under-dosing identified" }
        ],
        alerts: [
          {
            code: "REST-TS-NLG-008-2024-12-02",
            type: "PARAMETER_DETERIORATION",
            severity: "Critical",
            param: "TDS_mgL",
            prev: 22000,
            curr: 32500,
            target: "< 500 mg/L",
            msg: "Severe TDS deterioration from 22,000 to 32,500 mg/L indicating membrane fouling and groundwater saline breakthrough.",
            causes: "Aquifer over-extraction causing upconing of connate saline water; RO membrane scaling.",
            rec: "Engineering Action: Halt high-pressure pump to avoid permanent element compaction. Perform acid/alkaline CIP clean and evaluate blending ratio.",
            alt: ["Electrodialysis Reversal (EDR)", "Deep well sealing"],
            next: ["TDS_mgL", "Sulfate_mgL", "Conductivity_uScm"]
          }
        ]
      },
      {
        dist: "Nizamabad",
        src: "Lake",
        code: "REST-TS-NZB-009",
        name: "Nizamabad District Aggregated Station (Lake)",
        lat: 18.6725,
        lng: 78.0941,
        status: "Assessment pending",
        approach: "Nutrient Stripping, Biomanipulation & Aeration",
        techs: ["Coagulant Dosing for Phosphate", "Submerged Aerators", "Riparian Grass Strips"],
        startDate: "2024-05-01",
        targetDate: "2025-10-31",
        nextDate: "2024-12-30",
        agency: "Nizamabad Municipal Corporation",
        progress: 12.0,
        restStatus: "Deteriorating",
        notes: "Simulated Demonstration Data: Agricultural fertilizer influx triggering intensive hyper-eutrophication and pH surge.",
        baseline: { pH: 7.80, Hardness_mgL: 220.0, TDS_mgL: 19000, Chloramines_mgL: 5.20, Sulfate_mgL: 280, Conductivity_uScm: 430, Organic_Carbon_mgL: 13.5, Trihalomethanes_ugL: 52.0, Turbidity_NTU: 4.20 },
        current: { pH: 9.45, Hardness_mgL: 295.0, TDS_mgL: 25400, Chloramines_mgL: 7.10, Sulfate_mgL: 375, Conductivity_uScm: 535, Organic_Carbon_mgL: 24.8, Trihalomethanes_ugL: 78.0, Turbidity_NTU: 9.80 },
        milestones: [
          { date: "2024-05-01", seq: 1, name: "Day 1 - Baseline Pre-Monsoon Survey", pH: 7.80, Hardness: 220.0, TDS: 19000, Chloramines: 5.20, Sulfate: 280, Cond: 430, TOC: 13.5, THM: 52.0, Turbidity: 4.20, label: "not_potable", is_anom: 0 },
          { date: "2024-07-20", seq: 2, name: "Day 80 - Fertilizer Runoff Surge", pH: 8.50, Hardness: 245.0, TDS: 21200, Chloramines: 5.80, Sulfate: 310, Cond: 465, TOC: 17.0, THM: 61.0, Turbidity: 6.40, label: "not_potable", is_anom: 0 },
          { date: "2024-09-30", seq: 3, name: "Day 152 - Intensive Algal Bloom", pH: 9.10, Hardness: 275.0, TDS: 23600, Chloramines: 6.50, Sulfate: 345, Cond: 505, TOC: 21.5, THM: 71.0, Turbidity: 8.50, label: "not_potable", is_anom: 1 },
          { date: "2024-11-28", seq: 4, name: "Day 211 - Hyper-Eutrophication Peak", pH: 9.45, Hardness: 295.0, TDS: 25400, Chloramines: 7.10, Sulfate: 375, Cond: 535, TOC: 24.8, THM: 78.0, Turbidity: 9.80, label: "not_potable", is_anom: 1 }
        ],
        activities: [
          { date: "2024-08-01", type: "Monitoring", approach: "Algal Species Identification", agency: "State Fisheries Institute", desc: "Microscopic analysis identified dominant Microcystis aeruginosa bloom.", outcome: "Severe algal bloom confirmed" }
        ],
        alerts: [
          {
            code: "REST-TS-NZB-009-2024-11-28",
            type: "PARAMETER_DETERIORATION",
            severity: "High",
            param: "pH",
            prev: 7.8,
            curr: 9.45,
            target: "6.5 - 8.5",
            msg: "pH rose sharply to 9.45 due to vigorous daytime algal photosynthetic carbon dioxide extraction.",
            causes: "Excessive agricultural nitrate/phosphate agricultural runoff fueling severe bloom.",
            rec: "Engineering Action: Introduce biological barley straw or ultrasound for bloom suppression. Do not apply copper sulfate without regulatory permit.",
            alt: ["Temporary chemical flocculation with clay", "Hypolimnetic siphoning"],
            next: ["pH", "Turbidity_NTU", "Organic_Carbon_mgL"]
          }
        ]
      },
      {
        dist: "Mahabubnagar",
        src: "Borewell",
        code: "REST-TS-MBN-010",
        name: "Mahabubnagar District Aggregated Station (Borewell)",
        lat: 16.7488,
        lng: 78.0035,
        status: "Suspended",
        approach: "Electrodialysis Desalination & Aquifer Managed Recharge",
        techs: ["Pilot EDR Stacks", "Rainwater Percolation Bore Shafts"],
        startDate: "2024-03-01",
        targetDate: "2025-09-30",
        nextDate: null,
        agency: "Groundwater Board, Govt of Telangana",
        progress: 8.0,
        restStatus: "Deteriorating",
        notes: "Simulated Demonstration Data: Severe inland groundwater salinization requiring hydrogeological review.",
        baseline: { pH: 7.50, Hardness_mgL: 280.0, TDS_mgL: 24000, Chloramines_mgL: 5.00, Sulfate_mgL: 340, Conductivity_uScm: 480, Organic_Carbon_mgL: 11.0, Trihalomethanes_ugL: 40.0, Turbidity_NTU: 3.00 },
        current: { pH: 7.95, Hardness_mgL: 360.0, TDS_mgL: 33800, Chloramines_mgL: 5.90, Sulfate_mgL: 480, Conductivity_uScm: 660, Organic_Carbon_mgL: 13.8, Trihalomethanes_ugL: 51.0, Turbidity_NTU: 6.20 },
        milestones: [
          { date: "2024-03-01", seq: 1, name: "Day 1 - Baseline Borewell Test", pH: 7.50, Hardness: 280.0, TDS: 24000, Chloramines: 5.00, Sulfate: 340, Cond: 480, TOC: 11.0, THM: 40.0, Turbidity: 3.00, label: "not_potable", is_anom: 0 },
          { date: "2024-06-15", seq: 2, name: "Day 106 - Initial Extraction Audit", pH: 7.65, Hardness: 310.0, TDS: 27500, Chloramines: 5.30, Sulfate: 390, Cond: 540, TOC: 12.0, THM: 44.0, Turbidity: 4.10, label: "not_potable", is_anom: 0 },
          { date: "2024-09-20", seq: 3, name: "Day 203 - Recharge Shaft Failure", pH: 7.80, Hardness: 335.0, TDS: 30900, Chloramines: 5.60, Sulfate: 435, Cond: 605, TOC: 12.9, THM: 47.0, Turbidity: 5.40, label: "not_potable", is_anom: 1 },
          { date: "2024-11-10", seq: 4, name: "Day 254 - Saline Upconing Confirmation", pH: 7.95, Hardness: 360.0, TDS: 33800, Chloramines: 5.90, Sulfate: 480, Cond: 660, TOC: 13.8, THM: 51.0, Turbidity: 6.20, label: "not_potable", is_anom: 1 }
        ],
        activities: [
          { date: "2024-04-10", type: "Geophysics", approach: "Resistivity Survey", agency: "Groundwater Board", desc: "Conducted vertical electrical sounding; identified brackish connate zone at 140 m depth.", outcome: "Deeper aquifer is saline" }
        ],
        alerts: [
          {
            code: "REST-TS-MBN-010-2024-11-10",
            type: "PARAMETER_DETERIORATION",
            severity: "High",
            param: "Conductivity_uScm",
            prev: 480,
            curr: 660,
            target: "< 400 uS/cm",
            msg: "Conductivity and TDS worsened continuously due to deep mineral connate water intrusion.",
            causes: "Exceedance of sustainable safe yield drawing ancient mineralized groundwater.",
            rec: "Engineering Action: Project temporarily suspended. Cap lower aquifer section or ream well above 80 m.",
            alt: ["Managed Aquifer Recharge (MAR)", "Wellhead blending with surface water"],
            next: ["Conductivity_uScm", "TDS_mgL", "Hardness_mgL"]
          }
        ]
      },
      {
        dist: "Adilabad",
        src: "River_Krishna_Godavari",
        code: "REST-TS-ADB-011",
        name: "Adilabad District Aggregated Station (River)",
        lat: 19.6641,
        lng: 78.5320,
        status: "Treatment in progress",
        approach: "Check Dam Silt Trapping & Stream-Bank Gabion Stabilisation",
        techs: ["Rock Gabion Weirs", "Vegetated Filter Strips", "Settling Basins"],
        startDate: "2024-06-01",
        targetDate: "2025-07-31",
        nextDate: "2025-01-30",
        agency: "Irrigation & Soil Conservation Dept",
        progress: 46.0,
        notes: "Simulated Demonstration Data: Forest-fringe river tributary sediment control following monsoon erosion.",
        baseline: { pH: 8.20, Hardness_mgL: 240.0, TDS_mgL: 20500, Chloramines_mgL: 6.80, Sulfate_mgL: 310, Conductivity_uScm: 440, Organic_Carbon_mgL: 17.5, Trihalomethanes_ugL: 65.0, Turbidity_NTU: 8.90 },
        current: { pH: 7.60, Hardness_mgL: 195.0, TDS_mgL: 17200, Chloramines_mgL: 5.20, Sulfate_mgL: 260, Conductivity_uScm: 390, Organic_Carbon_mgL: 13.8, Trihalomethanes_ugL: 54.0, Turbidity_NTU: 4.80 },
        milestones: [
          { date: "2024-06-01", seq: 1, name: "Day 1 - Baseline River Survey", pH: 8.20, Hardness: 240.0, TDS: 20500, Chloramines: 6.80, Sulfate: 310, Cond: 440, TOC: 17.5, THM: 65.0, Turbidity: 8.90, label: "not_potable", is_anom: 1 },
          { date: "2024-08-25", seq: 2, name: "Day 85 - Gabion Weir Completion", pH: 7.90, Hardness: 215.0, TDS: 18800, Chloramines: 5.90, Sulfate: 285, Cond: 415, TOC: 15.4, THM: 59.0, Turbidity: 6.70, label: "not_potable", is_anom: 0 },
          { date: "2024-11-15", seq: 3, name: "Day 167 - Post-Monsoon Progress Audit", pH: 7.60, Hardness: 195.0, TDS: 17200, Chloramines: 5.20, Sulfate: 260, Cond: 390, TOC: 13.8, THM: 54.0, Turbidity: 4.80, label: "potable", is_anom: 0 }
        ],
        activities: [
          { date: "2024-07-10", type: "Civil/Bio", approach: "Gabion Weirs", agency: "Irrigation Dept", desc: "Constructed 4 stone gabion check structures across tributary channel.", outcome: "Tributary velocity dampened" }
        ],
        alerts: []
      },
      {
        dist: "Bhadradri Kothagudem",
        src: "Municipal_Tap",
        code: "REST-TS-BDK-012",
        name: "Bhadradri Kothagudem District Aggregated Station (Municipal Tap)",
        lat: 17.5515,
        lng: 80.6197,
        status: "Planned",
        approach: "Pipe Distribution Network Relining & Advanced Chloramination Controls",
        techs: ["Cured-in-Place Pipe (CIPP) Relining", "Automated Chlorine Residual Regulators"],
        startDate: "2024-11-01",
        targetDate: "2025-12-31",
        nextDate: "2025-01-10",
        agency: "Mission Bhagiratha Urban Wing",
        progress: 0.0,
        restStatus: "Planned",
        notes: "Simulated Demonstration Data: Planned project to renew distribution infrastructure and eliminate iron/manganese biofilm leaching.",
        baseline: { pH: 8.10, Hardness_mgL: 250.0, TDS_mgL: 21000, Chloramines_mgL: 8.50, Sulfate_mgL: 330, Conductivity_uScm: 450, Organic_Carbon_mgL: 16.0, Trihalomethanes_ugL: 78.0, Turbidity_NTU: 5.40 },
        current: { pH: 8.10, Hardness_mgL: 250.0, TDS_mgL: 21000, Chloramines_mgL: 8.50, Sulfate_mgL: 330, Conductivity_uScm: 450, Organic_Carbon_mgL: 16.0, Trihalomethanes_ugL: 78.0, Turbidity_NTU: 5.40 },
        milestones: [
          { date: "2024-11-01", seq: 1, name: "Day 1 - Baseline Network Audit", pH: 8.10, Hardness: 250.0, TDS: 21000, Chloramines: 8.50, Sulfate: 330, Cond: 450, TOC: 16.0, THM: 78.0, Turbidity: 5.40, label: "not_potable", is_anom: 0 }
        ],
        activities: [
          { date: "2024-11-10", type: "Inspection", approach: "CCTV Pipe Survey", agency: "Urban Water Wing", desc: "Inspected 5 km of cast-iron pipes; documented severe tuberculation.", outcome: "Tuberculation map completed" }
        ],
        alerts: []
      }
    ];

    function expandDailyMilestones(milestones, numDays = 14, projIndex = 0, startDateStr = "2025-11-19") {
      if (!milestones || milestones.length === 0) return [];
      const first = milestones[0];
      const last = milestones[milestones.length - 1];
      const baseDate = new Date(startDateStr + "T00:00:00Z");
      const daily = [];
      const keys = ["pH", "Hardness", "TDS", "Chloramines", "Sulfate", "Cond", "TOC", "THM", "Turbidity"];

      for (let d = 0; d < numDays; d++) {
        const dt = new Date(baseDate.getTime() + d * 86400000);
        const dateStr = dt.toISOString().slice(0, 10);
        const t = numDays > 1 ? d / (numDays - 1) : 1;
        const row = {
          date: dateStr,
          seq: d + 1,
          name: `Day ${d + 1} Daily Monitoring`,
          label: d === numDays - 1 ? last.label : first.label,
          is_anom: d === numDays - 1 ? last.is_anom : first.is_anom
        };
        keys.forEach((k, kIdx) => {
          const v0 = Number(first[k] || 0);
          const v1 = Number(last[k] || 0);
          const base = v0 + (v1 - v0) * t;
          // Realistic non-linear daily sensor fluctuation (zero on first/last day so endpoints match)
          const envelope = Math.sin(t * Math.PI);
          const wave = Math.sin((d + 1) * 1.15 + projIndex * 1.7 + kIdx * 0.9);
          const amp = Math.max(Math.abs(v1 - v0) * 0.18, Math.abs(base) * 0.04);
          let val = base + envelope * wave * amp;
          if (k === "pH") val = Math.min(14, Math.max(0, val));
          else val = Math.max(0.1, val);
          row[k] = Number(val.toFixed(2));
        });
        daily.push(row);
      }
      return daily;
    }

    let totalProjectsSeeded = 0;
    let totalMilestonesSeeded = 0;
    let totalActivitiesSeeded = 0;
    let totalAlertsSeeded = 0;

    for (const p of SEED_PROJECTS) {
      const distId = distIdMap[p.dist] || 1;
      const srcId = sourceIdMap[p.src] || 1;
      const wbId = getWbId(p.dist, p.src);
      const numDays =
        p.status === "Completed"
          ? 18 + (totalProjectsSeeded % 5)
          : p.status === "Planned"
            ? 1 + (totalProjectsSeeded % 2)
            : 6 + ((totalProjectsSeeded * 3) % 9);
      const dailyMilestones = expandDailyMilestones(p.milestones, numDays, totalProjectsSeeded, p.startDate);
      const computedRestStatus = computeRestorationStatus(
        p.baseline,
        dailyMilestones.map((m) => ({
          measurement_date: m.date,
          sequence_order: m.seq,
          pH: m.pH,
          Hardness_mgL: m.Hardness,
          TDS_mgL: m.TDS,
          Chloramines_mgL: m.Chloramines,
          Sulfate_mgL: m.Sulfate,
          Conductivity_uScm: m.Cond,
          Organic_Carbon_mgL: m.TOC,
          Trihalomethanes_ugL: m.THM,
          Turbidity_NTU: m.Turbidity
        }))
      );

      const [projRes] = await conn.query(`
        INSERT INTO restoration_projects
        (water_body_id, project_code, water_body_name, district_id, water_source_id, location_lat, location_lng, status, treatment_approach, treatment_technologies, start_date, target_completion_date, next_monitoring_date, verification_date, lead_agency, baseline_measurements, current_measurements, overall_progress_pct, restoration_status, is_synthetic_demo, notes)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      `, [
        wbId,
        p.code,
        p.name,
        distId,
        srcId,
        p.lat,
        p.lng,
        p.status,
        p.approach,
        JSON.stringify(p.techs),
        p.startDate,
        p.targetDate,
        p.nextDate || null,
        p.verificationDate || null,
        p.agency,
        JSON.stringify(p.baseline),
        JSON.stringify(p.current),
        p.progress,
        computedRestStatus,
        1,
        p.notes
      ]);
      const projectId = projRes.insertId;
      totalProjectsSeeded++;

      for (const m of dailyMilestones) {
        await conn.query(`
          INSERT INTO restoration_measurements
          (project_id, measurement_date, sequence_order, milestone_name, pH, Hardness_mgL, TDS_mgL, Chloramines_mgL, Sulfate_mgL, Conductivity_uScm, Organic_Carbon_mgL, Trihalomethanes_ugL, Turbidity_NTU, classification_label, is_anomaly, safety_status)
          VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        `, [
          projectId, m.date, m.seq, m.name, m.pH, m.Hardness, m.TDS, m.Chloramines, m.Sulfate, m.Cond, m.TOC, m.THM, m.Turbidity, m.label, m.is_anom, "MONITORING_RECORDED"
        ]);
        totalMilestonesSeeded++;
      }

      for (const a of p.activities) {
        await conn.query(`
          INSERT INTO restoration_activities
          (project_id, activity_date, activity_type, treatment_approach, responsible_agency, description, observed_outcome)
          VALUES (?, ?, ?, ?, ?, ?, ?)
        `, [
          projectId, a.date, a.type, a.approach, a.agency, a.desc, a.outcome
        ]);
        totalActivitiesSeeded++;
      }

      for (const al of p.alerts) {
        await conn.query(`
          INSERT INTO alerts
          (project_id, sample_code, alert_type, severity, parameter_name, previous_value, current_value, target_limit, message, possible_causes, recommendation, alternative_options, next_measurements)
          VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        `, [
          projectId,
          al.code,
          al.type,
          al.severity,
          al.param,
          al.prev,
          al.curr,
          al.target,
          al.msg,
          al.causes,
          al.rec,
          JSON.stringify(al.alt),
          JSON.stringify(al.next)
        ]);
        totalAlertsSeeded++;
      }
    }

    console.log(`Seeded ${totalProjectsSeeded} demonstration restoration projects.`);
    console.log(`Seeded ${totalMilestonesSeeded} time-series monitoring measurements.`);
    console.log(`Seeded ${totalActivitiesSeeded} treatment intervention activities.`);
    console.log(`Seeded ${totalAlertsSeeded} adaptive restoration alerts.`);

    console.log("9. Seeding demo users (field_analyst, district_engineer, authority)...");
    const demoUsers = [
      {
        username: "field_analyst",
        full_name: "Priya Sharma (Field Analyst)",
        email: "analyst@fluviointel.local",
        password: "AnalystPass123!",
        role: "field_analyst",
        district_id: null,
      },
      {
        username: "district_engineer",
        full_name: "Ravi Kumar (District Engineer)",
        email: "engineer@fluviointel.local",
        password: "EngineerPass123!",
        role: "district_engineer",
        district_id: distIdMap["Hyderabad"] || null,
      },
      {
        username: "authority_viewer",
        full_name: "Dr. Meena Rao (State Authority)",
        email: "authority@fluviointel.local",
        password: "AuthorityPass123!",
        role: "authority",
        district_id: null,
      },
    ];
    let demoEngineerId = null;
    for (const u of demoUsers) {
      const { salt, hash } = hashPassword(u.password);
      const [uRes] = await conn.query(
        `INSERT INTO users (username, full_name, email, password_hash, password_salt, role, district_id, is_active)
         VALUES (?, ?, ?, ?, ?, ?, ?, 1)`,
        [u.username, u.full_name, u.email, hash, salt, u.role, u.district_id]
      );
      if (u.role === "district_engineer") demoEngineerId = uRes.insertId;
    }
    if (demoEngineerId) {
      await conn.query("UPDATE restoration_projects SET created_by = ? WHERE created_by IS NULL", [demoEngineerId]);
      await conn.query("UPDATE restoration_measurements SET created_by = ? WHERE created_by IS NULL", [demoEngineerId]);
      await conn.query("UPDATE restoration_activities SET created_by = ? WHERE created_by IS NULL", [demoEngineerId]);
    }

    console.log("\n========================================================");
    console.log("DATABASE SEEDING COMPLETED SUCCESSFULLY FROM SCRATCH!");
    console.log("Demo Users:");
    for (const u of demoUsers) {
      console.log(`  - [${u.role}] ${u.email} / ${u.password}`);
    }
    console.log("========================================================");
  } catch (err) {
    console.error("Database seed failed with error:", err);
    process.exitCode = 1;
  } finally {
    await conn.end();
  }
}

seed();
