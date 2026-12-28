// Local server: static files from app/ plus the API, backed by an in-memory Postgres (PGlite).
// Usage: node dev.js [port]
const http = require("http"), fs = require("fs"), path = require("path");
const ROOT = path.join(__dirname, "app");
const TYPES = { ".html": "text/html; charset=utf-8", ".js": "text/javascript; charset=utf-8", ".css": "text/css; charset=utf-8", ".json": "application/json", ".png": "image/png" };

async function start(port = 8000) {
  if (!process.env.DATABASE_URL) {
    const { PGlite } = await import("@electric-sql/pglite");
    global.__LONGSTAY_PGLITE = new PGlite();
  }
  process.env.ADMIN_KEY = process.env.ADMIN_KEY || "dev-staff-key";
  const api = require("./api/index.js");
  const server = http.createServer((req, res) => {
    const url = new URL(req.url, "http://local");
    if (url.pathname.startsWith("/api")) return api(req, res);
    const file = path.join(ROOT, path.normalize(url.pathname === "/" ? "/index.html" : url.pathname));
    if (!file.startsWith(ROOT)) { res.statusCode = 403; return res.end(); }
    fs.readFile(file, (err, buf) => {
      if (err) { res.statusCode = 404; return res.end("not found"); }
      res.setHeader("Content-Type", TYPES[path.extname(file)] || "application/octet-stream"); res.end(buf);
    });
  });
  await new Promise(r => server.listen(port, "127.0.0.1", r));
  return server;
}
if (require.main === module) start(+process.argv[2] || 8000).then(s => console.log("LongStay on http://127.0.0.1:" + s.address().port + "  (staff key: " + process.env.ADMIN_KEY + ")"));
module.exports = { start };
