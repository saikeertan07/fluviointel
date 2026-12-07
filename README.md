# FluvioIntel — Water Quality Screening & Restoration Tracking Platform

A full-stack water quality screening and restoration tracking application integrating **MySQL**, a **Node.js / Express** API server, a **Python Flask** machine learning microservice (`HistGradientBoosting`, `IsolationForest`, `LocalOutlierFactor`, `RobustZScore`, `KMeans`, `PCA`, `SHAP`), and a vanilla JavaScript frontend.

**Rule-based BIS IS 10500:2012 checks (`services/safety.js`) are the sole authority for safety verdicts.** Machine learning outputs provide statistical context only and never declare water safe or unsafe.

---

## Data Provenance & Limitations

1. **Dataset Provenance:** The training dataset (`data/telangana_water_quality_comprehensive.csv`, 38,500 rows) has undocumented label provenance. Its `Potability` labels were **not** derived from BIS IS 10500:2012 limits (98.7% of `potable`-labelled training rows exceed the BIS TDS permissible limit).
2. **Physical Consistency:** The dataset's TDS-to-conductivity median ratio is **51.6** (versus a physically plausible 0.4–1.0), and features exhibit hard clipping (e.g., TDS floor at 300 mg/L, sulfate cap at 500 mg/L). This indicates the dataset is likely synthetic or heavily processed.
3. **ML Layer Scope:** Because of (1) and (2), the supervised classifier (`ROC-AUC ~0.72`, recall `~0.42` at threshold 0.5, majority-class baseline `~75%`) reproduces the dataset's documented label and is **not** a regulatory safety classifier.
4. **Weak Clustering:** K-Means clustering (`k=2`) yields a test silhouette of `~0.072`, seed stability ARI of `~0.32`, and ARI vs potability of `~0.01`; clusters are exploratory partitions of a continuous cloud, not distinct water types.
5. **Anomaly Detection Recall:** The dataset has no ground-truth anomaly labels. Single-feature synthetic-injection checks show Isolation Forest alone has low recall on single-feature shifts (`~11–16%`), which is mitigated by combining Isolation Forest, LOF, and Robust Z-Score (`~42%` at 3 SD, `~92%` at 5 SD, `~96%` at 8 SD).
6. **Treated Water Bodies & Microbiological Scope:** Restoration milestone ML outputs are stored as `ml_context` only (not validated for treated water bodies), and microbiological indicators (*E. coli*, coliforms) are absent from the dataset.

### What the False-Alarm Result Means
Under **strict** BIS acceptable limits, `0` of 38,500 samples are fully compliant (`POTENTIAL_QUALITY_CONCERN: 38,500`, `ANOMALOUS: 0`, `NORMAL: 0`), while the dataset label marks `24.8%` as potable and the classifier predicts `12.9%` potable. Under **permissible** limits across all parameters, only `1` sample is `NORMAL` and `1` of `1,120` anomaly-flagged samples is unusual-but-valid (`POTENTIAL_QUALITY_CONCERN: 38,498`). `TDS_mgL` (`98.8%` exceedance, up to ~60,000 mg/L against conductivity <= 767 µS/cm) and `Chloramines_mgL` (`97.4%` exceedance) exceed BIS permissible limits in >90% of samples and therefore cannot discriminate between samples. The **adjusted** headline view ignores those data-driven systemic parameters (while retaining `Trihalomethanes_ugL > 60` screening) and finds `6,791` `NORMAL` samples, `31,599` `POTENTIAL_QUALITY_CONCERN`, and `110` of `1,120` anomaly-flagged samples (`9.8%`) that are `ANOMALOUS` (unusual but valid, led by `Trihalomethanes_ugL`). The rule-based safety layer (`services/safety.js`), not the ML classifier, is the sole authority on violations.

---

## Assignment Deliverable Mapping

