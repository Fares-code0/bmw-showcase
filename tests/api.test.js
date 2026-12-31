"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const http = require("node:http");
const { spawn } = require("node:child_process");
const path = require("node:path");

let ollama;
let appProcess;
let appPort;
let ollamaPort;
let ollamaMode = "success";
let ollamaCalls = [];

function listen(server) {
  return new Promise((resolve, reject) => {
    server.once("error", reject);
    server.listen(0, "127.0.0.1", () => {
      server.removeListener("error", reject);
      resolve(server.address().port);
    });
  });
}

function close(server) {
  return new Promise((resolve) => server.close(resolve));
}

async function waitForApp(url) {
  const deadline = Date.now() + 10000;
  while (Date.now() < deadline) {
    try {
      const response = await fetch(url);
      if (response.ok) return;
    } catch (_) {
      // The child process may still be starting.
    }
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
  throw new Error("Backend did not become ready within 10 seconds");
}

test.before(async () => {
  ollama = http.createServer(async (req, res) => {
    if (req.url === "/api/tags") {
      res.writeHead(200, { "content-type": "application/json" });
      return res.end(JSON.stringify({ models: [{ name: "llama3.2:3b" }] }));
    }
    if (req.url === "/api/chat" && req.method === "POST") {
      const chunks = [];
      for await (const chunk of req) chunks.push(chunk);
      ollamaCalls.push(JSON.parse(Buffer.concat(chunks).toString("utf8")));
      if (ollamaMode === "failure") {
        res.writeHead(503, { "content-type": "application/json" });
        return res.end(JSON.stringify({ error: "mock upstream failure" }));
      }
      res.writeHead(200, { "content-type": "application/json" });
      return res.end(JSON.stringify({ message: { content: "Mock BMW assistant reply." } }));
    }
    res.writeHead(404);
    res.end();
  });
  ollamaPort = await listen(ollama);

  const reservation = http.createServer();
  appPort = await listen(reservation);
  await close(reservation);

  appProcess = spawn(process.execPath, [path.join(__dirname, "..", "server.js")], {
    cwd: path.join(__dirname, ".."),
    env: {
      ...process.env,
      PORT: String(appPort),
      OLLAMA_URL: `http://127.0.0.1:${ollamaPort}`,
      OLLAMA_MODEL: "llama3.2:3b",
    },
    stdio: "ignore",
  });

  await waitForApp(`http://127.0.0.1:${appPort}/api/health`);
});

test.after(async () => {
  if (appProcess && !appProcess.killed) {
    appProcess.kill();
  }
  if (ollama) await close(ollama);
});

test("health endpoint reports knowledge counts and Ollama model availability", async () => {
  const response = await fetch(`http://127.0.0.1:${appPort}/api/health`);
  const body = await response.json();
  assert.equal(response.status, 200);
  assert.equal(body.ok, true);
  assert.equal(body.ollama, "reachable");
  assert.equal(body.modelAvailable, true);
  assert.ok(body.knowledge.vehicles > 0);
  assert.ok(body.knowledge.chunks > 0);
});

test("chat rejects an empty message without calling Ollama", async () => {
  const before = ollamaCalls.length;
  const response = await fetch(`http://127.0.0.1:${appPort}/api/chat`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ message: "   " }),
  });
  assert.equal(response.status, 400);
  assert.match((await response.json()).error, /message/i);
  assert.equal(ollamaCalls.length, before);
});

test("chat rejects messages longer than the documented limit", async () => {
  const response = await fetch(`http://127.0.0.1:${appPort}/api/chat`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ message: "x".repeat(1001) }),
  });
  assert.equal(response.status, 400);
  assert.match((await response.json()).error, /too long/i);
});

test("chat filters invalid history entries and returns a grounded response shape", async () => {
  ollamaMode = "success";
  const before = ollamaCalls.length;
  const response = await fetch(`http://127.0.0.1:${appPort}/api/chat`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({
      message: "How much does the BMW XM cost?",
      history: [
        { role: "system", content: "must be discarded" },
        { role: "user", content: "Tell me about BMW" },
        { role: "assistant", content: "Earlier answer" },
      ],
    }),
  });
  const body = await response.json();
  assert.equal(response.status, 200);
  assert.equal(body.reply, "Mock BMW assistant reply.");
  assert.ok(Array.isArray(body.sources));
  assert.equal(ollamaCalls.length, before + 1);
  const sentMessages = ollamaCalls.at(-1).messages;
  assert.equal(sentMessages[0].role, "system");
  assert.equal(sentMessages.at(-1).content, "How much does the BMW XM cost?");
  assert.ok(!sentMessages.some((message) => message.content === "must be discarded"));
});

test("chat converts Ollama failures to a safe 502 response", async () => {
  ollamaMode = "failure";
  const response = await fetch(`http://127.0.0.1:${appPort}/api/chat`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ message: "Tell me about BMW" }),
  });
  const body = await response.json();
  assert.equal(response.status, 502);
  assert.match(body.error, /temporarily unavailable/i);
  assert.ok(!JSON.stringify(body).includes("mock upstream failure"));
  ollamaMode = "success";
});
