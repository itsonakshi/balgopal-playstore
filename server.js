/**
 * ============================================================
 *  Play Store Style APK Server (Zero Dependencies)
 * ============================================================
 *  - Public frontend (/) only sees app details + /api/download
 *  - Google Drive APK URL stays ONLY on the backend inside:
 *      data/app-config.json
 *  - Private Admin Panel (/admin) lets you update the Drive link
 *    and app details securely using ADMIN_PASSWORD.
 *
 *  Run:
 *    node server.js
 *  Custom password & port:
 *    $env:ADMIN_PASSWORD="StrongPassword123"; $env:PORT="8123"; node server.js
 */

"use strict";

const http = require("http");
const fs = require("fs");
const path = require("path");
const crypto = require("crypto");

const PORT = Number(process.env.PORT || 8123);
const HOST = process.env.HOST || "0.0.0.0";
const ROOT_DIR = __dirname;
const DATA_DIR = path.join(ROOT_DIR, "data");
const CONFIG_PATH = path.join(DATA_DIR, "app-config.json");
const STATS_PATH = path.join(DATA_DIR, "stats.json");
const ASSETS_DIR = path.join(ROOT_DIR, "assets");

// Optional local .env loader (for local testing without committing secrets)
const ENV_PATH = path.join(ROOT_DIR, ".env");
if (fs.existsSync(ENV_PATH)) {
  for (const line of fs.readFileSync(ENV_PATH, "utf8").split(/\r?\n/)) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith("#")) continue;
    const eq = trimmed.indexOf("=");
    if (eq === -1) continue;
    const key = trimmed.slice(0, eq).trim();
    const val = trimmed.slice(eq + 1).trim();
    if (key && !(key in process.env)) {
      process.env[key] = val;
    }
  }
}

const ADMIN_PASSWORD = process.env.ADMIN_PASSWORD || "admin123";
const sessions = new Map(); // token -> expiresAt
const SESSION_TTL_MS = 1000 * 60 * 60 * 6; // 6 hours

// Strict static file allowlist — backend files and /data/* are NEVER served
const STATIC_FILES = new Map([
  ["/", { file: path.join(ROOT_DIR, "index.html"), type: "text/html; charset=utf-8" }],
  ["/index.html", { file: path.join(ROOT_DIR, "index.html"), type: "text/html; charset=utf-8" }],
  ["/styles.css", { file: path.join(ROOT_DIR, "styles.css"), type: "text/css; charset=utf-8" }],
  ["/app.js", { file: path.join(ROOT_DIR, "app.js"), type: "application/javascript; charset=utf-8" }],
  ["/admin", { file: path.join(ROOT_DIR, "admin.html"), type: "text/html; charset=utf-8" }],
  ["/admin.html", { file: path.join(ROOT_DIR, "admin.html"), type: "text/html; charset=utf-8" }],
]);

const MIME_TYPES = {
  ".svg": "image/svg+xml",
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".webp": "image/webp",
  ".gif": "image/gif",
  ".ico": "image/x-icon",
};

/* ------------------------------------------------------------
   Backend Config & Google Drive Helpers
   ------------------------------------------------------------ */
function ensureDataDir() {
  if (!fs.existsSync(DATA_DIR)) {
    fs.mkdirSync(DATA_DIR, { recursive: true });
  }
}

function readConfig() {
  ensureDataDir();
  const raw = fs.readFileSync(CONFIG_PATH, "utf8");
  return JSON.parse(raw);
}

function writeConfig(cfg) {
  ensureDataDir();
  fs.writeFileSync(CONFIG_PATH, JSON.stringify(cfg, null, 2), "utf8");
}

function readStats() {
  ensureDataDir();
  try {
    return JSON.parse(fs.readFileSync(STATS_PATH, "utf8"));
  } catch {
    return { totalDownloads: 0, lastDownloadAt: null };
  }
}

function recordDownload() {
  const stats = readStats();
  stats.totalDownloads = (Number(stats.totalDownloads) || 0) + 1;
  stats.lastDownloadAt = new Date().toISOString();
  fs.writeFileSync(STATS_PATH, JSON.stringify(stats, null, 2), "utf8");
  return stats;
}

function extractDriveFileId(input) {
  if (!input || typeof input !== "string") return "";
  const trimmed = input.trim();
  if (!trimmed || trimmed.includes("REPLACE_WITH_YOUR_FILE_ID")) return "";

  const dMatch = trimmed.match(/\/file\/d\/([a-zA-Z0-9_-]{10,})/);
  if (dMatch) return dMatch[1];

  const genericDMatch = trimmed.match(/\/d\/([a-zA-Z0-9_-]{10,})/);
  if (genericDMatch) return genericDMatch[1];

  const idParamMatch = trimmed.match(/[?&]id=([a-zA-Z0-9_-]{10,})/);
  if (idParamMatch) return idParamMatch[1];

  if (/^[a-zA-Z0-9_-]{15,}$/.test(trimmed)) return trimmed;

  return "";
}

