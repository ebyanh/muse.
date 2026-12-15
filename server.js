import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import Database from "better-sqlite3";
import express from "express";
import session from "express-session";
import multer from "multer";
import nodemailer from "nodemailer";

const ROOT = path.dirname(fileURLToPath(import.meta.url));
const FRONTEND_ROOT = path.join(ROOT, "frontend");
const DIST_ROOT = path.join(FRONTEND_ROOT, "dist");
const DATABASE = process.env.MUSE_DATABASE || path.join(ROOT, "muse.db");
const UPLOAD_DIR = process.env.MUSE_UPLOAD_DIR || path.join(ROOT, "uploads");
const MAX_UPLOAD_SIZE = 50 * 1024 * 1024;
const SESSION_LIFETIME = 30 * 24 * 60 * 60 * 1000;
const EMAIL_PATTERN = /^[^@\s]+@[^@\s]+\.[^@\s]+$/;
const VERIFICATION_LIFETIME = 24 * 60 * 60;
const ALLOWED_EXTENSIONS = new Set(["png", "jpg", "jpeg", "webp", "gif", "mp4", "mov", "webm"]);

const IDEAS = [
  { id: 1, title: "A slower kind of Sunday", creator: "Sofia Chen", initial: "S", category: "interiors", type: "image", height: 255, image: "photo-1616486338812-3dadae4b4ace", tags: ["slow living", "interiors", "home"], description: "Soft light, worn-in linen, and nowhere else to be. Saving this feeling for the weekend." },
  { id: 2, title: "The little bookstore in Kyoto", creator: "Nina Park", initial: "N", category: "travel", type: "image", height: 192, image: "photo-1524995997946-a1c2e315a42f", tags: ["travel", "japan", "bookstores"], description: "A tiny secondhand bookshop tucked away on a quiet Kyoto street." },
  { id: 3, title: "Colors that just make sense", creator: "Alex Morgan", initial: "A", category: "design", type: "gif", height: 224, image: "photo-1541701494587-cb58502866ab", tags: ["colorful spaces", "design", "color"], description: "A little color study to brighten up your next creative project." },
  { id: 4, title: "Sunday market flowers", creator: "Mia Flores", initial: "M", category: "food", type: "image", height: 264, image: "photo-1490750967868-88aa4486c946", tags: ["flowers", "slow living", "weekend"], description: "Market flowers that look like they were picked from a storybook." },
  { id: 5, title: "A cabin somewhere in the Alps", creator: "Theo James", initial: "T", category: "travel", type: "video", height: 222, image: "photo-1449158743715-0a90ebb6d2d8", tags: ["travel", "slow living", "cabin"], description: "A quiet mountain cabin, the kind of place you dream about while answering emails." },
  { id: 6, title: "Tiny kitchen, big energy", creator: "Jules Rivera", initial: "J", category: "interiors", type: "image", height: 226, image: "photo-1556911220-bff31c812dba", tags: ["interiors", "colorful spaces", "home"], description: "Proof that a small kitchen can still have a lot of personality." },
  { id: 7, title: "A film photo kind of day", creator: "Luca Rossi", initial: "L", category: "travel", type: "image", height: 190, image: "photo-1470770841072-f978cf4d019e", tags: ["film photography", "travel", "nature"], description: "Golden light and the kind of quiet that makes you stay a little longer." },
  { id: 8, title: "The perfect afternoon fit", creator: "Elle Kim", initial: "E", category: "fashion", type: "image", height: 250, image: "photo-1529139574466-a303027c1d8b", tags: ["style", "fashion", "weekend"], description: "Easy layers and a little bit of color. Ready for absolutely no plans." },
  { id: 9, title: "A little reminder to make things", creator: "Ari Blake", initial: "A", category: "design", type: "gif", height: 208, image: "photo-1452860606245-08befc0ff44b", tags: ["weekend projects", "design", "creative"], description: "Make the thing. It doesn't need to be perfect to be worth making." },
  { id: 10, title: "Breakfast that feels like a hug", creator: "Rae Williams", initial: "R", category: "food", type: "image", height: 213, image: "photo-1490645935967-10de6ba17061", tags: ["food", "slow living", "breakfast"], description: "A little morning inspiration for the next time you can take things slow." },
  { id: 11, title: "Somewhere between here and there", creator: "Sofia Chen", initial: "S", category: "travel", type: "video", height: 254, image: "photo-1476514525535-07fb3b4ae5f1", tags: ["travel", "film photography", "nature"], description: "Blue water, open skies, and that feeling of being exactly where you should be." },
  { id: 12, title: "A room with a point of view", creator: "Mia Flores", initial: "M", category: "interiors", type: "image", height: 192, image: "photo-1616486029423-aaa4789e8c9a", tags: ["interiors", "design", "colorful spaces"], description: "Vintage finds and unexpected color, put together with so much care." },
  { id: 13, title: "Color in motion", creator: "Alex Morgan", initial: "A", category: "design", type: "gif", height: 238, image: "photo-1507908708918-778587c9e563", tags: ["colorful spaces", "design", "art"], description: "A playful mix of shapes and color for a little visual reset." },
  { id: 14, title: "Meet me at the coast", creator: "Nina Park", initial: "N", category: "travel", type: "image", height: 203, image: "photo-1518837695005-2083093ee35b", tags: ["travel", "weekend", "nature"], description: "A coastline worth taking the long way around for." },
  { id: 15, title: "Objects for the everyday", creator: "Theo James", initial: "T", category: "design", type: "image", height: 218, image: "photo-1490312278390-ab64016e0aa9", tags: ["design", "home", "creative"], description: "A collection of thoughtful, useful things that make every day a little nicer." },
  { id: 16, title: "The long way home", creator: "Elle Kim", initial: "E", category: "fashion", type: "video", height: 228, image: "photo-1483985988355-763728e1935b", tags: ["style", "fashion", "film photography"], description: "An outfit, a walk, and the freedom to take the scenic route." },
];

