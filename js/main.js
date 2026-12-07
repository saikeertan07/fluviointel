/**
 * FLUVIOINTEL — ENVIRONMENTAL WATER INTELLIGENCE & RESTORATION PLATFORM
 * Front-end Application Controller
 * Handles Navigation, Leaflet Maps, Chart.js Visualizations, Sample Screening, 
 * Water Body Profiles, Treatment Engine, Parameter-Wise Restoration Tracking, and Adaptive Alerts.
 */

// Route API requests to localhost:3000 if running from a different local port (e.g., Live Server)
// and attach Authorization: Bearer <token> from sessionStorage + handle 401/403 globally.
const CLIENT_API_BASE = (
  new URLSearchParams(window.location.search).get("api") ||
  ((window.location.hostname === "localhost" || window.location.hostname === "127.0.0.1") && window.location.port !== "3000" ? "http://localhost:3000" : "")
).replace(/\/$/, "");

const _origFetch = window.fetch.bind(window);

// Stakeholder Roles (Viewer, Field Analyst, District Engineer, State Head)
let currentUserRole = localStorage.getItem("fluvio_user_role") || "Viewer";
let assignedDistrictId = localStorage.getItem("fluvio_assigned_district") || "";
let assignedProjectId = localStorage.getItem("fluvio_assigned_project") || "";

function changeUserRole(role) {
  currentUserRole = role;
  localStorage.setItem("fluvio_user_role", role);
  applyStakeholderRoleUI();
  window.location.reload();
}

function changeAssignedDistrict(distId) {
  assignedDistrictId = String(distId);
  localStorage.setItem("fluvio_assigned_district", assignedDistrictId);
  applyStakeholderRoleUI();
  window.location.reload();
}

function selectProfileRole(role) {
  changeUserRole(role);
  document.getElementById("navProfileMenu")?.classList.remove("open");
}

function changeAssignedProject(projId) {
  assignedProjectId = String(projId);
  localStorage.setItem("fluvio_assigned_project", assignedProjectId);
  applyStakeholderRoleUI();
  window.location.reload();
}

function applyStakeholderRoleUI() {
  document.body.setAttribute("data-role", currentUserRole);
  const avatarMeta = {
    "Viewer": { icon: "VW", color: "#64748b", label: "Viewer" },
    "Field Analyst": { icon: "FA", color: "#10b981", label: "Field Analyst" },
    "District Engineer": { icon: "DE", color: "#2563eb", label: "District Engineer" },
    "State Head": { icon: "SH", color: "#f59e0b", label: "State Head" }
  };
  const meta = avatarMeta[currentUserRole] || avatarMeta["Viewer"];
  const pName = document.getElementById("profileUserName");
  const pRole = document.getElementById("profileUserRole");
  if (pName) pName.textContent = meta.label;
  if (pRole) pRole.textContent = meta.label;
  const navAvatar = document.getElementById("navAvatar");
  if (navAvatar) {
    navAvatar.textContent = meta.icon;
    navAvatar.style.background = meta.color;
  }
  document.querySelectorAll(".profile-menu-item").forEach((item) => {
    const active = item.getAttribute("data-role") === currentUserRole;
    item.style.background = active ? "rgba(56, 189, 248, 0.16)" : "transparent";
  });
  const distSel = document.getElementById("assignedDistrictSelect");
  if (distSel) {
    distSel.style.display = (currentUserRole === "District Engineer") ? "inline-block" : "none";
  }
  const projSel = document.getElementById("assignedProjectSelect");
  if (projSel) {
    projSel.style.display = (currentUserRole === "Field Analyst") ? "inline-block" : "none";
  }

  let banner = document.getElementById("roleContextBanner");
  if (!banner) {
    const mainEl = document.querySelector("main") || document.body;
    banner = document.createElement("div");
    banner.id = "roleContextBanner";
    banner.style.cssText = "padding:8px 14px;margin:0 0 14px;border-radius:10px;font-size:12.5px;font-weight:500;display:flex;justify-content:space-between;align-items:center;border:1px solid rgba(148,163,184,0.18);border-left:4px solid #64748b;background:rgba(15,23,42,0.68);backdrop-filter:blur(10px);color:#cbd5e1;";
    mainEl.insertBefore(banner, mainEl.firstChild);
  }

  const distName = distSel && distSel.options[distSel.selectedIndex]
    ? distSel.options[distSel.selectedIndex].text
    : "Assigned District";

  if (currentUserRole === "Viewer") {
    banner.style.borderLeftColor = "#64748b";
    banner.innerHTML = "<span><strong style='color:#f8fafc'>Viewer Mode</strong> — Read-only access across all districts</span><span style='color:#94a3b8'>Scope: All Districts</span>";
  } else if (currentUserRole === "Field Analyst") {
    const projName = projSel && projSel.options[projSel.selectedIndex]
      ? projSel.options[projSel.selectedIndex].text
      : "Assigned Project";
    banner.style.borderLeftColor = "#10b981";
    banner.innerHTML = "<span><strong style='color:#6ee7b7'>Field Analyst</strong> — Screening for <strong style='color:#f8fafc'>" + esc(projName) + "</strong></span><span style='color:#6ee7b7'>" + esc(projName) + "</span>";
  } else if (currentUserRole === "District Engineer") {
    banner.style.borderLeftColor = "#3b82f6";
    banner.innerHTML = "<span><strong style='color:#93c5fd'>District Engineer</strong> — Managing <strong style='color:#f8fafc'>" + esc(distName) + "</strong></span><span style='color:#93c5fd'>District: " + esc(distName) + "</span>";
  } else {
    banner.style.borderLeftColor = "#f59e0b";
    banner.innerHTML = "<span><strong style='color:#fcd34d'>State Head</strong> — Executive access across <strong style='color:#f8fafc'>all districts</strong></span><span style='color:#fcd34d'>State-Wide</span>";
  }
}

window.addEventListener("DOMContentLoaded", async () => {
  applyStakeholderRoleUI();
  document.querySelectorAll(".profile-menu-item").forEach((item) => {
    item.addEventListener("click", (e) => {
      e.preventDefault();
      e.stopPropagation();
      const role = item.getAttribute("data-role");
      if (role) selectProfileRole(role);
    });
  });
  const distSel = document.getElementById("assignedDistrictSelect");
  if (distSel) {
    distSel.addEventListener("change", () => changeAssignedDistrict(distSel.value));
  }
  const projSel = document.getElementById("assignedProjectSelect");
  if (projSel) {
    projSel.addEventListener("change", () => changeAssignedProject(projSel.value));
  }
  try {
    const rDist = await _origFetch(CLIENT_API_BASE + "/api/districts");
    const dDist = await rDist.json();
    const listDist = dDist.districts || dDist.data || [];
    if (distSel && listDist.length > 0) {
      if (!assignedDistrictId) assignedDistrictId = String(listDist[0].id);
      distSel.innerHTML = listDist.map((x) => '<option value="' + esc(x.id) + '">' + esc(x.name) + "</option>").join("");
      distSel.value = assignedDistrictId;
    }
  } catch (_e) { /* ignore */ }
  try {
    const rProj = await _origFetch(CLIENT_API_BASE + "/api/restoration/projects");
    const dProj = await rProj.json();
    const listProj = dProj.projects || dProj.data || [];
    if (projSel && listProj.length > 0) {
      if (!assignedProjectId) assignedProjectId = String(listProj[0].id);
      projSel.innerHTML = listProj.map((p) => '<option value="' + esc(p.id) + '">' + esc(p.water_body_name || p.project_code) + "</option>").join("");
      projSel.value = assignedProjectId;
    }
  } catch (_e) { /* ignore */ }
  applyStakeholderRoleUI();
  setTimeout(applyStakeholderRoleUI, 400);
});
window.fetch = async function(url, options = {}) {
  let targetUrl = url;
  if (typeof targetUrl === 'string' && targetUrl.startsWith('/api/') && CLIENT_API_BASE) {
    targetUrl = `${CLIENT_API_BASE}${targetUrl}`;
  }
  const isApi = typeof url === 'string' && (url.startsWith('/api/') || url.includes('/api/'));
  const nextOpts = { ...options };
  if (isApi) {
    const token = sessionStorage.getItem('fluvio_token');
    const headers = new Headers(options.headers || {});
    headers.set('X-User-Role', currentUserRole);
    const isScoped = (currentUserRole === 'Field Analyst' || currentUserRole === 'District Engineer') && assignedDistrictId;
    const method = (options.method || 'GET').toUpperCase();
    if (isScoped && method === 'GET' && typeof targetUrl === 'string' && !targetUrl.includes('district_id=') && !targetUrl.includes('/api/districts') && !targetUrl.includes('/api/health') && !targetUrl.includes('/api/model-info')) {
      targetUrl += (targetUrl.includes('?') ? '&' : '?') + 'district_id=' + encodeURIComponent(assignedDistrictId);
    }
    if (token && !headers.has('Authorization')) {
      headers.set('Authorization', `Bearer ${token}`);
    }
    nextOpts.headers = headers;
  }
  const res = await _origFetch(targetUrl, nextOpts);
  if (isApi && !String(url).includes('/api/auth/')) {
    if (res.status === 401) {
      sessionStorage.removeItem('fluvio_token');
      if (typeof AppState !== 'undefined') AppState.currentUser = null;
      if (typeof updateAuthUI === 'function') updateAuthUI();
      if (typeof openAuthModal === 'function') openAuthModal('login', 'Sign in to submit or modify data.');
    } else if (res.status === 403) {
      if (typeof showToast === 'function') {
        showToast('Permission denied: your role cannot perform this action.', 'error');
      }
    }
  }
  return res;
};

// State Object
const AppState = {
  activeTab: 'tab-dashboard',
  systemStatus: 'connecting',
  currentUser: { id: 1, role: 'district_engineer', full_name: 'System Operator' },
  districts: [],
  sources: [],
  datasetOverview: null,
  modelInfo: null,
  charts: {},
  leafletMap: null,
  satMap: null,
  pinMode: true,
  customPinMarker: null,
  districtMarkers: [],
  waterBodies: [],
  activeWaterBodyId: null,
  restorationProjects: [],
  activeProjectId: 1,
  cachedTreatments: []
};

function initThemeToggle() {
  const btn = document.getElementById('btnThemeToggle');
  if (!btn) return;
  const saved = localStorage.getItem('fluvioTheme') || 'light';
  const apply = (mode) => {
    const isDark = mode === 'dark';
    document.body.classList.toggle('dark-mode', isDark);
    btn.innerHTML = isDark
      ? '<svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="5"></circle><line x1="12" y1="1" x2="12" y2="3"></line><line x1="12" y1="21" x2="12" y2="23"></line><line x1="4.22" y1="4.22" x2="5.64" y2="5.64"></line><line x1="18.36" y1="18.36" x2="19.78" y2="19.78"></line><line x1="1" y1="12" x2="3" y2="12"></line><line x1="21" y1="12" x2="23" y2="12"></line><line x1="4.22" y1="19.78" x2="5.64" y2="18.36"></line><line x1="18.36" y1="5.64" x2="19.78" y2="4.22"></line></svg>'
      : '<svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><path d="M21 12.79A9 9 0 1 1 11.21 3 7 7 0 0 0 21 12.79z"></path></svg>';
    btn.title = isDark ? 'Switch to Light Mode' : 'Switch to Dark Mode';
    localStorage.setItem('fluvioTheme', mode);
  };
  apply(saved);
  btn.addEventListener('click', () => {
    apply(document.body.classList.contains('dark-mode') ? 'light' : 'dark');
  });
}

function showToast(message, type = 'info') {
  const container = document.getElementById('toastContainer');
  if (!container) return;
  const el = document.createElement('div');
  const bg = type === 'error' ? '#fef2f2' : type === 'success' ? '#ecfdf5' : '#f8fafc';
  const border = type === 'error' ? '#fecaca' : type === 'success' ? '#a7f3d0' : '#cbd5e1';
  const color = type === 'error' ? '#991b1b' : type === 'success' ? '#065f46' : '#0f172a';
  el.style.cssText = `background:${bg}; border:1px solid ${border}; color:${color}; padding:10px 14px; border-radius:8px; font-size:13px; box-shadow:0 4px 12px rgba(0,0,0,0.12);`;
  el.textContent = message;
  container.appendChild(el);
  setTimeout(() => el.remove(), 4200);
}

// Chemical Reference Limits (BIS IS 10500:2012)
const BIS_STANDARDS = {
  pH: { acceptable: [6.5, 8.5], permissible: [6.5, 8.5], unit: "" },
  Hardness_mgL: { acceptable: [0, 200], permissible: [0, 600], unit: "mg/L" },
  TDS_mgL: { acceptable: [0, 500], permissible: [0, 2000], unit: "mg/L" },
  Chloramines_mgL: { acceptable: [0, 4.0], permissible: [0, 4.0], unit: "mg/L" },
  Sulfate_mgL: { acceptable: [0, 200], permissible: [0, 400], unit: "mg/L" },
  Conductivity_uScm: { acceptable: [0, 750], permissible: [0, 1500], unit: "µS/cm" },
  Organic_Carbon_mgL: { acceptable: [0, 10.0], permissible: [0, 20.0], unit: "mg/L" },
  Trihalomethanes_ugL: { acceptable: [0, 60], permissible: [0, 80], unit: "µg/L" },
  Turbidity_NTU: { acceptable: [0, 1.0], permissible: [0, 5.0], unit: "NTU" }
};

// Tab Title Mappings
const TAB_TITLES = {
  'tab-dashboard': { title: "Water Intelligence Overview", desc: "State-level water quality classification, abnormal screening, and restoration monitoring." },
  'tab-leaderboard': { title: "Water Body Restoration Leaderboard", desc: "Comparative rankings of top improved, deteriorating, active, and urgent water monitoring stations." },
  'tab-cleaning': { title: "Cleaning In Progress Dashboard", desc: "Live operational pipeline of active remediation initiatives, treatment schedules, and compliance targets." },
  'tab-daily-progress': { title: "Day-by-Day Water Quality Improvement Tracking", desc: "Multi-milestone trajectory analysis showing parameter evolution from Day 1 to latest audit." },
  'tab-water-body': { title: "Water Body Comprehensive Investigation Profile", desc: "Detailed inspection of specific registered water bodies, recorded samples, baseline stats, and restoration status." },
  'tab-district': { title: "Telangana Geographic District Explorer", desc: "Spatial analysis of water sources, historical quality, and local sampling across 33 districts." },
  'tab-sample-analysis': { title: "Water Sample Screening & Lab Assessment", desc: "Individual sample chemical input, SHAP explainability, and bulk CSV batch processing." },
  'tab-treatment-engine': { title: "Intelligent Water Treatment Procedure Engine", desc: "Structured, evidence-based engineering procedures, scientific rationales, alternatives, and verification metrics." },
  'tab-ml-lab': { title: "Machine Learning Intelligence Laboratory", desc: "Supervised classification evaluation, test confusion matrix, and candidate model metrics." },
  'tab-pca': { title: "Principal Component Analysis (PCA)", desc: "Dimensionality reduction, explained variance ratio, and multivariate Hotelling T² outlier boundary." },
  'tab-clustering': { title: "Unsupervised Cluster Analysis (K-Means)", desc: "Chemical similarity groupings, centroid profiles, and cluster partition distributions." },
  'tab-anomaly': { title: "Unsupervised Anomaly Detection & False Alarm Audit", desc: "Dual Isolation Forest + LOF scoring, distinguishing statistical rarity from regulatory violations." },
  'tab-chemical-params': { title: "Chemical Parameter Analysis & Regulatory Standards", desc: "TreeExplainer SHAP importance vs Bureau of Indian Standards (BIS IS 10500:2012) compliance." },
  'tab-restoration': { title: "Smart Water Restoration Intelligence", desc: "Parameter-wise restoration tracking across all 9 chemicals, before-vs-after trends, and effectiveness evaluations." },
  'tab-history': { title: "Historical Water Quality Intelligence", desc: "Multi-year parameter trends, seasonal variations, and source-level deterioration analysis." },
  'tab-alerts': { title: "Adaptive Restoration Deterioration Alerts", desc: "Real-time alerts triggered when parameters move away from targets, with alternative treatment options." },
  'tab-reports': { title: "Consolidated Environmental Analytical Report", desc: "Formal executive assessment and audit summaries for environmental engineers." }
};

document.addEventListener('DOMContentLoaded', async () => {
  initThemeToggle();
  setupNavigation();
  await initAuth();
  setupCrudModals();
  setupSampleAnalysisEvents();
  setupRestorationEvents();
  setupWaterBodyEvents();
  setupLeaderboardEvents();
  setupCleaningEvents();
  setupDailyProgressEvents();
  setupActivityLogEvents();
  await checkHealth();
  setInterval(checkHealth, 60000);
  await loadMetadataAndData();
  await loadWaterBodies();
  await loadTreatmentEngine();
  initDashboardCharts();
  initMLCharts();
  applyRolePermissions();
});

/* ==========================================================================
   AUTHENTICATION, ROLE-BASED UI & CRUD MODALS
   ========================================================================== */
function isEngineer() {
  return AppState.currentUser?.role === 'district_engineer';
}

function canSubmitFieldData() {
  const r = AppState.currentUser?.role;
  return r === 'field_analyst' || r === 'district_engineer';
}

function openAuthModal(mode = 'login', promptMsg = '') {
  const modal = document.getElementById('modalAuth');
  if (!modal) return;
  openModal('modalAuth');
  const errEl = document.getElementById('authErrorMsg');
  if (errEl) {
    if (promptMsg) {
      errEl.style.display = 'block';
      errEl.textContent = promptMsg;
    } else {
      errEl.style.display = 'none';
      errEl.textContent = '';
    }
  }
  const isReg = mode === 'register';
  document.getElementById('formAuthLogin').style.display = isReg ? 'none' : 'block';
  document.getElementById('formAuthRegister').style.display = isReg ? 'block' : 'none';
  document.getElementById('authModalTitle').textContent = isReg ? 'Register Account' : 'Sign In to FluvioIntel';
  document.getElementById('tabBtnSignIn').className = `btn btn-sm ${isReg ? 'btn-secondary' : 'btn-primary'}`;
  document.getElementById('tabBtnRegister').className = `btn btn-sm ${isReg ? 'btn-primary' : 'btn-secondary'}`;

  // Populate district select in register form if districts already loaded
  const distSel = document.getElementById('authRegDistrict');
  if (distSel && AppState.districts?.length && distSel.options.length <= 1) {
    AppState.districts.forEach(d => {
      const opt = document.createElement('option');
      opt.value = d.id;
      opt.textContent = d.name;
      distSel.appendChild(opt);
    });
  }

  const firstInput = isReg ? document.getElementById('authRegName') : document.getElementById('authLoginEmail');
  setTimeout(() => firstInput?.focus(), 20);
}

function closeAuthModal() {
  closeModal('modalAuth');
}

function updateAuthUI() {
  const user = AppState.currentUser;
  const avatar = document.getElementById('navAvatar');
  const nameEl = document.getElementById('profileUserName');
  const roleEl = document.getElementById('profileUserRole');
  const lblAuth = document.getElementById('lblProfileAuth');
  const btnSignOut = document.getElementById('btnProfileSignOut');
  const btnRegProj = document.getElementById('btnProfileRegisterProject');

  if (user) {
    const initials = (user.full_name || 'U').split(' ').map(s => s[0]).join('').slice(0, 2).toUpperCase();
    if (avatar) avatar.textContent = initials || 'FI';
    if (nameEl) nameEl.textContent = user.full_name || user.email;
    const roleLabel = user.role === 'district_engineer' ? 'District Engineer' : user.role === 'field_analyst' ? 'Field Analyst' : 'Authority (Read-Only)';
    if (roleEl) roleEl.textContent = `${roleLabel}${user.district_name ? ` • ${user.district_name}` : ''}`;
    if (lblAuth) lblAuth.textContent = 'Switch Account';
    if (btnSignOut) btnSignOut.style.display = 'flex';
    if (btnRegProj) btnRegProj.style.display = isEngineer() ? 'flex' : 'none';
  } else {
    if (avatar) avatar.textContent = 'FI';
    if (nameEl) nameEl.textContent = 'Guest (Read-Only)';
    if (roleEl) roleEl.textContent = 'Sign in to submit or edit data';
    if (lblAuth) lblAuth.textContent = 'Sign In / Register';
    if (btnSignOut) btnSignOut.style.display = 'none';
    if (btnRegProj) btnRegProj.style.display = 'none';
  }
  applyRolePermissions();
  if (typeof applyStakeholderRoleUI === "function") applyStakeholderRoleUI();
}

function applyRolePermissions() {
  const role = AppState.currentUser?.role || null;
  const setWriteBtn = (el, allowed, reason) => {
    if (!el) return;
    if (!allowed) {
      el.disabled = true;
      el.title = reason;
      el.style.opacity = '0.6';
    } else {
      el.disabled = false;
      el.title = '';
      el.style.opacity = '1';
    }
  };

  const fieldReason = !role ? 'Sign in to submit data' : role === 'authority' ? 'Read-only Authority role cannot submit data' : '';
  const engReason = !role ? 'Sign in as District Engineer to manage projects' : 'Requires District Engineer role';

  setWriteBtn(document.getElementById('btnSubmitSample'), canSubmitFieldData(), fieldReason);
  setWriteBtn(document.getElementById('btnAddRestoMeasurement'), canSubmitFieldData(), fieldReason);
  setWriteBtn(document.getElementById('btnOpenLogActivityModal'), canSubmitFieldData(), fieldReason);
  setWriteBtn(document.getElementById('btnRegisterRestoration'), isEngineer(), engReason);
}

