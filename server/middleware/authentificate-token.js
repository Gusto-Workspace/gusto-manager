const jwt = require("jsonwebtoken");
const {
  accountAuditContext, isAccountSessionValid, isSuperAdminSession,
} = require("../services/shared/account-session.service");
const JWT_SECRET = process.env.JWT_SECRET;
const supportAuditAttached = Symbol("supportAuditAttached");
const readMethods = new Set(["GET", "HEAD", "OPTIONS"]);
const sensitiveRead = /\/(?:reveal|export|download|backup)(?:\/|$)/;

function auditSupportRequest(req, res, user) {
  if (!isSuperAdminSession(user) || typeof res.once !== "function" || res[supportAuditAttached]) return;
  res[supportAuditAttached] = true;
  res.once("finish", () => {
    const route = req.route?.path;
    if (res.statusCode < 400 && req.method === "POST" && route === "/restaurants/:restaurantId/callsense/customer-identities") return;
    if (res.statusCode === 204 && req.method === "DELETE" && route === "/restaurants/:restaurantId/time-clock/devices/:deviceId") return;
    if (res.statusCode === 201 && req.method === "POST" && route === "/restaurants/:restaurantId/time-clock/devices") return;
    if (res.statusCode < 400 && (typeof route !== "string" || readMethods.has(req.method) && !sensitiveRead.test(route))) return;
    console.info("[support-audit]", {
      ...accountAuditContext(user),
      actor: user.id,
      method: req.method,
      route: typeof route === "string" ? route : null,
      status: res.statusCode,
    });
  });
}

const defaultDenial = (res, code, message) => res.status(403).json({ message });

async function authenticateToken(req, res, next, deny = defaultDenial) {
  const token = req.headers["authorization"]?.split(" ")[1];

  if (!token) {
    return deny(res, "AUTH_REQUIRED", "Token not provided");
  }

  try {
    const user = jwt.verify(token, JWT_SECRET, { algorithms: ["HS256"] });
    auditSupportRequest(req, res, user);
    const sessionIsValid = await isAccountSessionValid(user);

    if (!sessionIsValid) {
      return deny(res, "INVALID_SESSION", "Session revoked");
    }

    req.user = user;
    return next();
  } catch {
    return deny(res, "INVALID_SESSION", "Invalid or expired token");
  }
}

module.exports = authenticateToken;
module.exports.withDenial = (deny) => (req, res, next) => authenticateToken(req, res, next, deny);
