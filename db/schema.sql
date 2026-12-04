-- ============================================================================
-- Water Intelligence & Smart Restoration Platform - Comprehensive MySQL Schema
-- ============================================================================

CREATE DATABASE IF NOT EXISTS water_checker
  CHARACTER SET utf8mb4
  COLLATE utf8mb4_unicode_ci;

USE water_checker;

-- 1. Dataset metadata and statistics
CREATE TABLE IF NOT EXISTS dataset_meta (
  meta_key VARCHAR(64) PRIMARY KEY,
  meta_value TEXT NOT NULL
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS overall_stats (
  param_name VARCHAR(64) PRIMARY KEY,
  mean_val DOUBLE NOT NULL
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- 2. Core geographic and source dimensions
CREATE TABLE IF NOT EXISTS districts (
  id INT AUTO_INCREMENT PRIMARY KEY,
  name VARCHAR(120) NOT NULL UNIQUE,
  lat DOUBLE NOT NULL,
  lng DOUBLE NOT NULL
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS water_sources (
  id INT AUTO_INCREMENT PRIMARY KEY,
  source_key VARCHAR(64) NOT NULL UNIQUE,
  label VARCHAR(120) NOT NULL,
  color VARCHAR(20) NOT NULL,
  icon VARCHAR(16) NOT NULL,
  angle INT NOT NULL
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS location_summaries (
  id INT AUTO_INCREMENT PRIMARY KEY,
  district_id INT NOT NULL,
  source_id INT NOT NULL,
  sample_count INT NOT NULL,
  potable_pct DOUBLE NOT NULL,
  UNIQUE KEY uq_district_source (district_id, source_id),
  KEY fk_loc_source (source_id),
  CONSTRAINT fk_loc_district FOREIGN KEY (district_id) REFERENCES districts(id) ON DELETE CASCADE,
  CONSTRAINT fk_loc_source FOREIGN KEY (source_id) REFERENCES water_sources(id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS location_param_stats (
  id INT AUTO_INCREMENT PRIMARY KEY,
  location_id INT NOT NULL,
  param_name VARCHAR(64) NOT NULL,
  mean_val DOUBLE,
  min_val DOUBLE,
  max_val DOUBLE,
  p05_val DOUBLE,
  p95_val DOUBLE,
  UNIQUE KEY uq_loc_param (location_id, param_name),
  CONSTRAINT fk_stat_location FOREIGN KEY (location_id) REFERENCES location_summaries(id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS location_monthly_readings (
  id INT AUTO_INCREMENT PRIMARY KEY,
  location_id INT NOT NULL,
  month_ym CHAR(7) NOT NULL,
  sample_count INT NOT NULL DEFAULT 0,
  potable_pct DOUBLE,
  pH DOUBLE,
  Hardness_mgL DOUBLE,
  TDS_mgL DOUBLE,
  Chloramines_mgL DOUBLE,
  Sulfate_mgL DOUBLE,
  Conductivity_uScm DOUBLE,
  Organic_Carbon_mgL DOUBLE,
  Trihalomethanes_ugL DOUBLE,
  Turbidity_NTU DOUBLE,
  UNIQUE KEY uq_loc_month (location_id, month_ym),
  CONSTRAINT fk_month_location FOREIGN KEY (location_id) REFERENCES location_summaries(id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS telangana_locations (
  id INT AUTO_INCREMENT PRIMARY KEY,
  district_id INT NOT NULL,
  name VARCHAR(160) NOT NULL,
  location_type VARCHAR(40) NOT NULL DEFAULT 'Mandal / Town',
  lat DOUBLE NOT NULL,
  lng DOUBLE NOT NULL,
  UNIQUE KEY uq_dist_loc (district_id, name),
  CONSTRAINT fk_tloc_district FOREIGN KEY (district_id) REFERENCES districts(id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- 3. Water Bodies (Official monitoring stations per district & water source)
CREATE TABLE IF NOT EXISTS water_bodies (
  id INT AUTO_INCREMENT PRIMARY KEY,
  district_id INT NOT NULL,
  water_source_id INT NOT NULL,
  name VARCHAR(160) NOT NULL,
  code VARCHAR(64) NOT NULL UNIQUE,
  category VARCHAR(64) NOT NULL,
  lat DOUBLE NULL,
  lng DOUBLE NULL,
  description TEXT,
  created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
  UNIQUE KEY uq_wb (district_id, water_source_id),
  KEY idx_wb_dist (district_id),
  KEY idx_wb_source (water_source_id),
  CONSTRAINT fk_wb_district FOREIGN KEY (district_id) REFERENCES districts(id) ON DELETE CASCADE,
  CONSTRAINT fk_wb_source FOREIGN KEY (water_source_id) REFERENCES water_sources(id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- 4. Water Samples (Time-series recorded physical/chemical observations)
CREATE TABLE IF NOT EXISTS water_samples (
  id INT AUTO_INCREMENT PRIMARY KEY,
  sample_code VARCHAR(64) NOT NULL UNIQUE,
  district_id INT NULL,
  water_source_id INT NULL,
  water_body_id INT NULL,
  sample_name VARCHAR(160) NULL,
  sampling_date DATE NULL,
  measurement_method VARCHAR(64) DEFAULT 'field_sensor',
  pH DOUBLE NULL,
  Hardness_mgL DOUBLE NULL,
  TDS_mgL DOUBLE NULL,
  Chloramines_mgL DOUBLE NULL,
  Sulfate_mgL DOUBLE NULL,
  Conductivity_uScm DOUBLE NULL,
  Organic_Carbon_mgL DOUBLE NULL,
  Trihalomethanes_ugL DOUBLE NULL,
  Turbidity_NTU DOUBLE NULL,
  potability_ground_truth INT NULL,
  source_type VARCHAR(32) DEFAULT 'dataset_seed',
  created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
  KEY idx_ws_district (district_id),
  KEY idx_ws_source (water_source_id),
  KEY idx_ws_wb (water_body_id),
  KEY idx_ws_date (sampling_date),
  CONSTRAINT fk_ws_district FOREIGN KEY (district_id) REFERENCES districts(id) ON DELETE SET NULL,
  CONSTRAINT fk_ws_source FOREIGN KEY (water_source_id) REFERENCES water_sources(id) ON DELETE SET NULL,
  CONSTRAINT fk_ws_wb FOREIGN KEY (water_body_id) REFERENCES water_bodies(id) ON DELETE SET NULL,
  CONSTRAINT chk_ws_ph CHECK (pH IS NULL OR (pH >= 0 AND pH <= 14)),
  CONSTRAINT chk_ws_nonneg CHECK (
    (Hardness_mgL IS NULL OR Hardness_mgL >= 0) AND
    (TDS_mgL IS NULL OR TDS_mgL >= 0) AND
    (Chloramines_mgL IS NULL OR Chloramines_mgL >= 0) AND
    (Sulfate_mgL IS NULL OR Sulfate_mgL >= 0) AND
    (Conductivity_uScm IS NULL OR Conductivity_uScm >= 0) AND
    (Organic_Carbon_mgL IS NULL OR Organic_Carbon_mgL >= 0) AND
    (Trihalomethanes_ugL IS NULL OR Trihalomethanes_ugL >= 0) AND
    (Turbidity_NTU IS NULL OR Turbidity_NTU >= 0)
  )
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- 5. Machine Learning & Compliance Sample Analyses
CREATE TABLE IF NOT EXISTS sample_analyses (
  id INT AUTO_INCREMENT PRIMARY KEY,
  sample_id INT NULL,
  sample_code VARCHAR(64) NULL,
  district_name VARCHAR(120) NULL,
  water_source VARCHAR(64) NULL,
  input_measurements JSON NOT NULL,
  predicted_class INT NULL,
  predicted_label VARCHAR(32) NULL,
  probability_potable DOUBLE NULL,
  confidence DOUBLE NULL,
  shap_explanation JSON NULL,
  is_anomaly TINYINT DEFAULT 0,
  anomaly_score DOUBLE NULL,
  anomaly_agreement VARCHAR(32) NULL,
  anomaly_severity VARCHAR(32) NULL,
  cluster_id INT NULL,
  pc1 DOUBLE NULL,
  pc2 DOUBLE NULL,
  hotelling_t2 DOUBLE NULL,
  safety_status VARCHAR(64) NULL,
  matrix_cell VARCHAR(32) NULL,
  investigation_priority VARCHAR(32) NULL,
  treatment_summary JSON NULL,
  created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
  KEY idx_sa_sample (sample_id),
  CONSTRAINT fk_sa_sample FOREIGN KEY (sample_id) REFERENCES water_samples(id) ON DELETE SET NULL
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- 6. Scientific Treatment Knowledge Base (Separated causes, procedures, limitations, verification)
CREATE TABLE IF NOT EXISTS treatment_knowledge_base (
  id INT AUTO_INCREMENT PRIMARY KEY,
  condition_key VARCHAR(64) NOT NULL UNIQUE,
  problem_title VARCHAR(160) NOT NULL,
  affected_parameters JSON NOT NULL,
  possible_causes JSON NOT NULL,
  treatment_approach VARCHAR(200) NOT NULL,
  mechanism_description TEXT NOT NULL,
  step_by_step_procedure JSON NOT NULL,
  scientific_rationale TEXT NOT NULL,
  why_appropriate TEXT NOT NULL,
  limitations TEXT NOT NULL,
  environmental_considerations TEXT NOT NULL,
  alternative_approaches JSON NOT NULL,
  verification_measurements JSON NOT NULL,
  professional_verification_requirements TEXT NOT NULL,
  regulatory_reference VARCHAR(160) DEFAULT 'BIS IS 10500:2012 / WHO Guidelines'
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- 7. Restoration Projects
-- 7. Users & Role-Based Access Control (defined before restoration tables for audit FKs)
CREATE TABLE IF NOT EXISTS users (
  id INT AUTO_INCREMENT PRIMARY KEY,
  username VARCHAR(64) NULL UNIQUE,
  full_name VARCHAR(120) NOT NULL,
  email VARCHAR(160) NOT NULL UNIQUE,
  password_hash VARCHAR(128) NOT NULL,
  password_salt VARCHAR(64) NOT NULL,
  role ENUM('field_analyst', 'district_engineer', 'authority') NOT NULL DEFAULT 'field_analyst',
  district_id INT NULL,
  is_active TINYINT NOT NULL DEFAULT 1,
  created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
  last_login_at TIMESTAMP NULL DEFAULT NULL,
  KEY idx_users_role (role),
  CONSTRAINT fk_users_district FOREIGN KEY (district_id) REFERENCES districts(id) ON DELETE SET NULL
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- 8. Smart Water Restoration Projects (Feature 3)
CREATE TABLE IF NOT EXISTS restoration_projects (
  id INT AUTO_INCREMENT PRIMARY KEY,
  water_body_id INT NULL,
  project_code VARCHAR(64) NOT NULL UNIQUE,
  water_body_name VARCHAR(160) NOT NULL,
  district_id INT NOT NULL,
  water_source_id INT NOT NULL,
  location_lat DOUBLE NULL,
  location_lng DOUBLE NULL,
  status VARCHAR(48) DEFAULT 'Monitoring in progress',
  treatment_approach VARCHAR(200) NOT NULL,
  treatment_technologies JSON NULL,
  start_date DATE NOT NULL,
  target_completion_date DATE NULL,
  next_monitoring_date DATE NULL,
  verification_date DATE NULL,
  lead_agency VARCHAR(160) NULL,
  baseline_sample_id INT NULL,
  baseline_measurements JSON NOT NULL,
  current_measurements JSON NULL,
  overall_progress_pct DOUBLE DEFAULT 0,
  restoration_status ENUM('Not Assessed', 'Improving', 'Stable', 'Deteriorating', 'Target Met') NOT NULL DEFAULT 'Not Assessed' COMMENT 'Computed outcome from measurement history',
  is_synthetic_demo TINYINT DEFAULT 0,
  notes TEXT NULL,
  created_by INT NULL,
  created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
  KEY idx_rp_wb (water_body_id),
  KEY idx_rp_dist (district_id),
  KEY idx_rp_source (water_source_id),
  KEY idx_rp_status (status),
  CONSTRAINT fk_rp_wb FOREIGN KEY (water_body_id) REFERENCES water_bodies(id) ON DELETE SET NULL,
  CONSTRAINT fk_rp_district FOREIGN KEY (district_id) REFERENCES districts(id) ON DELETE CASCADE,
  CONSTRAINT fk_rp_source FOREIGN KEY (water_source_id) REFERENCES water_sources(id) ON DELETE CASCADE,
  CONSTRAINT fk_rp_baseline_sample FOREIGN KEY (baseline_sample_id) REFERENCES water_samples(id) ON DELETE SET NULL,
  CONSTRAINT fk_rp_created_by FOREIGN KEY (created_by) REFERENCES users(id) ON DELETE SET NULL,
  CONSTRAINT chk_rp_progress CHECK (overall_progress_pct >= 0 AND overall_progress_pct <= 100),
  CONSTRAINT chk_rp_dates CHECK (target_completion_date IS NULL OR target_completion_date >= start_date),
  CONSTRAINT chk_rp_lat CHECK (location_lat IS NULL OR (location_lat >= -90 AND location_lat <= 90)),
  CONSTRAINT chk_rp_lng CHECK (location_lng IS NULL OR (location_lng >= -180 AND location_lng <= 180)),
  CONSTRAINT chk_rp_status CHECK (status IN ('Planned', 'Assessment pending', 'Treatment in progress', 'Monitoring in progress', 'Verification pending', 'Completed', 'Suspended'))
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- 9. Restoration Measurements (Multi-milestone chemical observations)
CREATE TABLE IF NOT EXISTS restoration_measurements (
  id INT AUTO_INCREMENT PRIMARY KEY,
  project_id INT NOT NULL,
  measurement_date DATE NOT NULL,
  sequence_order INT NOT NULL DEFAULT 1,
  milestone_name VARCHAR(120) NULL,
  pH DOUBLE NULL,
  Hardness_mgL DOUBLE NULL,
  TDS_mgL DOUBLE NULL,
  Chloramines_mgL DOUBLE NULL,
  Sulfate_mgL DOUBLE NULL,
  Conductivity_uScm DOUBLE NULL,
  Organic_Carbon_mgL DOUBLE NULL,
  Trihalomethanes_ugL DOUBLE NULL,
  Turbidity_NTU DOUBLE NULL,
  classification_label VARCHAR(32) NULL,
  is_anomaly TINYINT NULL,
  safety_status VARCHAR(64) NULL,
  analysis_status ENUM('ok', 'ml_unavailable', 'partial_reading') NOT NULL DEFAULT 'ok',
  parameters_summary JSON NULL,
  analyst_notes TEXT NULL,
  created_by INT NULL,
  created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
  KEY idx_rm_proj_date (project_id, measurement_date, sequence_order),
  CONSTRAINT fk_rm_project FOREIGN KEY (project_id) REFERENCES restoration_projects(id) ON DELETE CASCADE,
  CONSTRAINT fk_rm_created_by FOREIGN KEY (created_by) REFERENCES users(id) ON DELETE SET NULL,
  CONSTRAINT chk_rm_ph CHECK (pH IS NULL OR (pH >= 0 AND pH <= 14)),
  CONSTRAINT chk_rm_nonneg CHECK (
    (Hardness_mgL IS NULL OR Hardness_mgL >= 0) AND
    (TDS_mgL IS NULL OR TDS_mgL >= 0) AND
    (Chloramines_mgL IS NULL OR Chloramines_mgL >= 0) AND
    (Sulfate_mgL IS NULL OR Sulfate_mgL >= 0) AND
    (Conductivity_uScm IS NULL OR Conductivity_uScm >= 0) AND
    (Organic_Carbon_mgL IS NULL OR Organic_Carbon_mgL >= 0) AND
    (Trihalomethanes_ugL IS NULL OR Trihalomethanes_ugL >= 0) AND
    (Turbidity_NTU IS NULL OR Turbidity_NTU >= 0)
  )
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- 10. Restoration & Treatment Activities Log (Intervention logs linked to restoration monitoring)
CREATE TABLE IF NOT EXISTS restoration_activities (
  id INT AUTO_INCREMENT PRIMARY KEY,
  project_id INT NOT NULL,
  activity_date DATE NOT NULL,
  activity_type VARCHAR(64) NOT NULL,
  treatment_approach VARCHAR(160) NOT NULL,
  responsible_agency VARCHAR(160) NULL,
  description TEXT NOT NULL,
  supporting_observations TEXT NULL,
  followup_date DATE NULL,
  observed_outcome VARCHAR(64) NULL,
  created_by INT NULL,
  created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
  KEY idx_ra_proj (project_id),
  KEY idx_ra_date (activity_date),
  CONSTRAINT fk_ra_project FOREIGN KEY (project_id) REFERENCES restoration_projects(id) ON DELETE CASCADE,
  CONSTRAINT fk_ra_created_by FOREIGN KEY (created_by) REFERENCES users(id) ON DELETE SET NULL
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- 11. Adaptive Restoration Alerts
CREATE TABLE IF NOT EXISTS alerts (
  id INT AUTO_INCREMENT PRIMARY KEY,
  project_id INT NULL,
  sample_code VARCHAR(64) NULL,
  alert_type VARCHAR(64) NOT NULL,
  severity VARCHAR(32) NOT NULL,
  parameter_name VARCHAR(64) NULL,
  previous_value DOUBLE NULL,
  current_value DOUBLE NULL,
  target_limit VARCHAR(64) NULL,
  message TEXT NOT NULL,
  possible_causes TEXT NULL,
  recommendation TEXT NOT NULL,
  alternative_options JSON NULL,
  next_measurements JSON NULL,
  is_resolved TINYINT DEFAULT 0,
  resolved_by INT NULL,
  resolved_at TIMESTAMP NULL DEFAULT NULL,
  created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
  KEY idx_alerts_proj (project_id, is_resolved),
  CONSTRAINT fk_alerts_project FOREIGN KEY (project_id) REFERENCES restoration_projects(id) ON DELETE CASCADE,
  CONSTRAINT fk_alerts_resolved_by FOREIGN KEY (resolved_by) REFERENCES users(id) ON DELETE SET NULL
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- 12. Operational Predictions
CREATE TABLE IF NOT EXISTS predictions (
  id INT AUTO_INCREMENT PRIMARY KEY,
  district VARCHAR(120) NOT NULL,
  water_source VARCHAR(64) NOT NULL,
  input_payload JSON NOT NULL,
  prediction_result JSON NOT NULL,
  operator_status VARCHAR(120),
  color_code VARCHAR(32),
  drinking_safety_pct DOUBLE,
  potability TINYINT,
  is_anomaly TINYINT,
  created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
