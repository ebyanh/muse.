import fs from "node:fs";
import path from "node:path";
import Database from "better-sqlite3";
import pg from "pg";

const { Pool } = pg;
const sqlitePath = process.env.MUSE_DATABASE || path.join(process.cwd(), "muse.db");
const postgresEnabled = Boolean(process.env.MUSE_DB_HOST || process.env.DATABASE_URL);
const sqliteSchema = `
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
`;

let sqlite;
let pool;

function postgresStatement(statement) {
  const ignoreConflicts = /^\s*INSERT OR IGNORE INTO/i.test(statement);
  let placeholder = 0;
  let sql = statement.replace(/\?/g, () => `$${++placeholder}`);
  if (ignoreConflicts) {
    sql = sql.replace(/^\s*INSERT OR IGNORE INTO/i, "INSERT INTO");
    sql += " ON CONFLICT DO NOTHING";
  }
  return sql;
}

function normalizeParameters(parameters) {
  return parameters.length === 1 && Array.isArray(parameters[0])
    ? parameters[0]
    : parameters;
}

export const db = {
  insert(statement, ...parameters) {
    if (!postgresEnabled) return sqlite.prepare(statement).run(...normalizeParameters(parameters));
    const sql = `${postgresStatement(statement)} RETURNING id`;
    return pool.query(sql, normalizeParameters(parameters)).then((result) => ({
      changes: result.rowCount,
      lastInsertRowid: Number(result.rows[0].id),
    }));
  },
  prepare(statement) {
    if (!postgresEnabled) return sqlite.prepare(statement);

    const sql = postgresStatement(statement);
    return {
      get(...parameters) {
        return pool.query(sql, normalizeParameters(parameters)).then((result) => result.rows[0]);
      },
      all(...parameters) {
        return pool.query(sql, normalizeParameters(parameters)).then((result) => result.rows);
      },
      run(...parameters) {
        return pool.query(sql, normalizeParameters(parameters)).then((result) => ({
          changes: result.rowCount,
          lastInsertRowid: result.rows[0]?.id === undefined ? undefined : Number(result.rows[0].id),
        }));
      },
    };
  },
  exec(statement) {
    if (!postgresEnabled) return sqlite.exec(statement);
    return pool.query(statement);
  },
  close() {
    if (!postgresEnabled) return sqlite.close();
    return pool.end();
  },
};

export async function initializeDatabase() {
  const uploadDirectory = process.env.MUSE_UPLOAD_DIR || path.join(process.cwd(), "uploads");
  fs.mkdirSync(uploadDirectory, { recursive: true });

  if (postgresEnabled) {
    pool = new Pool(process.env.DATABASE_URL
      ? { connectionString: process.env.DATABASE_URL, max: 5 }
      : {
          host: process.env.MUSE_DB_HOST,
          port: Number(process.env.MUSE_DB_PORT || 5432),
          database: process.env.MUSE_DB_NAME || "muse",
          user: process.env.MUSE_DB_USER || "muse_app",
          password: process.env.MUSE_DB_PASSWORD,
          max: 5,
        });
    await pool.query(`
      CREATE TABLE IF NOT EXISTS users (
        id SERIAL PRIMARY KEY,
        email TEXT NOT NULL UNIQUE,
        password_hash TEXT NOT NULL,
        email_verified BOOLEAN NOT NULL DEFAULT FALSE,
        created_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP
      );
      CREATE TABLE IF NOT EXISTS uploads (
        id SERIAL PRIMARY KEY,
        title TEXT NOT NULL,
        filename TEXT NOT NULL UNIQUE,
        media_type TEXT NOT NULL,
        owner_id INTEGER REFERENCES users(id) ON DELETE CASCADE,
        created_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP
      );
      ALTER TABLE uploads ADD COLUMN IF NOT EXISTS owner_id INTEGER REFERENCES users(id) ON DELETE CASCADE;
      CREATE TABLE IF NOT EXISTS email_tokens (
        id SERIAL PRIMARY KEY,
        user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        token_hash TEXT NOT NULL UNIQUE,
        expires_at BIGINT NOT NULL
      );
      CREATE TABLE IF NOT EXISTS saved_ideas (
        user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        idea_id TEXT NOT NULL,
        created_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
        PRIMARY KEY (user_id, idea_id)
      );
      CREATE TABLE IF NOT EXISTS boards (
        id SERIAL PRIMARY KEY,
        user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        name TEXT NOT NULL,
        description TEXT NOT NULL DEFAULT '',
        created_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP
      );
      CREATE TABLE IF NOT EXISTS board_ideas (
        board_id INTEGER NOT NULL REFERENCES boards(id) ON DELETE CASCADE,
        idea_id TEXT NOT NULL,
        added_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
        PRIMARY KEY (board_id, idea_id)
      );
      CREATE TABLE IF NOT EXISTS comments (
        id SERIAL PRIMARY KEY,
        upload_id INTEGER NOT NULL REFERENCES uploads(id) ON DELETE CASCADE,
        user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        body TEXT NOT NULL,
        created_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP
      );
      CREATE TABLE IF NOT EXISTS muse_sessions (
        sid TEXT PRIMARY KEY,
        data TEXT NOT NULL,
        expires_at BIGINT NOT NULL
      );
    `);
    return;
  }

  fs.mkdirSync(path.dirname(sqlitePath), { recursive: true });
  sqlite = new Database(sqlitePath);
  sqlite.pragma("foreign_keys = ON");
  sqlite.exec(sqliteSchema);
  const uploadColumns = sqlite.prepare("PRAGMA table_info(uploads)").all().map((column) => column.name);
  if (!uploadColumns.includes("owner_id")) {
    sqlite.exec("ALTER TABLE uploads ADD COLUMN owner_id INTEGER REFERENCES users(id)");
  }
}

export const usesPostgres = postgresEnabled;