fs.mkdirSync(path.dirname(DATABASE), { recursive: true });
fs.mkdirSync(UPLOAD_DIR, { recursive: true });
const db = new Database(DATABASE);
db.pragma("foreign_keys = ON");
db.exec(`
  CREATE TABLE IF NOT EXISTS uploads (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    title TEXT NOT NULL,
    filename TEXT NOT NULL UNIQUE,
    media_type TEXT NOT NULL,
    created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
  );
  CREATE TABLE IF NOT EXISTS users (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    email TEXT NOT NULL UNIQUE,
    password_hash TEXT NOT NULL,
    email_verified INTEGER NOT NULL DEFAULT 0,
    created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
  );
  CREATE TABLE IF NOT EXISTS email_tokens (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    token_hash TEXT NOT NULL UNIQUE,
    expires_at INTEGER NOT NULL
  );
  CREATE TABLE IF NOT EXISTS saved_ideas (
    user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    idea_id TEXT NOT NULL,
    created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
    PRIMARY KEY (user_id, idea_id)
  );
  CREATE TABLE IF NOT EXISTS boards (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    name TEXT NOT NULL,
    description TEXT NOT NULL DEFAULT '',
    created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
  );
  CREATE TABLE IF NOT EXISTS board_ideas (
    board_id INTEGER NOT NULL REFERENCES boards(id) ON DELETE CASCADE,
    idea_id TEXT NOT NULL,
    added_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
    PRIMARY KEY (board_id, idea_id)
  );
  CREATE TABLE IF NOT EXISTS comments (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    upload_id INTEGER NOT NULL REFERENCES uploads(id) ON DELETE CASCADE,
    user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    body TEXT NOT NULL,
    created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
  );
  CREATE TABLE IF NOT EXISTS muse_sessions (
    sid TEXT PRIMARY KEY,
    data TEXT NOT NULL,
    expires_at INTEGER NOT NULL
  );
`);
const uploadColumns = db.prepare("PRAGMA table_info(uploads)").all().map((column) => column.name);
if (!uploadColumns.includes("owner_id")) {
  db.exec("ALTER TABLE uploads ADD COLUMN owner_id INTEGER REFERENCES users(id)");
}

class SQLiteSessionStore extends session.Store {
  get(sid, callback) {
    try {
      const row = db.prepare("SELECT data, expires_at FROM muse_sessions WHERE sid = ?").get(sid);
      if (!row || row.expires_at <= Date.now()) {
        if (row) db.prepare("DELETE FROM muse_sessions WHERE sid = ?").run(sid);
        callback(null, null);
        return;
      }
      callback(null, JSON.parse(row.data));
    } catch (error) {
      callback(error);
    }
  }

  set(sid, value, callback = () => {}) {
    try {
      const expiresAt = value.cookie?.expires
        ? new Date(value.cookie.expires).getTime()
        : Date.now() + SESSION_LIFETIME;
      db.prepare(`INSERT INTO muse_sessions (sid, data, expires_at) VALUES (?, ?, ?)
        ON CONFLICT(sid) DO UPDATE SET data = excluded.data, expires_at = excluded.expires_at`)
        .run(sid, JSON.stringify(value), expiresAt);
      callback(null);
    } catch (error) {
      callback(error);
    }
  }