async function initAuth() {
  const token = sessionStorage.getItem('fluvio_token');
  if (token) {
    try {
      const res = await fetch('/api/auth/session');
      if (res.ok) {
        const data = await res.json();
        AppState.currentUser = data.user || null;
      } else {
        sessionStorage.removeItem('fluvio_token');
        AppState.currentUser = null;
      }
    } catch {
      AppState.currentUser = null;
    }
  }

  document.getElementById('btnProfileAuth')?.addEventListener('click', () => {
    document.getElementById('navProfileMenu')?.classList.remove('open');
    openAuthModal('login');
  });
  document.getElementById('btnCloseAuthModal')?.addEventListener('click', closeAuthModal);
  document.getElementById('btnCancelAuthLogin')?.addEventListener('click', closeAuthModal);
  document.getElementById('btnCancelAuthReg')?.addEventListener('click', closeAuthModal);
  document.getElementById('tabBtnSignIn')?.addEventListener('click', () => openAuthModal('login'));
  document.getElementById('tabBtnRegister')?.addEventListener('click', () => openAuthModal('register'));

  // Escape closes & focus trap inside modalAuth
  const modalAuth = document.getElementById('modalAuth');
  if (modalAuth) {
    modalAuth.addEventListener('keydown', (e) => {
      if (e.key === 'Escape') {
        closeAuthModal();
        return;
      }
      if (e.key === 'Tab') {
        const focusables = Array.from(modalAuth.querySelectorAll('button, input, select, textarea')).filter(el => el.offsetParent !== null && !el.disabled);
        if (!focusables.length) return;
        const first = focusables[0];
        const last = focusables[focusables.length - 1];
        if (e.shiftKey && document.activeElement === first) {
          e.preventDefault();
          last.focus();
        } else if (!e.shiftKey && document.activeElement === last) {
          e.preventDefault();
          first.focus();
        }
      }
    });
  }

  document.getElementById('btnProfileSignOut')?.addEventListener('click', async () => {
    try { await fetch('/api/auth/logout', { method: 'POST' }); } catch {}
    sessionStorage.removeItem('fluvio_token');
    AppState.currentUser = null;
    updateAuthUI();
    showToast('Signed out.', 'info');
    loadRestorationProjects();
    loadAlerts();
  });

  document.getElementById('formAuthLogin')?.addEventListener('submit', async (e) => {
    e.preventDefault();
    const errEl = document.getElementById('authErrorMsg');
    const email = document.getElementById('authLoginEmail')?.value?.trim();
    const password = document.getElementById('authLoginPassword')?.value;
    if (!email || !password) {
      errEl.style.display = 'block';
      errEl.textContent = 'Email and password are required.';
      return;
    }
    try {
      const res = await fetch('/api/auth/login', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email, password })
      });
      const data = await res.json();
      if (!res.ok || !data.success) {
        errEl.style.display = 'block';
        errEl.textContent = data.error?.message || data.error || 'Login failed.';
        return;
      }
      sessionStorage.setItem('fluvio_token', data.token);
      AppState.currentUser = data.user;
      closeAuthModal();
      updateAuthUI();
      showToast(`Signed in as ${data.user.full_name} (${data.user.role})`, 'success');
      loadRestorationProjects();
      loadAlerts();
    } catch (err) {
      errEl.style.display = 'block';
      errEl.textContent = err.message;
    }
  });

  document.getElementById('formAuthRegister')?.addEventListener('submit', async (e) => {
    e.preventDefault();
    const errEl = document.getElementById('authErrorMsg');
    const full_name = document.getElementById('authRegName')?.value?.trim();
    const email = document.getElementById('authRegEmail')?.value?.trim();
    const password = document.getElementById('authRegPassword')?.value;
    const role = document.getElementById('authRegRole')?.value;
    const district_id = document.getElementById('authRegDistrict')?.value || null;
    if (!full_name || !email || !password || password.length < 8) {
      errEl.style.display = 'block';
      errEl.textContent = 'Full name, valid email, and password (>= 8 chars) are required.';
      return;
    }
    try {
      const res = await fetch('/api/auth/register', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ full_name, email, password, role, district_id })
      });
      const data = await res.json();
      if (!res.ok || !data.success) {
        errEl.style.display = 'block';
        errEl.textContent = data.error?.message || data.error || 'Registration failed.';
        return;
      }
      sessionStorage.setItem('fluvio_token', data.token);
      AppState.currentUser = data.user;
      closeAuthModal();
      updateAuthUI();
      showToast(`Account created: ${data.user.full_name} (${data.user.role})`, 'success');
      loadRestorationProjects();
      loadAlerts();
    } catch (err) {
      errEl.style.display = 'block';
      errEl.textContent = err.message;
    }
  });

  updateAuthUI();
}

let _confirmDeleteHandler = null;
function openConfirmDelete(title, message, onConfirm) {
  const modal = document.getElementById('modalConfirmDelete');
  if (!modal) return;
  document.getElementById('confirmDeleteTitle').textContent = title;
  document.getElementById('confirmDeleteMessage').textContent = message;
  _confirmDeleteHandler = onConfirm;
  openModal('modalConfirmDelete');
}

function setupCrudModals() {
  document.getElementById('btnConfirmDeleteExecute')?.addEventListener('click', async () => {
    closeModal('modalConfirmDelete');
    if (typeof _confirmDeleteHandler === 'function') {
      await _confirmDeleteHandler();
      _confirmDeleteHandler = null;
    }
  });

  document.getElementById('formEditProject')?.addEventListener('submit', async (e) => {
    e.preventDefault();
    const id = document.getElementById('editProjectId').value;
    const payload = {
      water_body_name: document.getElementById('editProjName').value.trim(),
      treatment_approach: document.getElementById('editProjTreatment').value.trim(),
      lead_agency: document.getElementById('editProjAgency').value.trim() || null,
      target_completion_date: document.getElementById('editProjTargetDate').value || null,
      notes: document.getElementById('editProjNotes').value.trim() || null,
    };
    const res = await fetch(`/api/restoration/projects/${id}`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload)
    });
    const data = await res.json();
    if (!res.ok || !data.success) {
      showToast(data.error?.message || data.error || 'Failed to update project.', 'error');
      return;
    }
    closeModal('modalEditProject');
    showToast('Project updated.', 'success');
    await loadRestorationProjects();
    loadLeaderboard();
    loadCleaningDashboard();
  });

  document.getElementById('formEditMeasurement')?.addEventListener('submit', async (e) => {
    e.preventDefault();
    const projectId = document.getElementById('editMeasProjectId').value;
    const measId = document.getElementById('editMeasId').value;
    const numOrNull = (id) => {
      const v = document.getElementById(id)?.value;
      return v !== undefined && v !== '' ? Number(v) : null;
    };
    const payload = {
      measurement_date: document.getElementById('editMDate').value,
      milestone_name: document.getElementById('editMMilestone').value.trim(),
      analyst_notes: document.getElementById('editMNotes').value.trim() || null,
      measurements: {
        pH: numOrNull('editM_pH'),
        Turbidity_NTU: numOrNull('editM_Turbidity'),
        Hardness_mgL: numOrNull('editM_Hardness'),
        TDS_mgL: numOrNull('editM_TDS'),
        Chloramines_mgL: numOrNull('editM_Chloramines'),
        Sulfate_mgL: numOrNull('editM_Sulfate'),
      }
    };
    const res = await fetch(`/api/restoration/projects/${projectId}/measurements/${measId}`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload)
    });
    const data = await res.json();
    if (!res.ok || !data.success) {
      showToast(data.error?.message || data.error || 'Failed to update measurement.', 'error');
      return;
    }
    closeModal('modalEditMeasurement');
    showToast(`Measurement updated (${data.restoration_status}).`, 'success');
    await loadDailyProgressForProject(projectId);
    await loadRestorationProjects();
    loadAlerts();
    loadLeaderboard();
    loadCleaningDashboard();
  });
}

/* ==========================================================================
   NAVIGATION CONTROLLER
   ========================================================================== */
function setupNavigation() {
  const links = document.querySelectorAll('.nav-link');
  const navbarMenu = document.getElementById('navbarMenu');
  const mobileToggle = document.getElementById('navMobileToggle');

  links.forEach(link => {
    link.addEventListener('click', (e) => {
      e.preventDefault();
      const tabId = link.getAttribute('data-tab');
      if (tabId) {
        switchTab(tabId);
        // Close mobile drawer if open
        if (navbarMenu?.classList.contains('mobile-open')) {
          navbarMenu.classList.remove('mobile-open');
        }
        // Close open dropdowns
        document.querySelectorAll('.nav-dropdown.open').forEach(d => d.classList.remove('open'));
      }
    });
  });

  // Mobile Menu Toggle
  if (mobileToggle && navbarMenu) {
    mobileToggle.addEventListener('click', (e) => {
      e.stopPropagation();
      navbarMenu.classList.toggle('mobile-open');
    });
  }

  // Dropdown Touch/Click Handlers for mobile & desktop click toggle
  document.querySelectorAll('.nav-dropdown-btn').forEach(btn => {
    btn.addEventListener('click', (e) => {
      e.stopPropagation();
      const parentDropdown = btn.closest('.nav-dropdown');
      const wasOpen = parentDropdown.classList.contains('open');
      document.querySelectorAll('.nav-dropdown.open').forEach(d => d.classList.remove('open'));
      if (!wasOpen) {
        parentDropdown.classList.add('open');
        updateDropdownMenuPosition(parentDropdown);
      }
    });
  });

  // Dynamic positioning for fixed dropdown menus
  function updateDropdownMenuPosition(dropdown) {
    const btn = dropdown.querySelector('.nav-dropdown-btn');
    const menu = dropdown.querySelector('.nav-dropdown-menu');
    if (!btn || !menu) return;
    const rect = btn.getBoundingClientRect();
    const menuWidth = 290;
    let left = rect.left;
    if (left + menuWidth > window.innerWidth - 16) {
      left = Math.max(8, window.innerWidth - menuWidth - 16);
    }
    menu.style.top = (rect.bottom + 4) + 'px';
    menu.style.left = left + 'px';
  }

  const navbarMenuEl = document.getElementById('navbarMenu');
  if (navbarMenuEl) {
    // Close dropdowns immediately when scrolling sideways
    navbarMenuEl.addEventListener('scroll', () => {
      document.querySelectorAll('.nav-dropdown.open').forEach(d => d.classList.remove('open'));
    }, { passive: true });

    // Enable horizontal scrolling with mouse wheel over navbarMenu
    navbarMenuEl.addEventListener('wheel', (e) => {
      if (e.deltaY !== 0 && !e.shiftKey) {
        document.querySelectorAll('.nav-dropdown.open').forEach(d => d.classList.remove('open'));
        navbarMenuEl.scrollLeft += e.deltaY;
        e.preventDefault();
      }
    }, { passive: false });
  }

  const appNavbar = document.querySelector('.app-navbar');
  if (appNavbar && navbarMenuEl) {
    appNavbar.addEventListener('wheel', (e) => {
      if (e.deltaY !== 0 && !e.shiftKey && navbarMenuEl.scrollWidth > navbarMenuEl.clientWidth) {
        document.querySelectorAll('.nav-dropdown.open').forEach(d => d.classList.remove('open'));
        navbarMenuEl.scrollLeft += e.deltaY;
        e.preventDefault();
      }
    }, { passive: false });
  }

  // Profile dropdown toggle
  const userProfileBtn = document.getElementById('navUserProfile');
  const profileMenu = document.getElementById('navProfileMenu');
  if (userProfileBtn && profileMenu) {
    userProfileBtn.addEventListener('click', (e) => {
      e.stopPropagation();
      const isOpen = profileMenu.classList.contains('open');
      document.querySelectorAll('.nav-dropdown.open').forEach(d => d.classList.remove('open'));
      profileMenu.classList.toggle('open', !isOpen);
      if (!isOpen) {
        const rect = userProfileBtn.getBoundingClientRect();
        profileMenu.style.top = (rect.bottom + 8) + 'px';
        profileMenu.style.right = (window.innerWidth - rect.right) + 'px';
        profileMenu.style.left = 'auto';
      }
    });
  }

  // Quick Action Buttons
  document.getElementById('navBtnSearch')?.addEventListener('click', () => {
    switchTab('tab-district');
  });

  document.getElementById('navBtnNotifications')?.addEventListener('click', () => {
    switchTab('tab-alerts');
  });

  document.getElementById('btnProfileScreenSample')?.addEventListener('click', () => {
    profileMenu?.classList.remove('open');
    switchTab('tab-sample-analysis');
  });

  document.getElementById('btnProfileRegisterProject')?.addEventListener('click', () => {
    profileMenu?.classList.remove('open');
    switchTab('tab-restoration');
    openModal('modalRegisterProject');
  });

  document.getElementById('btnProfileViewAudit')?.addEventListener('click', () => {
    profileMenu?.classList.remove('open');
    switchTab('tab-reports');
  });

  // Close dropdowns and profile on window scroll
  window.addEventListener('scroll', () => {
    document.querySelectorAll('.nav-dropdown.open').forEach(d => d.classList.remove('open'));
    profileMenu?.classList.remove('open');
  }, { passive: true });

  // Close dropdowns and mobile menu when clicking outside
  document.addEventListener('click', (e) => {
    if (!e.target.closest('.nav-dropdown')) {
      document.querySelectorAll('.nav-dropdown.open').forEach(d => d.classList.remove('open'));
    }
    if (!e.target.closest('.nav-profile-container')) {
      profileMenu?.classList.remove('open');
    }
    if (!e.target.closest('.app-navbar') && navbarMenu?.classList.contains('mobile-open')) {
      navbarMenu.classList.remove('mobile-open');
    }
  });

  document.getElementById('btnRegisterNewFromCleaning')?.addEventListener('click', () => {
    switchTab('tab-restoration');
    openModal('modalRegisterProject');
  });
}

function switchTab(tabId) {
  AppState.activeTab = tabId;
  document.querySelectorAll('.nav-link').forEach(l => {
    l.classList.toggle('active', l.getAttribute('data-tab') === tabId);
  });
  document.querySelectorAll('.tab-pane').forEach(p => {
    p.classList.toggle('active', p.id === tabId);
  });

  // Highlight parent dropdown button if child nav-link is active
  document.querySelectorAll('.nav-dropdown').forEach(dropdown => {
    const hasActiveChild = !!dropdown.querySelector('.nav-link.active');
    dropdown.querySelector('.nav-dropdown-btn')?.classList.toggle('active', hasActiveChild);
  });

  const tabInfo = TAB_TITLES[tabId] || { title: "Water Platform", desc: "" };
  const titleEl = document.getElementById('currentTabTitle');
  const descEl = document.getElementById('currentTabDesc');
  if (titleEl) titleEl.textContent = tabInfo.title;
  if (descEl) descEl.textContent = tabInfo.desc;

  window.scrollTo({ top: 0, behavior: 'smooth' });

  if (tabId === 'tab-reports') {
    loadReports();
  } else if (tabId === 'tab-leaderboard') {
    loadLeaderboard();
  } else if (tabId === 'tab-cleaning') {
    loadCleaningInProgress();
  } else if (tabId === 'tab-daily-progress') {
    loadDailyProgress();
  } else if (tabId === 'tab-district') {
    setTimeout(() => {
      initDistrictMap();
      AppState.leafletMap?.invalidateSize();
    }, 150);
  }
}

/* ==========================================================================
   DATA LOADING & HEALTH CHECK
   ========================================================================== */
async function checkHealth() {
  try {
    const res = await fetch('/api/health');
    const data = await res.json();
    const dot = document.getElementById('systemHealthDot');
    const txt = document.getElementById('systemHealthText');
    if (dot && txt) {
      const dbOk = Boolean(data.database?.connected);
      const mlOk = Boolean(data.ml_service?.reachable);
      if (dbOk && mlOk) {
        dot.className = 'status-dot';
        txt.textContent = 'ML & DB Connected';
      } else if (dbOk && !mlOk) {
        dot.className = 'status-dot error';
        txt.textContent = 'ML Offline (ngrok)';
      } else if (!dbOk && mlOk) {
        dot.className = 'status-dot error';
        txt.textContent = 'Database Offline';
      } else {
        dot.className = 'status-dot error';
        txt.textContent = 'Backend Offline';
      }
    }
  } catch (err) {
    const dot = document.getElementById('systemHealthDot');
    const txt = document.getElementById('systemHealthText');
    if (dot) dot.className = 'status-dot error';
    if (txt) txt.textContent = 'Backend Offline';
  }
}

async function loadMetadataAndData() {
  try {
    const [statsRes, dataRes, infoRes] = await Promise.all([
      fetch('/api/dashboard/stats'),
      fetch('/api/data'),
      fetch('/api/model-info')
    ]);

    const stats = await statsRes.json();
    const data = await dataRes.json();
    const info = await infoRes.json();

    AppState.dashboardStats = stats;
    AppState.datasetOverview = data;
    AppState.modelInfo = info;

    if (stats.success) {
      document.getElementById('kpiTotalSamples').textContent = Number(stats.kpis.total_samples).toLocaleString();
      document.getElementById('kpiGoodSamples').textContent = Number(stats.kpis.good_quality).toLocaleString();
      document.getElementById('kpiPoorSamples').textContent = Number(stats.kpis.poor_quality).toLocaleString();
      document.getElementById('kpiAnomalies').textContent = Number(stats.kpis.anomalous_estimate).toLocaleString();
      document.getElementById('kpiRestorations').textContent = stats.kpis.active_restorations;
      document.getElementById('kpiDistricts').textContent = stats.kpis.districts_count;

      populateParamAverages(stats.parameter_averages);
    }

    populateDistrictSelects(data.districts);
    loadRestorationProjects();
    loadAlerts();
    loadBrowseSamples();
    loadReports();
  } catch (err) {
    console.error("Failed to load platform data:", err);
  }
}

function populateParamAverages(avgs) {
  const tbody = document.querySelector('#tableParamAverages tbody');
  if (!tbody) return;
  const rows = [
    { name: "pH", key: "avg_pH", bis: "6.5 - 8.5", range: "6.5 - 8.5", sign: "Acidity/Alkalinity equilibrium; prevents metal leaching and caustic taste" },
    { name: "Hardness", key: "avg_Hardness", bis: "200 - 600 mg/L", range: "< 200 mg/L", sign: "Calcium/Magnesium carbonates; leads to boiler pipe scale" },
    { name: "Total Dissolved Solids", key: "avg_TDS", bis: "500 - 2000 mg/L", range: "< 500 mg/L", sign: "Mineral & salt concentrations; affects palatability and membrane fouling" },
    { name: "Chloramines", key: "avg_Chloramines", bis: "4.0 mg/L", range: "< 4.0 mg/L", sign: "Secondary disinfectant; high doses generate aesthetic and respiratory odor" },
    { name: "Sulfate", key: "avg_Sulfate", bis: "200 - 400 mg/L", range: "< 200 mg/L", sign: "Multivalent anion; bitter taste and transient laxative digestive discomfort" },
    { name: "Conductivity", key: "avg_Conductivity", bis: "750 - 1500 µS/cm", range: "< 750 µS/cm", sign: "Ionic carrying capacity; electrical tracer for dissolved inorganic solids" },
    { name: "Organic Carbon", key: "avg_Organic_Carbon", bis: "10.0 - 20.0 mg/L", range: "< 10.0 mg/L", sign: "Total Organic Carbon (TOC); precursor for carcinogenic disinfection by-products" },
    { name: "Trihalomethanes", key: "avg_Trihalomethanes", bis: "80 µg/L (Screening)", range: "< 60 µg/L", sign: "Volatile chlorination by-products; chronic carcinogenic risk" },
    { name: "Turbidity", key: "avg_Turbidity", bis: "1.0 - 5.0 NTU", range: "< 1.0 NTU", sign: "Colloidal suspended clarity; shields pathogens from UV and chemical disinfection" }
  ];

  tbody.innerHTML = rows.map(r => {
    const val = avgs[r.key] ? Number(avgs[r.key]).toFixed(2) : "–";
    return `<tr>
      <td><strong>${esc(r.name)}</strong></td>
      <td><strong>${val}</strong></td>
      <td>${r.bis}</td>
      <td>${r.range}</td>
      <td style="color:var(--text-muted); font-size:12px;">${r.sign}</td>
    </tr>`;
  }).join('');
}

function populateDistrictSelects(districts) {
  const distSelect = document.getElementById('selectDistrictExplorer');
  const sampleDistSelect = document.getElementById('sampleDistrict');
  const histDistSelect = document.getElementById('selectHistoryDistrict');

  const names = Object.keys(districts || {}).sort();
  names.forEach(name => {
    const opt = `<option value="${name}">${name}</option>`;
    if (distSelect) distSelect.insertAdjacentHTML('beforeend', opt);
    if (sampleDistSelect) sampleDistSelect.insertAdjacentHTML('beforeend', opt);
    if (histDistSelect) histDistSelect.insertAdjacentHTML('beforeend', opt);
  });
}

/* ==========================================================================
   FEATURE 1: WATER BODY INVESTIGATION PROFILE
   ========================================================================== */
function setupWaterBodyEvents() {
  document.getElementById('selectWaterBodyPicker')?.addEventListener('change', (e) => {
    if (e.target.value) loadWaterBodyProfile(e.target.value);
  });

  const btnSamples = document.getElementById('btnWbTabSamples');
  const btnStats = document.getElementById('btnWbTabStats');
  const btnResto = document.getElementById('btnWbTabRestoration');
  const subSamples = document.getElementById('wbSubPanelSamples');
  const subStats = document.getElementById('wbSubPanelStats');
  const subResto = document.getElementById('wbSubPanelRestoration');

  btnSamples?.addEventListener('click', () => {
    btnSamples.className = 'btn btn-primary btn-sm';
    btnStats.className = 'btn btn-secondary btn-sm';
    btnResto.className = 'btn btn-secondary btn-sm';
    subSamples.hidden = false;
    subStats.hidden = true;
    subResto.hidden = true;
  });

  btnStats?.addEventListener('click', () => {
    btnSamples.className = 'btn btn-secondary btn-sm';
    btnStats.className = 'btn btn-primary btn-sm';
    btnResto.className = 'btn btn-secondary btn-sm';
    subSamples.hidden = true;
    subStats.hidden = false;
    subResto.hidden = true;
  });

  btnResto?.addEventListener('click', () => {
    btnSamples.className = 'btn btn-secondary btn-sm';
    btnStats.className = 'btn btn-secondary btn-sm';
    btnResto.className = 'btn btn-primary btn-sm';
    subSamples.hidden = true;
    subStats.hidden = true;
    subResto.hidden = false;
  });
}

async function loadWaterBodies() {
  try {
    const res = await fetch('/api/water-bodies');
    const data = await res.json();
    AppState.waterBodies = data.water_bodies || [];

    const picker = document.getElementById('selectWaterBodyPicker');
    const regSelect = document.getElementById('regWaterBodySelect');

    if (picker) {
      picker.innerHTML = '<option value="">Select a District Monitoring Station...</option>';
      AppState.waterBodies.forEach(wb => {
        picker.insertAdjacentHTML('beforeend', `<option value="${wb.id}">${esc(wb.name)} (${esc(wb.code)}) - ${esc(wb.district_name)}</option>`);
      });
    }

    if (regSelect) {
      regSelect.innerHTML = '';
      AppState.waterBodies.forEach(wb => {
        regSelect.insertAdjacentHTML('beforeend', `<option value="${wb.id}" data-dist="${wb.district_id}" data-src="${wb.water_source_id}" data-lat="${wb.lat}" data-lng="${wb.lng}">${wb.name} (${wb.district_name})</option>`);
      });
    }

    if (AppState.waterBodies.length) {
      loadWaterBodyProfile(AppState.waterBodies[0].id);
    }
  } catch (err) {
    console.error("Failed to load water bodies:", err);
  }
}

