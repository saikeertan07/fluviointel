const mysql = require("mysql2/promise");

const pool = mysql.createPool({
  host: process.env.DB_HOST || "127.0.0.1",
  port: Number(process.env.DB_PORT || 3306),
  user: process.env.DB_USER || "water_app",
  password: process.env.DB_PASSWORD || "water_checker_pass",
  database: process.env.DB_NAME || "water_checker",
  waitForConnections: true,
  connectionLimit: 15,
});

pool.on("connection", (conn) => {
  conn.query("SET SESSION sql_mode=(SELECT REPLACE(@@sql_mode,'ONLY_FULL_GROUP_BY',''))");
});

/**
 * Execute an async callback inside a MySQL transaction.
 * Automatically commits on success and rolls back on any error.
 */
async function withTransaction(fn) {
  const conn = await pool.getConnection();
  try {
    await conn.beginTransaction();
    const result = await fn(conn);
    await conn.commit();
    return result;
  } catch (err) {
    try {
      await conn.rollback();
    } catch (rbErr) {
      console.error("Transaction rollback error:", rbErr.message);
    }
    throw err;
  } finally {
    conn.release();
  }
}

module.exports = pool;
module.exports.withTransaction = withTransaction;