  destroy(sid, callback = () => {}) {
    try {
      db.prepare("DELETE FROM muse_sessions WHERE sid = ?").run(sid);
      callback(null);
    } catch (error) {
      callback(error);
    }
  }

  touch(sid, value, callback = () => {}) {
    this.set(sid, value, callback);
  }
}

function checkPasswordHash(encoded, password) {
  try {
    const [method, salt, hash] = encoded.split("$");
    const expected = Buffer.from(hash, "hex");
    let actual;
    if (method.startsWith("pbkdf2:")) {
      const [, digest, iterations] = method.split(":");
      actual = crypto.pbkdf2Sync(password, salt, Number(iterations), expected.length, digest);
    } else if (method.startsWith("scrypt:")) {
      const [, cost, blockSize, parallelization] = method.split(":");
      actual = crypto.scryptSync(password, salt, expected.length, {
        N: Number(cost),
        r: Number(blockSize),
        p: Number(parallelization),
        maxmem: 128 * Number(cost) * Number(blockSize) + 2 * 1024 * 1024,
      });
    } else {
      return false;
    }
    return expected.length === actual.length && crypto.timingSafeEqual(expected, actual);
  } catch {
    return false;
  }
}

function makePasswordHash(password) {
  const salt = crypto.randomBytes(16).toString("hex");
  const hash = crypto.pbkdf2Sync(password, salt, 600000, 32, "sha256").toString("hex");
  return `pbkdf2:sha256:600000$${salt}$${hash}`;
}

function getCurrentUser(request) {
  if (!request.session.userId) return null;
  return db.prepare("SELECT id, email FROM users WHERE id = ? AND email_verified = 1")
    .get(request.session.userId) || null;
}

function requireUser(request, response, action) {
  const user = getCurrentUser(request);
  if (!user) {
    response.status(401).json({ error: `Sign in to ${action}.` });
    return null;
  }
  return user;
}

function savedIdeaIds(userId) {
  return db.prepare("SELECT idea_id FROM saved_ideas WHERE user_id = ? ORDER BY created_at")
    .all(userId).map((row) => row.idea_id);
}

function boardIdeaIds(boardId) {
  return db.prepare("SELECT idea_id FROM board_ideas WHERE board_id = ? ORDER BY added_at, idea_id")
    .all(boardId).map((row) => row.idea_id);
}

function validIdeaId(value) {
  if ((typeof value !== "string" && typeof value !== "number") || typeof value === "boolean") return null;
  const ideaId = String(value);
  if (!ideaId || ideaId.length > 64) return null;
  if (ideaId.startsWith("upload-")) {
    const uploadId = Number(ideaId.slice("upload-".length));
    return Number.isInteger(uploadId) && db.prepare("SELECT 1 FROM uploads WHERE id = ?").get(uploadId)
      ? ideaId
      : null;
  }
  return IDEAS.some((idea) => String(idea.id) === ideaId) ? ideaId : null;
}

function normalizeBoard(row) {
  return { id: row.id, name: row.name, description: row.description, ideaIds: boardIdeaIds(row.id) };
}

function mediaTypeFor(extension) {
  if (["mp4", "mov", "webm"].includes(extension)) return "video";
  return extension === "gif" ? "gif" : "image";
}

function isValidMedia(buffer, extension) {
  if (extension === "png") return buffer.subarray(0, 8).equals(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]));
  if (["jpg", "jpeg"].includes(extension)) return buffer.subarray(0, 3).equals(Buffer.from([255, 216, 255]));
  if (extension === "gif") return ["GIF87a", "GIF89a"].includes(buffer.subarray(0, 6).toString());
  if (extension === "webp") return buffer.subarray(0, 4).toString() === "RIFF" && buffer.subarray(8, 12).toString() === "WEBP";
  if (["mp4", "mov"].includes(extension)) return buffer.length >= 12 && buffer.subarray(4, 8).toString() === "ftyp";
  if (extension === "webm") return buffer.subarray(0, 4).equals(Buffer.from([0x1a, 0x45, 0xdf, 0xa3]));
  return false;
}

function localConsoleEmailEnabled(request) {
  const address = request.ip || request.socket.remoteAddress;
  return process.env.MUSE_EMAIL_MODE === "console"
    && !process.env.RENDER
    && ["127.0.0.1", "::1", "::ffff:127.0.0.1"].includes(address);
}

function emailConfigurationReady(request) {
  return Boolean(process.env.MUSE_SMTP_HOST && process.env.MUSE_SMTP_FROM)
    || localConsoleEmailEnabled(request);
}

function verificationLink(request, token) {
  const origin = (process.env.MUSE_PUBLIC_URL || process.env.RENDER_EXTERNAL_URL
    || `${request.protocol}://${request.get("host")}`).replace(/\/$/, "");
  return `${origin}/#verify-${token}`;
}