window.loadWaterBodyProfile = async function(wbId) {
  try {
    const res = await fetch(`/api/water-bodies/${wbId}`);
    const data = await res.json();
    if (!data.success) return;

    AppState.activeWaterBodyId = wbId;
    const wb = data.water_body;
    document.getElementById('wbProfileContainer').hidden = false;
    document.getElementById('selectWaterBodyPicker').value = wbId;

    document.getElementById('wbHeaderName').textContent = `${wb.name} (${wb.code})`;
    document.getElementById('wbHeaderCategory').textContent = `Source Category: ${wb.source_label} | ${wb.description}`;
    document.getElementById('wbHeaderDistrict').textContent = `${wb.district_name} District`;
    if (wb.lat != null && wb.lng != null) {
      document.getElementById('wbHeaderCoords').textContent = `Approximate Reference Centroid: ~${wb.lat}° N, ~${wb.lng}° E (District Reference)`;
    } else {
      document.getElementById('wbHeaderCoords').textContent = `Approximate Centroid: Not Recorded`;
    }

    const activeCount = data.active_restoration ? "Active (Under Monitoring)" : "Baseline Monitoring";
    document.getElementById('wbHeaderRestorationStatus').textContent = activeCount;
    document.getElementById('wbHeaderSamplesCount').textContent = `Total Dataset Samples: ${data.samples ? data.samples.length : 0}`;

    // Render Samples Table
    const tbodySamples = document.querySelector('#tableWbSamples tbody');
    if (tbodySamples) {
      tbodySamples.innerHTML = (data.samples || []).map(s => `
        <tr>
          <td><strong>${s.sample_code}</strong></td>
          <td>${s.sampling_date ? s.sampling_date.split('T')[0] : '–'}</td>
          <td>${s.pH ?? '–'}</td>
          <td>${s.Turbidity_NTU ?? '–'}</td>
          <td>${s.Hardness_mgL ?? '–'}</td>
          <td>${s.TDS_mgL ?? '–'}</td>
          <td><span class="badge ${s.potability_ground_truth === 1 ? 'badge-good' : 'badge-poor'}">${s.potability_ground_truth === 1 ? 'Potable' : 'Non-Potable'}</span></td>
          <td><button class="btn btn-secondary btn-sm" onclick='screenWaterBodySample(${JSON.stringify(s)})'>Screen Sample</button></td>
        </tr>
      `).join('');
    }

    // Render Stats Table
    const tbodyStats = document.querySelector('#tableWbStats tbody');
    if (tbodyStats) {
      tbodyStats.innerHTML = Object.entries(data.param_statistics || {}).map(([p, st]) => `
        <tr>
          <td><strong>${p}</strong></td>
          <td>${st.mean_val !== null ? st.mean_val.toFixed(2) : '–'}</td>
          <td>${st.min_val !== null ? st.min_val.toFixed(2) : '–'}</td>
          <td>${st.max_val !== null ? st.max_val.toFixed(2) : '–'}</td>
          <td>${st.p05_val !== null ? st.p05_val.toFixed(2) : '–'}</td>
          <td>${st.p95_val !== null ? st.p95_val.toFixed(2) : '–'}</td>
        </tr>
      `).join('');
    }

    // Render Restoration Summary
    const restoBox = document.getElementById('wbRestorationContent');
    if (restoBox) {
      if (data.active_restoration) {
        const ar = data.active_restoration;
        restoBox.innerHTML = `
          <div class="card" style="border-left:4px solid var(--teal-600); background:#fcfdfd;">
            <h4>${esc(ar.project.water_body_name)} (${esc(ar.project.project_code)})</h4>
            <p><strong>Treatment Approach:</strong> ${ar.project.treatment_approach}</p>
            <p><strong>Milestones Recorded:</strong> ${ar.measurements.length} | <strong>Current Status:</strong> <span class="badge badge-good">${ar.project.restoration_status}</span></p>
            <div style="margin-top:12px;">
              <button class="btn btn-primary btn-sm" onclick="switchTab('tab-restoration'); loadProjectDetails(${ar.project.id});">Open Full Restoration View</button>
            </div>
          </div>
        `;
      } else {
        restoBox.innerHTML = `
          <div class="card" style="background:#f8fafc; color:var(--text-muted); font-size:13px;">
            No ongoing restoration project registered on this water body.
            <button class="btn btn-primary btn-sm" style="margin-left:12px;" onclick="registerProjectForWb(${wb.id});">Register Restoration Activity</button>
          </div>
        `;
      }
    }
  } catch (err) {
    console.error("Failed to load water body profile:", err);
  }
};

window.screenWaterBodySample = function(s) {
  fillSampleInputs({
    pH: s.pH || 7.0,
    Hardness_mgL: s.Hardness_mgL || 180,
    TDS_mgL: s.TDS_mgL || 12000,
    Chloramines_mgL: s.Chloramines_mgL || 5.0,
    Sulfate_mgL: s.Sulfate_mgL || 300,
    Conductivity_uScm: s.Conductivity_uScm || 430,
    Organic_Carbon_mgL: s.Organic_Carbon_mgL || 12,
    Trihalomethanes_ugL: s.Trihalomethanes_ugL || 60,
    Turbidity_NTU: s.Turbidity_NTU || 3.5
  });
  if (s.district_name) document.getElementById('sampleDistrict').value = s.district_name;
  switchTab('tab-sample-analysis');
  document.getElementById('btnModeIndividual').click();
};

window.registerProjectForWb = function(wbId) {
  document.getElementById('regWaterBodySelect').value = wbId;
  openModal('modalRegisterProject');
};

/* ==========================================================================
   FEATURE 2: INTELLIGENT TREATMENT PROCEDURE ENGINE
   ========================================================================== */
async function loadTreatmentEngine() {
  try {
    const res = await fetch('/api/treatments');
    const data = await res.json();
    AppState.cachedTreatments = data.treatments || [];
    renderTreatmentEngine(AppState.cachedTreatments);
  } catch (err) {
    console.error("Failed to load treatments:", err);
  }
}

function renderTreatmentEngine(treatments) {
  const container = document.getElementById('treatmentKnowledgeList');
  if (!container) return;

  container.innerHTML = treatments.map(t => {
    const affected = typeof t.affected_parameters === 'string' ? JSON.parse(t.affected_parameters) : (t.affected_parameters || []);
    const causes = typeof t.possible_causes === 'string' ? JSON.parse(t.possible_causes) : (t.possible_causes || []);
    const procedures = typeof t.step_by_step_procedure === 'string' ? JSON.parse(t.step_by_step_procedure) : (t.step_by_step_procedure || []);
    const alternatives = typeof t.alternative_approaches === 'string' ? JSON.parse(t.alternative_approaches) : (t.alternative_approaches || []);
    const verif = typeof t.verification_measurements === 'string' ? JSON.parse(t.verification_measurements) : (t.verification_measurements || []);

    return `
      <div class="card" style="border-left: 4px solid var(--teal-600);">
        <div style="display:flex; justify-content:space-between; align-items:flex-start; margin-bottom:8px;">
          <h4 style="font-size:16px; font-weight:700; color:var(--navy-900);">${t.problem_title}</h4>
          <span class="badge badge-neutral">${affected.join(', ')}</span>
        </div>
        <p style="font-size:14px; color:var(--teal-600); font-weight:600; margin-bottom:8px;">
          Primary Recommended Approach: ${t.treatment_approach}
        </p>

        ${causes.length ? `
        <div style="background:#fffbeb; border:1px solid #fef3c7; padding:10px 12px; border-radius:var(--radius-sm); margin-bottom:10px; font-size:12.5px;">
          <strong style="color:#b45309;">Identified Possible Causes:</strong>
          <ul style="margin:4px 0 0 18px; color:var(--text-main);">
            ${causes.map(c => `<li>${c}</li>`).join('')}
          </ul>
        </div>
        ` : ''}
        
        <div style="background:#f8fafc; padding:12px; border-radius:var(--radius-sm); margin-bottom:12px;">
          <strong style="font-size:12.5px; color:var(--navy-900);">Scientific Rationale &amp; Mechanism:</strong>
          <p style="font-size:13px; color:var(--text-main); margin-top:4px;">${t.scientific_rationale || t.mechanism_description}</p>
        </div>

        <div style="margin-bottom:12px;">
          <strong style="font-size:12.5px; color:var(--navy-900);">Step-by-Step Engineering Treatment Process:</strong>
          <ol style="margin-left:20px; font-size:13px; color:var(--text-main); margin-top:6px; display:flex; flex-direction:column; gap:4px;">
            ${procedures.map(p => `<li>${p}</li>`).join('')}
          </ol>
        </div>

        <div class="grid-2" style="margin-top:10px; font-size:12.5px;">
          <div>
            <strong style="color:var(--amber-600);">Process Limitations:</strong>
            <p style="color:var(--text-muted); margin-top:2px;">${t.limitations}</p>
          </div>
          <div>
            <strong style="color:var(--emerald-600);">Environmental Considerations:</strong>
            <p style="color:var(--text-muted); margin-top:2px;">${t.environmental_considerations}</p>
          </div>
        </div>

        <div style="background:#f1f5f9; padding:8px 12px; border-radius:var(--radius-sm); margin-top:10px; font-size:12px; color:var(--text-main);">
          <strong>Professional Verification Requirement:</strong> ${t.professional_verification_requirements || "Perform on-site jar testing and accredited laboratory speciation."}
        </div>

        <div style="margin-top:12px; padding-top:10px; border-top:1px solid var(--border-light); display:flex; justify-content:space-between; font-size:12px; color:var(--text-muted);">
          <span><strong>Post-Treatment Verification:</strong> ${verif.join(', ')}</span>
          <span><strong>Alternative Approaches:</strong> ${alternatives.slice(0, 2).join('; ')}</span>
        </div>
      </div>
    `;
  }).join('');
}

/* ==========================================================================
   DASHBOARD VISUALIZATIONS (CHART.JS)
   ========================================================================== */
async function initDashboardCharts() {
  const stats = AppState.dashboardStats;
  if (!stats || !stats.success) return;

  const good = stats.kpis?.good_quality || 0;
  const poor = stats.kpis?.poor_quality || 0;
  const total = good + poor;
  const goodPct = total > 0 ? ((good / total) * 100).toFixed(1) : "24.8";
  const poorPct = total > 0 ? ((poor / total) * 100).toFixed(1) : "–";

  const ctxQuality = document.getElementById('chartQualityDist')?.getContext('2d');
  if (ctxQuality) {
    if (AppState.charts.quality) AppState.charts.quality.destroy();
    AppState.charts.quality = new Chart(ctxQuality, {
      type: 'doughnut',
      data: {
        labels: [`Good Quality (Potable ${goodPct}%)`, `Poor Quality (Non-Potable ${poorPct}%)`],
        datasets: [{
          data: [good, poor],
          backgroundColor: ['#059669', '#e11d48'],
          borderWidth: 2,
          borderColor: '#ffffff'
        }]
      },
      options: {
        responsive: true,
        maintainAspectRatio: false,
        plugins: { legend: { position: 'bottom' } }
      }
    });
  }

  const srcDist = stats.source_distribution || [];
  const ctxSource = document.getElementById('chartSourceDist')?.getContext('2d');
  if (ctxSource && srcDist.length > 0) {
    if (AppState.charts.source) AppState.charts.source.destroy();
    AppState.charts.source = new Chart(ctxSource, {
      type: 'pie',
      data: {
        labels: srcDist.map(s => s.label),
        datasets: [{
          data: srcDist.map(s => Number(s.sample_count)),
          backgroundColor: srcDist.map(s => s.color || '#0891b2'),
          borderWidth: 2,
          borderColor: '#ffffff'
        }]
      },
      options: {
        responsive: true,
        maintainAspectRatio: false,
        plugins: { legend: { position: 'bottom' } }
      }
    });
  }

  const distDist = (stats.district_distribution || []).slice(0, 10);
  const ctxDistrict = document.getElementById('chartDistrictComp')?.getContext('2d');
  if (ctxDistrict && distDist.length > 0) {
    if (AppState.charts.district) AppState.charts.district.destroy();
    AppState.charts.district = new Chart(ctxDistrict, {
      type: 'bar',
      data: {
        labels: distDist.map(d => d.name),
        datasets: [{
          label: 'Potability %',
          data: distDist.map(d => Number(d.potability_pct)),
          backgroundColor: '#0891b2',
          borderRadius: 4
        }]
      },
      options: {
        responsive: true,
        maintainAspectRatio: false,
        scales: {
          y: { min: 0, max: 40, title: { display: true, text: 'Potable Rate (%)' } }
        }
      }
    });
  }

  try {
    const trendRes = await fetch('/api/analytics/historical-trend');
    const trendData = await trendRes.json();
    const points = trendData.trend || [];

    const ctxHist = document.getElementById('chartHistoricalTrend')?.getContext('2d');
    if (ctxHist && points.length > 0) {
      if (AppState.charts.hist) AppState.charts.hist.destroy();
      AppState.charts.hist = new Chart(ctxHist, {
        type: 'line',
        data: {
          labels: points.map(p => p.month_ym),
          datasets: [{
            label: 'State Mean Potability %',
            data: points.map(p => p.potability_pct),
            borderColor: '#059669',
            backgroundColor: 'rgba(5, 150, 105, 0.1)',
            fill: true,
            tension: 0.3
          }]
        },
        options: {
          responsive: true,
          maintainAspectRatio: false,
          scales: {
            y: { min: 10, max: 40, title: { display: true, text: 'Potability %' } }
          }
        }
      });
    }
  } catch (e) {
    console.error("Failed to load historical trend:", e);
  }
}

/* ==========================================================================
   DISTRICT EXPLORER (LEAFLET MAP + PIN MODE + SATELLITE PREVIEW)
   ========================================================================== */
function haversineKm(lat1, lon1, lat2, lon2) {
  const toRad = (deg) => (deg * Math.PI) / 180;
  const R = 6371;
  const dLat = toRad(lat2 - lat1);
  const dLon = toRad(lon2 - lon1);
  const a =
    Math.sin(dLat / 2) * Math.sin(dLat / 2) +
    Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.sin(dLon / 2) * Math.sin(dLon / 2);
  return R * 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
}

function findNearestDistrict(lat, lng) {
  const districts = AppState.datasetOverview?.districts || {};
  let bestName = null;
  let bestDist = Infinity;
  Object.entries(districts).forEach(([name, d]) => {
    if (d.lat == null || d.lng == null) return;
    const km = haversineKm(lat, lng, d.lat, d.lng);
    if (km < bestDist) {
      bestDist = km;
      bestName = name;
    }
  });
  return bestName ? { name: bestName, distanceKm: bestDist } : null;
}

async function reverseGeocodePoint(lat, lng) {
  try {
    const res = await fetch(`/api/reverse-geocode?lat=${encodeURIComponent(lat)}&lng=${encodeURIComponent(lng)}`);
    if (!res.ok) return null;
    const j = await res.json();
    return {
      label: j.label || null,
      city: j.city || null,
      address: j.address || null
    };
  } catch {
    return null;
  }
}

function makeCustomPinIcon() {
  return L.divIcon({
    className: '',
    html: '<div class="map-pin" style="background:#0f172a"><span>📍</span></div>',
    iconSize: [32, 32],
    iconAnchor: [16, 32],
    popupAnchor: [0, -28]
  });
}

function drawDistrictSat(lat, lng, label, zoom = 14) {
  const satEl = document.getElementById('districtSatMap');
  if (!satEl || lat == null || lng == null) return;
  if (AppState.satMap) {
    AppState.satMap.remove();
    AppState.satMap = null;
  }
  const sat = L.map('districtSatMap', {
    zoomControl: false,
    dragging: false,
    scrollWheelZoom: false,
    doubleClickZoom: false,
    boxZoom: false,
    keyboard: false,
    touchZoom: false
  }).setView([lat, lng], zoom);
  L.tileLayer('https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}', {
    maxZoom: 19,
    attribution: 'Tiles &copy; Esri'
  }).addTo(sat);
  L.marker([lat, lng], { icon: makeCustomPinIcon(), interactive: false, title: label || '' }).addTo(sat);
  AppState.satMap = sat;
  setTimeout(() => AppState.satMap?.invalidateSize(), 150);
}

function renderDistrictFacts(facts) {
  const el = document.getElementById('districtFacts');
  if (!el) return;
  el.innerHTML = `
    <div class="fact-box"><small>Location / District</small><b>${esc(facts.title)}</b></div>
    <div class="fact-box"><small>Nearest Dataset District</small><b>${facts.nearest}</b></div>
    <div class="fact-box"><small>Coordinates</small><b>${facts.coords}</b></div>
    <div class="fact-box"><small>Context / Address</small><b>${facts.address}</b></div>
  `;
  const warnEl = document.getElementById('districtDistWarn');
  if (warnEl) {
    if (facts.distanceKm != null && facts.distanceKm > 50) {
      warnEl.style.display = 'block';
      warnEl.textContent = `Note: This pinned point is ${facts.distanceKm.toFixed(0)} km from the nearest dataset district centre (${facts.districtName}), so metrics reflect regional proxy data.`;
    } else {
      warnEl.style.display = 'none';
    }
  }
}

function initDistrictMap() {
  if (AppState.leafletMap) {
    AppState.leafletMap.invalidateSize();
    return;
  }

  const map = L.map('districtMap').setView([17.8, 79.1], 7);
  const googleStreets = L.tileLayer('https://mt1.google.com/vt/lyrs=m&x={x}&y={y}&z={z}', {
    attribution: '&copy; Google Maps',
    maxZoom: 20
  });
  const googleHybrid = L.tileLayer('https://mt1.google.com/vt/lyrs=y&x={x}&y={y}&z={z}', {
    attribution: '&copy; Google Maps',
    maxZoom: 20
  });
  const googleTerrain = L.tileLayer('https://mt1.google.com/vt/lyrs=p&x={x}&y={y}&z={z}', {
    attribution: '&copy; Google Maps',
    maxZoom: 20
  });

  googleStreets.addTo(map);
  L.control.layers(
    { 'Google Maps': googleStreets, 'Google Hybrid': googleHybrid, 'Google Terrain': googleTerrain },
    null,
    { position: 'topleft' }
  ).addTo(map);

  const AddCtl = L.Control.extend({
    options: { position: 'topright' },
    onAdd() {
      const b = L.DomUtil.create('button', 'map-add-ctl');
      b.type = 'button';
      b.setAttribute('aria-pressed', String(AppState.pinMode));
      b.innerHTML = AppState.pinMode ? '📍 <span>Click Map to Pin: ON</span>' : '🖐️ <span>Pan Only Mode</span>';
      L.DomEvent.disableClickPropagation(b);
      L.DomEvent.disableScrollPropagation(b);
      b.onclick = (ev) => {
        L.DomEvent.stop(ev);
        AppState.pinMode = !AppState.pinMode;
        b.setAttribute('aria-pressed', String(AppState.pinMode));
        b.innerHTML = AppState.pinMode ? '📍 <span>Click Map to Pin: ON</span>' : '🖐️ <span>Pan Only Mode</span>';
        document.getElementById('districtMap')?.classList.toggle('add-on', AppState.pinMode);
      };
      return b;
    }
  });
  map.addControl(new AddCtl());

  AppState.leafletMap = map;
  AppState.districtMarkersByName = {};

  const districts = AppState.datasetOverview?.districts || {};
  Object.entries(districts).forEach(([name, d]) => {
    if (d.lat == null || d.lng == null) return;
    const lat = d.lat;
    const lng = d.lng;
    const sources = d.sources || {};
    const totalN = d.n != null ? d.n : Object.values(sources).reduce((acc, s) => acc + (s.n || 0), 0);
    let potPct = d.potable_pct;
    if (potPct == null && totalN > 0) {
      const potN = Object.values(sources).reduce((acc, s) => acc + ((s.n || 0) * (s.potable_pct || 0) / 100), 0);
      potPct = (potN / totalN * 100).toFixed(1);
    }
    const potNum = potPct != null ? Number(potPct) : 0;
    const potPctStr = potPct != null ? `${potNum.toFixed(1)}%` : '–';
    const fillCol = potNum >= 50 ? '#059669' : potNum >= 35 ? '#0891b2' : '#d97706';

    const marker = L.circleMarker([lat, lng], {
      radius: 10,
      fillColor: fillCol,
      color: '#ffffff',
      weight: 2,
      opacity: 1,
      fillOpacity: 0.9
    }).addTo(map);

    marker.bindTooltip(`<strong>${name}</strong><br/>Samples: ${Number(totalN).toLocaleString()} · Potable: ${potPctStr}`);
    marker.bindPopup(`<strong>${name}</strong><br/>Samples: ${Number(totalN).toLocaleString()}<br/>Potability: ${potPctStr}`);
    marker.on('click', () => {
      const distSel = document.getElementById('selectDistrictExplorer');
      if (distSel) distSel.value = name;
      map.flyTo([lat, lng], 9, { duration: 0.7 });
      showDistrictDetails(name);
    });
    AppState.districtMarkersByName[name] = marker;
  });

  map.on('click', async (e) => {
    if (!AppState.pinMode) return;
    if (e.originalEvent?.target?.closest?.('.map-add-ctl')) return;
    const { lat, lng } = e.latlng;
    const nearest = findNearestDistrict(lat, lng);
    if (!nearest) return;

    if (AppState.customPinMarker) {
      AppState.customPinMarker.remove();
    }
    const pinMarker = L.marker([lat, lng], { icon: makeCustomPinIcon() }).addTo(map);
    AppState.customPinMarker = pinMarker;
    map.flyTo([lat, lng], Math.max(map.getZoom(), 11), { duration: 0.6 });

    showToast(`Pinned (${lat.toFixed(3)}, ${lng.toFixed(3)}) — mapped to ${nearest.name}`, 'info');
    const geo = await reverseGeocodePoint(lat, lng);
    const pinLabel = geo?.label || `Pinned Location (${lat.toFixed(3)}, ${lng.toFixed(3)})`;
    pinMarker
      .bindTooltip(`<strong>${pinLabel}</strong><br/>Nearest District: ${nearest.name} (${nearest.distanceKm.toFixed(1)} km)`)
      .bindPopup(`<strong>${pinLabel}</strong><br/>Nearest Dataset District: ${nearest.name} (${nearest.distanceKm.toFixed(1)} km)`)
      .openPopup();

    const distSel = document.getElementById('selectDistrictExplorer');
    if (distSel) distSel.value = nearest.name;
    showDistrictDetails(nearest.name, '', {
      title: pinLabel,
      nearest: `${nearest.name} (${nearest.distanceKm.toFixed(1)} km)`,
      coords: `${lat.toFixed(4)}, ${lng.toFixed(4)}`,
      address: geo?.address || `${geo?.city || nearest.name}, Telangana`,
      lat,
      lng,
      zoom: 15,
      distanceKm: nearest.distanceKm,
      districtName: nearest.name
    });
  });

  const distSel = document.getElementById('selectDistrictExplorer');
  if (distSel && !distSel._hasMapListener) {
    distSel._hasMapListener = true;
    distSel.addEventListener('change', (e) => {
      const name = e.target.value;
      if (name) {
        const d = AppState.datasetOverview?.districts?.[name];
        if (d && d.lat != null && d.lng != null) {
          AppState.leafletMap?.flyTo([d.lat, d.lng], 9, { duration: 0.7 });
          AppState.districtMarkersByName?.[name]?.openPopup();
        }
        showDistrictDetails(name);
      } else {
        AppState.leafletMap?.flyTo([17.8, 79.1], 7, { duration: 0.7 });
      }
    });
  }

  const resetBtn = document.getElementById('btnResetDistrictMap');
  if (resetBtn && !resetBtn._hasResetListener) {
    resetBtn._hasResetListener = true;
    resetBtn.addEventListener('click', () => {
      if (AppState.customPinMarker) {
        AppState.customPinMarker.remove();
        AppState.customPinMarker = null;
      }
      if (distSel) distSel.value = '';
      AppState.leafletMap?.flyTo([17.8, 79.1], 7, { duration: 0.7 });
      const card = document.getElementById('districtAnalyticsCard');
      if (card) card.hidden = true;
    });
  }

  const srcSel = document.getElementById('selectSourceExplorer');
  if (srcSel && !srcSel._hasMapListener) {
    srcSel._hasMapListener = true;
    srcSel.addEventListener('change', () => {
      const distName = document.getElementById('selectDistrictExplorer')?.value;
      if (distName) showDistrictDetails(distName, srcSel.value || '');
    });
  }
}

