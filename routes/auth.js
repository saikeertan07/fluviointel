const express = require("express");
const pool = require("../db/pool");
const {
  ROLES,
  hashPassword,
  verifyPassword,
  generateToken,
  authenticate,
} = require("../services/auth");
const { ApiError } = require("../services/errors");

const wrap = (fn) => (req, res, next) => Promise.resolve(fn(req, res, next)).catch(next);
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

function sanitizeUserRow(u) {
  return {
    id: u.id,
    full_name: u.full_name,
    email: u.email,
    role: u.role,
    district_id: u.district_id ?? null,
    district_name: u.district_name || null,
    is_active: Boolean(u.is_active),
    created_at: u.created_at || null,
    last_login_at: u.last_login_at || null,
  };
}

module.exports = function createAuthRouter() {
  const router = express.Router();

  router.post("/api/auth/register", wrap(async (req, res) => {
    const { full_name, email, password, role, district_id } = req.body || {};

    if (!full_name || typeof full_name !== "string" || !full_name.trim()) {
      throw new ApiError(400, "INVALID_NAME", "full_name is required.");
    }
    const cleanEmail = String(email || "").trim().toLowerCase();
    if (!EMAIL_RE.test(cleanEmail)) {
      throw new ApiError(400, "INVALID_EMAIL", "A valid email address is required.");
    }
    if (!password || typeof password !== "string" || password.length < 8) {
      throw new ApiError(400, "WEAK_PASSWORD", "Password must be at least 8 characters long.");
    }
    if (!ROLES.includes(role)) {
      throw new ApiError(400, "INVALID_ROLE", `role must be one of: ${ROLES.join(", ")}.`);
    }

    let distId = null;
    if (district_id !== undefined && district_id !== null && district_id !== "") {
      distId = Number(district_id);
      if (!Number.isInteger(distId) || distId <= 0) {
        throw new ApiError(400, "INVALID_DISTRICT", "district_id must be a positive integer.");
      }
      const [dRows] = await pool.query("SELECT id FROM districts WHERE id = ?", [distId]);
      if (!dRows.length) {
        throw new ApiError(400, "DISTRICT_NOT_FOUND", "Selected district does not exist.");
      }
    }

    const [existing] = await pool.query("SELECT id FROM users WHERE email = ?", [cleanEmail]);
    if (existing.length) {
      throw new ApiError(409, "DUPLICATE_EMAIL", "An account with this email already exists.");
    }

    const { salt, hash } = hashPassword(password);
    const username = cleanEmail.split("@")[0].slice(0, 48) + "_" + Math.floor(100 + Math.random() * 900);

    const [ins] = await pool.query(
      `INSERT INTO users (username, full_name, email, password_hash, password_salt, role, district_id, is_active, last_login_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, 1, NOW())`,
      [username, full_name.trim(), cleanEmail, hash, salt, role, distId]
    );

    const [rows] = await pool.query(
      `SELECT u.id, u.full_name, u.email, u.role, u.district_id, d.name AS district_name, u.is_active, u.created_at, u.last_login_at
       FROM users u LEFT JOIN districts d ON d.id = u.district_id WHERE u.id = ?`,
      [ins.insertId]
    );
    const user = sanitizeUserRow(rows[0]);
    const token = generateToken(user);

    res.status(201).json({ success: true, token, user });
  }));

  router.post("/api/auth/login", wrap(async (req, res) => {
    const { email, password } = req.body || {};
    const cleanEmail = String(email || "").trim().toLowerCase();
    if (!cleanEmail || !password) {
      throw new ApiError(400, "MISSING_CREDENTIALS", "Email and password are required.");
    }

    const [rows] = await pool.query(
      `SELECT u.*, d.name AS district_name
       FROM users u LEFT JOIN districts d ON d.id = u.district_id
       WHERE u.email = ?`,
      [cleanEmail]
    );
    if (!rows.length || !rows[0].is_active) {
      throw new ApiError(401, "INVALID_CREDENTIALS", "Invalid email or password.");
    }

    const row = rows[0];
    if (!verifyPassword(password, row.password_hash, row.password_salt)) {
      throw new ApiError(401, "INVALID_CREDENTIALS", "Invalid email or password.");
    }

    await pool.query("UPDATE users SET last_login_at = NOW() WHERE id = ?", [row.id]);
    const user = sanitizeUserRow({ ...row, last_login_at: new Date().toISOString() });
    const token = generateToken(user);

    res.json({ success: true, token, user });
  }));

  router.get("/api/auth/session", authenticate, wrap(async (req, res) => {
    const [rows] = await pool.query(
      `SELECT u.id, u.full_name, u.email, u.role, u.district_id, d.name AS district_name, u.is_active, u.created_at, u.last_login_at
       FROM users u LEFT JOIN districts d ON d.id = u.district_id
       WHERE u.id = ? AND u.is_active = 1`,
      [req.user.sub]
    );
    if (!rows.length) {
      throw new ApiError(401, "UNAUTHORIZED", "User account is inactive or no longer exists.");
    }
    res.json({ success: true, user: sanitizeUserRow(rows[0]) });
  }));

  router.post("/api/auth/logout", (_req, res) => {
    res.json({ success: true, message: "Signed out successfully." });
  });

  return router;
};