async function sendVerificationEmail(request, email, token) {
  const link = verificationLink(request, token);
  if (localConsoleEmailEnabled(request)) {
    console.info(`Local verification link for ${email}: ${link}`);
    return link;
  }

  const port = Number(process.env.MUSE_SMTP_PORT || 587);
  const transporter = nodemailer.createTransport({
    host: process.env.MUSE_SMTP_HOST,
    port,
    secure: port === 465,
    auth: process.env.MUSE_SMTP_USERNAME && process.env.MUSE_SMTP_PASSWORD
      ? { user: process.env.MUSE_SMTP_USERNAME, pass: process.env.MUSE_SMTP_PASSWORD }
      : undefined,
  });
  await transporter.sendMail({
    from: process.env.MUSE_SMTP_FROM,
    to: email,
    subject: "Verify your Muse email",
    text: `Welcome to Muse!\n\nConfirm your email address by opening this link:\n${link}\n\nThis link expires in 24 hours. If you did not create a Muse account, you can ignore this email.`,
  });
  return null;
}

function createVerificationToken(userId) {
  const token = crypto.randomBytes(32).toString("base64url");
  const tokenHash = crypto.createHash("sha256").update(token).digest("hex");
  const expiresAt = Math.floor(Date.now() / 1000) + VERIFICATION_LIFETIME;
  const transaction = db.transaction(() => {
    db.prepare("DELETE FROM email_tokens WHERE user_id = ?").run(userId);
    db.prepare("INSERT INTO email_tokens (user_id, token_hash, expires_at) VALUES (?, ?, ?)")
      .run(userId, tokenHash, expiresAt);
  });
  transaction();
  return token;
}

function establishSession(request) {
  return new Promise((resolve, reject) => {
    request.session.regenerate((error) => {
      if (error) return reject(error);
      request.session.permanent = true;
      request.session.save((saveError) => saveError ? reject(saveError) : resolve());
    });
  });
}

function publicUpload(row, user) {
  const creator = row.owner_email ? row.owner_email.split("@", 1)[0] : "Muse member";
  return {
    id: `upload-${row.id}`,
    uploadId: row.id,
    title: row.title,
    creator,
    initial: creator.slice(0, 1).toUpperCase() || "M",
    category: "design",
    type: row.media_type,
    height: 225,
    image: row.media_type === "image" ? `/uploads/${row.filename}` : "photo-1492684223066-81342ee5ff30",
    mediaUrl: `/uploads/${row.filename}`,
    tags: ["your idea", row.media_type],
    description: `Your ${row.media_type} is ready to share.`,
    ownerId: row.owner_id,
    isOwner: Boolean(user && row.owner_id === user.id),
  };
}

const app = express();
app.disable("x-powered-by");
if (process.env.RENDER) app.set("trust proxy", 1);
app.use(express.json({ limit: "1mb" }));
app.use(session({
  name: "muse.sid",
  secret: process.env.MUSE_SECRET_KEY || "muse-local-development-session-secret-change-for-production",
  store: new SQLiteSessionStore(),
  resave: false,
  saveUninitialized: false,
  rolling: true,
  cookie: {
    httpOnly: true,
    sameSite: "lax",
    secure: process.env.MUSE_COOKIE_SECURE === "1",
    maxAge: SESSION_LIFETIME,
  },
}));

const upload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: MAX_UPLOAD_SIZE, files: 10 },
});

app.get("/api/ideas", (request, response) => {
  const user = getCurrentUser(request);
  const rows = db.prepare(`SELECT uploads.id, uploads.title, uploads.filename,
      uploads.media_type, uploads.owner_id, users.email AS owner_email
    FROM uploads LEFT JOIN users ON users.id = uploads.owner_id
    ORDER BY uploads.id DESC`).all();
  response.json([...rows.map((row) => publicUpload(row, user)), ...IDEAS]);
});

app.get("/api/auth/me", (request, response) => {
  const user = getCurrentUser(request);
  response.json({ user: user ? { id: user.id, email: user.email } : null, savedIdeas: user ? savedIdeaIds(user.id) : [] });
});