async function loadDistrictWaterBodiesRanking(districtName) {
  const bestBody = document.getElementById('districtBestWaterBodiesBody');
  const dirtyBody = document.getElementById('districtDirtyWaterBodiesBody');
  const nextBox = document.getElementById('districtCleanNextBox');
  if (!bestBody || !dirtyBody || !nextBox) return;

  try {
    const res = await fetch('/api/water-bodies');
    const data = await res.json();
    const list = (data.water_bodies || []).filter((w) => w.district_name === districtName);

    if (!list.length) {
      bestBody.innerHTML = '<tr><td colspan="4" class="text-muted">No water bodies found.</td></tr>';
      dirtyBody.innerHTML = '<tr><td colspan="4" class="text-muted">No water bodies found.</td></tr>';
      nextBox.innerHTML = '';
      return;
    }

    const best = [...list].sort((a, b) => Number(b.potable_pct || 0) - Number(a.potable_pct || 0)).slice(0, 5);
    const dirty = [...list].sort((a, b) => Number(a.potable_pct || 0) - Number(b.potable_pct || 0)).slice(0, 5);

    bestBody.innerHTML = best
      .map(
        (w, i) => `<tr>
          <td><strong>#${i + 1}</strong></td>
          <td>${esc(w.name)}</td>
          <td>${esc(w.source_label || w.source_key || '–')}</td>
          <td><span class="badge badge-good">${Number(w.potable_pct || 0).toFixed(1)}%</span></td>
        </tr>`
      )
      .join('');

    dirtyBody.innerHTML = dirty
      .map(
        (w, i) => `<tr>
          <td><strong>#${i + 1}</strong></td>
          <td>${esc(w.name)}</td>
          <td>${esc(w.source_label || w.source_key || '–')}</td>
          <td><span class="badge badge-danger">${Number(w.potable_pct || 0).toFixed(1)}%</span></td>
        </tr>`
      )
      .join('');

    const cleanNext = dirty.find((w) => Number(w.active_restoration_count || 0) === 0) || dirty[0];
    nextBox.innerHTML = `
      <div style="background:#fffbeb; border:1px solid #fde68a; border-left:4px solid #d97706; border-radius:10px; padding:12px 16px; display:flex; justify-content:space-between; align-items:center; flex-wrap:wrap; gap:10px;">
        <div>
          <strong style="color:#92400e;">Recommended to Clean Next:</strong>
          <span style="color:#1e293b; font-weight:600;">${esc(cleanNext.name)}</span>
          <span class="text-sm" style="color:#64748b;">(${cleanNext.source_label || cleanNext.source_key} · ${Number(cleanNext.potable_pct || 0).toFixed(1)}% potable${Number(cleanNext.active_restoration_count || 0) === 0 ? ' · No active restoration' : ''})</span>
        </div>
        <button type="button" class="btn btn-primary btn-sm" onclick="switchTab('tab-restoration')">Start / Track Restoration →</button>
      </div>
    `;
  } catch {
    bestBody.innerHTML = '<tr><td colspan="4" class="text-muted">Failed to load water bodies.</td></tr>';
    dirtyBody.innerHTML = '<tr><td colspan="4" class="text-muted">Failed to load water bodies.</td></tr>';
  }
}

async function loadDistrictSourceSamples(districtName, sourceKey, totalCount = null) {
  const wrap = document.getElementById('districtSourceSamplesWrap');
  const title = document.getElementById('districtSourceSamplesTitle');
  const tbody = document.getElementById('districtSourceSamplesBody');
  if (!wrap || !tbody) return;

  wrap.style.display = 'block';
  const countLabel = totalCount ? `Showing latest 50 of ${Number(totalCount).toLocaleString()} samples` : 'Latest 50';
  if (title) title.textContent = `${districtName} — ${sourceKey.replace(/_/g, ' ')} Samples (${countLabel})`;
  tbody.innerHTML = '<tr><td colspan="12" class="text-muted">Loading samples...</td></tr>';

  try {
    const res = await fetch(`/api/district-samples?district=${encodeURIComponent(districtName)}&source=${encodeURIComponent(sourceKey)}`);
    const data = await res.json();
    const rows = data.samples || [];
    if (!rows.length) {
      tbody.innerHTML = '<tr><td colspan="12" class="text-muted">No samples found for this source in this district.</td></tr>';
      return;
    }
    tbody.innerHTML = rows.map((s) => `
      <tr>
        <td><strong>${s.sample_id}</strong></td>
        <td>${s.timestamp || '–'}</td>
        <td>${s.pH || '–'}</td>
        <td>${s.Hardness_mgL || '–'}</td>
        <td>${s.TDS_mgL || '–'}</td>
        <td>${s.Chloramines_mgL || '–'}</td>
        <td>${s.Sulfate_mgL || '–'}</td>
        <td>${s.Conductivity_uScm || '–'}</td>
        <td>${s.Organic_Carbon_mgL || '–'}</td>
        <td>${s.Trihalomethanes_ugL || '–'}</td>
        <td>${s.Turbidity_NTU || '–'}</td>
        <td><span class="badge ${s.potable ? 'badge-good' : 'badge-poor'}">${s.potable ? 'Potable' : 'Non-Potable'}</span></td>
      </tr>
    `).join('');
  } catch {
    tbody.innerHTML = '<tr><td colspan="12" class="text-muted">Failed to load samples.</td></tr>';
  }
}

function showDistrictDetails(districtName, selectedSource = '', customPinMeta = null) {
  const dist = AppState.datasetOverview?.districts?.[districtName];
  if (!dist) return;

  const card = document.getElementById('districtAnalyticsCard');
  if (card) card.hidden = false;
  document.getElementById('selectedDistrictTitle').textContent = `${districtName} Water Quality Profile${selectedSource ? ` — ${selectedSource.replace(/_/g, ' ')}` : ''}`;
  loadDistrictWaterBodiesRanking(districtName);

  if (customPinMeta) {
    drawDistrictSat(customPinMeta.lat, customPinMeta.lng, customPinMeta.title, customPinMeta.zoom || 15);
    renderDistrictFacts(customPinMeta);
  } else if (dist.lat != null && dist.lng != null) {
    drawDistrictSat(dist.lat, dist.lng, districtName, 12);
    renderDistrictFacts({
      title: `${districtName} District`,
      nearest: `${districtName} Sensor Network`,
      coords: `${Number(dist.lat).toFixed(4)}, ${Number(dist.lng).toFixed(4)}`,
      address: `${districtName}, Telangana`,
      distanceKm: 0,
      districtName
    });
  }

  const sources = dist.sources || {};

  // Populate and enable #selectSourceExplorer for this district
  const srcSel = document.getElementById('selectSourceExplorer');
  if (srcSel) {
    const prevVal = selectedSource || (srcSel.dataset.activeDistrict === districtName ? srcSel.value : '');
    srcSel.disabled = false;
    srcSel.dataset.activeDistrict = districtName;
    const keys = Object.keys(sources);
    srcSel.innerHTML = `<option value="">All Water Sources (${keys.length})</option>` +
      keys.map(k => `<option value="${k}">${k.replace(/_/g, ' ')}</option>`).join('');
    if (prevVal && keys.includes(prevVal)) srcSel.value = prevVal;
  }

  let totalN = dist.n;
  let distPot = dist.potable_pct;
  if (selectedSource && sources[selectedSource]) {
    totalN = sources[selectedSource].n || 0;
    distPot = sources[selectedSource].potable_pct ?? 0;
  } else if (totalN == null || distPot == null) {
    totalN = Object.values(sources).reduce((acc, s) => acc + (s.n || 0), 0);
    const potN = Object.values(sources).reduce((acc, s) => acc + ((s.n || 0) * (s.potable_pct || 0) / 100), 0);
    distPot = totalN > 0 ? (potN / totalN * 100).toFixed(1) : 24.5;
  }
  const distPotStr = `${Number(distPot).toFixed(1)}%`;
  document.getElementById('selectedDistrictSub').textContent = `Total Samples: ${Number(totalN).toLocaleString()} | Potability Benchmark: ${distPotStr}`;

  const tbody = document.querySelector('#tableDistrictSources tbody');
  if (tbody) {
    const entries = Object.entries(sources).filter(([k]) => !selectedSource || k === selectedSource);
    tbody.innerHTML = entries.map(([srcKey, s]) => `
      <tr class="clickable-source-row" data-source="${srcKey}" style="cursor:pointer;" title="Click to view all ${srcKey.replace(/_/g, ' ')} samples in ${districtName}">
        <td><strong>${srcKey.replace(/_/g, ' ')}</strong></td>
        <td>${s.n || '–'}</td>
        <td><span class="badge ${s.potable_pct > 25 ? 'badge-good' : 'badge-poor'}">${s.potable_pct || '–'}%</span></td>
        <td>${s.stats?.pH?.mean || '–'}</td>
        <td>${s.stats?.Turbidity_NTU?.mean || '–'} NTU</td>
      </tr>
    `).join('');

    tbody.querySelectorAll('.clickable-source-row').forEach((row) => {
      row.addEventListener('click', () => {
        const srcKey = row.dataset.source;
        const totalN = sources?.[srcKey]?.n;
        loadDistrictSourceSamples(districtName, srcKey, totalN);
      });
    });
  }

  // Render All 9 Water Quality Parameters for the selected district / source
  const allParamsBox = document.getElementById('districtAllParamsBox');
  if (allParamsBox) {
    const paramMeta = [
      ['pH', 'pH', ''],
      ['Hardness_mgL', 'Hardness', ' mg/L'],
      ['TDS_mgL', 'TDS', ' mg/L'],
      ['Chloramines_mgL', 'Chloramines', ' mg/L'],
      ['Sulfate_mgL', 'Sulfate', ' mg/L'],
      ['Conductivity_uScm', 'Conductivity', ' µS/cm'],
      ['Organic_Carbon_mgL', 'Organic Carbon', ' mg/L'],
      ['Trihalomethanes_ugL', 'Trihalomethanes', ' µg/L'],
      ['Turbidity_NTU', 'Turbidity', ' NTU']
    ];
    const activeSources = Object.entries(sources)
      .filter(([k]) => !selectedSource || k === selectedSource)
      .map(([, s]) => s);

    allParamsBox.innerHTML = paramMeta.map(([key, label, unit]) => {
      let totalW = 0;
      let weightedSum = 0;
      activeSources.forEach((s) => {
        const val = s.stats?.[key]?.mean;
        const n = s.n || 0;
        if (val != null && Number.isFinite(Number(val)) && n > 0) {
          weightedSum += Number(val) * n;
          totalW += n;
        }
      });
      const avg = totalW > 0 ? (weightedSum / totalW).toFixed(2) : '–';
      return `<div class="fact-box"><small>${label}</small><b>${avg}${avg !== '–' ? unit : ''}</b></div>`;
    }).join('');
  }

  // Hide previous source samples table until a source row is clicked (or auto-load if selectedSource is set)
  const samplesWrap = document.getElementById('districtSourceSamplesWrap');
  if (samplesWrap) {
    if (selectedSource) {
      loadDistrictSourceSamples(districtName, selectedSource);
    } else {
      samplesWrap.style.display = 'none';
    }
  }

  const ctx = document.getElementById('chartDistrictMonthly')?.getContext('2d');
  if (ctx) {
    if (AppState.charts.districtMonthly) AppState.charts.districtMonthly.destroy();
    const months = AppState.datasetOverview?.months || [];
    const monthlyAverages = [];
    const numMonths = months.length;

    for (let mIdx = 0; mIdx < numMonths; mIdx++) {
      let mTotalN = 0;
      let mPotN = 0;
      Object.values(sources).forEach(src => {
        if (src.monthly && Array.isArray(src.monthly.n) && src.monthly.n[mIdx] != null) {
          const count = src.monthly.n[mIdx];
          const pct = src.monthly.potable_pct?.[mIdx] || 0;
          mTotalN += count;
          mPotN += (count * pct / 100);
        }
      });
      if (mTotalN > 0) {
        monthlyAverages.push(Number((mPotN / mTotalN * 100).toFixed(1)));
      } else {
        monthlyAverages.push(Number(distPot) || 24.5);
      }
    }

    AppState.charts.districtMonthly = new Chart(ctx, {
      type: 'line',
      data: {
        labels: months,
        datasets: [{
          label: `${districtName} Potability %`,
          data: monthlyAverages,
          borderColor: '#0891b2',
          backgroundColor: 'rgba(8, 145, 178, 0.08)',
          fill: true,
          tension: 0.3
        }]
      },
      options: {
        responsive: true,
        maintainAspectRatio: false,
        scales: {
          y: { min: 0, max: 100, title: { display: true, text: 'Potability %' } }
        }
      }
    });
  }
}

/* ==========================================================================
   INDIVIDUAL & BULK SAMPLE SCREENING
   ========================================================================== */
function setupSampleAnalysisEvents() {
  const btnInd = document.getElementById('btnModeIndividual');
  const btnBulk = document.getElementById('btnModeBulk');
  const btnBrowse = document.getElementById('btnModeBrowse');
  const pInd = document.getElementById('panelIndividualTest');
  const pBulk = document.getElementById('panelBulkTest');
  const pBrowse = document.getElementById('panelBrowseSamples');

  btnInd?.addEventListener('click', () => {
    btnInd.className = 'btn btn-primary';
    btnBulk.className = 'btn btn-secondary';
    btnBrowse.className = 'btn btn-secondary';
    pInd.hidden = false;
    pBulk.hidden = true;
    pBrowse.hidden = true;
  });

  btnBulk?.addEventListener('click', () => {
    btnInd.className = 'btn btn-secondary';
    btnBulk.className = 'btn btn-primary';
    btnBrowse.className = 'btn btn-secondary';
    pInd.hidden = true;
    pBulk.hidden = false;
    pBrowse.hidden = true;
  });

  btnBrowse?.addEventListener('click', () => {
    btnInd.className = 'btn btn-secondary';
    btnBulk.className = 'btn btn-secondary';
    btnBrowse.className = 'btn btn-primary';
    pInd.hidden = true;
    pBulk.hidden = true;
    pBrowse.hidden = false;
  });

  document.getElementById('btnFillDemoNormal')?.addEventListener('click', () => {
    fillSampleInputs({
      pH: 7.2, Hardness_mgL: 180, TDS_mgL: 12000, Chloramines_mgL: 5.5,
      Sulfate_mgL: 300, Conductivity_uScm: 450, Organic_Carbon_mgL: 12,
      Trihalomethanes_ugL: 65, Turbidity_NTU: 3.5
    });
  });

  document.getElementById('btnFillDemoAnomaly')?.addEventListener('click', () => {
    fillSampleInputs({
      pH: 7.3, Hardness_mgL: 120, TDS_mgL: 1800, Chloramines_mgL: 2.1,
      Sulfate_mgL: 150, Conductivity_uScm: 320, Organic_Carbon_mgL: 8.5,
      Trihalomethanes_ugL: 35, Turbidity_NTU: 1.8
    });
  });

  document.getElementById('btnFillDemoViolation')?.addEventListener('click', () => {
    fillSampleInputs({
      pH: 9.1, Hardness_mgL: 290, TDS_mgL: 28000, Chloramines_mgL: 9.2,
      Sulfate_mgL: 420, Conductivity_uScm: 580, Organic_Carbon_mgL: 22,
      Trihalomethanes_ugL: 92, Turbidity_NTU: 8.9
    });
  });

  const form = document.getElementById('formSampleAnalysis');
  form?.addEventListener('submit', async (e) => {
    e.preventDefault();
    const btn = document.getElementById('btnSubmitSample');
    btn.disabled = true;
    btn.innerHTML = 'Analyzing...';

    const payload = {
      district: document.getElementById('sampleDistrict').value || "Hyderabad",
      water_source: document.getElementById('sampleSource').value || "Municipal_Tap",
      measurements: {
        pH: parseFloat(document.getElementById('in_pH').value),
        Hardness_mgL: parseFloat(document.getElementById('in_Hardness_mgL').value),
        TDS_mgL: parseFloat(document.getElementById('in_TDS_mgL').value),
        Chloramines_mgL: parseFloat(document.getElementById('in_Chloramines_mgL').value),
        Sulfate_mgL: parseFloat(document.getElementById('in_Sulfate_mgL').value),
        Conductivity_uScm: parseFloat(document.getElementById('in_Conductivity_uScm').value),
        Organic_Carbon_mgL: parseFloat(document.getElementById('in_Organic_Carbon_mgL').value),
        Trihalomethanes_ugL: parseFloat(document.getElementById('in_Trihalomethanes_ugL').value),
        Turbidity_NTU: parseFloat(document.getElementById('in_Turbidity_NTU').value)
      }
    };

    try {
      const res = await fetch('/api/analyze', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload)
      });
      const data = await res.json();
      if (!res.ok || !data.analysis) {
        const msg = (data.error && data.error.message) || data.error || data.message || ("HTTP " + res.status);
        throw new Error(msg);
      }
      displayAnalysisResults(data);
    } catch (err) {
      alert("Error analyzing sample: " + err.message);
    } finally {
      btn.disabled = false;
      btn.innerHTML = '<span>⚡</span> Execute Live ML Analysis';
    }
  });

  const fileInput = document.getElementById('inputCsvFile');
  const btnBatch = document.getElementById('btnExecuteBatch');
  fileInput?.addEventListener('change', (e) => {
    const file = e.target.files[0];
    if (file) {
      document.getElementById('labelSelectedFileName').textContent = file.name;
      btnBatch.disabled = false;
    }
  });

  btnBatch?.addEventListener('click', async () => {
    const file = fileInput.files[0];
    if (!file) return;

    btnBatch.disabled = true;
    btnBatch.innerHTML = 'Processing CSV...';

    const formData = new FormData();
    formData.append('csv_file', file);

    try {
      const res = await fetch('/api/batch-upload', { method: 'POST', body: formData });
      const data = await res.json();
      displayBatchResults(data);
    } catch (err) {
      alert("Error in batch screening: " + err.message);
    } finally {
      btnBatch.disabled = false;
      btnBatch.innerHTML = '<span>⚡</span> Process Batch Analysis';
    }
  });

  document.getElementById('btnDownloadSampleCsv')?.addEventListener('click', () => {
    const csvContent = "Sample_ID,District,Water_Source,pH,Hardness_mgL,TDS_mgL,Chloramines_mgL,Sulfate_mgL,Conductivity_uScm,Organic_Carbon_mgL,Trihalomethanes_ugL,Turbidity_NTU\n" +
      "SAMPLE-001,Hyderabad,Municipal_Tap,7.2,180,12000,5.5,300,450,12,65,3.5\n" +
      "SAMPLE-002,Sangareddy,Lake,8.9,280,24000,8.5,380,520,19,85,7.5\n" +
      "SAMPLE-003,Ranga Reddy,Borewell,7.4,140,2200,2.5,180,310,8.2,38,1.9\n";
    const blob = new Blob([csvContent], { type: 'text/csv' });
    const url = window.URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = "telangana_water_samples_template.csv";
    a.click();
  });
}

function fillSampleInputs(values) {
  Object.entries(values).forEach(([k, v]) => {
    const el = document.getElementById(`in_${k}`);
    if (el) el.value = v;
  });
}