| Deliverable | UI Tab(s) | API Endpoint(s) | Artifact / Module |
| :--- | :--- | :--- | :--- |
| **a) Quality Classifier** | Water Testing (`tab-sample-analysis`), Model Diagnostic Lab (`tab-ml-lab`) | `POST /api/analyze`, `GET /api/model-info` | `ml/artifacts/bundle.joblib`, `metadata.json` (`classification`) |
| **b) Influential Parameters** | Water Testing (`tab-sample-analysis`), Model Diagnostic Lab (`tab-ml-lab`), Chemical Standards (`tab-chemical-params`) | `POST /api/analyze`, `GET /api/model-info` | `metadata.json` (`shap_mean_abs_val`, `permutation_importance_val_roc_auc`) |
| **c) Anomaly Report** | Anomaly & Rarity Audit (`tab-anomaly`) | `GET /api/model-info`, `GET /api/analytics/anomalies`, `POST /api/anomaly-detection` | `metadata.json` (`anomaly_detection`), `ml/service.py` (IF + LOF + Robust Z) |
| **d) Cluster Report** | Water Profile Patterns (`tab-clustering`) | `GET /api/model-info`, `GET /api/analytics/clusters` | `metadata.json` (`clustering`) |
| **e) PCA Analysis** | Variance & PCA Analysis (`tab-pca`) | `GET /api/model-info`, `GET /api/reference/pca` | `metadata.json` (`pca`), `reference_pca.json` |
| **f) Supervised vs Unsupervised Comparison** | Water Testing (`tab-sample-analysis`), Model Diagnostic Lab (`tab-ml-lab`) | `POST /api/analyze`, `GET /api/analytics/false-alarms` | `services/matrix.js` |
| **g) False-Alarm Investigation** | Anomaly & Rarity Audit (`tab-anomaly`) | `GET /api/analytics/false-alarms` | `services/falseAlarms.js` (3 views: `strict`, `permissible`, `adjusted`), `services/safety.js`, `ml/artifacts/dataset_scores.csv` |
| **h) Screening Dashboard** | Dashboard (`tab-dashboard`), Water Testing (`tab-sample-analysis`) | `GET /api/dashboard/stats`, `GET /api/analytics/false-alarms`, `POST /api/analyze` | `services/safety.js` (`CONFIRMED_VIOLATION`, `POTENTIAL_QUALITY_CONCERN`, `ANOMALOUS`, `NORMAL`) |

---

## System Architecture

```
┌──────────────────────────────────────────────────────────────────────────────┐
│                     PRESENTATION TIER (HTML5 / CSS / Vanilla JS)             │
│  • Rule-Based BIS Safety Verdict (Primary)  • Statistical Context (Secondary)│
│  • District Spatial Map (Leaflet)           • Restoration Milestones & Alerts│
└───────────────────────────────────────┬──────────────────────────────────────┘
                                        │ HTTP / JSON REST APIs
                                        ▼
┌──────────────────────────────────────────────────────────────────────────────┐
│                  APPLICATION TIER (Node.js & Express - Port 3000)            │
│  • Modular Route Handlers (routes/*)        • Rule-Based Safety Engine       │
│  • Config-Driven Standards (standards.json) • Restoration Engine & Alerts    │
└───────────────────┬───────────────────────────────────────┬──────────────────┘
                    │                                       │
                    ▼                                       ▼
┌────────────────────────────────────────┐ ┌───────────────────────────────────┐
│        DATABASE TIER (MySQL)           │ │  EXTERNAL ML API (ngrok / HTTPS)  │
│  • 18 Relational Tables (InnoDB, 3NF)  │ │  • HistGradientBoosting           │
│  • Districts, Sources, Water Bodies    │ │  • IF + LOF + Robust Z-Score      │
│  • Restoration Projects & Milestones   │ │  • PCA (Hotelling T²) & SHAP      │
└────────────────────────────────────────┘ └───────────────────────────────────┘
```

---

## How to Run from a Fresh Clone

1. **Install dependencies & create the MySQL database:**
   ```bash
   npm install
   pip install -r ml/requirements.txt
   cp .env.example .env
   ```
   Ensure MySQL is running on `127.0.0.1:3306` and the database/user in `.env` (`DB_NAME`, `DB_USER`, `DB_PASSWORD`) exist.
2. **Initialize the schema:**
   ```bash
   npm run db:init
   ```
   *(Existing databases created before the `restoration_status` enum and `analysis_status` column updates also run `npm run db:init` to migrate legacy status values.)*
3. **Seed the database:**
   ```bash
   npm run seed
   ```
   *(Optional: `npm run seed:extra` adds extra demo restoration projects, station samples, and sample analyses, but the false-alarm investigation does not depend on it.)*
