#!/usr/bin/env node
/* Browser tests for the chatbot widget and regression checks for the
   existing site. Requires Playwright with Chromium (not a project
   dependency). The Backend is simulated ONLY here, via page.route();
   the shipped frontend contains no mock.

   Run: node tests/chatbot-ui.test.js [screenshotDir] */

"use strict";
const http = require("http");
const fs = require("fs");
const path = require("path");
const { chromium, devices } = require("playwright");

const ROOT = path.join(__dirname, "..");
const SHOT_DIR = process.argv[2] || null;
const PAGES = ["home.html", "items.html", "shop.html", "contact.html"];
const TYPES = { ".html": "text/html", ".css": "text/css", ".js": "text/javascript", ".json": "application/json", ".svg": "image/svg+xml", ".png": "image/png", ".jpg": "image/jpeg", ".webp": "image/webp", ".mp4": "video/mp4" };

// ── Static server. caseInsensitive mimics hosts like Windows/macOS
//    file systems, because the existing pages reference e.g.
//    "workshop-CSS&JS/Style.css" while the file is "workshop-css&js/style.css".
function resolveCaseInsensitive(rel) {
  let cur = ROOT;
  for (const part of rel.split("/").filter(Boolean)) {
    const match = fs.readdirSync(cur).find((n) => n.toLowerCase() === part.toLowerCase());
    if (!match) return null;
    cur = path.join(cur, match);
  }
  return cur;
}
function startServer(caseInsensitive) {
  const server = http.createServer((req, res) => {
    const rel = decodeURIComponent(new URL(req.url, "http://x").pathname);
    const file = caseInsensitive ? resolveCaseInsensitive(rel) : path.join(ROOT, rel);
    if (!file || !file.startsWith(ROOT) || !fs.existsSync(file) || fs.statSync(file).isDirectory()) {
      res.writeHead(404);
      return res.end("not found");
    }
    res.writeHead(200, { "Content-Type": TYPES[path.extname(file).toLowerCase()] || "application/octet-stream" });
    fs.createReadStream(file).pipe(res);
  });
  return new Promise((r) => server.listen(0, "127.0.0.1", () => r(server)));
}

// ── Minimal test runner ──────────────────────────────────────────
const results = [];
async function test(name, fn) {
  try {
    await fn();
    results.push([true, name]);
    console.log(`PASS  ${name}`);
  } catch (e) {
    results.push([false, name]);
    console.log(`FAIL  ${name}\n      ${String(e.message).split("\n")[0]}`);
  }
}
function assert(cond, msg) {
  if (!cond) throw new Error(msg || "assertion failed");
}

const OK_REPLY = {
  reply: "The BMW XM is listed at $159,995 on this website.",
  sources: [{ title: "BMW XM", url: "items.html" }],
};

// Route /api/chat; records requests; optional delay/response override
function mockBackend(page, { delay = 0, respond } = {}) {
  const calls = [];
  page.route("**/api/chat", async (route) => {
    const req = route.request();
    calls.push({ url: req.url(), method: req.method(), headers: req.headers(), body: JSON.parse(req.postData() || "null") });
    if (delay) await new Promise((r) => setTimeout(r, delay));
    if (respond) return respond(route);
    return route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify(OK_REPLY) });
  });
  return calls;
}

const sel = {
  launcher: ".bmw-chat__launcher",
  panel: ".bmw-chat__panel",
  input: ".bmw-chat__input",
  send: ".bmw-chat__send",
  clear: ".bmw-chat__clear",
  close: ".bmw-chat__close",
  user: ".bmw-chat__msg--user",
  assistant: ".bmw-chat__msg--assistant:not(.bmw-chat__loading)",
  error: ".bmw-chat__msg--error",
  loading: ".bmw-chat__loading",
  suggestion: ".bmw-chat__suggestion",
  source: ".bmw-chat__source",
};