app.post("/api/auth/signup", async (request, response, next) => {
  const data = request.body || {};
  const email = String(data.email || "").trim().toLowerCase();
  const password = String(data.password || "");
  if (!EMAIL_PATTERN.test(email) || email.length > 254) return response.status(400).json({ error: "Enter a valid email address." });
  if (password.length < 10 || password.length > 1024) return response.status(400).json({ error: "Choose a password between 10 and 1,024 characters." });
  if (!emailConfigurationReady(request)) return response.status(503).json({ error: "Email verification is not configured yet. Please try again later." });

  let userId;
  try {
    const result = db.prepare("INSERT INTO users (email, password_hash) VALUES (?, ?)").run(email, makePasswordHash(password));
    userId = Number(result.lastInsertRowid);
  } catch (error) {
    if (error.code === "SQLITE_CONSTRAINT_UNIQUE") return response.status(409).json({ error: "An account already uses this email. Try signing in instead." });
    return next(error);
  }

  const token = createVerificationToken(userId);
  try {
    const verificationUrl = await sendVerificationEmail(request, email, token);
    const result = { message: verificationUrl ? "Open the local verification link to finish creating your account." : "Check your email for a verification link.", email };
    if (verificationUrl) result.verificationUrl = verificationUrl;
    return response.status(201).json(result);
  } catch (error) {
    console.error("Could not send account verification email", error);
    return response.status(502).json({ error: "Your account was created, but the verification email could not be sent. Check your email settings or try resending later.", email });
  }
});

app.post("/api/auth/login", async (request, response, next) => {
  const data = request.body || {};
  const email = String(data.email || "").trim().toLowerCase();
  const password = String(data.password || "");
  const user = db.prepare("SELECT id, email, password_hash, email_verified FROM users WHERE email = ?").get(email);
  if (!user || !checkPasswordHash(user.password_hash, password)) return response.status(401).json({ error: "Email or password is incorrect." });
  if (!user.email_verified) return response.status(403).json({ error: "Verify your email before signing in.", email });
  try {
    await establishSession(request);
    request.session.userId = user.id;
    request.session.save((error) => error ? next(error) : response.json({ user: { id: user.id, email: user.email }, savedIdeas: savedIdeaIds(user.id) }));
  } catch (error) {
    next(error);
  }
});

app.post("/api/auth/resend", async (request, response) => {
  const email = String(request.body?.email || "").trim().toLowerCase();
  const user = db.prepare("SELECT id, email_verified FROM users WHERE email = ?").get(email);
  if (!user || user.email_verified) return response.json({ message: "If that address has an unverified account, a new link is on its way." });
  if (!emailConfigurationReady(request)) return response.status(503).json({ error: "Email verification is not configured yet. Please try again later." });
  try {
    await sendVerificationEmail(request, email, createVerificationToken(user.id));
    return response.json({ message: "A new verification link is on its way." });
  } catch (error) {
    console.error("Could not resend account verification email", error);
    return response.status(502).json({ error: "The verification email could not be sent. Please try again later." });
  }
});

app.post("/api/auth/verify", async (request, response, next) => {
  const token = String(request.body?.token || "");
  if (token.length > 200) return response.status(400).json({ error: "This verification link is invalid or has expired." });
  const tokenHash = crypto.createHash("sha256").update(token).digest("hex");
  const verification = db.prepare("SELECT user_id FROM email_tokens WHERE token_hash = ? AND expires_at >= ?")
    .get(tokenHash, Math.floor(Date.now() / 1000));
  if (!verification) return response.status(400).json({ error: "This verification link is invalid or has expired. Request a new one." });
  const transaction = db.transaction(() => {
    db.prepare("UPDATE users SET email_verified = 1 WHERE id = ?").run(verification.user_id);
    db.prepare("DELETE FROM email_tokens WHERE user_id = ?").run(verification.user_id);
  });
  transaction();
  const user = db.prepare("SELECT id, email FROM users WHERE id = ?").get(verification.user_id);
  try {
    await establishSession(request);
    request.session.userId = user.id;
    request.session.save((error) => error ? next(error) : response.json({ user, savedIdeas: savedIdeaIds(user.id) }));
  } catch (error) {
    next(error);
  }
});

app.post("/api/auth/logout", (request, response, next) => {
  request.session.destroy((error) => {
    if (error) return next(error);
    response.clearCookie("muse.sid", { httpOnly: true, sameSite: "lax", secure: process.env.MUSE_COOKIE_SECURE === "1" });
    response.json({ message: "You are signed out." });
  });
});

app.post("/api/saved", (request, response) => {
  const user = requireUser(request, response, "sync your saved ideas");
  if (!user) return;
  const ideaIds = request.body?.ideaIds;
  if (!Array.isArray(ideaIds) || ideaIds.length > 500) return response.status(400).json({ error: "Choose up to 500 ideas to save." });
  const insert = db.prepare("INSERT OR IGNORE INTO saved_ideas (user_id, idea_id) VALUES (?, ?)");
  const transaction = db.transaction((items) => {
    for (const value of items) {
      if ((typeof value === "string" || typeof value === "number") && typeof value !== "boolean") {
        const ideaId = String(value);
        if (ideaId.length > 0 && ideaId.length <= 64) insert.run(user.id, ideaId);
      }
    }
  });
  transaction(ideaIds);
  response.json({ savedIdeas: savedIdeaIds(user.id) });
});