4. **Confirm or train ML artifacts:**
   Verify `ml/artifacts/` contains `bundle.joblib`, `metadata.json`, `reference_pca.json`, and `dataset_scores.csv`. To regenerate them from the dataset:
   ```bash
   python3 ml/train.py --data data/telangana_water_quality_comprehensive.csv
   ```
   During training, `ml/train.py` scores all 38,500 rows with the classifier and all three anomaly detectors (`IsolationForest`, `LocalOutlierFactor`, `RobustZScore`) and writes `ml/artifacts/dataset_scores.csv`. At runtime, `GET /api/analytics/false-alarms` runs `services/safety.js` and `services/falseAlarms.js` over all 38,500 rows once and caches the result.
5. **Start the ML service (Terminal 1):**
   ```bash
   # Set EXTERNAL_ML_URL in .env to your active ngrok ML tunnel URL
   # Example: EXTERNAL_ML_URL=https://your-tunnel.ngrok-free.dev
   ```
6. **Start the Node.js server (Terminal 2):**
   ```bash
   npm start
   # Listening on http://localhost:3000
   ```
7. **Open `http://localhost:3000`:**
   Even on a fresh `npm run seed` without `seed:extra`, the Dashboard displays the 38,500-row dataset totals, non-zero Screening Verdict Separation counts (`ANOMALOUS` / `CONFIRMED_VIOLATION` / `POTENTIAL_QUALITY_CONCERN` / `No BIS concern (adjusted)`), and the populated False-Alarm Investigation & Anomaly Agreement charts.

---

## Demo Walkthrough

1. **Start up:** Run `npm run db:init`, `npm run seed`, set `EXTERNAL_ML_URL` in `.env`, then run `npm start` and open `http://localhost:3000`.
2. **Dashboard (`tab-dashboard`):** Inspect the **Screening Verdict Separation** KPIs under the default **Adjusted** view (non-zero `ANOMALOUS`, `POTENTIAL_QUALITY_CONCERN`, and `No BIS concern (adjusted)` with the safety-certificate footnote; live counts come from `GET /api/analytics/false-alarms`), and toggle to **Strict** to see zero samples meeting all BIS acceptable limits.
3. **Water Testing (`tab-sample-analysis`):** Submit a sample to see the **BIS IS 10500:2012** safety assessment first (`No BIS concern (not a safety certificate)` when `NORMAL`) and the **Statistical Context (Not a Safety Verdict)** panel second (live model metrics from `GET /api/model-info`).
4. **Anomaly & Rarity Audit (`tab-anomaly`):** Review detector flag rates (`Isolation Forest`, `LOF`, `Robust Z-Score`), the synthetic-injection recall sanity-check table, and the 3-view **False-Alarm Investigation** (`Adjusted` / `Permissible` / `Strict` with driving parameters and example samples).
5. **Model Diagnostic Lab (`tab-ml-lab`):** Inspect test `ROC-AUC`, `PR-AUC`, confusion matrix at `0.5`, majority baseline, District `GroupKFold` and temporal splits, Global SHAP vs. Permutation Importance, and the dataset-wide 4-cell matrix.
6. **Water Profile Patterns (`tab-clustering`) & Variance & PCA (`tab-pca`):** Review the weak-clustering caveat (`silhouette < 0.25`, `stability ARI < 0.50` as of the last training run) and PCA loadings / Hotelling $T^2$ projection.

---

## Roles and Workflow

### Permission Matrix

| Operation | Guest (No Login) | `authority` | `field_analyst` | `district_engineer` |
| :--- | :---: | :---: | :---: | :---: |
| All `GET` endpoints (except `/api/auth/session`) | Allow | Allow | Allow | Allow |
| `POST /api/analyze`, `/api/predict`, `/api/anomaly-detection`, `/api/batch-analyze`, `/api/batch-upload` | 401 | 403 | Allow | Allow |
| `POST .../measurements`, `POST .../activities` | 401 | 403 | Allow | Allow |
| `POST / PATCH / PUT / DELETE /api/restoration/projects`, `PATCH .../status` | 401 | 403 | 403 | Allow |
| `PATCH / DELETE .../measurements/:id`, `PATCH / DELETE .../activities/:id` | 401 | 403 | 403 | Allow |
| `POST /api/alerts/:id/resolve`, `POST /api/alerts/:id/reopen`, `DELETE /api/alerts/:id` | 401 | 403 | 403 | Allow |

