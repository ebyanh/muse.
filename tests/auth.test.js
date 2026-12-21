import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { randomBytes, pbkdf2Sync } from "node:crypto";
import { once } from "node:events";
import { mkdtemp, rm } from "node:fs/promises";
import net from "node:net";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import test, { after, before } from "node:test";
import Database from "better-sqlite3";
import pg from "pg";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
let testDirectory;
let databasePath;
let baseUrl;
let serverProcess;
let serverOutput = "";

async function getAvailablePort() {
  const server = net.createServer();
  await new Promise((resolve, reject) => {
    server.once("error", reject);
    server.listen(0, "127.0.0.1", resolve);
  });
  const { port } = server.address();
  await new Promise((resolve, reject) => server.close((error) => error ? reject(error) : resolve()));
  return port;
}

async function waitForServer() {
  for (let attempt = 0; attempt < 50; attempt += 1) {
    if (serverProcess.exitCode !== null) {
      throw new Error(`Test server exited early.\n${serverOutput}`);
    }
    try {
      const response = await fetch(`${baseUrl}/api/auth/me`);
      if (response.ok) return;
    } catch {
      await new Promise((resolve) => setTimeout(resolve, 200));
    }
  }
  throw new Error(`Test server did not start.\n${serverOutput}`);
}