function displayAnalysisResults(data) {
  const card = document.getElementById('analysisResultCard');
  card.hidden = false;

  const an = data.analysis;
  const safety = an.safety_assessment || {};
  const safetyStatus = safety.status || 'NORMAL';
  const isPotable = an.classification.predicted_label === 'potable';
  const isAnomaly = Boolean(an.anomaly_detection?.is_anomaly);
  const isUnreliableAnomaly = an.anomaly_detection?.status === 'unreliable_due_to_missing_inputs';
  const safeEsc = typeof esc === 'function' ? esc : (s) => String(s ?? '');

  document.getElementById('resSampleTitle').textContent = `Evaluation Report: ${data.sample_id}`;

  const safetyBadgeClass =
    safetyStatus === 'CONFIRMED_VIOLATION' ? 'badge-critical'
      : safetyStatus === 'POTENTIAL_QUALITY_CONCERN' ? 'badge-poor'
      : safetyStatus === 'ANOMALOUS' ? 'badge-warn'
      : 'badge-good';
  const safetyLabel = safetyStatus === 'NORMAL'
    ? 'No BIS concern (not a safety certificate)'
    : safetyStatus.replace(/_/g, ' ');

  document.getElementById('resBadgeStatus').innerHTML = `<span class="badge ${safetyBadgeClass}" style="font-size:13px; padding:6px 12px;">${safeEsc(safetyLabel)}</span>`;
  const valSafetyBadge = document.getElementById('valSafetyBadge');
  if (valSafetyBadge) {
    valSafetyBadge.className = `badge ${safetyBadgeClass}`;
    valSafetyBadge.textContent = safetyLabel;
  }
  const valSafetyReason = document.getElementById('valSafetyReason');
  if (valSafetyReason) {
    valSafetyReason.textContent = safety.reason || '';
  }

  const violations = safety.violations || [];
  const concerns = safety.potential_concerns || [];
  const within = safety.within_limits || [];
  const notEval = safety.not_evaluated || [];

  const elConf = document.getElementById('valConfirmedCount');
  if (elConf) elConf.textContent = String(violations.length);
  const elConc = document.getElementById('valConcernsCount');
  if (elConc) elConc.textContent = String(concerns.length);
  const elWith = document.getElementById('valWithinCount');
  if (elWith) elWith.textContent = `${within.length} ok`;
  const elNotEval = document.getElementById('subNotEvalCount');
  if (elNotEval) elNotEval.textContent = `${notEval.length} not evaluated`;

  const breakdownEl = document.getElementById('safetyParameterBreakdown');
  if (breakdownEl) {
    const parts = [];
    if (violations.length) {
      parts.push(`<div><strong style="color:#991b1b;">Confirmed Violations:</strong> ${violations.map(v => `${safeEsc(v.parameter)} (${safeEsc(v.value)} ${safeEsc(v.unit)})`).join(', ')}</div>`);
    }
    if (concerns.length) {
      parts.push(`<div><strong style="color:#b45309;">Potential Concerns:</strong> ${concerns.map(c => `${safeEsc(c.parameter)} (${safeEsc(c.value)} ${safeEsc(c.unit)})`).join(', ')}</div>`);
    }
    if (within.length) {
      parts.push(`<div><strong style="color:#065f46;">Within Limits:</strong> ${within.map(p => safeEsc(p)).join(', ')}</div>`);
    }
    if (notEval.length) {
      parts.push(`<div><strong style="color:var(--text-muted);">Not Evaluated:</strong> ${notEval.map(n => `${safeEsc(n.parameter)} (${safeEsc(n.reason)})`).join('; ')}</div>`);
    }
    breakdownEl.innerHTML = parts.join('');
  }

  // Secondary Panel: Statistical Context (Not a Safety Verdict)
  document.getElementById('valResPotability').textContent = an.classification?.predicted_label == null ? 'Dataset: –' : (isPotable ? 'Dataset: potable' : 'Dataset: not potable');
  document.getElementById('cardResClassification').className = `kpi-card ${isPotable ? 'kpi-teal' : 'kpi-warn'}`;
  document.getElementById('subResConfidence').textContent = `Confidence: ${an.classification?.confidence != null ? (an.classification.confidence * 100).toFixed(1) + '%' : '–'} (statistical context only)`;

  if (isUnreliableAnomaly) {
    document.getElementById('valResAnomaly').textContent = 'Insufficient data';
    document.getElementById('cardResAnomaly').className = 'kpi-card kpi-warn';
    document.getElementById('subResAnomalyScore').textContent = 'Unreliable due to >2 missing inputs';
  } else {
    document.getElementById('valResAnomaly').textContent = an.anomaly_detection?.is_anomaly == null ? '–' : (isAnomaly ? `Anomaly (${an.anomaly_detection.severity || '–'})` : 'Normal Pattern');
    document.getElementById('cardResAnomaly').className = `kpi-card ${isAnomaly ? 'kpi-warn' : 'kpi-good'}`;
    document.getElementById('subResAnomalyScore').textContent = `Percentile: ${an.anomaly_detection?.anomaly_score != null ? (an.anomaly_detection.anomaly_score * 100).toFixed(1) + '%' : '–'} (${an.anomaly_detection?.agreement || '–'})`;
  }

  // Populate model test performance & dataset caveat from AppState.modelInfo
  const testMetrics = AppState.modelInfo?.metrics?.classification?.test;
  const aucEl = document.getElementById('valModelPerfAuc');
  const perfDetEl = document.getElementById('subModelPerfDetail');
  if (aucEl && perfDetEl) {
    if (testMetrics) {
      const roc = testMetrics.roc_auc != null ? Number(testMetrics.roc_auc).toFixed(2) : '–';
      const recVal = testMetrics.at_0_5?.recall ?? testMetrics['at_0.5']?.recall;
      const rec = recVal != null ? Number(recVal).toFixed(2) : '–';
      const maj = testMetrics.majority_class_accuracy_baseline != null
        ? `${Math.round(Number(testMetrics.majority_class_accuracy_baseline) * 100)}%`
        : '–';
      aucEl.textContent = `ROC-AUC ${roc}`;
      perfDetEl.textContent = `Recall ${rec} @ 0.5 | Majority baseline ${maj}`;
    } else {
      aucEl.textContent = 'ROC-AUC –';
      perfDetEl.textContent = 'Recall – | Majority baseline –';
    }
  }
  const provEl = document.getElementById('dataProvenanceNotice');
  const caveats = AppState.modelInfo?.dataset?.caveats;
  if (provEl && Array.isArray(caveats) && caveats.length) {
    provEl.innerHTML = `<strong>Data Provenance Notice:</strong> Training labels are not derived from BIS IS 10500:2012 standards, and TDS/conductivity checks fail. ${safeEsc(caveats.join(' '))} ML outputs are illustrative statistical context only.`;
  }

  const clustDiag = AppState.modelInfo?.metrics?.clustering;
  const silVal = clustDiag?.test?.silhouette;
  const stabVal = clustDiag?.stability_ari_across_seeds;
  const clustQualityTxt = (silVal != null && stabVal != null)
    ? ((Number(silVal) < 0.25 || Number(stabVal) < 0.5)
      ? `weak & exploratory; silhouette ${Number(silVal).toFixed(3)}`
      : `silhouette ${Number(silVal).toFixed(3)}`)
    : 'exploratory clustering';
  document.getElementById('valResCluster').textContent = `PC1: ${an.pca?.pc1 != null ? Number(an.pca.pc1).toFixed(2) : '–'} | PC2: ${an.pca?.pc2 != null ? Number(an.pca.pc2).toFixed(2) : '–'}`;
  document.getElementById('subResPCA').textContent = `Cluster ${an.clustering?.cluster_id != null ? an.clustering.cluster_id : '–'} (${clustQualityTxt})`;

  document.getElementById('valResPriority').textContent = data.investigation.priority;
  document.getElementById('cardResPriority').className = `kpi-card ${data.investigation.priority === 'Critical' ? 'kpi-bad' : data.investigation.priority === 'High' ? 'kpi-warn' : 'kpi-teal'}`;
  document.getElementById('subResPriority').textContent = data.investigation.reason;

  ['NormalGood', 'AnomalyGood', 'NormalPoor', 'AnomalyPoor'].forEach(id => {
    document.getElementById(`cell${id}`)?.classList.remove('highlight');
  });
  const matrixBanner = document.getElementById('matrixInsufficientBanner');
  if (data.matrix_cell === 'Insufficient data' || isUnreliableAnomaly) {
    if (matrixBanner) {
      matrixBanner.style.display = 'block';
      matrixBanner.textContent = data.matrix_explanation || 'Insufficient data: statistical anomaly comparison is unreliable due to missing inputs.';
    }
  } else {
    if (matrixBanner) matrixBanner.style.display = 'none';
    if (!isAnomaly && isPotable) document.getElementById('cellNormalGood')?.classList.add('highlight');
    else if (isAnomaly && isPotable) document.getElementById('cellAnomalyGood')?.classList.add('highlight');
    else if (!isAnomaly && !isPotable) document.getElementById('cellNormalPoor')?.classList.add('highlight');
    else if (isAnomaly && !isPotable) document.getElementById('cellAnomalyPoor')?.classList.add('highlight');
  }

  renderShapChart(an.classification.explanation?.contributions || []);

  const treatList = document.getElementById('sampleTreatmentsList');
  if (data.treatments && data.treatments.length) {
    treatList.innerHTML = data.treatments.map(t => `
      <div class="card" style="border-left: 4px solid var(--teal-600); background:#fcfdfd;">
        <div style="display:flex; justify-content:space-between; align-items:flex-start;">
          <h5 style="font-size:15px; font-weight:700; color:var(--navy-900);">${t.problem}</h5>
          <span class="badge badge-neutral">${t.affected_parameters.join(', ')}</span>
        </div>
        <p style="font-size:13.5px; color:var(--teal-600); font-weight:600; margin-top:4px;">
          Recommended Approach: ${t.treatment_approach}
        </p>

        ${(t.possible_causes && t.possible_causes.length) ? `
        <div style="background:#fffbeb; border:1px solid #fef3c7; padding:8px 12px; border-radius:var(--radius-sm); margin:8px 0; font-size:12px;">
          <strong style="color:#b45309;">Identified Possible Causes:</strong>
          <ul style="margin:2px 0 0 16px; color:var(--text-main);">
            ${t.possible_causes.map(c => `<li>${c}</li>`).join('')}
          </ul>
        </div>` : ''}

        <p style="font-size:13px; color:var(--text-main); margin-top:6px;">
          <strong>Scientific Rationale:</strong> ${t.scientific_rationale || t.mechanism}
        </p>
        <div style="margin-top:8px;">
          <strong style="font-size:12.5px; color:var(--navy-900);">Treatment Procedure:</strong>
          <ol style="margin-left:20px; font-size:12.5px; color:var(--text-main); margin-top:4px;">
            ${(t.step_by_step_procedure || []).map(step => `<li>${step}</li>`).join('')}
          </ol>
        </div>
        <div style="background:#f1f5f9; padding:6px 10px; border-radius:var(--radius-sm); margin-top:8px; font-size:11.5px; color:var(--text-main);">
          <strong>Professional Verification Requirement:</strong> ${t.professional_verification_requirements || "Perform on-site jar testing and certified laboratory speciation."}
        </div>
        <div style="margin-top:8px; font-size:12px; color:var(--text-muted);">
          <span><strong>Engineering Limitations:</strong> ${t.limitations}</span> | 
          <span><strong>Verification Parameters:</strong> ${(t.verification_measurements || []).join(', ')}</span>
        </div>
      </div>
    `).join('');
  } else {
    treatList.innerHTML = `<div class="card" style="background:#f8fafc; color:var(--text-muted); font-size:13px;">
      All monitored parameters fall within acceptable operational thresholds. No corrective chemical interventions recommended.
    </div>`;
  }

  card.scrollIntoView({ behavior: 'smooth' });
}

function renderShapChart(contributions) {
  const ctx = document.getElementById('chartSampleShap')?.getContext('2d');
  if (!ctx) return;
  if (AppState.charts.shap) AppState.charts.shap.destroy();

  const labels = contributions.map(c => c.feature);
  const vals = contributions.map(c => c.shap_log_odds);
  const colors = vals.map(v => v >= 0 ? '#059669' : '#e11d48');

  AppState.charts.shap = new Chart(ctx, {
    type: 'bar',
    data: {
      labels,
      datasets: [{
        label: 'SHAP Contribution (log-odds)',
        data: vals,
        backgroundColor: colors,
        borderRadius: 4
      }]
    },
    options: {
      indexAxis: 'y',
      responsive: true,
      maintainAspectRatio: false,
      plugins: { legend: { display: false } }
    }
  });
}

function displayBatchResults(data) {
  const container = document.getElementById('batchResultsContainer');
  container.hidden = false;

  document.getElementById('batchKpiTotal').textContent = data.summary.processed_count;
  document.getElementById('batchKpiPotable').textContent = data.summary.potable_count;
  document.getElementById('batchKpiAnomalies').textContent = data.summary.anomalous_count;

  const tbody = document.querySelector('#tableBatchResults tbody');
  tbody.innerHTML = data.results.map(r => {
    const isPotable = r.analysis.classification.predicted_label === 'potable';
    const isAnomaly = r.analysis.anomaly_detection.is_anomaly;
    return `<tr>
      <td><strong>${r.sample_id}</strong></td>
      <td><span class="badge ${isPotable ? 'badge-good' : 'badge-poor'}">${r.analysis.classification?.predicted_label || '–'}</span></td>
      <td><span class="badge ${isAnomaly ? 'badge-warn' : 'badge-good'}">${r.analysis.anomaly_detection?.is_anomaly == null ? '–' : (isAnomaly ? 'Anomaly' : 'Normal')}</span></td>
      <td>Cluster ${r.analysis.clustering?.cluster_id != null ? r.analysis.clustering.cluster_id : '–'}</td>
      <td>${r.analysis.safety_assessment.status === 'NORMAL' ? 'No BIS concern (not a safety certificate)' : r.analysis.safety_assessment.status.replace(/_/g, ' ')}</td>
      <td><strong>${r.matrix_cell}</strong></td>
      <td><button class="btn btn-secondary btn-sm" onclick='viewBatchSampleDetail(${JSON.stringify(r)})'>Inspect</button></td>
    </tr>`;
  }).join('');
}

window.viewBatchSampleDetail = function(r) {
  fillSampleInputs(r.measurements);
  displayAnalysisResults({ sample_id: r.sample_id, analysis: r.analysis, matrix_cell: r.matrix_cell, investigation: { priority: "Moderate", reason: "Batch sample inspection." }, treatments: [] });
  document.getElementById('btnModeIndividual').click();
};

/* ==========================================================================
   BROWSE RECORDED SAMPLES
   ========================================================================== */
async function loadBrowseSamples(query = '') {
  try {
    const res = await fetch(`/api/samples?limit=15&search=${encodeURIComponent(query)}`);
    const data = await res.json();
    const tbody = document.querySelector('#tableBrowseSamples tbody');
    if (!tbody || !data.samples) return;

    tbody.innerHTML = data.samples.map(s => {
      const isPotable = s.potability_ground_truth === 1;
      return `<tr>
        <td><strong>${s.sample_code}</strong></td>
        <td>${esc(s.district_name || '–')}</td>
        <td>${esc(s.source_label || s.source_key || '–')}</td>
        <td>${s.sampling_date ? s.sampling_date.split('T')[0] : '–'}</td>
        <td>${s.pH ?? '–'}</td>
        <td>${s.Hardness_mgL ?? '–'}</td>
        <td>${s.TDS_mgL ?? '–'}</td>
        <td>${s.Turbidity_NTU ?? '–'}</td>
        <td><span class="badge ${isPotable ? 'badge-good' : 'badge-poor'}">${isPotable ? 'Potable' : 'Non-Potable'}</span></td>
        <td><button class="btn btn-secondary btn-sm" onclick='loadSampleToScreening(${JSON.stringify(s)})'>Load</button></td>
      </tr>`;
    }).join('');
  } catch (err) {
    console.error("Failed to load browse samples:", err);
  }
}

window.loadSampleToScreening = function(s) {
  fillSampleInputs({
    pH: s.pH || 7.0,
    Hardness_mgL: s.Hardness_mgL || 180,
    TDS_mgL: s.TDS_mgL || 12000,
    Chloramines_mgL: s.Chloramines_mgL || 5.0,
    Sulfate_mgL: s.Sulfate_mgL || 300,
    Conductivity_uScm: s.Conductivity_uScm || 430,
    Organic_Carbon_mgL: s.Organic_Carbon_mgL || 12,
    Trihalomethanes_ugL: s.Trihalomethanes_ugL || 60,
    Turbidity_NTU: s.Turbidity_NTU || 3.5
  });
  if (s.district_name) document.getElementById('sampleDistrict').value = s.district_name;
  document.getElementById('btnModeIndividual').click();
};

/* ==========================================================================
   FEATURES 3, 4, 5: SMART RESTORATION INTELLIGENCE
   ========================================================================== */
function setupRestorationEvents() {
  document.getElementById('btnRegisterRestoration')?.addEventListener('click', () => {
    openModal('modalRegisterProject');
  });

  document.getElementById('btnAddRestoMeasurement')?.addEventListener('click', () => {
    openModal('modalAddMeasurement');
  });

  document.getElementById('formRegisterRestoration')?.addEventListener('submit', async (e) => {
    e.preventDefault();
    const sel = document.getElementById('regWaterBodySelect');
    const opt = sel.options[sel.selectedIndex];
    const wbId = parseInt(sel.value);
    const distId = parseInt(opt.getAttribute('data-dist')) || 1;
    const srcId = parseInt(opt.getAttribute('data-src')) || 3;

    const payload = {
      water_body_id: wbId,
      water_body_name: opt.text.split(' (')[0],
      district_id: distId,
      water_source_id: srcId,
      start_date: document.getElementById('regStartDate').value,
      treatment_approach: document.getElementById('regTreatment').value,
      baseline_measurements: {
        pH: parseFloat(document.getElementById('reg_pH').value),
        Turbidity_NTU: parseFloat(document.getElementById('reg_Turbidity').value),
        Hardness_mgL: parseFloat(document.getElementById('reg_Hardness').value),
        TDS_mgL: parseFloat(document.getElementById('reg_TDS').value),
        Chloramines_mgL: parseFloat(document.getElementById('reg_Chloramines').value),
        Sulfate_mgL: parseFloat(document.getElementById('reg_Sulfate').value),
        Conductivity_uScm: parseFloat(document.getElementById('reg_Conductivity').value),
        Organic_Carbon_mgL: parseFloat(document.getElementById('reg_Organic_Carbon').value),
        Trihalomethanes_ugL: parseFloat(document.getElementById('reg_Trihalomethanes').value)
      }
    };

    try {
      const res = await fetch('/api/restoration/projects', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload)
      });
      const data = await res.json();
      if (data.success) {
        closeModal('modalRegisterProject');
        loadRestorationProjects();
        alert("Restoration activity successfully registered!");
      }
    } catch (err) {
      alert("Error saving project: " + err.message);
    }
  });

  document.getElementById('formAddRestoMeasurement')?.addEventListener('submit', async (e) => {
    e.preventDefault();
    const projectId = AppState.activeProjectId;
    const payload = {
      measurement_date: document.getElementById('mDate').value,
      milestone_name: document.getElementById('mMilestone').value,
      analyst_notes: document.getElementById('mNotes').value,
      measurements: {
        pH: parseFloat(document.getElementById('m_pH').value),
        Turbidity_NTU: parseFloat(document.getElementById('m_Turbidity').value),
        Hardness_mgL: parseFloat(document.getElementById('m_Hardness').value),
        TDS_mgL: parseFloat(document.getElementById('m_TDS').value),
        Chloramines_mgL: parseFloat(document.getElementById('m_Chloramines').value),
        Sulfate_mgL: parseFloat(document.getElementById('m_Sulfate').value),
        Conductivity_uScm: parseFloat(document.getElementById('m_Conductivity').value),
        Organic_Carbon_mgL: parseFloat(document.getElementById('m_Organic_Carbon').value),
        Trihalomethanes_ugL: parseFloat(document.getElementById('m_Trihalomethanes').value)
      }
    };

    try {
      const res = await fetch(`/api/restoration/projects/${projectId}/measurements`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload)
      });
      const data = await res.json();
      if (data.success) {
        closeModal('modalAddMeasurement');
        loadProjectDetails(projectId);
        loadAlerts();
        alert(`Measurement recorded! ${data.alerts_triggered} alert(s) generated.`);
      }
    } catch (err) {
      alert("Error adding measurement: " + err.message);
    }
  });
}

