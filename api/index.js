// The whole API is one serverless function. vercel.json rewrites /api/* here.
const core = require("../server/core.js");
const { getDb, NoDatabase } = require("../server/db.js");

const MAX_BODY = 400 * 1024;

async function readBody(req) {
  if (req.body !== undefined && req.body !== null) {
    if (typeof req.body === "string") return req.body ? JSON.parse(req.body) : {};
    if (Buffer.isBuffer(req.body)) return req.body.length ? JSON.parse(req.body.toString("utf8")) : {};
    return req.body;
  }
  const chunks = []; let size = 0;
  for await (const c of req) { size += c.length; if (size > MAX_BODY) throw new core.HttpError(413, "Request too large."); chunks.push(c); }
  return chunks.length ? JSON.parse(Buffer.concat(chunks).toString("utf8")) : {};
}

function send(res, status, obj) {
  res.statusCode = status;
  res.setHeader("Content-Type", "application/json; charset=utf-8");
  res.setHeader("Cache-Control", "no-store");
  res.end(JSON.stringify(obj));
}

module.exports = async function handler(req, res) {
  try {
    const url = new URL(req.url, "http://local");
    const path = (url.searchParams.get("path") || url.pathname.replace(/^\/api\/?/, "")).replace(/^\/+|\/+$/g, "");
    const route = req.method + " " + path;
    if (route === "GET health") return send(res, 200, { ok: true, database: !!(process.env.DATABASE_URL || global.__LONGSTAY_PGLITE) });

    if (req.method === "POST") {       // browsers send Origin on POST; refuse posts made from other sites
      const origin = req.headers.origin;
      if (origin && new URL(origin).host !== req.headers.host) throw new core.HttpError(403, "Cross-site request refused.");
      if (Number(req.headers["content-length"] || 0) > MAX_BODY) throw new core.HttpError(413, "Request too large.");
    } else if (req.method !== "GET") throw new core.HttpError(405, "Method not allowed.");

    const db = await getDb();
    const ip = core.ipHash(String(req.headers["x-real-ip"] || req.headers["x-forwarded-for"] || (req.socket && req.socket.remoteAddress) || "").split(",")[0].trim());
    const token = req.headers["x-rescuer-token"];
    const body = req.method === "POST" ? await readBody(req) : null;
    const staff = () => core.requireStaff(req.headers["x-staff-key"]);

    switch (route) {
      case "GET board": return send(res, 200, await core.board(db, token));
      case "POST pets": return send(res, 201, await core.createPet(db, token, body, ip));
      case "POST checkout": return send(res, 201, await core.openCheckout(db, body, ip));
      case "POST checkout/confirm": return send(res, 200, await core.confirmCheckout(db, body, ip));
      case "GET manage": return send(res, 200, await core.manage(db, token));
      case "POST receipts": return send(res, 201, await core.addReceipt(db, token, body, ip));
      case "POST adopted": return send(res, 200, await core.markAdopted(db, token, body));
      case "GET staff": staff(); return send(res, 200, await core.staffQueue(db));
      case "POST staff/listing": staff(); return send(res, 200, await core.staffListing(db, body));
      case "POST staff/receipt": staff(); return send(res, 200, await core.staffReceipt(db, body));
      default: throw new core.HttpError(404, "Not found.");
    }
  } catch (e) {
    if (e instanceof core.HttpError) return send(res, e.status, { error: e.message, code: e.code });
    if (e instanceof NoDatabase) return send(res, 503, { error: "The shared backend is not configured.", code: "no_database" });
    if (e instanceof SyntaxError) return send(res, 400, { error: "Invalid JSON." });
    console.error(e);
    return send(res, 500, { error: "Something went wrong." });
  }
};