async function postJson(route, body) {
  return fetch(`${baseUrl}${route}`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
}

function sessionCookie(response) {
  const cookie = response.headers.get("set-cookie")?.split(";", 1)[0];
  assert.ok(cookie, "expected the response to create a session cookie");
  return cookie;
}

before(async () => {
  testDirectory = await mkdtemp(path.join(os.tmpdir(), "muse-auth-test-"));
  databasePath = path.join(testDirectory, "muse.db");
  const port = await getAvailablePort();
  baseUrl = `http://127.0.0.1:${port}`;
  const env = {
    ...process.env,
    NODE_ENV: "production",
    MUSE_PORT: String(port),
    MUSE_DATABASE: databasePath,
    MUSE_UPLOAD_DIR: path.join(testDirectory, "uploads"),
    MUSE_SECRET_KEY: "test-session-secret",
  };
  if (process.env.MUSE_TEST_DATABASE_URL) {
    env.DATABASE_URL = process.env.MUSE_TEST_DATABASE_URL;
    delete env.MUSE_DATABASE;
  } else {
    delete env.DATABASE_URL;
    env.MUSE_DATABASE = databasePath;
  }
  for (const key of ["MUSE_EMAIL_MODE", "MUSE_SMTP_HOST", "MUSE_SMTP_FROM", "MUSE_SMTP_USERNAME", "MUSE_SMTP_PASSWORD"]) {
    delete env[key];
  }
  serverProcess = spawn(process.execPath, [path.join(root, "server.js")], {
    cwd: root,
    env,
    stdio: ["ignore", "pipe", "pipe"],
  });
  serverProcess.stdout.on("data", (chunk) => { serverOutput += chunk.toString(); });
  serverProcess.stderr.on("data", (chunk) => { serverOutput += chunk.toString(); });
  await waitForServer();
});

after(async () => {
  if (serverProcess && serverProcess.exitCode === null) {
    const exited = once(serverProcess, "exit");
    serverProcess.kill("SIGTERM");
    await exited;
  }
  if (testDirectory) await rm(testDirectory, { recursive: true, force: true });
});

test("sign-up creates a session without email verification and unverified legacy accounts can log in", async () => {
  const suffix = randomBytes(6).toString("hex");
  const email = `new-member-${suffix}@example.test`;
  const signup = await postJson("/api/auth/signup", {
    email,
    password: "MuseTestingPass123!",
  });
  const signupBody = await signup.json();
  assert.equal(signup.status, 201, `${JSON.stringify(signupBody)}\n${serverOutput}`);
  assert.equal(signupBody.user.email, email);
  assert.equal(signupBody.savedIdeas.length, 0);
  assert.equal(signupBody.verificationUrl, undefined);

  const accountCookie = sessionCookie(signup);
  const account = await fetch(`${baseUrl}/api/auth/me`, { headers: { Cookie: accountCookie } });
  assert.equal(account.status, 200);
  assert.equal((await account.json()).user.email, email);

  const legacyPassword = "LegacyMemberPass123!";
  const legacyEmail = `legacy-member-${suffix}@example.test`;
  const salt = randomBytes(16).toString("hex");
  const hash = pbkdf2Sync(legacyPassword, salt, 600000, 32, "sha256").toString("hex");
  if (process.env.MUSE_TEST_DATABASE_URL) {
    const client = new pg.Client({ connectionString: process.env.MUSE_TEST_DATABASE_URL });
    await client.connect();
    await client.query("INSERT INTO users (email, password_hash, email_verified) VALUES ($1, $2, FALSE)", [
      legacyEmail,
      `pbkdf2:sha256:600000$${salt}$${hash}`,
    ]);
    await client.end();
  } else {
    const database = new Database(databasePath);
    database.prepare("INSERT INTO users (email, password_hash, email_verified) VALUES (?, ?, 0)")
      .run(legacyEmail, `pbkdf2:sha256:600000$${salt}$${hash}`);
    database.close();
  }

  const login = await postJson("/api/auth/login", {
    email: legacyEmail,
    password: legacyPassword,
  });
  assert.equal(login.status, 200);
  const legacyCookie = sessionCookie(login);
  const legacyAccount = await fetch(`${baseUrl}/api/auth/me`, { headers: { Cookie: legacyCookie } });
  assert.equal((await legacyAccount.json()).user.email, legacyEmail);
});

test("posts persist in boards and support edits and comments", async () => {
  const suffix = randomBytes(6).toString("hex");
  const email = `content-owner-${suffix}@example.test`;
  const signup = await postJson("/api/auth/signup", {
    email,
    password: "MuseTestingPass123!",
  });
  assert.equal(signup.status, 201, `${await signup.text()}\n${serverOutput}`);
  const cookie = sessionCookie(signup);
  const headers = { Cookie: cookie, "Content-Type": "application/json" };

  const boardResponse = await fetch(`${baseUrl}/api/boards`, {
    method: "POST",
    headers,
    body: JSON.stringify({ name: "Test Board", description: "Postgres persistence test" }),
  });
  const boardBody = await boardResponse.json();
  assert.equal(boardResponse.status, 201, JSON.stringify(boardBody));
  const { board } = boardBody;

  const uploadData = new FormData();
  uploadData.append("files", new Blob([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10])], { type: "image/png" }), "test.png");
  uploadData.append("titles", "Original title");
  const uploadResponse = await fetch(`${baseUrl}/api/uploads`, {
    method: "POST",
    headers: { Cookie: cookie },
    body: uploadData,
  });
  const uploadBody = await uploadResponse.json();
  assert.equal(uploadResponse.status, 201, `${JSON.stringify(uploadBody)}\n${serverOutput}`);
  const upload = uploadBody.ideas[0];

  const addToBoard = await fetch(`${baseUrl}/api/boards/${board.id}/ideas`, {
    method: "POST",
    headers,
    body: JSON.stringify({ ideaId: upload.id }),
  });
  assert.equal(addToBoard.status, 200, await addToBoard.text());

  const editResponse = await fetch(`${baseUrl}/api/uploads/${upload.uploadId}`, {
    method: "PATCH",
    headers,
    body: JSON.stringify({ title: "Edited title" }),
  });
  assert.equal(editResponse.status, 200, await editResponse.text());

  const commentResponse = await fetch(`${baseUrl}/api/uploads/${upload.uploadId}/comments`, {
    method: "POST",
    headers,
    body: JSON.stringify({ body: "A saved comment" }),
  });
  const commentBody = await commentResponse.json();
  assert.equal(commentResponse.status, 201, JSON.stringify(commentBody));
  const comment = commentBody.comment;
  assert.equal(comment.username, email.split("@")[0]);

  const boardContents = await fetch(`${baseUrl}/api/boards/${board.id}/ideas`, { headers: { Cookie: cookie } });
  assert.deepEqual((await boardContents.json()).board.ideaIds, [upload.id]);
  const comments = await fetch(`${baseUrl}/api/uploads/${upload.uploadId}/comments`);
  assert.equal((await comments.json()).comments[0].body, "A saved comment");

  const deleteComment = await fetch(`${baseUrl}/api/comments/${comment.id}`, { method: "DELETE", headers: { Cookie: cookie } });
  assert.equal(deleteComment.status, 200);
  const deleteBoard = await fetch(`${baseUrl}/api/boards/${board.id}`, { method: "DELETE", headers: { Cookie: cookie } });
  assert.equal(deleteBoard.status, 200);
  const deleteUpload = await fetch(`${baseUrl}/api/uploads/${upload.uploadId}`, { method: "DELETE", headers: { Cookie: cookie } });
  assert.equal(deleteUpload.status, 200);
});