async function loadRestorationProjects() {
  try {
    const res = await fetch('/api/restoration/projects');
    const data = await res.json();
    AppState.restorationProjects = data.projects || [];

    const tbody = document.querySelector('#tableRestorationProjects tbody');
    if (tbody) {
      const eng = isEngineer();
      tbody.innerHTML = AppState.restorationProjects.map(p => `
        <tr>
          <td><strong>${p.project_code}</strong></td>
          <td>${esc(p.water_body_name)}</td>
          <td>${esc(p.district_name || '–')}</td>
          <td>${p.treatment_approach}</td>
          <td>${p.start_date ? p.start_date.split('T')[0] : '–'}</td>
          <td><span class="badge ${p.restoration_status === 'Improving' || p.restoration_status === 'Target Met' ? 'badge-good' : p.restoration_status === 'Deteriorating' ? 'badge-poor' : p.restoration_status === 'Stable' ? 'badge-teal' : 'badge-neutral'}">${p.restoration_status}</span></td>
          <td style="white-space:nowrap;">
            <button class="btn btn-secondary btn-sm" onclick="loadProjectDetails(${p.id})">Inspect</button>
            ${eng ? `<button class="btn btn-secondary btn-sm" onclick="openEditProjectModal(${p.id})">Edit</button>
            <button class="btn btn-secondary btn-sm" style="color:#e11d48;" onclick="confirmDeleteProject(${p.id}, '${String(p.water_body_name).replace(/'/g, "\\'")}')">Delete</button>` : ''}
          </td>
        </tr>
      `).join('');
    }

    if (AppState.restorationProjects.length) {
      loadProjectDetails(AppState.restorationProjects[0].id);
    }
  } catch (err) {
    console.error("Failed to load restoration projects:", err);
  }
}

window.loadProjectDetails = async function(projectId) {
  AppState.activeProjectId = projectId;
  try {
    const res = await fetch(`/api/restoration/projects/${projectId}`);
    const data = await res.json();
    if (!data.success) return;

    const p = data.project;
    const measurements = data.measurements || [];
    const tracking = data.parameter_tracking || {};
    const assessment = data.overall_assessment || {};

    document.getElementById('viewProjTitle').textContent = `${p.water_body_name} (${p.project_code})`;
    const recBy = p.created_by_name ? ` | Recorded by ${p.created_by_name}` : '';
    document.getElementById('viewProjApproach').textContent = `${p.treatment_approach} | Lead Agency: ${p.lead_agency || 'Unassigned / Not Specified'}${recBy}`;

    // Feature 5: Effectiveness Summary
    const badge = document.getElementById('restoAssessmentBadge');
    badge.textContent = assessment.outcome || "Evaluating";
    badge.className = `badge ${assessment.outcome?.includes('Significant') ? 'badge-good' : assessment.outcome?.includes('Deterioration') ? 'badge-critical' : 'badge-warn'}`;
    document.getElementById('restoAssessmentSummary').textContent = assessment.summary || "Trajectory under monitoring.";
    document.getElementById('restoWithinCount').textContent = `${assessment.within_target_count || 0} / 9`;
    document.getElementById('restoImprovingCount').textContent = assessment.improving_count || 0;
    document.getElementById('restoDeterioratingCount').textContent = assessment.deteriorating_count || 0;

    // Feature 3: Parameter-wise tracking table across all 9 chemicals
    const tbodyTracking = document.querySelector('#tableParamTracking tbody');
    if (tbodyTracking) {
      tbodyTracking.innerHTML = Object.values(tracking).map(item => {
        const pctStr = (item.percentage_change_vs_baseline !== null && item.percentage_change_vs_baseline !== undefined)
          ? ` (${item.percentage_change_vs_baseline > 0 ? '+' : ''}${item.percentage_change_vs_baseline}%)`
          : '';
        const badgeClass = (item.status === 'Improving' || item.status === 'Within target range')
          ? 'badge-good'
          : (item.status === 'Deteriorating' ? 'badge-critical' : 'badge-neutral');
        const compClass = item.is_within_target === true ? 'badge-good' : (item.is_within_target === false ? 'badge-poor' : 'badge-neutral');
        const compLabel = item.is_within_target === true ? 'Compliant' : (item.is_within_target === false ? 'Outside Target' : 'Not Evaluated');

        return `
        <tr>
          <td><strong>${item.parameter}</strong></td>
          <td>${item.baseline_value !== null && item.baseline_value !== undefined ? item.baseline_value : '–'}</td>
          <td>${item.previous_value !== null && item.previous_value !== undefined ? item.previous_value : '–'}</td>
          <td><strong>${item.latest_value !== null && item.latest_value !== undefined ? item.latest_value : '–'}</strong> ${item.unit}</td>
          <td>${item.target_range}</td>
          <td>
            <span class="badge ${badgeClass}">
              ${item.status}${pctStr}
            </span>
          </td>
          <td><span class="badge ${compClass}">${compLabel}</span></td>
        </tr>`;
      }).join('');
    }

    renderRestorationComparisonChart(p.baseline_measurements, p.current_measurements);
    renderRestorationTimelineChart(measurements);
    renderRestorationMilestones(measurements);
    loadProjectActivities(projectId);
  } catch (err) {
    console.error("Error loading project details:", err);
  }
};

function renderRestorationComparisonChart(baseline, current) {
  const ctx = document.getElementById('chartRestoParamComparison')?.getContext('2d');
  if (!ctx) return;
  if (AppState.charts.restoComp) AppState.charts.restoComp.destroy();

  const b = typeof baseline === 'string' ? JSON.parse(baseline) : baseline;
  const c = typeof current === 'string' ? JSON.parse(current) : current;

  AppState.charts.restoComp = new Chart(ctx, {
    type: 'bar',
    data: {
      labels: ['pH', 'Turbidity (NTU)', 'Chloramines (mg/L)', 'TOC (mg/L)', 'Hardness (x0.1)'],
      datasets: [
        {
          label: 'Baseline (T0)',
          data: [b.pH || 0, b.Turbidity_NTU || 0, b.Chloramines_mgL || 0, b.Organic_Carbon_mgL || 0, (b.Hardness_mgL || 0) * 0.1],
          backgroundColor: '#e11d48',
          borderRadius: 4
        },
        {
          label: 'Latest Reading',
          data: [c.pH || 0, c.Turbidity_NTU || 0, c.Chloramines_mgL || 0, c.Organic_Carbon_mgL || 0, (c.Hardness_mgL || 0) * 0.1],
          backgroundColor: '#059669',
          borderRadius: 4
        }
      ]
    },
    options: {
      responsive: true,
      maintainAspectRatio: false
    }
  });
}

function renderRestorationTimelineChart(measurements) {
  const ctx = document.getElementById('chartRestoTimeline')?.getContext('2d');
  if (!ctx) return;
  if (AppState.charts.restoTime) AppState.charts.restoTime.destroy();

  const labels = measurements.map(m => m.milestone_name ? m.milestone_name.split(' - ')[0] : m.measurement_date.split('T')[0]);
  const turbidity = measurements.map(m => m.Turbidity_NTU);
  const ph = measurements.map(m => m.pH);

  AppState.charts.restoTime = new Chart(ctx, {
    type: 'line',
    data: {
      labels,
      datasets: [
        {
          label: 'Turbidity (NTU)',
          data: turbidity,
          borderColor: '#0891b2',
          tension: 0.3,
          yAxisID: 'y'
        },
        {
          label: 'pH Level',
          data: ph,
          borderColor: '#10b981',
          tension: 0.3,
          yAxisID: 'y1'
        }
      ]
    },
    options: {
      responsive: true,
      maintainAspectRatio: false,
      scales: {
        y: { type: 'linear', position: 'left', title: { display: true, text: 'Turbidity (NTU)' } },
        y1: { type: 'linear', position: 'right', grid: { drawOnChartArea: false }, title: { display: true, text: 'pH' } }
      }
    }
  });
}

function renderRestorationMilestones(measurements) {
  const el = document.getElementById('projectTimeline');
  if (!el) return;

  el.innerHTML = measurements.map(m => `
    <div class="timeline-step">
      <span class="step-date">${m.measurement_date ? m.measurement_date.split('T')[0] : '–'}</span>
      <span class="step-title">${m.milestone_name || 'Monitoring Audit'}</span>
      <div class="step-body">
        <strong>pH:</strong> ${m.pH} | <strong>Turbidity:</strong> ${m.Turbidity_NTU} NTU | <strong>Hardness:</strong> ${m.Hardness_mgL} mg/L | <strong>TDS:</strong> ${m.TDS_mgL} mg/L
        <br/><em>${m.analyst_notes ? m.analyst_notes : 'No analyst notes recorded.'}</em>
      </div>
    </div>
  `).join('');
}

/* ==========================================================================
   FEATURE 4: ADAPTIVE DETERIORATION ALERTS
   ========================================================================== */
async function loadAlerts() {
  try {
    const res = await fetch('/api/alerts');
    const data = await res.json();
    const badge = document.getElementById('navAlertBadge');
    if (badge && data.alerts) {
      badge.textContent = data.alerts.length || 0;
      badge.style.display = data.alerts.length > 0 ? 'flex' : 'none';
    }
    const list = document.getElementById('alertsList');
    if (!list) return;

    if (!data.alerts || !data.alerts.length) {
      list.innerHTML = `<div class="card" style="color:var(--text-muted); font-size:13px;">No active alerts recorded. All systems within threshold.</div>`;
      return;
    }

    list.innerHTML = data.alerts.map(a => {
      const altOptions = typeof a.alternative_options === 'string' ? JSON.parse(a.alternative_options) : (a.alternative_options || []);
      const nextM = typeof a.next_measurements === 'string' ? JSON.parse(a.next_measurements) : (a.next_measurements || []);

      return `
        <div class="alert-item severity-${a.severity}">
          <span class="alert-icon">⚠️</span>
          <div class="alert-content">
            <div style="display:flex; justify-content:space-between; align-items:center;">
              <h4>${a.message}</h4>
              <span class="badge ${a.severity === 'Critical' ? 'badge-critical' : a.severity === 'High' ? 'badge-high' : 'badge-warn'}">
                ${a.severity}
              </span>
            </div>
            
            ${a.possible_causes ? `
              <p style="font-size:13px; color:var(--rose-600); margin-top:6px;">
                <strong>Possible Chemical / Mechanical Causes:</strong> ${a.possible_causes}
              </p>
            ` : ''}

            <p style="margin-top:6px;"><strong>Engineering Recommendation:</strong> ${a.recommendation}</p>

            ${altOptions.length ? `
              <div style="margin-top:8px; font-size:12.5px; background:#f8fafc; padding:8px; border-radius:var(--radius-sm);">
                <strong>Suggested Alternative Treatment Procedures for Qualified Review:</strong>
                <ul style="margin-left:20px; margin-top:4px;">
                  ${altOptions.map(opt => `<li>${opt}</li>`).join('')}
                </ul>
              </div>
            ` : ''}

            <div class="alert-meta">
              <span><strong>Water Body:</strong> ${a.water_body_name || '–'}</span>
              <span><strong>Target Limit:</strong> ${a.target_limit || '–'}</span>
              <span><strong>Recorded:</strong> ${a.current_value} (Prev: ${a.previous_value})</span>
              ${nextM.length ? `<span><strong>Next Sampling Target:</strong> ${nextM.join(', ')}</span>` : ''}
              <span><strong>Status:</strong> ${a.is_resolved
                ? `Reviewed${a.resolved_by_name ? ` by ${a.resolved_by_name}` : ''}${isEngineer() ? ` <button class="btn btn-secondary btn-sm" onclick="reopenAlert(${a.id})">Reopen</button>` : ''}`
                : (isEngineer()
                  ? `<button class="btn btn-secondary btn-sm" onclick="resolveAlert(${a.id})">Mark Reviewed</button>`
                  : 'Open (Engineer review required)')}
              ${isEngineer() ? ` <button class="btn btn-secondary btn-sm" style="color:#e11d48;" onclick="confirmDeleteAlert(${a.id})">Delete</button>` : ''}
              </span>
            </div>
          </div>
        </div>
      `;
    }).join('');
  } catch (err) {
    console.error("Failed to load alerts:", err);
  }
}

window.resolveAlert = async function(alertId) {
  try {
    const res = await fetch(`/api/alerts/${alertId}/resolve`, { method: 'POST' });
    const data = await res.json();
    if (res.ok && data.success) {
      showToast('Alert marked as reviewed.', 'success');
      loadAlerts();
    } else if (data.error) {
      showToast(data.error?.message || data.error, 'error');
    }
  } catch (err) {
    showToast("Error resolving alert: " + err.message, 'error');
  }
};

window.reopenAlert = async function(alertId) {
  try {
    const res = await fetch(`/api/alerts/${alertId}/reopen`, { method: 'POST' });
    const data = await res.json();
    if (res.ok && data.success) {
      showToast('Alert reopened.', 'info');
      loadAlerts();
    }
  } catch (err) {
    showToast("Error reopening alert: " + err.message, 'error');
  }
};

window.confirmDeleteAlert = function(alertId) {
  openConfirmDelete('Delete Alert', 'Are you sure you want to permanently delete this alert?', async () => {
    const res = await fetch(`/api/alerts/${alertId}`, { method: 'DELETE' });
    const data = await res.json();
    if (res.ok && data.success) {
      showToast('Alert deleted.', 'success');
      loadAlerts();
    }
  });
};

window.openEditProjectModal = function(projectId) {
  const p = AppState.restorationProjects.find(x => x.id === projectId);
  if (!p) return;
  document.getElementById('editProjectId').value = p.id;
  document.getElementById('editProjName').value = p.water_body_name || '';
  document.getElementById('editProjTreatment').value = p.treatment_approach || '';
  document.getElementById('editProjAgency').value = p.lead_agency || '';
  document.getElementById('editProjTargetDate').value = p.target_completion_date ? p.target_completion_date.split('T')[0] : '';
  document.getElementById('editProjNotes').value = p.notes || '';
  openModal('modalEditProject');
};

window.confirmDeleteProject = function(projectId, name) {
  openConfirmDelete('Delete Restoration Project', `Delete "${name}"? This will permanently remove the project and all its cascaded measurements, activities, and alerts.`, async () => {
    const res = await fetch(`/api/restoration/projects/${projectId}`, { method: 'DELETE' });
    const data = await res.json();
    if (res.ok && data.success) {
      showToast(`Deleted project (${data.deleted.measurements} measurements, ${data.deleted.activities} activities, ${data.deleted.alerts} alerts removed).`, 'success');
      await loadRestorationProjects();
      loadAlerts();
      loadLeaderboard();
      loadCleaningDashboard();
    }
  });
};

/* ==========================================================================
   ML LABORATORY & PCA CHARTS
   ========================================================================== */
async function initMLCharts() {
  const info = AppState.modelInfo;

  // 1. Candidate Comparison Chart (from real model validation)
  const ctxCand = document.getElementById('chartModelComparison')?.getContext('2d');
  if (ctxCand && info?.metrics?.classification?.candidates_validation_roc_auc) {
    const cands = info.metrics.classification.candidates_validation_roc_auc;
    new Chart(ctxCand, {
      type: 'bar',
      data: {
        labels: Object.keys(cands),
        datasets: [{
          label: 'Validation ROC-AUC',
          data: Object.values(cands),
          backgroundColor: ['#059669', '#0891b2', '#94a3b8'],
          borderRadius: 4
        }]
      },
      options: {
        responsive: true,
        maintainAspectRatio: false,
        scales: { y: { min: 0.5, max: 0.8 } }
      }
    });
  }

  // 2. PCA Explained Variance Ratio Chart (from real fitted PCA model)
  const ctxPca = document.getElementById('chartPcaVariance')?.getContext('2d');
  if (ctxPca && info?.metrics?.pca?.explained_variance_ratio) {
    const ratios = info.metrics.pca.explained_variance_ratio;
    new Chart(ctxPca, {
      type: 'bar',
      data: {
        labels: ratios.map((_, i) => `PC${i + 1}`),
        datasets: [{
          label: 'Explained Variance Ratio (%)',
          data: ratios.map(v => Number((v * 100).toFixed(1))),
          backgroundColor: '#0891b2',
          borderRadius: 4
        }]
      },
      options: {
        responsive: true,
        maintainAspectRatio: false
      }
    });
  }

  // 3. 2D Principal Component Space Scatter Plot (from real reference points)
  const ctxPcaScatter = document.getElementById('chartPcaScatter')?.getContext('2d');
  if (ctxPcaScatter) {
    try {
      const res = await fetch('/api/reference/pca');
      const data = await res.json();
      const points = data.points || [];
      const normalPoints = points.filter(p => p.cluster === 0).slice(0, 200).map(p => ({ x: p.pc1, y: p.pc2 }));
      const cluster1Points = points.filter(p => p.cluster === 1).slice(0, 200).map(p => ({ x: p.pc1, y: p.pc2 }));

      new Chart(ctxPcaScatter, {
        type: 'scatter',
        data: {
          datasets: [
            { label: 'Cluster 0 (Moderate Salinity)', data: normalPoints, backgroundColor: '#0891b2' },
            { label: 'Cluster 1 (High Mineral / Saline)', data: cluster1Points, backgroundColor: '#7c3aed' }
          ]
        },
        options: {
          responsive: true,
          maintainAspectRatio: false
        }
      });
    } catch (e) {
      console.error("Failed to load reference PCA scatter:", e);
    }
  }

  // 4. Cluster Partition Distribution (from live DB sample_analyses)
  const ctxCluster = document.getElementById('chartClusterDist')?.getContext('2d');
  if (ctxCluster) {
    try {
      const res = await fetch('/api/analytics/clusters');
      const data = await res.json();
      const clusters = data.clusters || [];
      new Chart(ctxCluster, {
        type: 'pie',
        data: {
          labels: clusters.map(c => `Cluster ${c.cluster_id} (${c.cluster_id === 0 ? 'Moderate Salinity' : 'High Mineral'})`),
          datasets: [{
            data: clusters.map(c => c.count),
            backgroundColor: ['#0891b2', '#7c3aed']
          }]
        },
        options: {
          responsive: true,
          maintainAspectRatio: false
        }
      });
    } catch (e) {
      console.error("Failed to load cluster analytics:", e);
    }
  }

  // 5. Anomaly Detection Agreement (from live DB sample_analyses or full dataset fallback)
  const ctxAnomaly = document.getElementById('chartAnomalyAgreement')?.getContext('2d');
  if (ctxAnomaly) {
    try {
      const res = await fetch('/api/analytics/anomalies');
      const data = await res.json();
      const aggs = data.agreements || [];
      const labelMap = {
        all_three: 'All Three Agree (IF + LOF + Robust Z)',
        both: 'IF + LOF Agree',
        'if+robust_z': 'IF + Robust Z',
        'lof+robust_z': 'LOF + Robust Z',
        isolation_forest_only: 'Isolation Forest Only',
        lof_only: 'LOF Only (Local Density Shift)',
        robust_z_only: 'Robust Z-Score Only',
        neither: 'Typical (Non-Anomaly)',
      };
      const colorMap = {
        all_three: '#be123c',
        both: '#e11d48',
        'if+robust_z': '#f97316',
        'lof+robust_z': '#a855f7',
        isolation_forest_only: '#f59e0b',
        lof_only: '#0891b2',
        robust_z_only: '#10b981',
        neither: '#64748b',
      };
      const fallbackPalette = ['#0284c7', '#6366f1', '#ec4899', '#84cc16', '#14b8a6'];
      new Chart(ctxAnomaly, {
        type: 'doughnut',
        data: {
          labels: aggs.map(a => labelMap[a.anomaly_agreement] || String(a.anomaly_agreement || 'Unknown').replace(/_/g, ' ')),
          datasets: [{
            data: aggs.map(a => a.count),
            backgroundColor: aggs.map((a, idx) => colorMap[a.anomaly_agreement] || fallbackPalette[idx % fallbackPalette.length])
          }]
        },
        options: {
          responsive: true,
          maintainAspectRatio: false
        }
      });
    } catch (e) {
      console.error("Failed to load anomaly agreements:", e);
    }
  }

  // 6. Global SHAP Feature Importances (from real model metrics)
  const ctxGlobalShap = document.getElementById('chartGlobalShap')?.getContext('2d');
  if (ctxGlobalShap && info?.metrics?.classification?.shap_mean_abs_val) {
    const shapMap = info.metrics.classification.shap_mean_abs_val;
    const sorted = Object.entries(shapMap).sort((a, b) => b[1] - a[1]);
    new Chart(ctxGlobalShap, {
      type: 'bar',
      data: {
        labels: sorted.map(s => s[0]),
        datasets: [{
          label: 'Mean |SHAP Value| (Impact on Model Log-Odds)',
          data: sorted.map(s => s[1]),
          backgroundColor: '#0891b2',
          borderRadius: 4
        }]
      },
      options: {
        indexAxis: 'y',
        responsive: true,
        maintainAspectRatio: false
      }
    });
  }

  // Populate Cluster Profiles Table dynamically from Live Model Metrics
  const clusterMeta = AppState.modelInfo?.metrics?.clustering;
  const clusterProfiles = clusterMeta?.profiles;
  const tableBody = document.querySelector('#tableClusterProfiles tbody');
  if (tableBody && Array.isArray(clusterProfiles) && clusterProfiles.length >= 2) {
    const c0 = clusterProfiles[0];
    const c1 = clusterProfiles[1];
    tableBody.innerHTML = `
      <tr><td>Share of Samples</td><td>${(c0.share * 100).toFixed(1)}%</td><td>${(c1.share * 100).toFixed(1)}%</td></tr>
      <tr><td>Potability Rate</td><td>${(c0.potable_rate * 100).toFixed(1)}%</td><td>${(c1.potable_rate * 100).toFixed(1)}%</td></tr>
      <tr><td>Mean pH</td><td>${c0.mean.pH.toFixed(2)}</td><td>${c1.mean.pH.toFixed(2)}</td></tr>
      <tr><td>Mean Hardness (mg/L)</td><td>${c0.mean.Hardness_mgL.toFixed(1)}</td><td>${c1.mean.Hardness_mgL.toFixed(1)}</td></tr>
      <tr><td>Mean TDS (mg/L)</td><td>${Math.round(c0.mean.TDS_mgL).toLocaleString()}</td><td>${Math.round(c1.mean.TDS_mgL).toLocaleString()}</td></tr>
      <tr><td>Mean Turbidity (NTU)</td><td>${c0.mean.Turbidity_NTU.toFixed(2)}</td><td>${c1.mean.Turbidity_NTU.toFixed(2)}</td></tr>
      <tr><td>Mean Chloramines (mg/L)</td><td>${c0.mean.Chloramines_mgL.toFixed(2)}</td><td>${c1.mean.Chloramines_mgL.toFixed(2)}</td></tr>
      <tr><td>Mean Sulfate (mg/L)</td><td>${c0.mean.Sulfate_mgL.toFixed(1)}</td><td>${c1.mean.Sulfate_mgL.toFixed(1)}</td></tr>
      <tr><td>Sample Size (Trained Cloud)</td><td>${c0.size.toLocaleString()}</td><td>${c1.size.toLocaleString()}</td></tr>
    `;
  }

  // Cluster diagnostics (k selection, stability, potability agreement, dynamic plain-language caveat)
  if (clusterMeta) {
    const sil = Number(clusterMeta.test?.silhouette ?? 0);
    const stab = Number(clusterMeta.stability_ari_across_seeds ?? 0);
    const potAri = Number(clusterMeta.agreement_with_label_diagnostic?.adjusted_rand_vs_potability ?? 0);
    const potNmi = Number(clusterMeta.agreement_with_label_diagnostic?.nmi_vs_potability ?? 0);
    const isWeak = sil < 0.25 || stab < 0.5;
    const banner = document.getElementById('clusterQualityCaveatBanner');
    if (banner) {
      banner.innerHTML = isWeak
        ? `<strong>Clustering Caveat (Weak &amp; Exploratory):</strong> Test silhouette is ${sil.toFixed(3)} (&lt; 0.25) and seed stability ARI is ${stab.toFixed(3)} (&lt; 0.50). Agreement with Potability is ARI ${potAri.toFixed(3)} (NMI ${potNmi.toFixed(3)}). These clusters are weak, exploratory partitions of a continuous cloud, not distinct water types.`
        : `<strong>Clustering Diagnostics:</strong> Test silhouette is ${sil.toFixed(3)}, seed stability ARI is ${stab.toFixed(3)}, and agreement with Potability is ARI ${potAri.toFixed(3)}.`;
    }
    const elSil = document.getElementById('valClusterSil');
    if (elSil) elSil.textContent = `k=${clusterMeta.k} (${sil.toFixed(3)})`;
    const elStab = document.getElementById('valClusterStab');
    if (elStab) elStab.textContent = stab.toFixed(3);
    const elPot = document.getElementById('valClusterPot');
    if (elPot) elPot.textContent = `${potAri.toFixed(3)} / ${potNmi.toFixed(3)}`;

    const kBody = document.getElementById('tableClusterKBody');
    if (kBody && clusterMeta.k_selection_silhouette) {
      kBody.innerHTML = Object.entries(clusterMeta.k_selection_silhouette)
        .map(([k, s]) => `<tr><td>k = ${k}${Number(k) === clusterMeta.k ? ' (Selected)' : ''}</td><td>${Number(s).toFixed(4)}</td></tr>`)
        .join('');
    }
  }

  // ML Lab metrics (ROC-AUC, PR-AUC, confusion matrix, grouped/temporal splits, SHAP vs permutation)
  const clsMeta = info?.metrics?.classification;
  if (clsMeta) {
    const t = clsMeta.test || {};
    const m05 = t['at_0.5'] || {};
    const grp = clsMeta.grouped_by_district || {};
    const tmp = clsMeta.temporal_split || {};
    const setTxt = (id, txt) => { const el = document.getElementById(id); if (el) el.textContent = txt; };
    setTxt('mlLabSelected', clsMeta.selected || 'HistGradientBoosting');
    setTxt('mlLabAucSub', `ROC-AUC: ${Number(t.roc_auc || 0).toFixed(4)} | PR-AUC: ${Number(t.pr_auc || 0).toFixed(4)}`);
    setTxt('mlLabPrecRecall', `P: ${(Number(m05.precision || 0) * 100).toFixed(1)}% | R: ${(Number(m05.recall || 0) * 100).toFixed(1)}%`);
    setTxt('mlLabAcc', `${(Number(m05.accuracy || 0) * 100).toFixed(1)}%`);
    setTxt('mlLabBaseline', `vs ${(Number(t.majority_class_accuracy_baseline || 0) * 100).toFixed(1)}% majority-class baseline`);
    if (grp.available && tmp.available) {
      setTxt('mlLabSplitsAuc', `Grp ${Number(grp.roc_auc).toFixed(2)} | Time ${Number(tmp.roc_auc).toFixed(2)}`);
    }

    const cm = m05.confusion_matrix?.matrix;
    const cmBody = document.getElementById('mlLabConfusionBody');
    if (cmBody && Array.isArray(cm) && cm.length === 2) {
      cmBody.innerHTML = `
        <tr>
          <td><strong>Actual Not Potable (0)</strong></td>
          <td style="background:#ecfdf5; color:#065f46; font-weight:700;">${cm[0][0].toLocaleString()} (TN)</td>
          <td style="background:#fff1f2; color:#991b1b;">${cm[0][1].toLocaleString()} (FP)</td>
        </tr>
        <tr>
          <td><strong>Actual Potable (1)</strong></td>
          <td style="background:#fff1f2; color:#991b1b;">${cm[1][0].toLocaleString()} (FN)</td>
          <td style="background:#ecfdf5; color:#065f46; font-weight:700;">${cm[1][1].toLocaleString()} (TP)</td>
        </tr>
      `;
    }

    const splitBody = document.getElementById('mlLabSplitTableBody');
    if (splitBody) {
      const rows = [
        `<tr><td>Random Stratified Test (n=${t.n || 7700})</td><td>${Number(t.roc_auc || 0).toFixed(4)}</td><td>${Number(t.pr_auc || 0).toFixed(4)}</td><td>${Number(m05.recall || 0).toFixed(4)}</td></tr>`
      ];
      if (grp.available) {
        rows.push(`<tr><td>Grouped by District (${grp.n_districts} districts, 5-fold)</td><td>${Number(grp.roc_auc).toFixed(4)}</td><td>${Number(grp.pr_auc).toFixed(4)}</td><td>${Number(grp.recall_at_0_5 ?? grp['recall_at_0.5']).toFixed(4)}</td></tr>`);
      }
      if (tmp.available) {
        rows.push(`<tr><td>Temporal 80/20 Split (n=${tmp.test_n})</td><td>${Number(tmp.roc_auc).toFixed(4)}</td><td>${Number(tmp.pr_auc).toFixed(4)}</td><td>${Number(tmp.recall_at_0_5 ?? tmp['recall_at_0.5']).toFixed(4)}</td></tr>`);
      }
      splitBody.innerHTML = rows.join('');
    }

    const impBody = document.getElementById('mlLabImportanceBody');
    if (impBody && clsMeta.shap_mean_abs_val && clsMeta.permutation_importance_val_roc_auc) {
      const shapMap = clsMeta.shap_mean_abs_val;
      const permMap = clsMeta.permutation_importance_val_roc_auc;
      const feats = Object.keys(shapMap);
      impBody.innerHTML = feats.map(f => {
        const pv = Number(permMap[f] ?? 0);
        return `<tr><td><strong>${f}</strong></td><td>${Number(shapMap[f]).toFixed(4)}</td><td style="color:${pv <= 0 ? '#b45309' : 'inherit'};">${pv.toFixed(4)}</td></tr>`;
      }).join('');
    }
  }

  // PCA Loadings Table (PC1 - PC3)
  const loadings = info?.metrics?.pca?.loadings;
  const pcaLoadBody = document.getElementById('tablePcaLoadingsBody');
  if (pcaLoadBody && loadings?.PC1 && loadings?.PC2 && loadings?.PC3) {
    const params = Object.keys(loadings.PC1);
    pcaLoadBody.innerHTML = params.map(p => `
      <tr>
        <td><strong>${p}</strong></td>
        <td>${Number(loadings.PC1[p]).toFixed(4)}</td>
        <td>${Number(loadings.PC2[p]).toFixed(4)}</td>
        <td>${Number(loadings.PC3[p]).toFixed(4)}</td>
      </tr>
    `).join('');
  }

  // Anomaly Flag Rates & Synthetic Injection Sanity Check Table
  const anomMeta = info?.metrics?.anomaly_detection;
  if (anomMeta) {
    const rates = anomMeta.test_flag_rates || {};
    const ratesBox = document.getElementById('anomalyFlagRatesBox');
    if (ratesBox) {
      ratesBox.innerHTML = `
        <strong>Test Set Flag Rates:</strong>
        IF: ${(Number(rates.isolation_forest || 0) * 100).toFixed(2)}% |
        LOF: ${(Number(rates.lof || 0) * 100).toFixed(2)}% |
        Robust Z-Score: ${(Number(rates.robust_z_score || 0) * 100).toFixed(2)}% |
        Combined (Any Three): ${(Number(rates.any_three || 0) * 100).toFixed(2)}% |
        IF+LOF Agreement: ${(Number(rates.agreement_rate_of_if_lof_flags || 0) * 100).toFixed(1)}%
      `;
    }
    const injBody = document.getElementById('tableAnomalyInjectionBody');
    if (injBody && anomMeta.synthetic_injection_sanity_check) {
      injBody.innerHTML = Object.entries(anomMeta.synthetic_injection_sanity_check).map(([k, v]) => `
        <tr>
          <td><strong>${k.replace('single_feature_shift_', '+/- ')}</strong></td>
          <td>${(Number(v.isolation_forest_recall || 0) * 100).toFixed(1)}%</td>
          <td>${(Number(v.lof_recall || 0) * 100).toFixed(1)}%</td>
          <td>${(Number(v.robust_z_recall || 0) * 100).toFixed(1)}%</td>
          <td><strong>${(Number(v.any_three_recall || 0) * 100).toFixed(1)}%</strong></td>
        </tr>
      `).join('');
    }
  }

  // False-Alarm Investigation & Screening Verdict Separation (from GET /api/analytics/false-alarms)
  try {
    const faRes = await fetch('/api/analytics/false-alarms');
    const fa = await faRes.json();
    if (fa && fa.success) {
      AppState.falseAlarmData = fa;
      const safeEsc = typeof esc === 'function' ? esc : (s) => String(s ?? '');

      const renderFalseAlarmView = (viewKey = 'adjusted') => {
        const view = (fa.views && fa.views[viewKey]) || fa;
        const sb = view.safety_breakdown || {};
        const defs = fa.definitions || {};
        const sysParams = Array.isArray(fa.systemic_exceedance_parameters) ? fa.systemic_exceedance_parameters : [];
        const scoredText = `Computed over ${(fa.scored_samples ?? fa.total_evaluated ?? 0).toLocaleString()} of ${(fa.total_dataset_rows ?? 38500).toLocaleString()} samples`;

        document.querySelectorAll('.fa-view-btn').forEach(btn => {
          const active = btn.dataset.faView === viewKey;
          btn.classList.toggle('btn-primary', active);
          btn.classList.toggle('btn-secondary', !active);
        });

        const viewLabels = {
          adjusted: `BIS-adjusted (permissible limits, systemic parameters excluded: ${sysParams.join(', ') || 'none'})`,
          permissible: 'BIS permissible limits (all parameters)',
          strict: 'Strict BIS acceptable limits (all parameters)'
        };
        const elDashSub = document.getElementById('dashViewSubtitle');
        if (elDashSub) elDashSub.textContent = viewLabels[viewKey] || viewLabels.adjusted;

        const defLine = defs[viewKey] ? `View rule: ${defs[viewKey]}` : '';
        const elDashDef = document.getElementById('dashViewDefinition');
        if (elDashDef) elDashDef.textContent = defLine;
        const elFaDef = document.getElementById('faViewDefinition');
        if (elFaDef) elFaDef.textContent = defLine;

        const elDashSrc = document.getElementById('dashScoredSource');
        if (elDashSrc) elDashSrc.textContent = scoredText;
        const elFaSrc = document.getElementById('faScoredSource');
        if (elFaSrc) elFaSrc.textContent = scoredText;

        const caveatText = sysParams.length
          ? `<strong>Systemic Exceedance Caveat:</strong> ${safeEsc(sysParams.join(', '))} exceed BIS permissible limits in &gt;90% of dataset samples, so almost every row triggers a BIS concern under Strict/Permissible views.`
          : 'Computed against BIS IS 10500:2012 limits.';
        const elDashCav = document.getElementById('dashSystemicCaveat');
        if (elDashCav) elDashCav.innerHTML = caveatText;
        const elFaCav = document.getElementById('faSystemicCaveat');
        if (elFaCav) elFaCav.innerHTML = caveatText;

        const strictNormal = fa.views?.strict?.safety_breakdown?.NORMAL ?? 0;
        const dsPotPct = fa.dataset_potable_share != null
          ? `${(Number(fa.dataset_potable_share) * 100).toFixed(1)}%`
          : (info?.dataset?.target_balance?.potable_share != null ? `${(Number(info.dataset.target_balance.potable_share) * 100).toFixed(1)}%` : '–');
        const clfPotPct = fa.classifier_potable_share != null
          ? `${(Number(fa.classifier_potable_share) * 100).toFixed(1)}%`
          : '–';
        const elFinding = document.getElementById('dashDatasetFinding');
        if (elFinding) {
          elFinding.textContent = `Dataset Finding: Under strict BIS acceptable limits ${strictNormal === 0 ? 'no sample' : `${strictNormal.toLocaleString()} samples`} in this dataset ${strictNormal === 1 ? 'is' : 'are'} fully compliant, while the dataset label marks ${dsPotPct} as potable and the classifier predicts ${clfPotPct} potable. The dataset label does not follow BIS.`;
        }

        // Dashboard KPIs follow the selected view (headline = adjusted by default)
        const elDashAnom = document.getElementById('kpiDashAnomalous');
        if (elDashAnom) elDashAnom.textContent = (sb.ANOMALOUS ?? 0).toLocaleString();
        const elSubAnom = document.getElementById('subDashAnomalous');
        if (elSubAnom) elSubAnom.textContent = `Statistically unusual, 0 exceedances (${(view.anomaly_flagged_total ?? 0).toLocaleString()} total anomaly-flagged)`;
        const elDashViol = document.getElementById('kpiDashViolations');
        if (elDashViol) elDashViol.textContent = ((sb.CONFIRMED_VIOLATION ?? 0) + (sb.POTENTIAL_QUALITY_CONCERN ?? 0)).toLocaleString();
        const elSubViol = document.getElementById('subDashViolations');
        if (elSubViol) elSubViol.textContent = `${(sb.CONFIRMED_VIOLATION ?? 0).toLocaleString()} Confirmed | ${(sb.POTENTIAL_QUALITY_CONCERN ?? 0).toLocaleString()} Potential`;
        const elDashNorm = document.getElementById('kpiDashNormal');
        if (elDashNorm) elDashNorm.textContent = (sb.NORMAL ?? 0).toLocaleString();
        const elLblNorm = document.getElementById('lblDashNormal');
        const elSubNorm = document.getElementById('subDashNormal');
        if (elLblNorm) {
          elLblNorm.textContent = viewKey === 'strict'
            ? '3. Fully BIS-compliant'
            : viewKey === 'permissible'
              ? '3. No BIS concern (permissible)'
              : '3. No BIS concern (adjusted)';
        }
        if (elSubNorm) {
          elSubNorm.textContent = viewKey === 'strict'
            ? 'Within all BIS acceptable limits & not anomalous'
            : viewKey === 'permissible'
              ? 'Within BIS permissible limits & not anomalous (not a safety certificate)'
              : 'No permissible exceedance outside systemic params (not a safety certificate)';
        }
        const elFoot = document.getElementById('dashSafetyFootnote');
        if (elFoot) {
          const sysNames = sysParams.length ? sysParams.join(' and ') : 'none detected';
          elFoot.textContent = `Not a safety certificate. Adjusted view ignores ${sysNames} (they exceed limits in over 90% of this dataset) and uses field-sensor data; confirmed violations need accredited laboratory measurement.`;
        }

        // False-alarm section KPIs & headline
        const anomTotal = view.anomaly_flagged_total ?? fa.anomaly_flagged_total ?? 0;
        const uvCount = view.unusual_but_valid_count ?? 0;
        const uvPct = anomTotal > 0 ? ((uvCount / anomTotal) * 100).toFixed(1) : '0.0';
        const elHeadline = document.getElementById('faHeadlineSummary');
        if (elHeadline) {
          elHeadline.textContent = `${uvCount.toLocaleString()} of ${anomTotal.toLocaleString()} anomaly-flagged samples are unusual but valid (${uvPct}%)`;
        }

        const elFaUV = document.getElementById('faUnusualValidCount');
        if (elFaUV) elFaUV.textContent = uvCount.toLocaleString();
        const elFaUVSub = document.getElementById('faUnusualValidSub');
        if (elFaUVSub) elFaUVSub.textContent = `${uvPct}% of anomaly-flagged samples`;
        const elFaViol = document.getElementById('faViolationCount');
        if (elFaViol) elFaViol.textContent = (view.anomaly_with_violation_count ?? 0).toLocaleString();

        const drvCounts = view.driving_parameter_counts || {};
        const sortedDrivers = Object.entries(drvCounts).sort((a, b) => b[1] - a[1]);
        const elFaDrv = document.getElementById('faTopDriver');
        if (elFaDrv) elFaDrv.textContent = view.top_driving_parameter || 'None observed';
        const elFaDrvList = document.getElementById('faTopDriversList');
        if (elFaDrvList) {
          elFaDrvList.textContent = sortedDrivers.length
            ? sortedDrivers.slice(0, 4).map(([p, c]) => `${p} (${c})`).join(', ')
            : 'No unusual-but-valid drivers in this view';
        }

        const mc = view.matrix_counts || {};
        const elFaMatrix = document.getElementById('faMatrixCountsLine');
        if (elFaMatrix) {
          elFaMatrix.innerHTML = `<strong>Four-Cell Matrix Counts:</strong> Normal + Good: ${(mc['Normal + Good'] ?? 0).toLocaleString()} | Anomaly + Good: ${(mc['Anomaly + Good'] ?? 0).toLocaleString()} | Normal + Poor: ${(mc['Normal + Poor'] ?? 0).toLocaleString()} | Anomaly + Poor: ${(mc['Anomaly + Poor'] ?? 0).toLocaleString()}`;
        }

        const exBody = document.getElementById('tableFalseAlarmExamplesBody');
        if (exBody) {
          const examples = view.examples || [];
          exBody.innerHTML = examples.length
            ? examples.map(ex => `
              <tr>
                <td><code>${safeEsc(ex.sample_code || 'N/A')}</code></td>
                <td>${safeEsc(ex.district_name || '–')} / ${safeEsc(ex.water_source || '–')}</td>
                <td><span class="badge badge-warn">${safeEsc(ex.safety_status)}</span></td>
                <td>${safeEsc(ex.predicted_label || '–')}</td>
                <td>${safeEsc(ex.driving_parameter || '–')} (|z|=${ex.max_z_score ?? '–'})</td>
              </tr>
            `).join('')
            : `<tr><td colspan="5">No unusual-but-valid samples under the ${safeEsc(viewKey)} view.</td></tr>`;
        }
      };

      document.querySelectorAll('.fa-view-btn').forEach(btn => {
        if (!btn._hasFaListener) {
          btn._hasFaListener = true;
          btn.addEventListener('click', () => renderFalseAlarmView(btn.dataset.faView || 'adjusted'));
        }
      });

      renderFalseAlarmView('adjusted');

      const matBody = document.getElementById('mlLabMatrixSummaryBody');
      const adjMc = fa.views?.adjusted?.matrix_counts || fa.matrix_counts;
      if (matBody && adjMc) {
        matBody.innerHTML = `
          <tr><td><strong>Normal + Good</strong></td><td>${(adjMc['Normal + Good'] ?? 0).toLocaleString()}</td><td>Typical pattern, dataset-potable</td></tr>
          <tr><td><strong>Anomaly + Good</strong></td><td>${(adjMc['Anomaly + Good'] ?? 0).toLocaleString()}</td><td>Unusual but dataset-potable (false-alarm candidate)</td></tr>
          <tr><td><strong>Normal + Poor</strong></td><td>${(adjMc['Normal + Poor'] ?? 0).toLocaleString()}</td><td>Typical impaired pattern</td></tr>
          <tr><td><strong>Anomaly + Poor</strong></td><td>${(adjMc['Anomaly + Poor'] ?? 0).toLocaleString()}</td><td>Statistically rare + dataset non-potable</td></tr>
        `;
      }
    }
  } catch (e) {
    console.error('Failed to load false-alarm investigation:', e);
  }

  // 7. Historical Deep Trends (from live monthly database records with district filter)
  await loadHistoricalDeepChart(document.getElementById('selectHistoryDistrict')?.value || 'Hyderabad');
  
  const selectHist = document.getElementById('selectHistoryDistrict');
  if (selectHist && !selectHist._hasChangeListener) {
    selectHist._hasChangeListener = true;
    selectHist.addEventListener('change', (e) => {
      loadHistoricalDeepChart(e.target.value);
    });
  }
}

let historicalDeepChartInstance = null;
async function loadHistoricalDeepChart(district = 'Hyderabad') {
  const canvas = document.getElementById('chartHistoricalDeep');
  if (!canvas) return;
  const ctx = canvas.getContext('2d');
  try {
    const res = await fetch(`/api/analytics/deep-trends?district=${encodeURIComponent(district)}`);
    const data = await res.json();
    const tap = data.tap || [];
    const lake = data.lake || [];
    const labels = tap.length ? tap.map(r => r.month_ym) : lake.map(r => r.month_ym);

    if (historicalDeepChartInstance) {
      historicalDeepChartInstance.destroy();
    }

    historicalDeepChartInstance = new Chart(ctx, {
      type: 'line',
      data: {
        labels: labels,
        datasets: [
          {
            label: `${district} Municipal Tap Compliance %`,
            data: tap.map(r => r.potability_pct),
            borderColor: '#2563eb',
            backgroundColor: 'rgba(37, 99, 235, 0.08)',
            fill: true,
            tension: 0.3
          },
          {
            label: `${district} Lake Water Potability %`,
            data: lake.map(r => r.potability_pct),
            borderColor: '#0e9f6e',
            backgroundColor: 'rgba(14, 159, 110, 0.08)',
            fill: true,
            tension: 0.3
          }
        ]
      },
      options: {
        responsive: true,
        maintainAspectRatio: false,
        plugins: {
          legend: { position: 'top' }
        },
        scales: {
          y: { min: 0, max: 100, title: { display: true, text: 'Potability %' } }
        }
      }
    });
  } catch (e) {
    console.error("Failed to load historical deep trends:", e);
  }
}

/* ==========================================================================
   PART 3: WATER BODY LEADERBOARD CONTROLLER
   ========================================================================== */
AppState.leaderboardData = null;
AppState.activeLeaderboardSubtab = 'top-improved';

function setupLeaderboardEvents() {
  const subtabs = document.querySelectorAll('#tab-leaderboard .sub-tab-btn');
  subtabs.forEach(btn => {
    btn.addEventListener('click', () => {
      subtabs.forEach(b => b.classList.remove('active'));
      btn.classList.add('active');
      const target = btn.getAttribute('data-subtab');
      AppState.activeLeaderboardSubtab = target;
      renderCurrentLeaderboardSubtab();
    });
  });

  document.getElementById('leaderboardSearch')?.addEventListener('input', (e) => {
    const q = e.target.value.toLowerCase().trim();
    filterLeaderboardTable(q);
  });
}

async function loadLeaderboard() {
  try {
    const res = await fetch('/api/leaderboard');
    const data = await res.json();
    if (!data.success) return;
    AppState.leaderboardData = data;

    const s = data.summary || {};
    if (document.getElementById('lbKpiTotal')) document.getElementById('lbKpiTotal').textContent = s.total_monitored || 12;
    if (document.getElementById('lbKpiImproving')) document.getElementById('lbKpiImproving').textContent = s.improving_count || 0;
    if (document.getElementById('lbKpiDeteriorating')) document.getElementById('lbKpiDeteriorating').textContent = s.deteriorating_count || 0;
    if (document.getElementById('lbKpiUrgent')) document.getElementById('lbKpiUrgent').textContent = s.urgent_count || 0;

    renderCurrentLeaderboardSubtab();
  } catch (err) {
    console.error("Failed to load leaderboard:", err);
  }
}

function renderCurrentLeaderboardSubtab() {
  if (!AppState.leaderboardData) return;
  const subtab = AppState.activeLeaderboardSubtab || 'top-improved';
  let list = [];
  let title = "";
  let desc = "";

  if (subtab === 'top-improved') {
    list = AppState.leaderboardData.top_improved || [];
    title = "Top 10 Most Improved Water Bodies";
    desc = "Ranked by scientific convergence score towards BIS IS 10500:2012 permissible targets.";
  } else if (subtab === 'deteriorating') {
    list = AppState.leaderboardData.deteriorating || [];
    title = "Top 10 Deteriorating Monitoring Stations";
    desc = "Locations where chemical parameters are diverging from safety targets, requiring immediate reassessment.";
  } else if (subtab === 'active-restoration') {
    list = AppState.leaderboardData.active_restoration || [];
    title = "Active Restoration Stations";
    desc = "All monitored water bodies currently undergoing field restoration initiatives.";
  } else if (subtab === 'highest-progress') {
    list = AppState.leaderboardData.highest_progress || [];
    title = "Highest Restoration Progress";
    desc = "Ranked by overall completion percentage of ecological and engineering milestones.";
  } else if (subtab === 'urgent-attention') {
    list = AppState.leaderboardData.urgent_attention || [];
    title = "Urgent Attention Required";
    desc = "Stations with active unresolved alerts, negative trajectories, or critical parameters out of bounds.";
  }

  const titleEl = document.getElementById('leaderboardTitle');
  const descEl = document.getElementById('leaderboardDesc');
  if (titleEl) titleEl.textContent = title;
  if (descEl) descEl.textContent = desc;

  renderLeaderboardRows(list);
}

function renderLeaderboardRows(items) {
  const tbody = document.getElementById('leaderboardTableBody');
  if (!tbody) return;

  if (!items || !items.length) {
    tbody.innerHTML = `<tr><td colspan="8" style="text-align:center; padding:24px; color:var(--text-muted);">No records found in this category.</td></tr>`;
    return;
  }

  tbody.innerHTML = items.map((p, idx) => {
    const isImproved = (p.improvement_score || 0) >= 0;
    const scoreVal = p.improvement_score !== undefined ? p.improvement_score : 0;
    const scoreColorClass = isImproved ? 'progress-fill-emerald' : 'progress-fill-rose';
    const scoreTextClass = isImproved ? 'color:var(--emerald-600);' : 'color:var(--rose-600);';

    const b = typeof p.baseline_measurements === 'string' ? JSON.parse(p.baseline_measurements) : (p.baseline_measurements || {});
    const c = typeof p.current_measurements === 'string' ? JSON.parse(p.current_measurements) : (p.current_measurements || {});

    const keyMetrics = `pH: ${b.pH || '–'} &rarr; <strong>${c.pH || '–'}</strong> | Turb: ${b.Turbidity_NTU || '–'} &rarr; <strong>${c.Turbidity_NTU || '–'}</strong> NTU`;

    return `
      <tr>
        <td style="font-weight:700; color:var(--navy-900); font-size:14px;">#${idx + 1}</td>
        <td>
          <strong>${p.water_body_name}</strong>
          <br/><span style="font-size:11.5px; color:var(--text-muted);">${p.project_code}</span>
        </td>
        <td>
          ${p.district_name || '–'}
          <br/><span style="font-size:11.5px; color:var(--text-muted);">${p.source_label || p.source_key || '–'}</span>
        </td>
        <td>
          <span class="badge ${p.status === 'Completed' ? 'badge-good' : p.status === 'Suspended' ? 'badge-bad' : 'badge-teal'}">
            ${p.status}
          </span>
          ${p.has_unresolved_alerts ? '<br/><span class="badge badge-warn" style="margin-top:4px;">Alert Active</span>' : ''}
        </td>
        <td style="min-width:140px;">
          <div style="display:flex; justify-content:space-between; font-size:12px; margin-bottom:4px;">
            <span style="font-weight:700; ${scoreTextClass}">${scoreVal > 0 ? '+' : ''}${scoreVal}%</span>
            <span style="color:var(--text-muted); font-size:11px;">${p.improving_count || 0} imp / ${p.deteriorating_count || 0} det</span>
          </div>
          <div class="progress-track">
            <div class="progress-fill ${scoreColorClass}" style="width: ${Math.min(100, Math.max(5, Math.abs(scoreVal)))}%;"></div>
          </div>
        </td>
        <td style="font-size:12px;">${keyMetrics}</td>
        <td style="font-weight:600;">${p.milestone_count || 1} audits</td>
        <td>
          <div style="display:flex; gap:6px;">
            <button class="btn btn-secondary btn-sm" onclick="viewProjectDailyProgress(${p.id})">Daily View</button>
            <button class="btn btn-teal btn-sm" onclick="viewProjectInRestoration(${p.id})">Manage</button>
          </div>
        </td>
      </tr>
    `;
  }).join('');
}

function filterLeaderboardTable(query) {
  const tbody = document.getElementById('leaderboardTableBody');
  if (!tbody) return;
  const rows = tbody.querySelectorAll('tr');
  rows.forEach(r => {
    const text = r.textContent.toLowerCase();
    r.style.display = text.includes(query) ? '' : 'none';
  });
}

window.viewProjectDailyProgress = function(projectId) {
  switchTab('tab-daily-progress');
  loadDailyProgress(projectId);
};

window.viewProjectInRestoration = function(projectId) {
  switchTab('tab-restoration');
  loadProjectDetails(projectId);
};

/* ==========================================================================
   PART 5: CLEANING IN PROGRESS DASHBOARD CONTROLLER
   ========================================================================== */
AppState.cleaningProjects = [];

function setupCleaningEvents() {
  document.getElementById('formUpdateStatus')?.addEventListener('submit', async (e) => {
    e.preventDefault();
    const projectId = document.getElementById('updateStatusProjectId').value;
    const newStatus = document.getElementById('updateStatusSelect').value;
    const nextDate = document.getElementById('updateNextDate').value;
    const notes = document.getElementById('updateStatusNotes').value;

    try {
      const res = await fetch(`/api/restoration/projects/${projectId}/status`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          status: newStatus,
          next_monitoring_date: nextDate || null,
          notes: notes || null
        })
      });
      const data = await res.json();
      if (!res.ok || !data.success) {
        alert(data.error || "Failed to update project status.");
        return;
      }
      closeModal('modalUpdateStatus');
      alert(data.message || "Project status successfully updated!");
      loadCleaningInProgress();
      loadLeaderboard();
    } catch (err) {
      alert("Error updating status: " + err.message);
    }
  });
}

async function loadCleaningInProgress() {
  try {
    const res = await fetch('/api/restoration/cleaning-in-progress');
    const data = await res.json();
    if (!data.success) return;
    AppState.cleaningProjects = data.projects || [];

    renderCleaningGrid(AppState.cleaningProjects);
    renderCleaningTable(AppState.cleaningProjects);
  } catch (err) {
    console.error("Failed to load cleaning in progress:", err);
  }
}

function renderCleaningGrid(projects) {
  const container = document.getElementById('cleaningProjectsGrid');
  if (!container) return;

  if (!projects.length) {
    container.innerHTML = `<div style="grid-column: 1 / -1; padding:20px; color:var(--text-muted);">No active restoration projects found.</div>`;
    return;
  }

  container.innerHTML = projects.map(p => {
    const prog = p.overall_progress_pct || 0;
    const nextAudit = p.next_monitoring_date ? p.next_monitoring_date.split('T')[0] : 'Scheduled by Field Office';

    return `
      <div class="cleaning-project-card">
        <div style="display:flex; justify-content:space-between; align-items:flex-start;">
          <div>
            <h4 style="font-size:15px; font-weight:700; color:var(--navy-900);">${p.water_body_name}</h4>
            <span style="font-size:12px; color:var(--text-muted);">${p.project_code} &bull; ${p.district_name}</span>
          </div>
          <span class="badge badge-teal">${p.status}</span>
        </div>
        <p style="font-size:12.5px; color:var(--text-main); line-height:1.4;">${p.treatment_approach}</p>
        <div>
          <div style="display:flex; justify-content:space-between; font-size:12px; margin-bottom:4px;">
            <span style="font-weight:600; color:var(--navy-900);">Restoration Progress</span>
            <strong style="color:var(--teal-600);">${prog}%</strong>
          </div>
          <div class="progress-track">
            <div class="progress-fill progress-fill-teal" style="width:${prog}%;"></div>
          </div>
        </div>
        <div style="display:flex; justify-content:space-between; align-items:center; font-size:12px; color:var(--text-muted); border-top:1px solid #f1f5f9; padding-top:8px;">
          <span>Next Audit: <strong>${nextAudit}</strong></span>
          <span>${p.milestone_count || 1} audits</span>
        </div>
        <div style="display:flex; gap:8px; margin-top:4px;">
          <button class="btn btn-secondary btn-sm" style="flex:1;" onclick='openUpdateStatusModal(${JSON.stringify(p)})'>Update Status</button>
          <button class="btn btn-teal btn-sm" style="flex:1;" onclick="viewProjectDailyProgress(${p.id})">Daily View</button>
        </div>
      </div>
    `;
  }).join('');
}

function renderCleaningTable(projects) {
  const tbody = document.querySelector('#tableCleaningProjects tbody');
  if (!tbody) return;

  tbody.innerHTML = projects.map(p => {
    const nextAudit = p.next_monitoring_date ? p.next_monitoring_date.split('T')[0] : 'Pending schedule';
    return `
      <tr>
        <td><strong>${p.project_code}</strong></td>
        <td><strong>${p.water_body_name}</strong></td>
        <td>${p.district_name}</td>
        <td><span class="badge badge-teal">${p.status}</span></td>
        <td>
          <div style="display:flex; align-items:center; gap:8px;">
            <div class="progress-track" style="width:70px;">
              <div class="progress-fill progress-fill-teal" style="width:${p.overall_progress_pct || 0}%;"></div>
            </div>
            <strong>${p.overall_progress_pct || 0}%</strong>
          </div>
        </td>
        <td>${nextAudit}</td>
        <td style="font-size:12px;">${p.lead_agency || 'State Water Department'}</td>
        <td>
          <div style="display:flex; gap:6px;">
            <button class="btn btn-secondary btn-sm" onclick='openUpdateStatusModal(${JSON.stringify(p)})'>Status</button>
            <button class="btn btn-teal btn-sm" onclick="viewProjectDailyProgress(${p.id})">Daily Progress</button>
          </div>
        </td>
      </tr>
    `;
  }).join('');
}

window.openUpdateStatusModal = function(p) {
  document.getElementById('updateStatusProjectId').value = p.id;
  document.getElementById('updateStatusProjectName').value = `${p.water_body_name} (${p.project_code})`;
  document.getElementById('updateStatusSelect').value = p.status || 'Treatment in progress';
  if (p.next_monitoring_date) {
    document.getElementById('updateNextDate').value = p.next_monitoring_date.split('T')[0];
  }
  document.getElementById('updateStatusNotes').value = p.notes || '';
  openModal('modalUpdateStatus');
};

/* ==========================================================================
   PART 4: DAY-BY-DAY PROGRESS CONTROLLER
   ========================================================================== */
AppState.currentDailyProject = null;
AppState.dailyTrajectories = null;
AppState.dailyActiveParam = 'Turbidity_NTU';

function setupDailyProgressEvents() {
  document.getElementById('dailyProjectSelect')?.addEventListener('change', (e) => {
    const projId = parseInt(e.target.value);
    if (projId) loadDailyProgress(projId);
  });

  document.getElementById('dailyParamSelect')?.addEventListener('change', (e) => {
    AppState.dailyActiveParam = e.target.value;
    if (AppState.dailyTrajectories) {
      renderDailyTrajectoryChart(AppState.dailyTrajectories, AppState.dailyActiveParam);
    }
  });
}

async function loadDailyProgress(projectId = null) {
  try {
    const sel = document.getElementById('dailyProjectSelect');
    if (sel && (!sel.options || sel.options.length <= 1)) {
      const resList = await fetch('/api/restoration/projects');
      const dataList = await resList.json();
      const projects = dataList.projects || [];
      sel.innerHTML = projects.map(p => `
        <option value="${p.id}">${p.water_body_name} (${p.project_code})</option>
      `).join('');
    }

    const targetId = projectId || (sel ? parseInt(sel.value) : 1) || 1;
    if (sel) sel.value = targetId;

    const res = await fetch(`/api/restoration/projects/${targetId}/daily-progress`);
    const data = await res.json();
    if (!data.success) return;

    AppState.currentDailyProject = data.project;
    AppState.dailyTrajectories = data.parameter_trajectories;

    const p = data.project;
    document.getElementById('dpBannerName').textContent = p.water_body_name;
    document.getElementById('dpBannerStatus').textContent = p.status;
    document.getElementById('dpBannerApproach').textContent = `${p.treatment_approach} (Lead: ${p.lead_agency || 'Regional Water Board'})`;
    document.getElementById('dpBannerProgress').textContent = `${p.overall_progress_pct || 0}% Completion`;

    renderDailyMilestoneCards(data.milestones);
    renderDailyTrajectoryChart(data.parameter_trajectories, AppState.dailyActiveParam);
    renderDailyTable(data.milestones);
  } catch (err) {
    console.error("Failed to load daily progress:", err);
  }
}

function renderDailyMilestoneCards(milestones) {
  const container = document.getElementById('dailyMilestonesGrid');
  if (!container) return;

  if (!milestones || !milestones.length) {
    container.innerHTML = `<div style="grid-column: 1 / -1; padding:16px; color:var(--text-muted);">No milestone measurements recorded yet.</div>`;
    return;
  }

  container.innerHTML = milestones.map(m => {
    const isBaseline = m.sequence_order === 1;
    const turbDelta = m.deltas.Turbidity_NTU !== null ? `${m.deltas.Turbidity_NTU > 0 ? '+' : ''}${m.deltas.Turbidity_NTU} NTU` : 'Base';
    const phDelta = m.deltas.pH !== null ? `${m.deltas.pH > 0 ? '+' : ''}${m.deltas.pH}` : 'Base';
    const tdsDelta = m.deltas.TDS_mgL !== null ? `${m.deltas.TDS_mgL > 0 ? '+' : ''}${m.deltas.TDS_mgL} mg/L` : 'Base';

    return `
      <div class="milestone-card ${isBaseline ? 'active-selected' : ''}">
        <div class="milestone-card-header">
          <span class="milestone-day-badge">${m.day_label}</span>
          <span style="font-size:12px; font-weight:600; color:var(--text-muted);">${m.measurement_date ? m.measurement_date.split('T')[0] : '–'}</span>
        </div>
        <div style="font-size:13px; font-weight:700; color:var(--navy-900); margin-bottom:10px;">${m.milestone_name}</div>
        <div class="milestone-param-row">
          <span>Turbidity</span>
          <div>
            <strong>${m.parameters.Turbidity_NTU ?? '–'} NTU</strong>
            ${!isBaseline ? `<span class="delta-badge ${m.deltas.Turbidity_NTU <= 0 ? 'delta-improving' : 'delta-deteriorating'}">${turbDelta}</span>` : ''}
          </div>
        </div>
        <div class="milestone-param-row">
          <span>pH</span>
          <div>
            <strong>${m.parameters.pH ?? '–'}</strong>
            ${!isBaseline ? `<span class="delta-badge ${Math.abs(m.parameters.pH - 7.2) < 0.8 ? 'delta-improving' : 'delta-deteriorating'}">${phDelta}</span>` : ''}
          </div>
        </div>
        <div class="milestone-param-row">
          <span>TDS</span>
          <div>
            <strong>${m.parameters.TDS_mgL ?? '–'} mg/L</strong>
            ${!isBaseline ? `<span class="delta-badge ${m.deltas.TDS_mgL <= 0 ? 'delta-improving' : 'delta-deteriorating'}">${tdsDelta}</span>` : ''}
          </div>
        </div>
        <div class="milestone-param-row">
          <span>Chloramines</span>
          <strong>${m.parameters.Chloramines_mgL ?? '–'} mg/L</strong>
        </div>
        <div style="margin-top:10px; font-size:11.5px; color:var(--text-muted); font-style:italic;">
          ${m.analyst_notes || 'Routine field audit.'}
        </div>
      </div>
    `;
  }).join('');
}

function renderDailyTrajectoryChart(trajectories, paramKey) {
  const ctx = document.getElementById('chartDailyTrend')?.getContext('2d');
  if (!ctx) return;

  if (AppState.charts.dailyTrend) {
    AppState.charts.dailyTrend.destroy();
  }

  const traj = trajectories ? trajectories[paramKey] : null;
  if (!traj || !traj.history) return;

  const labels = traj.history.map(h => `${h.day_label} (${h.date ? h.date.split('T')[0] : ''})`);
  const values = traj.history.map(h => h.value);

  const targetMax = traj.target_max;
  const targetLineData = labels.map(() => targetMax);

  const datasets = [
    {
      label: `Recorded ${traj.parameter} (${traj.unit})`,
      data: values,
      borderColor: '#0891b2',
      backgroundColor: 'rgba(8, 145, 178, 0.1)',
      borderWidth: 3,
      fill: true,
      tension: 0.3,
      pointRadius: 5,
      pointBackgroundColor: '#0891b2'
    }
  ];

  if (targetMax !== null) {
    datasets.push({
      label: `BIS Permissible Threshold (${targetMax} ${traj.unit})`,
      data: targetLineData,
      borderColor: '#e11d48',
      borderWidth: 2,
      borderDash: [6, 4],
      pointRadius: 0,
      fill: false
    });
  }

  AppState.charts.dailyTrend = new Chart(ctx, {
    type: 'line',
    data: { labels, datasets },
    options: {
      responsive: true,
      maintainAspectRatio: false,
      scales: {
        y: {
          title: { display: true, text: `${traj.parameter} (${traj.unit})` }
        }
      }
    }
  });
}

function renderDailyTable(milestones) {
  const tbody = document.querySelector('#tableDailyMilestones tbody');
  if (!tbody) return;

  if (!milestones || !milestones.length) {
    tbody.innerHTML = `<tr><td colspan="11" style="text-align:center; padding:16px;">No measurements found.</td></tr>`;
    return;
  }

  const eng = isEngineer();
  const activeProjId = document.getElementById('dailyProjectSelect')?.value || AppState.activeProjectId;
  AppState._lastDailyMilestones = milestones;

  tbody.innerHTML = milestones.map(m => {
    const safetyStatus = m.safety_status || 'NORMAL';
    const safetyBadgeClass =
      safetyStatus === 'CONFIRMED_VIOLATION' ? 'badge-critical'
        : safetyStatus === 'POTENTIAL_QUALITY_CONCERN' ? 'badge-poor'
        : safetyStatus === 'ANOMALOUS' ? 'badge-warn'
        : 'badge-good';
    const mlCtx = m.ml_context?.predicted_label
      ? `<div style="font-size:10.5px; color:var(--text-muted); margin-top:2px;">Statistical context only: ${m.ml_context.predicted_label}</div>`
      : '';
    const recBy = m.created_by_name ? `<div style="font-size:10.5px; color:var(--text-muted);">recorded by ${m.created_by_name}</div>` : '';
    const dateStr = m.measurement_date ? m.measurement_date.split('T')[0] : '–';

    const fmtDelta = (val, delta, unit = '') => {
      if (val === null || val === undefined) return '–';
      const dStr = delta !== null ? `<span style="font-size:10.5px; color:${delta <= 0 ? 'var(--emerald-600)' : 'var(--rose-600)'};"> (${delta > 0 ? '+' : ''}${delta})</span>` : '';
      return `${val}${unit}${dStr}`;
    };

    return `
      <tr>
        <td><strong>${esc(m.day_label)}</strong><br/><span style="font-size:11.5px; color:var(--text-muted);">${dateStr}</span></td>
        <td>${esc(m.milestone_name)}${recBy}</td>
        <td>${fmtDelta(m.parameters.pH, m.deltas.pH)}</td>
        <td>${fmtDelta(m.parameters.Turbidity_NTU, m.deltas.Turbidity_NTU)}</td>
        <td>${fmtDelta(m.parameters.TDS_mgL, m.deltas.TDS_mgL)}</td>
        <td>${fmtDelta(m.parameters.Chloramines_mgL, m.deltas.Chloramines_mgL)}</td>
        <td>${fmtDelta(m.parameters.Sulfate_mgL, m.deltas.Sulfate_mgL)}</td>
        <td>${fmtDelta(m.parameters.Organic_Carbon_mgL, m.deltas.Organic_Carbon_mgL)}</td>
        <td>${fmtDelta(m.parameters.Trihalomethanes_ugL, m.deltas.Trihalomethanes_ugL)}</td>
        <td><span class="badge ${safetyBadgeClass}">${safetyStatus === 'NORMAL' ? 'No BIS concern (not a safety certificate)' : safetyStatus.replace(/_/g, ' ')}</span>${mlCtx}</td>
        <td style="white-space:nowrap;">${eng ? `<button class="btn btn-secondary btn-sm" onclick="openEditMeasurementModal(${activeProjId}, ${m.id})">Edit</button> <button class="btn btn-secondary btn-sm" style="color:#e11d48;" onclick="confirmDeleteMeasurement(${activeProjId}, ${m.id}, '${String(m.milestone_name).replace(/'/g, "\\'")}')">Delete</button>` : '–'}</td>
      </tr>
    `;
  }).join('');
}

window.openEditMeasurementModal = function(projectId, measId) {
  const m = (AppState._lastDailyMilestones || []).find(x => x.id === measId);
  if (!m) return;
  document.getElementById('editMeasProjectId').value = projectId;
  document.getElementById('editMeasId').value = measId;
  document.getElementById('editMDate').value = m.measurement_date ? m.measurement_date.split('T')[0] : '';
  document.getElementById('editMMilestone').value = m.milestone_name || '';
  document.getElementById('editM_pH').value = m.parameters?.pH ?? '';
  document.getElementById('editM_Turbidity').value = m.parameters?.Turbidity_NTU ?? '';
  document.getElementById('editM_Hardness').value = m.parameters?.Hardness_mgL ?? '';
  document.getElementById('editM_TDS').value = m.parameters?.TDS_mgL ?? '';
  document.getElementById('editM_Chloramines').value = m.parameters?.Chloramines_mgL ?? '';
  document.getElementById('editM_Sulfate').value = m.parameters?.Sulfate_mgL ?? '';
  document.getElementById('editMNotes').value = m.analyst_notes || '';
  openModal('modalEditMeasurement');
};

window.confirmDeleteMeasurement = function(projectId, measId, name) {
  openConfirmDelete('Delete Measurement', `Delete measurement "${name}"? Project trajectory, restoration status, and alerts will be recomputed.`, async () => {
    const res = await fetch(`/api/restoration/projects/${projectId}/measurements/${measId}`, { method: 'DELETE' });
    const data = await res.json();
    if (res.ok && data.success) {
      showToast(`Measurement deleted (${data.restoration_status}).`, 'success');
      await loadDailyProgressForProject(projectId);
      await loadRestorationProjects();
      loadAlerts();
      loadLeaderboard();
      loadCleaningDashboard();
    }
  });
};

/* ==========================================================================
   PART 8: TREATMENT & CLEANING INTERVENTION ACTIVITIES CONTROLLER
   ========================================================================== */
function setupActivityLogEvents() {
  document.getElementById('btnOpenLogActivityModal')?.addEventListener('click', () => {
    openModal('modalLogActivity');
  });

  document.getElementById('formLogActivity')?.addEventListener('submit', async (e) => {
    e.preventDefault();
    const projectId = AppState.activeProjectId || 1;
    const payload = {
      activity_date: document.getElementById('actDate').value,
      activity_type: document.getElementById('actType').value,
      treatment_approach: document.getElementById('actApproach').value,
      responsible_agency: document.getElementById('actAgency').value,
      description: document.getElementById('actDesc').value,
      observed_outcome: document.getElementById('actOutcome').value
    };

    try {
      const res = await fetch(`/api/restoration/projects/${projectId}/activities`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload)
      });
      const data = await res.json();
      if (!res.ok || !data.success) {
        alert(data.error || "Failed to log activity.");
        return;
      }
      closeModal('modalLogActivity');
      alert("Intervention activity logged successfully!");
      loadProjectActivities(projectId);
    } catch (err) {
      alert("Error logging activity: " + err.message);
    }
  });
}

async function loadProjectActivities(projectId) {
  try {
    const res = await fetch(`/api/restoration/projects/${projectId}/activities`);
    const data = await res.json();
    const list = document.getElementById('projectActivitiesList');
    if (!list) return;

    const activities = data.activities || [];
    if (!activities.length) {
      list.innerHTML = `<div style="padding:16px; background:#f8fafc; border-radius:var(--radius-md); font-size:13px; color:var(--text-muted);">No field intervention activities logged for this project yet. Use '+ Log Field Intervention' above to record field operations.</div>`;
      return;
    }

    const eng = isEngineer();
    list.innerHTML = activities.map(a => {
      const dateStr = a.activity_date ? a.activity_date.split('T')[0] : '–';
      const recBy = a.created_by_name ? ` &bull; recorded by ${a.created_by_name}` : '';
      return `
        <div class="activity-feed-item">
          <div class="activity-date">
            <span>📅 ${dateStr}</span>
            <br/><span class="badge badge-neutral" style="margin-top:4px;">${a.activity_type}</span>
          </div>
          <div class="activity-body">
            <div style="display:flex; justify-content:space-between; align-items:center;">
              <div class="activity-title">${a.treatment_approach} &bull; <span style="font-size:12px; font-weight:normal; color:var(--text-muted);">${a.responsible_agency || 'Field Office'}${recBy}</span></div>
              ${eng ? `<button class="btn btn-secondary btn-sm" style="color:#e11d48;" onclick="confirmDeleteActivity(${projectId}, ${a.id})">Delete</button>` : ''}
            </div>
            <div class="activity-desc">${a.description}</div>
            ${a.observed_outcome ? `<div style="margin-top:6px; font-size:12px; color:var(--teal-600); font-weight:600;">Outcome: ${a.observed_outcome}</div>` : ''}
          </div>
        </div>
      `;
    }).join('');
  } catch (err) {
    console.error("Failed to load project activities:", err);
  }
}

window.confirmDeleteActivity = function(projectId, activityId) {
  openConfirmDelete('Delete Activity', 'Delete this logged field intervention activity?', async () => {
    const res = await fetch(`/api/restoration/projects/${projectId}/activities/${activityId}`, { method: 'DELETE' });
    const data = await res.json();
    if (res.ok && data.success) {
      showToast('Activity deleted.', 'success');
      loadProjectActivities(projectId);
    }
  });
};

/* ==========================================================================
   CONSOLIDATED INTELLIGENCE REPORT CONTROLLER
   ========================================================================== */
async function loadReports() {
  try {
    const res = await fetch('/api/reports/summary');
    const data = await res.json();
    if (!data.success) return;

    if (document.getElementById('reportKpiTotal')) {
      document.getElementById('reportKpiTotal').textContent = Number(data.kpis.total_samples).toLocaleString();
    }
    if (document.getElementById('reportKpiRestorations')) {
      document.getElementById('reportKpiRestorations').textContent = `${data.kpis.total_restorations} Active`;
    }
    if (AppState.dashboardStats?.kpis && document.getElementById('reportKpiCompliance')) {
      const good = AppState.dashboardStats.kpis.good_quality || 0;
      const total = AppState.dashboardStats.kpis.total_samples || 1;
      document.getElementById('reportKpiCompliance').textContent = `${((good / total) * 100).toFixed(1)}%`;
    }

    const tbody = document.querySelector('#reportProjectsTable tbody');
    if (tbody && data.restoration_projects) {
      tbody.innerHTML = data.restoration_projects.map(p => `
        <tr>
          <td><strong>${p.project_code}</strong></td>
          <td>${esc(p.water_body_name)}</td>
          <td>${p.overall_progress_pct}%</td>
          <td><span class="badge ${p.restoration_status === 'Improving' ? 'badge-good' : (p.restoration_status === 'Deteriorating' ? 'badge-poor' : 'badge-teal')}">${p.restoration_status}</span></td>
          <td style="font-size:12px; color:var(--text-muted);">${p.treatment_approach}</td>
        </tr>
      `).join('');
    }
  } catch (err) {
    console.error("Failed to load reports summary:", err);
  }
}

// Accessible modal open/close helpers with focus return and Tab focus trap
let _lastModalTrigger = null;
let _lastActivatedEl = null;
const FOCUSABLE_SEL = 'button:not([disabled]), [href], input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])';

document.addEventListener('pointerdown', (e) => {
  const el = e.target?.closest?.('button, a');
  if (el) _lastActivatedEl = el;
}, true);
document.addEventListener('keydown', (e) => {
  if (e.key === 'Enter' || e.key === ' ') {
    const el = e.target?.closest?.('button, a');
    if (el) _lastActivatedEl = el;
  }
}, true);

function openModal(id) {
  const modal = document.getElementById(id);
  if (!modal) return;
  const active = document.activeElement;
  _lastModalTrigger = (active && active !== document.body) ? active : _lastActivatedEl;
  modal.style.display = 'flex';
  const focusables = Array.from(modal.querySelectorAll(FOCUSABLE_SEL)).filter((el) => el.offsetParent !== null);
  if (focusables.length > 0) focusables[0].focus();
}

function closeModal(id) {
  const modal = document.getElementById(id);
  if (modal) modal.style.display = 'none';
  if (_lastModalTrigger && typeof _lastModalTrigger.focus === 'function') {
    _lastModalTrigger.focus();
  }
  _lastModalTrigger = null;
}

window.openModal = openModal;
window.closeModal = closeModal;

document.addEventListener('keydown', (e) => {
  const openModals = Array.from(document.querySelectorAll('.modal-overlay')).filter(
    (m) => m.style.display && m.style.display !== 'none'
  );
  if (openModals.length === 0) return;
  const activeModal = openModals[openModals.length - 1];
  if (e.key === 'Escape') {
    closeModal(activeModal.id);
    return;
  }
  if (e.key === 'Tab') {
    const focusables = Array.from(activeModal.querySelectorAll(FOCUSABLE_SEL)).filter((el) => el.offsetParent !== null);
    if (focusables.length === 0) return;
    const first = focusables[0];
    const last = focusables[focusables.length - 1];
    if (e.shiftKey && document.activeElement === first) {
      e.preventDefault();
      last.focus();
    } else if (!e.shiftKey && document.activeElement === last) {
      e.preventDefault();
      first.focus();
    }
  }
});