### Demo Accounts & 3-Step Workflows

1. **Field Analyst** (`analyst@fluviointel.local` / `AnalystPass123!`):
   - Sign in via the top-right profile menu (`Sign In / Register`).
   - Open **Water Testing** (`tab-sample-analysis`) and submit a sample (`POST /api/analyze`).
   - Open **Restoration Operations -> Restoration Projects**, inspect a project, and log a new monitoring measurement (`POST .../measurements`) or field intervention (`POST .../activities`).
2. **District Engineer** (`engineer@fluviointel.local` / `EngineerPass123!`):
   - Sign in as District Engineer; **Register Restoration**, **Edit**, **Delete**, and **Mark Reviewed / Reopen** controls become active.
   - Create or edit a restoration project (`POST / PATCH /api/restoration/projects`), then edit or delete a milestone in **Day-by-Day Tracking** (`PATCH / DELETE .../measurements/:id`) to trigger transactional trajectory & alert recomputation.
   - Open **Trends & Reports -> Deterioration Alerts** and resolve, reopen, or delete an alert.
3. **State Authority** (`authority@fluviointel.local` / `AuthorityPass123!`):
   - Sign in as Authority; all write buttons are disabled with a read-only tooltip.
   - Browse **Dashboard**, **Anomaly & Rarity Audit**, **Model Diagnostic Lab**, and **Analytical Reports** read-only.
   - Any direct write request returns `403 Forbidden`.

---

## Database Design

### Entity-Relationship Diagram (18 Tables)

```mermaid
erDiagram
    districts ||--o{ users : assigns
    districts ||--o{ location_summaries : aggregates
    districts ||--o{ telangana_locations : contains
    districts ||--o{ water_bodies : locates
    districts ||--o{ water_samples : locates
    districts ||--o{ restoration_projects : governs
    water_sources ||--o{ location_summaries : categorizes
    water_sources ||--o{ water_bodies : categorizes
    water_sources ||--o{ water_samples : categorizes
    water_sources ||--o{ restoration_projects : categorizes
    location_summaries ||--o{ location_param_stats : summarizes
    location_summaries ||--o{ location_monthly_readings : trends
    water_bodies ||--o{ water_samples : produces
    water_bodies ||--o{ restoration_projects : undergoes
    water_samples ||--o{ sample_analyses : analyzed_in
    water_samples ||--o{ restoration_projects : baseline_for
    users ||--o{ restoration_projects : created_by
    users ||--o{ restoration_measurements : created_by
    users ||--o{ restoration_activities : created_by
    users ||--o{ alerts : resolved_by
    restoration_projects ||--o{ restoration_measurements : records
    restoration_projects ||--o{ restoration_activities : logs
    restoration_projects ||--o{ alerts : triggers
```

*Standalone operational/reference tables in the 18-table schema: `dataset_meta`, `overall_stats`, `treatment_knowledge_base`, `predictions`.*

### Normalization & Integrity Constraints
- **Normalization Note:** Core transactional and entity tables (`districts`, `water_sources`, `water_bodies`, `water_samples`, `sample_analyses`, `users`, `restoration_projects`, `restoration_measurements`, `restoration_activities`, `alerts`, `treatment_knowledge_base`, `predictions`) are in **3NF**. Five tables (`dataset_meta`, `overall_stats`, `location_summaries`, `location_param_stats`, `location_monthly_readings`) are **intentionally denormalized** pre-aggregated summary/cache tables so the Dashboard and District Explorer load 38,500-row statewide statistics in milliseconds without full-table scans.
- **Constraints:**
  - **Foreign Keys (`CONSTRAINT fk_*`):** Enforce referential integrity across districts, sources, water bodies, samples, projects, measurements, activities, alerts, and user audit columns (`ON DELETE CASCADE` for project children; `ON DELETE SET NULL` for `created_by` / `resolved_by` / optional links).
  - **Unique Constraints:** `districts.name`, `water_sources.source_key`, `water_bodies.code`, `water_samples.sample_code`, `restoration_projects.project_code`, `users.email`, `users.username`, `treatment_knowledge_base.condition_key`, `location_summaries(district_id, source_id)`, `location_param_stats(location_id, parameter_name)`, `location_monthly_readings(location_id, month_ym)`.
  - **CHECK Constraints (MySQL 8.0.16+):** `chk_ws_ph` & `chk_rm_ph` (`pH` in `[0, 14]`), `chk_ws_nonneg` & `chk_rm_nonneg` (concentrations and turbidity `>= 0`), `chk_rp_progress` (`0..100`), `chk_rp_dates` (`target_completion_date >= start_date`), `chk_rp_lat` (`-90..90`), `chk_rp_lng` (`-180..180`), `chk_rp_status` (allowed workflow statuses).