app.delete("/api/saved/:ideaId", (request, response) => {
  const user = requireUser(request, response, "sync your saved ideas");
  if (!user) return;
  if (request.params.ideaId.length > 64) return response.status(400).json({ error: "That saved idea could not be found." });
  db.prepare("DELETE FROM saved_ideas WHERE user_id = ? AND idea_id = ?").run(user.id, request.params.ideaId);
  response.json({ savedIdeas: savedIdeaIds(user.id) });
});

app.get("/api/boards", (request, response) => {
  const user = requireUser(request, response, "view your boards");
  if (!user) return;
  const rows = db.prepare("SELECT id, name, description FROM boards WHERE user_id = ? ORDER BY created_at, id").all(user.id);
  response.json({ boards: rows.map(normalizeBoard) });
});

app.post("/api/boards", (request, response) => {
  const user = requireUser(request, response, "create a board");
  if (!user) return;
  const name = typeof request.body?.name === "string" ? request.body.name.trim() : "";
  const description = typeof request.body?.description === "string" ? request.body.description.trim() : "";
  if (!name) return response.status(400).json({ error: "A board name is required." });
  if (name.length > 60) return response.status(400).json({ error: "Board names must be 60 characters or fewer." });
  if (description.length > 280) return response.status(400).json({ error: "Board descriptions must be 280 characters or fewer." });
  const result = db.prepare("INSERT INTO boards (user_id, name, description) VALUES (?, ?, ?)").run(user.id, name, description);
  response.status(201).json({ board: { id: Number(result.lastInsertRowid), name, description, ideaIds: [] } });
});

app.patch("/api/boards/:boardId", (request, response) => {
  const user = requireUser(request, response, "edit your boards");
  if (!user) return;
  const name = typeof request.body?.name === "string" ? request.body.name.trim() : "";
  const description = typeof request.body?.description === "string" ? request.body.description.trim() : "";
  if (!name) return response.status(400).json({ error: "A board name is required." });
  if (name.length > 60) return response.status(400).json({ error: "Board names must be 60 characters or fewer." });
  if (description.length > 280) return response.status(400).json({ error: "Board descriptions must be 280 characters or fewer." });
  const result = db.prepare("UPDATE boards SET name = ?, description = ? WHERE id = ? AND user_id = ?")
    .run(name, description, Number(request.params.boardId), user.id);
  if (!result.changes) return response.status(404).json({ error: "That board could not be found." });
  response.json({ board: normalizeBoard({ id: Number(request.params.boardId), name, description }) });
});

app.delete("/api/boards/:boardId", (request, response) => {
  const user = requireUser(request, response, "delete your boards");
  if (!user) return;
  const result = db.prepare("DELETE FROM boards WHERE id = ? AND user_id = ?").run(Number(request.params.boardId), user.id);
  if (!result.changes) return response.status(404).json({ error: "That board could not be found." });
  response.json({ message: "Board deleted." });
});

app.get("/api/boards/:boardId/ideas", (request, response) => {
  const user = requireUser(request, response, "view your boards");
  if (!user) return;
  const board = db.prepare("SELECT id, name, description FROM boards WHERE id = ? AND user_id = ?")
    .get(Number(request.params.boardId), user.id);
  if (!board) return response.status(404).json({ error: "That board could not be found." });
  response.json({ board: normalizeBoard(board) });
});

app.post("/api/boards/:boardId/ideas", (request, response) => {
  const user = requireUser(request, response, "save posts to a board");
  if (!user) return;
  const boardId = Number(request.params.boardId);
  const ideaId = validIdeaId(request.body?.ideaId);
  if (!ideaId) return response.status(400).json({ error: "That post could not be found." });
  const board = db.prepare("SELECT id FROM boards WHERE id = ? AND user_id = ?").get(boardId, user.id);
  if (!board) return response.status(404).json({ error: "That board could not be found." });
  db.prepare("INSERT OR IGNORE INTO board_ideas (board_id, idea_id) VALUES (?, ?)").run(boardId, ideaId);
  response.json({ ideaIds: boardIdeaIds(boardId) });
});

