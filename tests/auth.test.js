const { describe, it } = require("node:test");
const assert = require("node:assert/strict");
const {
  ROLES,
  ROUTE_PERMISSIONS,
  canRolePerform,
  hashPassword,
  verifyPassword,
  generateToken,
  verifyToken,
  authenticate,
  authorizeRole,
} = require("../services/auth");

describe("services/auth.js", () => {
  it("hashes and verifies passwords with per-user random salt using scrypt + timingSafeEqual", () => {
    const { salt: s1, hash: h1 } = hashPassword("SecretPass123!");
    const { salt: s2, hash: h2 } = hashPassword("SecretPass123!");
    assert.notEqual(s1, s2);
    assert.notEqual(h1, h2);
    assert.equal(verifyPassword("SecretPass123!", h1, s1), true);
    assert.equal(verifyPassword("WrongPass", h1, s1), false);
    assert.equal(verifyPassword("SecretPass123!", h1, s2), false);
    assert.equal(verifyPassword("", h1, s1), false);
  });

  it("signs, verifies, and rejects expired or tampered tokens", () => {
    const token = generateToken({ id: 42, full_name: "Test Eng", email: "e@x.com", role: "district_engineer", district_id: 1 });
    const decoded = verifyToken(token);
    assert.ok(decoded);
    assert.equal(decoded.sub, 42);
    assert.equal(decoded.role, "district_engineer");

    // Expired token
    const expired = generateToken({ id: 42, role: "district_engineer" }, -1000);
    assert.equal(verifyToken(expired), null);

    // Tampered payload
    const [payload, sig] = token.split(".");
    const tamperedPayload = Buffer.from(JSON.stringify({ sub: 99, role: "district_engineer", exp: Date.now() + 60000 })).toString("base64url");
    assert.equal(verifyToken(`${tamperedPayload}.${sig}`), null);

    // Tampered signature
    assert.equal(verifyToken(`${payload}.${sig.slice(0, -2)}xx`), null);
    assert.equal(verifyToken("not-a-token"), null);
  });

  it("enforces role permission matrix across all routes and all three roles", () => {
    assert.deepEqual(ROLES, ["field_analyst", "district_engineer", "authority"]);

    for (const [routeKey, allowed] of Object.entries(ROUTE_PERMISSIONS)) {
      if (allowed.length === 0) {
        assert.equal(canRolePerform(null, routeKey), true);
        assert.equal(canRolePerform("authority", routeKey), true);
      } else {
        assert.equal(canRolePerform("unknown", routeKey), false);
        assert.equal(canRolePerform("district_engineer", routeKey), allowed.includes("district_engineer"));
        assert.equal(canRolePerform("field_analyst", routeKey), allowed.includes("field_analyst"));
        assert.equal(canRolePerform("authority", routeKey), allowed.includes("authority"));
      }
    }

    // Spot-check critical boundaries
    assert.equal(canRolePerform("authority", "POST:/api/analyze"), false);
    assert.equal(canRolePerform("field_analyst", "POST:/api/analyze"), true);
    assert.equal(canRolePerform("field_analyst", "DELETE:/api/restoration/projects/:id"), false);
    assert.equal(canRolePerform("district_engineer", "DELETE:/api/restoration/projects/:id"), true);
    assert.equal(canRolePerform("field_analyst", "POST:/api/alerts/:id/resolve"), false);
    assert.equal(canRolePerform("district_engineer", "POST:/api/alerts/:id/reopen"), true);
  });

  it("authenticate and authorizeRole middlewares return 401/403 properly and pass valid requests", () => {
    const makeRes = () => {
      const r = { statusCode: 200, body: null };
      r.status = (code) => { r.statusCode = code; return r; };
      r.json = (b) => { r.body = b; return r; };
      return r;
    };

    // Missing token -> 401
    const r1 = makeRes();
    let called1 = false;
    authenticate({ headers: {} }, r1, () => { called1 = true; });
    assert.equal(called1, false);
    assert.equal(r1.statusCode, 401);

    // Valid analyst token -> passes authenticate, fails engineer-only authorizeRole with 403
    const tok = generateToken({ id: 7, role: "field_analyst" });
    const req2 = { headers: { authorization: `Bearer ${tok}` } };
    const r2 = makeRes();
    let called2 = false;
    authenticate(req2, r2, () => { called2 = true; });
    assert.equal(called2, true);
    assert.equal(req2.user.role, "field_analyst");

    const r3 = makeRes();
    let called3 = false;
    authorizeRole(["district_engineer"])(req2, r3, () => { called3 = true; });
    assert.equal(called3, false);
    assert.equal(r3.statusCode, 403);

    // Allowed role -> passes authorizeRole
    const r4 = makeRes();
    let called4 = false;
    authorizeRole(["field_analyst", "district_engineer"])(req2, r4, () => { called4 = true; });
    assert.equal(called4, true);
  });
});
