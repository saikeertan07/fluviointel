require("dotenv").config();
const path = require("path");
const express = require("express");
const cors = require("cors");
const helmet = require("helmet");
const rateLimit = require("express-rate-limit");

const config = require("./services/config");
const pool = require("./db/pool");
const { authenticate, authorizeRole } = require("./services/auth");
const { createAnalysisRouter } = require("./services/app");
const createHealthRouter = require("./routes/health");
const createAuthRouter = require("./routes/auth");
const createWaterBodiesRouter = require("./routes/water-bodies");
const createAnalyticsRouter = require("./routes/analytics");
const createRestorationRouter = require("./routes/restoration");
const createAlertsReportsRouter = require("./routes/alerts-reports");

const app = express();
app.disable("x-powered-by");

const PORT = Number(process.env.PORT || 3000);

app.use(helmet({
  contentSecurityPolicy: {
    directives: {
      defaultSrc: ["'self'"],
      scriptSrc: ["'self'", "'unsafe-inline'", "'unsafe-eval'", "https://cdnjs.cloudflare.com", "https://cdn.jsdelivr.net"],
      styleSrc: ["'self'", "'unsafe-inline'", "https://cdnjs.cloudflare.com"],
      imgSrc: ["'self'", "data:", "blob:", "https://mt1.google.com", "https://*.google.com", "https://server.arcgisonline.com", "https://tile.openstreetmap.org", "https://*.tile.openstreetmap.org", "https://tile.opentopomap.org", "https://cdnjs.cloudflare.com"],
      connectSrc: ["'self'", "http://localhost:3000", "http://127.0.0.1:3000", "http://127.0.0.1:5001", "https://*.ngrok-free.dev"],
      fontSrc: ["'self'", "https://cdnjs.cloudflare.com", "data:"],
      objectSrc: ["'none'"]
    }
  },
  crossOriginEmbedderPolicy: false
}));

const apiLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: 1000,
  standardHeaders: true,
  legacyHeaders: false,
  message: { success: false, error: "Rate limit exceeded. Please try again later.", code: "RATE_LIMITED" }
});
app.use("/api/", apiLimiter);

app.use(cors());
app.use(express.json({ limit: "5mb" }));
app.use(express.static(path.join(__dirname), { dotfiles: "allow" }));

app.use(createHealthRouter());
app.use(createAuthRouter());
app.use(createAnalysisRouter({ pool, authenticate, authorizeRole }));
app.use(createWaterBodiesRouter());
app.use(createAnalyticsRouter());
app.use(createRestorationRouter());
app.use(createAlertsReportsRouter());

app.use((err, _req, res, _next) => {
  const status = err.statusCode || err.status || 500;
  const code = err.code || "INTERNAL_ERROR";
  const message = err.message || "An unexpected internal error occurred.";
  res.status(status).json({
    success: false,
    error: { code, message, status }
  });
});

async function ensureDatabaseReady() {
  try {
    const [rows] = await pool.query("SELECT COUNT(*) AS cnt FROM districts");
    if (rows && rows[0] && rows[0].cnt > 0) return;
  } catch {
    // Table missing on fresh cloud MySQL -> run seed
  }
  console.log("Database empty or uninitialized — running db/seed.js...");
  const { execSync } = require("child_process");
  execSync("node db/seed.js", { stdio: "inherit" });
}

ensureDatabaseReady()
  .catch((err) => console.error("Auto-seed warning:", err.message))
  .finally(() => {
    app.listen(PORT, () => {
      console.log("====================================================");
      console.log("FluvioIntel Water Intelligence & Restoration API");
      console.log(`Server running at: http://localhost:${PORT}`);
      console.log(`Connected ML Engine at: ${config.mlUrl}`);
      console.log(`Database connected: ${process.env.DB_NAME || "water_checker"}`);
      console.log("====================================================");
    });
  });