app.delete("/api/boards/:boardId/ideas/:ideaId", (request, response) => {
  const user = requireUser(request, response, "edit your boards");
  if (!user) return;
  const boardId = Number(request.params.boardId);
  if (request.params.ideaId.length > 64) return response.status(400).json({ error: "That post could not be found." });
  const board = db.prepare("SELECT id FROM boards WHERE id = ? AND user_id = ?").get(boardId, user.id);
  if (!board) return response.status(404).json({ error: "That board could not be found." });
  db.prepare("DELETE FROM board_ideas WHERE board_id = ? AND idea_id = ?").run(boardId, request.params.ideaId);
  response.json({ ideaIds: boardIdeaIds(boardId) });
});

app.post("/api/uploads", upload.array("files", 10), (request, response) => {
  const user = requireUser(request, response, "upload ideas");
  if (!user) return;
  const files = request.files || [];
  const rawTitles = request.body?.titles;
  const titles = rawTitles === undefined ? [] : Array.isArray(rawTitles) ? rawTitles : [rawTitles];
  if (!files.length) return response.status(400).json({ error: "Choose at least one image or video to upload." });
  if (titles.length && titles.length !== files.length) return response.status(400).json({ error: "Provide one title for each uploaded file." });

  const prepared = [];
  for (const [index, file] of files.entries()) {
    const originalName = path.basename(file.originalname || "");
    const extension = path.extname(originalName).slice(1).toLowerCase();
    if (!originalName || !ALLOWED_EXTENSIONS.has(extension)) return response.status(400).json({ error: `Unsupported file type: ${originalName || "file"}` });
    if (!isValidMedia(file.buffer, extension)) return response.status(400).json({ error: `${originalName} does not appear to be a valid media file.` });
    const suggestedTitle = path.basename(originalName, path.extname(originalName)).replace(/[-_]+/g, " ");
    const title = titles.length ? String(titles[index]).trim() : suggestedTitle;
    if (!title) return response.status(400).json({ error: "A post title is required." });
    if (title.length > 120) return response.status(400).json({ error: "Post titles must be 120 characters or fewer." });
    prepared.push({ title, extension, mediaType: mediaTypeFor(extension), buffer: file.buffer, filename: `${crypto.randomUUID()}.${extension}` });
  }

  const writtenFiles = [];
  try {
    const created = db.transaction(() => prepared.map((item) => {
      const diskPath = path.join(UPLOAD_DIR, item.filename);
      fs.writeFileSync(diskPath, item.buffer, { flag: "wx" });
      writtenFiles.push(diskPath);
      const result = db.prepare("INSERT INTO uploads (title, filename, media_type, owner_id) VALUES (?, ?, ?, ?)")
        .run(item.title, item.filename, item.mediaType, user.id);
      return publicUpload({ id: Number(result.lastInsertRowid), title: item.title, filename: item.filename, media_type: item.mediaType, owner_id: user.id, owner_email: user.email }, user);
    }))();
    response.status(201).json({ ideas: created });
  } catch (error) {
    for (const filename of writtenFiles) fs.rmSync(filename, { force: true });
    console.error("Could not save uploaded media", error);
    response.status(500).json({ error: "The upload could not be saved. Please try again." });
  }
});

app.patch("/api/uploads/:uploadId", (request, response) => {
  const user = requireUser(request, response, "edit your posts");
  if (!user) return;
  const title = String(request.body?.title || "").trim();
  if (!title) return response.status(400).json({ error: "A post title is required." });
  if (title.length > 120) return response.status(400).json({ error: "Post titles must be 120 characters or fewer." });
  const result = db.prepare("UPDATE uploads SET title = ? WHERE id = ? AND owner_id = ?")
    .run(title, Number(request.params.uploadId), user.id);
  if (!result.changes) return response.status(404).json({ error: "That post could not be found or you do not own it." });
  response.json({ message: "Post updated.", title });
});

app.delete("/api/uploads/:uploadId", (request, response) => {
  const user = requireUser(request, response, "delete your posts");
  if (!user) return;
  const row = db.prepare("SELECT filename FROM uploads WHERE id = ? AND owner_id = ?")
    .get(Number(request.params.uploadId), user.id);
  if (!row) return response.status(404).json({ error: "That post could not be found or you do not own it." });
  const transaction = db.transaction(() => {
    const ideaId = `upload-${request.params.uploadId}`;
    db.prepare("DELETE FROM saved_ideas WHERE idea_id = ?").run(ideaId);
    db.prepare("DELETE FROM board_ideas WHERE idea_id = ?").run(ideaId);
    db.prepare("DELETE FROM uploads WHERE id = ? AND owner_id = ?").run(Number(request.params.uploadId), user.id);
  });
  transaction();
  fs.rmSync(path.join(UPLOAD_DIR, path.basename(row.filename)), { force: true });
  response.json({ message: "Post deleted." });
});