### CRUD Matrix

| Entity | Create | Read | Update | Delete | UI Control |
| :--- | :--- | :--- | :--- | :--- | :--- |
| **Users / Auth** | `POST /api/auth/register` | `GET /api/auth/session` | `POST /api/auth/login` (`last_login_at`) | – | Profile Menu -> Sign In / Register Modal |
| **Restoration Projects** | `POST /api/restoration/projects` | `GET /api/restoration/projects/:id` | `PUT/PATCH /api/restoration/projects/:id`, `PATCH .../status` | `DELETE /api/restoration/projects/:id` | Register Modal, Project Table (`Edit` / `Delete`), Status Modal |
| **Measurements** | `POST .../measurements` | `GET .../daily-progress` | `PATCH .../measurements/:measurementId` | `DELETE .../measurements/:measurementId` | `+ Upload Reading`, Day-by-Day Table (`Edit` / `Delete`) |
| **Activities** | `POST .../activities` | `GET .../activities` | `PATCH .../activities/:activityId` | `DELETE .../activities/:activityId` | `+ Log Field Intervention`, Activity Feed (`Delete`) |
| **Alerts** | Auto-generated on measurement | `GET /api/alerts` | `POST /api/alerts/:id/resolve`, `.../reopen` | `DELETE /api/alerts/:id` | Alerts Tab (`Mark Reviewed` / `Reopen` / `Delete`) |
| **Water Samples** | `POST /api/analyze`, `/api/batch-upload` | `GET /api/samples` | – | – | Water Testing Form & CSV Upload |

---

## Verification & Test Suites

```bash
# Run all 7 test suites sequentially (Unit, Syntax, Isolated DB, Edge Cases, Platform, E2E, Live Workflows)
npm test

# Individual suites:
npm run test:unit        # Pure unit tests (safety, restoration, 4-cell matrix) — no MySQL/ML needed
npm run test:syntax      # JavaScript syntax & Python compilation checks
npm run test:db          # Isolated test DB schema (18 tables), foreign keys, indexes, CRUD
npm run test:edge-cases  # Restoration tracking edge cases & null preservation
npm run test:e2e         # End-to-end API integration
npm run test:workflows   # Live user workflows
```

---

## Restoration Engine & Standards Configuration

- **Single Source of Truth:** All water quality limits (`BIS_IS_10500_2012` default profile) and per-parameter restoration tolerances live in `config/standards.json`. Parameters without acceptable/permissible ranges (e.g., `Conductivity_uScm`, `Organic_Carbon_mgL`, and screening-only `Trihalomethanes_ugL`) are skipped in directional restoration tracking.
- **Two Separate Status Concepts:**
  - `status` (project workflow stage): `Planned`, `Assessment pending`, `Treatment in progress`, `Monitoring in progress`, `Verification pending`, `Completed`, `Suspended`.
  - `restoration_status` (computed outcome from measurements): `Not Assessed`, `Improving`, `Stable`, `Deteriorating`, `Target Met`.
- **Alert Confirmation & Severity Grading:**
  - A deterioration alert is raised only when a parameter worsens beyond its configured tolerance on **two consecutive readings**, OR is out of range and worsens beyond **2x tolerance** in a single reading.
  - Severity (`Low`, `Medium`, `High`) is graded by how far the current value exceeds the permissible (or acceptable) limit and whether deterioration is confirmed across consecutive readings.
  - Playbook text (`config/restoration_playbook.json`) lists possible causes to investigate and options to evaluate with a certified engineer.
- **Partial Milestone Readings:** Missing parameters are preserved as `null` (never treated as `0`), excluded from directional/standard evaluation, and flagged via `analysis_status` (`ok` | `partial_reading` | `ml_unavailable`) and `warnings` in the API response.