function isConfiguredUrl(rawUrl) {
  return Boolean(extractDriveFileId(rawUrl)) || Boolean(rawUrl && /^https?:\/\//i.test(rawUrl) && !rawUrl.includes("REPLACE_WITH_YOUR_FILE_ID"));
}

function getEffectiveDriveUrl(cfg) {
  if (isConfiguredUrl(cfg?.driveApkUrl)) return cfg.driveApkUrl.trim();
  if (isConfiguredUrl(process.env.DRIVE_APK_URL)) return process.env.DRIVE_APK_URL.trim();
  return "";
}

function resolveDownloadUrl(rawUrl) {
  const fileId = extractDriveFileId(rawUrl);
  if (fileId) {
    return `https://drive.usercontent.google.com/download?id=${encodeURIComponent(fileId)}&export=download&confirm=t`;
  }
  if (rawUrl && /^https?:\/\//i.test(rawUrl) && !rawUrl.includes("REPLACE_WITH_YOUR_FILE_ID")) {
    return rawUrl.trim();
  }
  return "";
}

const assetHashCache = new Map(); // filePath -> { key, hash }

function getFileVersionHash(filePath) {
  try {
    const stat = fs.statSync(filePath);
    const key = `${stat.size}:${stat.mtimeMs}`;
    const cached = assetHashCache.get(filePath);
    if (cached && cached.key === key) return cached.hash;
    const hash = crypto.createHash("sha256").update(fs.readFileSync(filePath)).digest("hex").slice(0, 10);
    assetHashCache.set(filePath, { key, hash });
    return hash;
  } catch {
    return "";
  }
}

function withAssetVersion(rawUrl) {
  if (!rawUrl || typeof rawUrl !== "string") return rawUrl;
  const trimmed = rawUrl.trim();
  const cleanPath = trimmed.split(/[?#]/)[0];
  if (!/^(\.\/|\/)assets\//i.test(cleanPath)) return trimmed;
  const safeName = path.basename(decodeURIComponent(cleanPath.replace(/^(\.\/|\/)assets\//i, "")));
  const filePath = path.resolve(ASSETS_DIR, safeName);
  if (!filePath.startsWith(ASSETS_DIR + path.sep)) return trimmed;
  const hash = getFileVersionHash(filePath);
  return hash ? `${cleanPath}?v=${hash}` : trimmed;
}

/**
 * Strip secret/backend-only fields before sending to public frontend!
 */
function toPublicConfig(cfg) {
  const { driveApkUrl, ...safePublic } = cfg;
  const effectiveUrl = getEffectiveDriveUrl(cfg);
  return {
    ...safePublic,
    iconUrl: withAssetVersion(safePublic.iconUrl),
    screenshots: Array.isArray(safePublic.screenshots)
      ? safePublic.screenshots.map(withAssetVersion)
      : safePublic.screenshots,
    downloadReady: Boolean(resolveDownloadUrl(effectiveUrl)),
    downloadEndpoint: "/api/download",
  };
}

/* ------------------------------------------------------------
   HTTP & Auth Helpers
   ------------------------------------------------------------ */
function sendJson(res, statusCode, payload) {
  const body = JSON.stringify(payload);
  res.writeHead(statusCode, {
    "Content-Type": "application/json; charset=utf-8",
    "Cache-Control": "no-store",
    "X-Content-Type-Options": "nosniff",
  });
  res.end(body);
}

function sendHtml(res, statusCode, html) {
  res.writeHead(statusCode, {
    "Content-Type": "text/html; charset=utf-8",
    "Cache-Control": "no-store",
    "X-Content-Type-Options": "nosniff",
  });
  res.end(html);
}

function readJsonBody(req, maxBytes = 1024 * 1024 * 2) {
  return new Promise((resolve, reject) => {
    let size = 0;
    const chunks = [];
    req.on("data", (chunk) => {
      size += chunk.length;
      if (size > maxBytes) {
        reject(new Error("Payload too large"));
        req.destroy();
        return;
      }
      chunks.push(chunk);
    });
    req.on("end", () => {
      try {
        const text = Buffer.concat(chunks).toString("utf8");
        resolve(text ? JSON.parse(text) : {});
      } catch {
        reject(new Error("Invalid JSON"));
      }
    });
    req.on("error", reject);
  });
}

function timingSafeEquals(a, b) {
  const bufA = Buffer.from(String(a || ""), "utf8");
  const bufB = Buffer.from(String(b || ""), "utf8");
  if (bufA.length !== bufB.length) return false;
  return crypto.timingSafeEqual(bufA, bufB);
}

function requireAdmin(req) {
  const auth = req.headers.authorization || "";
  const match = auth.match(/^Bearer\s+(.+)$/i);
  if (!match) return false;
  const token = match[1].trim();
  const expiresAt = sessions.get(token);
  if (!expiresAt) return false;
  if (Date.now() > expiresAt) {
    sessions.delete(token);
    return false;
  }
  return true;
}

function serveFile(req, res, filePath, contentType) {
  fs.readFile(filePath, (err, data) => {
    if (err) {
      res.writeHead(404, { "Content-Type": "text/plain; charset=utf-8" });
      res.end("Not found");
      return;
    }
    const etag = `"${crypto.createHash("sha1").update(data).digest("hex").slice(0, 16)}"`;
    const headers = {
      "Content-Type": contentType,
      "Cache-Control": "no-cache",
      ETag: etag,
      "X-Content-Type-Options": "nosniff",
    };
    if (req.headers["if-none-match"] === etag) {
      res.writeHead(304, headers);
      res.end();
      return;
    }
    res.writeHead(200, headers);
    res.end(data);
  });
}

/* ------------------------------------------------------------
   Request Router
   ------------------------------------------------------------ */
const server = http.createServer(async (req, res) => {
  const urlObj = new URL(req.url || "/", `http://${req.headers.host || "localhost"}`);
  const pathname = urlObj.pathname;
  const method = req.method || "GET";

  try {
    // 0. Health check for Render
    if (pathname === "/healthz" && method === "GET") {
      return sendJson(res, 200, { ok: true });
    }

    // 1. Public API: App details WITHOUT Drive URL
    if (pathname === "/api/app" && method === "GET") {
      const cfg = readConfig();
      return sendJson(res, 200, toPublicConfig(cfg));
    }

    // 2. Public API: Backend-controlled APK download redirect
    if (pathname === "/api/download" && method === "GET") {
      const cfg = readConfig();
      const targetUrl = resolveDownloadUrl(getEffectiveDriveUrl(cfg));

      if (!targetUrl) {
        return sendHtml(
          res,
          503,
          `<!DOCTYPE html><html><head><meta charset="utf-8"><title>Download Unavailable</title>
           <style>body{font-family:system-ui,sans-serif;display:flex;align-items:center;justify-content:center;min-height:100vh;margin:0;background:#f8f9fa;color:#202124;}
           .box{background:#fff;border:1px solid #e8eaed;border-radius:16px;padding:32px;max-width:440px;text-align:center;box-shadow:0 4px 16px rgba(0,0,0,.06);}
           h2{margin:0 0 8px;font-size:20px;}p{color:#5f6368;font-size:14px;line-height:1.5;}
           a{display:inline-block;margin-top:16px;background:#01875f;color:#fff;text-decoration:none;padding:10px 20px;border-radius:8px;font-weight:600;}</style></head>
           <body><div class="box"><h2>APK abhi available nahi hai</h2>
           <p>Backend mein Google Drive APK link abhi configure nahi kiya gaya hai. Please baad mein try karein.</p>
           <a href="/">Go back</a></div></body></html>`
        );
      }

      recordDownload();
      res.writeHead(302, {
        Location: targetUrl,
        "Cache-Control": "no-store",
        "Referrer-Policy": "no-referrer",
      });
      return res.end();
    }

    // 3. Admin Login
    if (pathname === "/api/admin/login" && method === "POST") {
      const body = await readJsonBody(req);
      if (!timingSafeEquals(body.password, ADMIN_PASSWORD)) {
        return sendJson(res, 401, { error: "Invalid password" });
      }
      const token = crypto.randomBytes(24).toString("hex");
      sessions.set(token, Date.now() + SESSION_TTL_MS);
      return sendJson(res, 200, { token });
    }

    // 4. Admin Logout
    if (pathname === "/api/admin/logout" && method === "POST") {
      const auth = req.headers.authorization || "";
      const match = auth.match(/^Bearer\s+(.+)$/i);
      if (match) sessions.delete(match[1].trim());
      return sendJson(res, 200, { ok: true });
    }

    // 5. Admin GET full config + stats
    if (pathname === "/api/admin/config" && method === "GET") {
      if (!requireAdmin(req)) return sendJson(res, 401, { error: "Unauthorized" });
      const cfg = readConfig();
      const stats = readStats();
      const effectiveUrl = getEffectiveDriveUrl(cfg);
      return sendJson(res, 200, {
        config: { ...cfg, driveApkUrl: isConfiguredUrl(cfg.driveApkUrl) ? cfg.driveApkUrl : (process.env.DRIVE_APK_URL || cfg.driveApkUrl) },
        stats,
        detectedDriveFileId: extractDriveFileId(effectiveUrl),
        envDriveUrlSet: isConfiguredUrl(process.env.DRIVE_APK_URL),
      });
    }

    // 6. Admin PUT/POST update backend config (including Google Drive link)
    if (pathname === "/api/admin/config" && (method === "PUT" || method === "POST")) {
      if (!requireAdmin(req)) return sendJson(res, 401, { error: "Unauthorized" });
      const body = await readJsonBody(req);
      const current = readConfig();

      const updated = {
        ...current,
        storeName: typeof body.storeName === "string" ? body.storeName.trim() : current.storeName,
        appName: typeof body.appName === "string" ? body.appName.trim() : current.appName,
        developerName: typeof body.developerName === "string" ? body.developerName.trim() : current.developerName,
        developerWebsite: typeof body.developerWebsite === "string" ? body.developerWebsite.trim() : current.developerWebsite,
        developerEmail: typeof body.developerEmail === "string" ? body.developerEmail.trim() : current.developerEmail,
        category: typeof body.category === "string" ? body.category.trim() : current.category,
        driveApkUrl: typeof body.driveApkUrl === "string" ? body.driveApkUrl.trim() : current.driveApkUrl,
        apkFileName: typeof body.apkFileName === "string" ? body.apkFileName.trim() : current.apkFileName,
        version: typeof body.version === "string" ? body.version.trim() : current.version,
        fileSize: typeof body.fileSize === "string" ? body.fileSize.trim() : current.fileSize,
        downloads: typeof body.downloads === "string" ? body.downloads.trim() : current.downloads,
        rating: typeof body.rating === "string" ? body.rating.trim() : current.rating,
        reviewCount: typeof body.reviewCount === "string" ? body.reviewCount.trim() : current.reviewCount,
        requiresAndroid: typeof body.requiresAndroid === "string" ? body.requiresAndroid.trim() : current.requiresAndroid,
        packageName: typeof body.packageName === "string" ? body.packageName.trim() : current.packageName,
        iconUrl: typeof body.iconUrl === "string" ? body.iconUrl.trim() : current.iconUrl,
        screenshots: Array.isArray(body.screenshots) ? body.screenshots.map(String).filter(Boolean) : current.screenshots,
        aboutShort: typeof body.aboutShort === "string" ? body.aboutShort.trim() : current.aboutShort,
        whatsNew: Array.isArray(body.whatsNew) ? body.whatsNew.map(String).filter(Boolean) : current.whatsNew,
        sha256: typeof body.sha256 === "string" ? body.sha256.trim() : current.sha256,
        updatedOn:
          typeof body.updatedOn === "string" && body.updatedOn.trim()
            ? body.updatedOn.trim()
            : new Date().toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric" }),
      };

      writeConfig(updated);
      const effectiveUrl = getEffectiveDriveUrl(updated);
      return sendJson(res, 200, {
        ok: true,
        config: updated,
        detectedDriveFileId: extractDriveFileId(effectiveUrl),
        downloadReady: Boolean(resolveDownloadUrl(effectiveUrl)),
      });
    }

    // 7. Static allowlisted files
    if (method === "GET" && STATIC_FILES.has(pathname)) {
      const entry = STATIC_FILES.get(pathname);
      return serveFile(req, res, entry.file, entry.type);
    }

    // 8. Static /assets/* files (with strict path traversal protection)
    if (method === "GET" && pathname.startsWith("/assets/")) {
      const safeName = path.basename(decodeURIComponent(pathname.slice("/assets/".length)));
      const filePath = path.resolve(ASSETS_DIR, safeName);
      if (!filePath.startsWith(ASSETS_DIR + path.sep)) {
        res.writeHead(403, { "Content-Type": "text/plain" });
        return res.end("Forbidden");
      }
      const ext = path.extname(filePath).toLowerCase();
      const mime = MIME_TYPES[ext];
      if (!mime) {
        res.writeHead(404, { "Content-Type": "text/plain" });
        return res.end("Not found");
      }
      return serveFile(req, res, filePath, mime);
    }

    res.writeHead(404, { "Content-Type": "text/plain; charset=utf-8" });
    res.end("Not found");
  } catch (err) {
    console.error("Server error:", err.message);
    sendJson(res, 500, { error: "Internal server error" });
  }
});

server.listen(PORT, HOST, () => {
  console.log(`\nPlay Store APK Server running!`);
  console.log(`  Public download page : http://${HOST}:${PORT}/`);
  console.log(`  Private admin panel  : http://${HOST}:${PORT}/admin`);
  console.log(`  Backend config file  : ${CONFIG_PATH}`);
  if (!process.env.ADMIN_PASSWORD) {
    console.log(`  [NOTE] Using default ADMIN_PASSWORD="admin123". Set ADMIN_PASSWORD env var before deploying publicly!\n`);
  }
});