(async () => {
  const strictServer = await startServer(false);
  const server = await startServer(true);
  const STRICT = `http://127.0.0.1:${strictServer.address().port}/`;
  const BASE = `http://127.0.0.1:${server.address().port}/`;
  const browser = await chromium.launch();

  async function newPage(opts = {}) {
    const ctx = await browser.newContext({ viewport: { width: 1366, height: 850 }, ...opts });
    const page = await ctx.newPage();
    page.errors = [];
    page.on("pageerror", (e) => page.errors.push(e.message));
    return page;
  }

  // The panel animates (CSS transitions), so wait for the end states.
  const panelState = (page) =>
    page.$eval(sel.panel, (p) => ({
      hidden: p.hidden,
      display: getComputedStyle(p).display,
      opacity: Number(getComputedStyle(p).opacity),
      transform: getComputedStyle(p).transform,
      pointerEvents: getComputedStyle(p).pointerEvents,
      inert: p.inert,
      running: p.getAnimations().length,
    }));
  const waitOpen = (page) =>
    page.waitForFunction(() => {
      const p = document.querySelector(".bmw-chat__panel");
      return !p.hidden && p.getAnimations().length === 0 && getComputedStyle(p).opacity === "1";
    });
  const waitClosed = (page) => page.waitForSelector(sel.panel, { state: "hidden" });

  // ════ Integration on every page ═══════════════════════════════
  await test("strict (case-sensitive) server: chatbot.css/js load with 200 on every page", async () => {
    for (const p of PAGES) {
      const page = await newPage();
      const statuses = {};
      page.on("response", (r) => (statuses[new URL(r.url()).pathname] = r.status()));
      await page.goto(STRICT + p);
      await page.waitForSelector(sel.launcher, { state: "visible" });
      assert(statuses["/chatbot/chatbot.css"] === 200, `${p}: css ${statuses["/chatbot/chatbot.css"]}`);
      assert(statuses["/chatbot/chatbot.js"] === 200, `${p}: js ${statuses["/chatbot/chatbot.js"]}`);
      await page.context().close();
    }
  });

  await test("strict (case-sensitive) server: no local file returns 404 on any page", async () => {
    for (const p of PAGES) {
      const page = await newPage();
      const missing = [];
      page.on("response", (r) => r.url().startsWith(STRICT) && r.status() === 404 && missing.push(new URL(r.url()).pathname));
      await page.goto(STRICT + p, { waitUntil: "load" });
      assert(missing.length === 0, `${p}: ${missing.join(", ")}`);
      await page.context().close();
    }
  });

  await test("strict server: menu, cart and nav links work", async () => {
    const page = await newPage({ viewport: { width: 390, height: 844 } });
    await page.goto(STRICT + "shop.html");
    await page.click(".nav__hamburger");
    assert(await page.locator(".nav__list").evaluate((n) => n.classList.contains("nav--open")), "menu did not open");
    await page.click(".nav__hamburger");
    await page.click(".card-1 .button-shop");
    assert((await page.textContent("#totalCost")) === "Total: $159,995", await page.textContent("#totalCost"));
    for (const href of await page.$$eval(".nav__list a", (as) => as.map((a) => a.href))) {
      const res = await page.request.get(href);
      assert(res.status() === 200, `${href} → ${res.status()}`);
    }
    await page.context().close();
  });

  await test("widget present exactly once on every page, no JS errors", async () => {
    for (const p of PAGES) {
      const page = await newPage();
      await page.goto(BASE + p);
      await page.waitForSelector(sel.launcher, { state: "visible" });
      assert((await page.locator(".bmw-chat").count()) === 1, `${p}: widget count`);
      assert(page.errors.length === 0, `${p}: ${page.errors.join("; ")}`);
      await page.context().close();
    }
  });

  // ════ UI ═══════════════════════════════════════════════════════
  await test("opens and closes (launcher, close button, Escape)", async () => {
    const page = await newPage();
    await page.goto(BASE + "home.html");
    assert(!(await page.isVisible(sel.panel)), "panel initially hidden");
    await page.click(sel.launcher);
    assert(await page.isVisible(sel.panel), "opened by launcher");
    assert((await page.getAttribute(sel.launcher, "aria-expanded")) === "true");
    assert(await page.evaluate(() => document.activeElement.classList.contains("bmw-chat__input")), "input focused");
    await waitOpen(page);
    await page.click(sel.close);
    assert((await page.getAttribute(sel.launcher, "aria-expanded")) === "false");
    await waitClosed(page);
    await page.click(sel.launcher);
    await waitOpen(page);
    await page.keyboard.press("Escape");
    await waitClosed(page);
    await page.click(sel.launcher);
    await waitOpen(page);
    await page.click(sel.launcher);
    await waitClosed(page);
    await page.context().close();
  });

  // ════ Open / close animation ═══════════════════════════════════
  await test("animation: panel hidden (display:none) on load, created closed — no flash", async () => {
    const page = await newPage();
    await page.goto(BASE + "home.html", { waitUntil: "domcontentloaded" });
    await page.waitForSelector(".bmw-chat", { state: "attached" });
    const st = await panelState(page);
    assert(st.hidden && st.display === "none", JSON.stringify(st));
    await page.context().close();
  });

  await test("animation: opening fades in, moves up and scales 96% → 100% (~340ms ease-out)", async () => {
    const page = await newPage();
    await page.goto(BASE + "home.html");
    const t = await page.$eval(sel.panel, (p) => getComputedStyle(p).transitionDuration);
    assert(t === "0.22s, 0.22s", `closing duration ${t}`);
    // Start the open and sample the computed state at intervals in-page
    const samples = await page.evaluate(async () => {
      const p = document.querySelector(".bmw-chat__panel");
      document.querySelector(".bmw-chat__launcher").click();
      const read = () => {
        const cs = getComputedStyle(p);
        const m = new DOMMatrix(cs.transform);
        return { op: Number(cs.opacity), ty: m.m42, sc: m.a, dur: cs.transitionDuration, ease: cs.transitionTimingFunction };
      };
      const out = [read()];
      for (const ms of [60, 140, 500]) {
        await new Promise((r) => setTimeout(r, ms - (out.length > 1 ? [60, 140, 500][out.length - 2] : 0)));
        out.push(read());
      }
      return out;
    });
    const [s0, s60, s140, end] = samples;
    assert(s0.dur === "0.34s, 0.34s", `opening duration ${s0.dur}`);
    assert(s0.ease.includes("cubic-bezier(0.22, 1, 0.36, 1)"), s0.ease);
    assert(s0.op < 0.5 && s0.ty > 4 && s0.sc < 0.99, `starts low/transparent/small ${JSON.stringify(s0)}`);
    assert(s60.op > 0 && s60.op < 1, `mid-animation opacity ${s60.op}`);
    assert(s140.ty < s0.ty && s140.sc > s0.sc, "moves up and grows");
    assert(end.op === 1 && Math.abs(end.ty) < 0.01 && Math.abs(end.sc - 1) < 0.001, `end ${JSON.stringify(end)}`);
    await page.context().close();
  });

  await test("animation: closing fades out, moves down and shrinks, stays in layout until done, then hidden", async () => {
    const page = await newPage();
    await page.goto(BASE + "home.html");
    await page.click(sel.launcher);
    await waitOpen(page);
    const samples = await page.evaluate(async () => {
      const p = document.querySelector(".bmw-chat__panel");
      document.querySelector(".bmw-chat__close").click();
      const read = () => {
        const cs = getComputedStyle(p);
        const m = new DOMMatrix(cs.transform);
        return { hidden: p.hidden, display: cs.display, op: Number(cs.opacity), ty: m.m42, sc: m.a, pe: cs.pointerEvents, inert: p.inert };
      };
      const out = [read()];
      await new Promise((r) => setTimeout(r, 100));
      out.push(read());
      await new Promise((r) => setTimeout(r, 400));
      out.push(read());
      return out;
    });
    const [s0, mid, end] = samples;
    assert(!s0.hidden && s0.display === "flex", `not removed instantly ${JSON.stringify(s0)}`);
    assert(s0.pe === "none" && s0.inert, "not clickable/focusable while closing");
    assert(!mid.hidden && mid.op > 0 && mid.op < 1, `mid fade ${JSON.stringify(mid)}`);
    assert(mid.ty > 0 && mid.sc < 1, `moves down + shrinks ${JSON.stringify(mid)}`);
    assert(end.hidden && end.display === "none", `hidden after transition ${JSON.stringify(end)}`);
    await page.context().close();
  });

  await test("animation: clicks during the closing animation do not reach the panel", async () => {
    const page = await newPage();
    const calls = mockBackend(page);
    await page.goto(BASE + "home.html");
    await page.click(sel.launcher);
    await waitOpen(page);
    const box = await page.locator(sel.suggestion).first().boundingBox();
    await page.evaluate(() => document.querySelector(".bmw-chat__close").click());
    await page.mouse.click(box.x + box.width / 2, box.y + box.height / 2);
    await waitClosed(page);
    await page.waitForTimeout(200);
    assert(calls.length === 0, "suggestion received a click while closing");
    await page.context().close();
  });

  await test("animation: reopening immediately after closing ends fully open and usable", async () => {
    const page = await newPage();
    const calls = mockBackend(page);
    await page.goto(BASE + "home.html");
    await page.click(sel.launcher);
    await waitOpen(page);
    await page.evaluate(async () => {
      document.querySelector(".bmw-chat__close").click();
      await new Promise((r) => setTimeout(r, 60)); // mid-close
      document.querySelector(".bmw-chat__launcher").click();
    });
    await waitOpen(page);
    await page.waitForTimeout(500); // past any stale close timer
    const st = await panelState(page);
    assert(!st.hidden && st.opacity === 1 && st.pointerEvents === "auto" && !st.inert, JSON.stringify(st));
    await page.fill(sel.input, "still works?");
    await page.press(sel.input, "Enter");
    await page.waitForSelector(sel.source);
    assert(calls.length === 1);
    await page.context().close();
  });

  await test("animation: rapid repeated clicks settle in the right state without flicker", async () => {
    for (const clicks of [7, 10]) {
      const page = await newPage();
      await page.goto(BASE + "home.html");
      // record every hidden-attribute change during the burst
      await page.evaluate(() => {
        window.__hiddenFlips = 0;
        new MutationObserver((m) => (window.__hiddenFlips += m.length)).observe(document.querySelector(".bmw-chat__panel"), { attributes: true, attributeFilter: ["hidden"] });
      });
      await page.evaluate(async (n) => {
        const b = document.querySelector(".bmw-chat__launcher");
        for (let i = 0; i < n; i++) {
          b.click();
          await new Promise((r) => setTimeout(r, 25));
        }
      }, clicks);
      await page.waitForTimeout(700);
      const st = await panelState(page);
      const expectOpen = clicks % 2 === 1;
      if (expectOpen) assert(!st.hidden && st.opacity === 1 && st.running === 0, `${clicks}: ${JSON.stringify(st)}`);
      else assert(st.hidden && st.display === "none", `${clicks}: ${JSON.stringify(st)}`);
      // the panel is unhidden once and (if closed) hidden once — no on/off flashing
      const flips = await page.evaluate(() => window.__hiddenFlips);
      assert(flips === (expectOpen ? 1 : 2), `${clicks} clicks → ${flips} hidden flips`);
      assert(page.errors.length === 0, page.errors.join(";"));
      await page.context().close();
    }
  });

  await test("animation: typing and sending during the opening animation works", async () => {
    const page = await newPage();
    const calls = mockBackend(page);
    await page.goto(BASE + "home.html");
    await page.evaluate(() => document.querySelector(".bmw-chat__launcher").click());
    await page.keyboard.type("fast typist"); // input is focused immediately
    await page.keyboard.press("Enter");
    await page.waitForSelector(sel.source);
    assert(calls.length === 1 && calls[0].body.message === "fast typist", JSON.stringify(calls));
    await page.context().close();
  });

  await test("animation: no layout shift — page size and launcher position unchanged", async () => {
    for (const opts of [{}, { ...devices["iPhone 12"] }]) {
      const page = await newPage(opts);
      await page.goto(BASE + "shop.html");
      const measure = () =>
        page.evaluate(() => ({ w: document.documentElement.scrollWidth, h: document.documentElement.scrollHeight, y: window.scrollY }));
      const before = await measure();
      const lb = await page.locator(sel.launcher).boundingBox();
      await page.evaluate(() => document.querySelector(".bmw-chat__launcher").click());
      const during = await measure();
      await waitOpen(page);
      const open = await measure();
      if (!opts.isMobile) {
        const lb2 = await page.locator(sel.launcher).boundingBox();
        assert(lb.x === lb2.x && lb.y === lb2.y, "launcher moved");
      }
      assert(JSON.stringify(before) === JSON.stringify(during) && JSON.stringify(before) === JSON.stringify(open), `${JSON.stringify([before, during, open])}`);
      await page.context().close();
    }
  });

  await test("animation: prefers-reduced-motion → opacity-only short fade, no movement", async () => {
    const page = await newPage({ reducedMotion: "reduce" });
    await page.goto(BASE + "home.html");
    const s0 = await page.evaluate(() => {
      const p = document.querySelector(".bmw-chat__panel");
      document.querySelector(".bmw-chat__launcher").click();
      const cs = getComputedStyle(p);
      return { transform: cs.transform, dur: cs.transitionDuration, prop: cs.transitionProperty };
    });
    assert(s0.transform === "none" && s0.prop === "opacity" && s0.dur === "0.12s", JSON.stringify(s0));
    await waitOpen(page);
    await page.click(sel.close);
    await waitClosed(page);
    await page.context().close();
  });

  await test("animation: panel open on the previous page reappears instantly in place (no replay)", async () => {
    const page = await newPage();
    await page.goto(BASE + "home.html");
    await page.click(sel.launcher);
    await waitOpen(page);
    await page.goto(BASE + "items.html", { waitUntil: "domcontentloaded" });
    await page.waitForSelector(".bmw-chat", { state: "attached" });
    const st = await panelState(page);
    assert(!st.hidden && st.opacity === 1 && st.running === 0 && st.transform === "matrix(1, 0, 0, 1, 0, 0)", JSON.stringify(st));
    // later toggles animate normally again
    await page.waitForTimeout(100);
    await page.click(sel.close);
    assert((await panelState(page)).running > 0, "close should animate after restore");
    await waitClosed(page);
    await page.context().close();
  });

  await test("suggested questions shown when empty (5, exact text)", async () => {
    const page = await newPage();
    await page.goto(BASE + "home.html");
    await page.click(sel.launcher);
    const texts = await page.locator(sel.suggestion).allTextContents();
    assert(JSON.stringify(texts) === JSON.stringify(["What BMW models are available?", "How much does the BMW XM cost?", "Compare BMW XM and BMW M8.", "What is the electric range of the BMW iX3?", "How can I contact you?"]), texts.join("|"));
    await page.context().close();
  });

  await test("Enter sends; correct URL, method, body; loading shown; reply + sources rendered", async () => {
    const page = await newPage();
    const calls = mockBackend(page, { delay: 600 });
    await page.goto(BASE + "home.html");
    await page.click(sel.launcher);
    await page.fill(sel.input, "  What is the price of BMW XM?  ");
    await page.press(sel.input, "Enter");
    await page.waitForSelector(sel.loading, { state: "visible", timeout: 500 });
    assert(await page.isDisabled(sel.send), "send disabled while pending");
    assert((await page.inputValue(sel.input)) === "", "input cleared");
    assert((await page.locator(sel.suggestion).count()) === 0, "suggestions hidden");
    await page.waitForSelector(sel.loading, { state: "detached" });
    assert(calls.length === 1, "1 call");
    assert(new URL(calls[0].url).pathname === "/api/chat", calls[0].url);
    assert(calls[0].method === "POST");
    assert(calls[0].headers["content-type"] === "application/json");
    assert(JSON.stringify(calls[0].body) === JSON.stringify({ message: "What is the price of BMW XM?", history: [] }), JSON.stringify(calls[0].body));
    assert((await page.locator(sel.user).last().textContent()) === "What is the price of BMW XM?");
    assert((await page.locator(sel.assistant).last().locator(".bmw-chat__text").textContent()) === OK_REPLY.reply);
    const link = page.locator(sel.source).first();
    assert((await link.textContent()) === "BMW XM");
    assert((await link.getAttribute("href")) === "items.html");
    assert((await link.getAttribute("target")) === null, "internal link opens in same tab");
    assert(!(await page.isDisabled(sel.send)), "send re-enabled");
    await page.context().close();
  });

  await test("Send button works; Shift+Enter adds newline instead of sending", async () => {
    const page = await newPage();
    const calls = mockBackend(page);
    await page.goto(BASE + "home.html");
    await page.click(sel.launcher);
    await page.fill(sel.input, "line one");
    await page.press(sel.input, "Shift+Enter");
    assert(calls.length === 0, "shift+enter did not send");
    await page.type(sel.input, "line two");
    await page.click(sel.send);
    await page.waitForSelector(sel.assistant + " .bmw-chat__text >> text=listed at");
    assert(calls.length === 1);
    assert(calls[0].body.message === "line one\nline two", JSON.stringify(calls[0].body.message));
    await page.context().close();
  });

  await test("suggestion click sends that question", async () => {
    const page = await newPage();
    const calls = mockBackend(page);
    await page.goto(BASE + "home.html");
    await page.click(sel.launcher);
    await page.click(`${sel.suggestion} >> text=How can I contact you?`);
    await page.waitForSelector(sel.source);
    assert(calls[0].body.message === "How can I contact you?");
    await page.context().close();
  });

  await test("empty / whitespace messages are not submitted", async () => {
    const page = await newPage();
    const calls = mockBackend(page);
    await page.goto(BASE + "home.html");
    await page.click(sel.launcher);
    await page.press(sel.input, "Enter");
    await page.fill(sel.input, "    ");
    await page.press(sel.input, "Enter");
    await page.click(sel.send);
    await page.waitForTimeout(200);
    assert(calls.length === 0, `calls: ${calls.length}`);
    assert((await page.locator(sel.user).count()) === 0);
    await page.context().close();
  });

  await test("duplicate submissions prevented while pending", async () => {
    const page = await newPage();
    const calls = mockBackend(page, { delay: 800 });
    await page.goto(BASE + "home.html");
    await page.click(sel.launcher);
    await page.fill(sel.input, "first");
    await page.press(sel.input, "Enter");
    await page.fill(sel.input, "second");
    await page.press(sel.input, "Enter");
    await page.click(sel.send, { force: true });
    await page.locator(".bmw-chat__suggestion").count(); // no-op
    await page.waitForSelector(sel.loading, { state: "detached" });
    await page.waitForTimeout(300);
    assert(calls.length === 1, `calls: ${calls.length}`);
    assert((await page.locator(sel.user).count()) === 1);
    assert((await page.inputValue(sel.input)) === "second", "unsent text kept in input");
    await page.context().close();
  });

  await test("history sent on follow-up; conversation persists across page navigation via source link", async () => {
    const page = await newPage();
    const calls = mockBackend(page);
    await page.goto(BASE + "home.html");
    await page.click(sel.launcher);
    await page.fill(sel.input, "How much does the BMW XM cost?");
    await page.press(sel.input, "Enter");
    await page.waitForSelector(sel.source);
    await Promise.all([page.waitForURL(/items\.html$/), page.click(sel.source)]);
    await page.waitForSelector(sel.panel, { state: "visible" });
    assert((await page.locator(sel.user).count()) === 1, "message persisted after navigation");
    await page.fill(sel.input, "And the Label Red?");
    await page.press(sel.input, "Enter");
    await page.waitForFunction(() => document.querySelectorAll(".bmw-chat__msg--user").length === 2);
    await page.waitForSelector(sel.loading, { state: "detached" });
    assert(calls.length === 2);
    const h = calls[1].body.history;
    assert(JSON.stringify(h) === JSON.stringify([{ role: "user", content: "How much does the BMW XM cost?" }, { role: "assistant", content: OK_REPLY.reply }]), JSON.stringify(h));
    await page.context().close();
  });

  await test("history capped at 10 messages, error messages excluded", async () => {
    const page = await newPage();
    let n = 0;
    const calls = mockBackend(page, {
      respond: (route) => (++n === 1 ? route.fulfill({ status: 500, body: "boom" }) : route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify({ reply: "ok " + n }) })),
    });
    await page.goto(BASE + "home.html");
    await page.click(sel.launcher);
    for (let i = 1; i <= 8; i++) {
      await page.fill(sel.input, "q" + i);
      await page.press(sel.input, "Enter");
      await page.waitForFunction((k) => document.querySelectorAll(".bmw-chat__msg--assistant:not(.bmw-chat__loading)").length === k, i);
    }
    const last = calls[calls.length - 1].body.history;
    assert(last.length === 10, `length ${last.length}`);
    assert(last.every((m) => !m.content.startsWith("Sorry")), "no error text in history");
    assert(last.every((m) => m.role === "user" || m.role === "assistant"));
    await page.context().close();
  });

  await test("Backend unavailable (no backend running → 404) shows error, no mock in frontend", async () => {
    const page = await newPage();
    await page.goto(BASE + "home.html");
    await page.click(sel.launcher);
    await page.fill(sel.input, "hello");
    await page.press(sel.input, "Enter");
    await page.waitForSelector(sel.error);
    assert((await page.textContent(sel.error)).includes("not available right now"));
    assert(!(await page.isDisabled(sel.send)), "can retry");
    await page.context().close();
  });

  await test("connection failure / 500 / invalid JSON / missing reply / timeout handled", async () => {
    const cases = [
      ["network", (r) => r.abort("connectionrefused"), "not available right now"],
      ["500", (r) => r.fulfill({ status: 500, body: '{"error":"ollama crashed at 127.0.0.1:11434"}' }), "not available right now"],
      ["invalid json", (r) => r.fulfill({ status: 200, contentType: "application/json", body: "<html>" }), "could not understand"],
      ["missing reply", (r) => r.fulfill({ status: 200, contentType: "application/json", body: '{"answer":"x"}' }), "could not understand"],
      ["empty reply", (r) => r.fulfill({ status: 200, contentType: "application/json", body: '{"reply":"   "}' }), "could not understand"],
    ];
    for (const [name, respond, expected] of cases) {
      const page = await newPage();
      mockBackend(page, { respond });
      await page.goto(BASE + "home.html");
      await page.click(sel.launcher);
      await page.fill(sel.input, "hi");
      await page.press(sel.input, "Enter");
      await page.waitForSelector(sel.error);
      const t = await page.textContent(sel.error);
      assert(t.includes(expected), `${name}: ${t}`);
      assert(!/ollama|11434|crashed/i.test(t), `${name}: leaked backend details`);
      await page.context().close();
    }
    // timeout (shortened through the config override)
    const page = await newPage();
    await page.addInitScript(() => (window.BMW_CHATBOT_CONFIG = { requestTimeoutMs: 300 }));
    mockBackend(page, { delay: 2000 });
    await page.goto(BASE + "home.html");
    await page.click(sel.launcher);
    await page.fill(sel.input, "slow");
    await page.press(sel.input, "Enter");
    await page.waitForSelector(sel.error);
    assert((await page.textContent(sel.error)).includes("took too long"));
    await page.context().close();
  });

  await test("reply text is not interpreted as HTML; unsafe source URLs dropped; external sources open in new tab", async () => {
    const page = await newPage();
    mockBackend(page, {
      respond: (r) =>
        r.fulfill({
          status: 200,
          contentType: "application/json",
          body: JSON.stringify({
            reply: "<img src=x onerror=window.__xss=1><b>bold</b>",
            sources: [
              { title: "Bad", url: "javascript:alert(1)" },
              { title: "Shop", url: "shop.html" },
              { title: "Ext", url: "https://www.bmw.com/en/bmw-explained.html" },
              { title: 5, url: "x" },
              "junk",
            ],
          }),
        }),
    });
    await page.goto(BASE + "home.html");
    await page.click(sel.launcher);
    await page.fill(sel.input, "x");
    await page.press(sel.input, "Enter");
    await page.waitForSelector(sel.source);
    assert((await page.evaluate(() => window.__xss)) === undefined, "no script execution");
    assert((await page.locator(".bmw-chat__text img").count()) === 0, "no injected element");
    const titles = await page.locator(sel.source).allTextContents();
    assert(JSON.stringify(titles) === '["Shop","Ext"]', titles.join(","));
    assert((await page.locator(`${sel.source} >> text=Ext`).getAttribute("target")) === "_blank");
    assert((await page.locator(`${sel.source} >> text=Ext`).getAttribute("rel")) === "noopener noreferrer");
    await page.context().close();
  });

  await test("Clear conversation empties messages and restores suggestions", async () => {
    const page = await newPage();
    mockBackend(page);
    await page.goto(BASE + "home.html");
    await page.click(sel.launcher);
    await page.fill(sel.input, "x");
    await page.press(sel.input, "Enter");
    await page.waitForSelector(sel.source);
    await page.click(sel.clear);
    assert((await page.locator(sel.user).count()) === 0);
    assert((await page.locator(sel.suggestion).count()) === 5);
    await page.reload();
    await page.waitForSelector(sel.launcher);
    assert((await page.locator(sel.user).count()) === 0, "cleared state persisted");
    await page.context().close();
  });

  await test("API URL configurable via window.BMW_CHATBOT_CONFIG", async () => {
    const page = await newPage();
    await page.addInitScript(() => (window.BMW_CHATBOT_CONFIG = { apiUrl: "http://localhost:3999/api/chat" }));
    const calls = mockBackend(page);
    await page.goto(BASE + "home.html");
    await page.click(sel.launcher);
    await page.fill(sel.input, "x");
    await page.press(sel.input, "Enter");
    await page.waitForSelector(sel.source);
    assert(calls[0].url === "http://localhost:3999/api/chat", calls[0].url);
    await page.context().close();
  });

  await test("auto-scrolls to the latest message", async () => {
    const page = await newPage({ viewport: { width: 1366, height: 600 } });
    mockBackend(page, { respond: (r) => r.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify({ reply: "long\n".repeat(30) }) }) });
    await page.goto(BASE + "home.html");
    await page.click(sel.launcher);
    for (let i = 0; i < 3; i++) {
      await page.fill(sel.input, "q" + i);
      await page.press(sel.input, "Enter");
      await page.waitForFunction((k) => document.querySelectorAll(".bmw-chat__msg--assistant:not(.bmw-chat__loading)").length === k, i + 1);
    }
    const atBottom = await page.$eval(".bmw-chat__messages", (m) => m.scrollHeight > m.clientHeight && Math.abs(m.scrollHeight - m.clientHeight - m.scrollTop) < 2);
    assert(atBottom, "not scrolled to bottom");
    await page.context().close();
  });

  // ════ Layout ═══════════════════════════════════════════════════
  await test("desktop layout: panel inside viewport, launcher bottom-right", async () => {
    for (const p of PAGES) {
      const page = await newPage();
      mockBackend(page);
      await page.goto(BASE + p);
      await page.click(sel.launcher);
      await waitOpen(page);
      const vp = page.viewportSize();
      const box = await page.locator(sel.panel).boundingBox();
      assert(box.x >= 0 && box.y >= 0 && box.x + box.width <= vp.width && box.y + box.height <= vp.height, `${p}: ${JSON.stringify(box)}`);
      const lb = await page.locator(sel.launcher).boundingBox();
      assert(lb.x > vp.width - 100 && lb.y > vp.height - 100, `${p}: launcher ${JSON.stringify(lb)}`);
      if (SHOT_DIR && p === "items.html") {
        await page.fill(sel.input, "How much does the BMW XM cost?");
        await page.press(sel.input, "Enter");
        await page.waitForSelector(sel.source);
        await page.screenshot({ path: path.join(SHOT_DIR, "desktop-items-chat.png") });
      }
      await page.context().close();
    }
  });

  await test("mobile layout: launcher does not cover hamburger; panel fills screen; close reachable; hamburger still works", async () => {
    for (const p of PAGES) {
      const page = await newPage({ ...devices["iPhone 12"] });
      mockBackend(page);
      await page.goto(BASE + p);
      await page.waitForSelector(sel.launcher, { state: "visible" });
      const hb = await page.locator(".nav__hamburger").boundingBox();
      const lb = await page.locator(sel.launcher).boundingBox();
      const overlap = !(lb.x > hb.x + hb.width || lb.x + lb.width < hb.x || lb.y > hb.y + hb.height || lb.y + lb.height < hb.y);
      assert(!overlap, `${p}: launcher overlaps hamburger`);
      // hamburger menu still opens with the widget on the page
      await page.click(".nav__hamburger");
      assert(await page.locator(".nav__list").evaluate((n) => n.classList.contains("nav--open")), `${p}: menu did not open`);
      await page.click(".nav__hamburger");
      await page.click(sel.launcher);
      await waitOpen(page);
      const vp = page.viewportSize();
      const box = await page.locator(sel.panel).boundingBox();
      assert(Math.round(box.width) === vp.width && Math.round(box.height) === vp.height, `${p}: panel ${JSON.stringify(box)}`);
      assert(await page.isVisible(sel.close), "close visible");
      assert(await page.isVisible(sel.input), "input visible");
      if (SHOT_DIR && p === "shop.html") {
        await page.screenshot({ path: path.join(SHOT_DIR, "mobile-shop-chat-open.png") });
      }
      await page.click(sel.close);
      await waitClosed(page);
      assert(await page.isVisible(sel.launcher), "launcher back");
      if (SHOT_DIR && p === "shop.html") await page.screenshot({ path: path.join(SHOT_DIR, "mobile-shop-closed.png") });
      await page.context().close();
    }
  });

  await test("tablet layout (768px): panel within viewport", async () => {
    const page = await newPage({ viewport: { width: 768, height: 1024 } });
    await page.goto(BASE + "contact.html");
    await page.click(sel.launcher);
    await waitOpen(page);
    const box = await page.locator(sel.panel).boundingBox();
    assert(box.x >= 0 && box.x + box.width <= 768 && box.y >= 0, JSON.stringify(box));
    await page.context().close();
  });

  // ════ Regression: existing site behaviour ═════════════════════
  await test("regression: shop dropdowns update name and price", async () => {
    const page = await newPage();
    await page.goto(BASE + "shop.html");
    await page.selectOption("#selectCar", "car2");
    assert((await page.textContent("#description")) === "BMW XM LABEL RED");
    assert((await page.textContent("#price")) === "Price: $185,995");
    await page.selectOption("#selectCar4", "car9");
    assert((await page.textContent("#priceFo")) === "Price: $214,000");
    await page.context().close();
  });

  await test("regression: basket add / total / empty cart still work with chatbot present", async () => {
    const page = await newPage();
    await page.goto(BASE + "shop.html");
    await page.click(".card-1 .button-shop");
    await page.selectOption("#selectCar5", "car11");
    await page.click(".card-5 .button-shop");
    assert((await page.textContent("#basket")).includes("Items: x2"), await page.textContent("#basket"));
    assert((await page.textContent("#totalCost")) === "Total: $254,295", await page.textContent("#totalCost"));
    // chatbot interaction in between must not affect basket
    await page.click(sel.launcher);
    await page.click(sel.close);
    await page.click(".btn-2-shop");
    assert((await page.textContent("#totalCost")) === "Total: $0");
    assert((await page.textContent("#basket")).includes("Items: x0"));
    await page.context().close();
  });

  await test("regression: checkout confirm dialog shows total with 10% tax", async () => {
    const page = await newPage();
    await page.goto(BASE + "shop.html");
    await page.click(".card-3 .button-shop"); // $70,000
    let msg = "";
    page.on("dialog", (d) => {
      if (!msg) msg = d.message();
      d.dismiss();
    });
    await page.evaluate(() => window.checkout());
    assert(msg === "Total cost is $77,000. Do you accept?", msg);
    await page.context().close();
  });

  await test("regression: navigation links reach every page", async () => {
    const page = await newPage();
    await page.goto(BASE + "home.html");
    for (const [label, re] of [["Models", /items\.html$/], ["Shop", /shop\.html$/], ["Contact Us", /contact\.html$/], ["Home", /home\.html$/]]) {
      await Promise.all([page.waitForURL(re), page.click(`.nav__list >> text=${label}`)]);
      await page.waitForSelector(sel.launcher);
    }
    assert(page.errors.length === 0, page.errors.join(";"));
    await page.context().close();
  });

  await test("regression: contact form still validates required fields; chatbot Enter does not submit it", async () => {
    const page = await newPage();
    mockBackend(page);
    await page.goto(BASE + "contact.html");
    const valid = await page.$eval("form.form", (f) => f.checkValidity());
    assert(valid === false, "empty contact form should be invalid");
    await page.click(sel.launcher);
    await page.fill(sel.input, "How can I contact you?");
    await page.press(sel.input, "Enter");
    await page.waitForSelector(sel.source);
    assert(page.url().endsWith("contact.html"), "page did not navigate/submit");
    await page.context().close();
  });

  await test("regression: page CSS still applied (chatbot CSS does not override site styles)", async () => {
    const page = await newPage();
    await page.goto(BASE + "shop.html");
    const bg = await page.$eval("#header-shop", (h) => getComputedStyle(h).backgroundColor);
    assert(bg === "rgb(40, 40, 40)", bg);
    const font = await page.$eval("body", (b) => getComputedStyle(b).fontFamily);
    assert(font.includes("Lucida Sans"), font);
    await page.context().close();
  });

  await browser.close();
  strictServer.close();
  server.close();
  const failed = results.filter((r) => !r[0]).length;
  console.log(`\n${results.length - failed} passed, ${failed} failed`);
  process.exit(failed ? 1 : 0);
})().catch((e) => {
  console.error(e);
  process.exit(1);
});