app.get("/api/uploads/:uploadId/comments", (request, response) => {
  const uploadId = Number(request.params.uploadId);
  if (!db.prepare("SELECT 1 FROM uploads WHERE id = ?").get(uploadId)) return response.status(404).json({ error: "That post could not be found." });
  const user = getCurrentUser(request);
  const rows = db.prepare(`SELECT comments.id, comments.body, comments.user_id, comments.created_at, users.email
    FROM comments JOIN users ON users.id = comments.user_id
    WHERE comments.upload_id = ? ORDER BY comments.created_at, comments.id`).all(uploadId);
  response.json({ comments: rows.map((row) => ({
    id: row.id,
    body: row.body,
    username: row.email.split("@", 1)[0],
    createdAt: `${row.created_at.replace(" ", "T")}Z`,
    isOwner: Boolean(user && user.id === row.user_id),
  })) });
});

app.post("/api/uploads/:uploadId/comments", (request, response) => {
  const user = requireUser(request, response, "add a comment");
  if (!user) return;
  const uploadId = Number(request.params.uploadId);
  if (!db.prepare("SELECT 1 FROM uploads WHERE id = ?").get(uploadId)) return response.status(404).json({ error: "That post could not be found." });
  const body = typeof request.body?.body === "string" ? request.body.body.trim() : "";
  if (!body) return response.status(400).json({ error: "A comment cannot be empty." });
  if (body.length > 1000) return response.status(400).json({ error: "Comments must be 1,000 characters or fewer." });
  const result = db.prepare("INSERT INTO comments (upload_id, user_id, body) VALUES (?, ?, ?)").run(uploadId, user.id, body);
  const row = db.prepare("SELECT created_at FROM comments WHERE id = ?").get(Number(result.lastInsertRowid));
  response.status(201).json({ comment: {
    id: Number(result.lastInsertRowid),
    body,
    username: user.email.split("@", 1)[0],
    createdAt: `${row.created_at.replace(" ", "T")}Z`,
    isOwner: true,
  } });
});

app.delete("/api/comments/:commentId", (request, response) => {
  const user = requireUser(request, response, "delete your comments");
  if (!user) return;
  const result = db.prepare("DELETE FROM comments WHERE id = ? AND user_id = ?")
    .run(Number(request.params.commentId), user.id);
  if (!result.changes) return response.status(404).json({ error: "That comment could not be found or you do not own it." });
  response.json({ message: "Comment deleted." });
});

app.use("/uploads", express.static(UPLOAD_DIR, { fallthrough: true, index: false }));

app.use((error, request, response, next) => {
  if (error instanceof multer.MulterError) {
    if (error.code === "LIMIT_FILE_SIZE") return response.status(413).json({ error: "Uploads are limited to 50 MB per file." });
    return response.status(400).json({ error: "The upload could not be processed." });
  }
  console.error(error);
  if (response.headersSent) return next(error);
  response.status(500).json({ error: "Muse could not complete that request. Please try again." });
});

const isProduction = process.env.NODE_ENV === "production";
let vite;
if (isProduction) {
  app.use(express.static(DIST_ROOT));
  app.use((request, response, next) => {
    if (request.method !== "GET") return next();
    response.sendFile(path.join(DIST_ROOT, "index.html"), (error) => error && next(error));
  });
} else {
  const { createServer: createViteServer } = await import("vite");
  vite = await createViteServer({
    configFile: path.join(ROOT, "vite.config.js"),
    server: { middlewareMode: true },
    appType: "custom",
  });
  app.use(vite.middlewares);
  app.use(async (request, response, next) => {
    if (request.method !== "GET" || request.path.startsWith("/api/") || request.path.startsWith("/uploads/")) return next();
    try {
      const template = fs.readFileSync(path.join(FRONTEND_ROOT, "index.html"), "utf8");
      const html = await vite.transformIndexHtml(request.originalUrl, template);
      response.status(200).set({ "Content-Type": "text/html" }).end(html);
    } catch (error) {
      vite.ssrFixStacktrace(error);
      next(error);
    }
  });
}

app.use((error, request, response, next) => {
  console.error(error);
  if (response.headersSent) return next(error);
  response.status(500).json({ error: "Muse could not load the page." });
});

const PORT = Number(process.env.MUSE_PORT || process.env.PORT || 5051);
const server = app.listen(PORT, "0.0.0.0", () => {
  console.log(`Muse on Node.js${isProduction ? " (production build)" : " + React dev server"}: http://127.0.0.1:${PORT}`);
});

function shutdown() {
  server.close(() => {
    vite?.close();
    db.close();
    process.exit(0);
  });
}
process.on("SIGINT", shutdown);
process.on("SIGTERM", shutdown);
