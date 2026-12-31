"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const http = require("node:http");
const fs = require("node:fs");
const path = require("node:path");
const { chromium } = require("playwright");

const ROOT = path.join(__dirname, "..");
const PAGES = ["home.html", "items.html", "shop.html", "contact.html"];
const TYPES = { ".html": "text/html", ".css": "text/css", ".js": "text/javascript", ".json": "application/json", ".svg": "image/svg+xml", ".png": "image/png", ".jpg": "image/jpeg", ".webp": "image/webp", ".mp4": "video/mp4" };

let server;
let browser;
let baseUrl;

test.before(async () => {
  server = http.createServer((req, res) => {
    const pathname = decodeURIComponent(new URL(req.url, "http://localhost").pathname);
    const file = path.resolve(ROOT, "." + pathname);
    if (!file.startsWith(ROOT + path.sep) || !fs.existsSync(file) || fs.statSync(file).isDirectory()) {
      res.writeHead(404);
      return res.end("Not found");
    }
    res.writeHead(200, { "content-type": TYPES[path.extname(file).toLowerCase()] || "application/octet-stream" });
    fs.createReadStream(file).pipe(res);
  });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  baseUrl = `http://127.0.0.1:${server.address().port}/`;
  browser = await chromium.launch();
});

test.after(async () => {
  if (browser) await browser.close();
  if (server) await new Promise((resolve) => server.close(resolve));
});

for (const file of PAGES) {
  test(`${file}: document metadata and image alternatives`, async () => {
    const page = await browser.newPage();
    const errors = [];
    page.on("pageerror", (error) => errors.push(error.message));
    await page.goto(baseUrl + file, { waitUntil: "load" });

    const audit = await page.evaluate(() => ({
      lang: document.documentElement.getAttribute("lang"),
      title: document.title.trim(),
      viewport: document.querySelector('meta[name="viewport"]')?.content || "",
      imagesWithoutAlt: [...document.images].filter((image) => !image.hasAttribute("alt")).map((image) => image.getAttribute("src")),
      unnamedButtons: [...document.querySelectorAll("button")].filter((button) =>
        !((button.getAttribute("aria-label") || "").trim() || (button.innerText || "").trim() || (button.getAttribute("title") || "").trim())
      ).map((button) => button.outerHTML.slice(0, 160)),
    }));

    assert.ok(audit.lang, "html element must declare a language");
    assert.ok(audit.title, "document title must not be empty");
    assert.match(audit.viewport, /width=device-width/, "responsive viewport metadata is required");
    assert.deepEqual(audit.imagesWithoutAlt, [], "every image must declare alt text (empty alt is allowed for decorative images)");
    assert.deepEqual(audit.unnamedButtons, [], "buttons must have an accessible name");
    assert.deepEqual(errors, [], "page must not throw uncaught JavaScript errors");
    await page.close();
  });
}
