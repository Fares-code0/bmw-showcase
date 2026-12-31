/* ================================================================
   chatbot.js — BMW Showcase chatbot widget (frontend only)

   The widget sends the visitor's message to the Backend and shows
   the reply. It contains no AI logic and no knowledge retrieval.

   API contract (see docs/chatbot-frontend-handoff.md):
     POST {apiUrl}
     request:  { "message": "...", "history": [{ "role": "user"|"assistant", "content": "..." }] }
     response: { "reply": "...", "sources": [{ "title": "...", "url": "..." }] }
   ================================================================ */

(function () {
  "use strict";

  // ─── CONFIGURATION — the only place the Backend URL is set ────
  // A page may override it by defining window.BMW_CHATBOT_CONFIG
  // before this script loads, e.g. { apiUrl: "http://localhost:3000/api/chat" }.
  const CONFIG = Object.assign(
    {
      apiUrl: "/api/chat",
      requestTimeoutMs: 60000, // local models can be slow
      maxHistoryMessages: 10, // previous messages sent with each request
      maxMessageLength: 1000,
    },
    window.BMW_CHATBOT_CONFIG || {}
  );

  const STORAGE_KEY = "bmwChatbot.v1";

  const SUGGESTED_QUESTIONS = [
    "What BMW models are available?",
    "How much does the BMW XM cost?",
    "Compare BMW XM and BMW M8.",
    "What is the electric range of the BMW iX3?",
    "How can I contact you?",
  ];

  const TEXT = {
    title: "BMW Assistant",
    subtitle: "Answers based on this website",
    welcome: "Hello! Ask me about the BMW models, prices and pages on this website.",
    placeholder: "Type your question…",
    thinking: "Thinking",
    errorUnavailable: "Sorry, the assistant is not available right now. Please try again later.",
    errorInvalid: "Sorry, I could not understand the response. Please try again.",
    errorTimeout: "Sorry, the assistant took too long to respond. Please try again.",
    disclaimer: "AI answers may be inaccurate. Prices are as listed on this website, not official BMW prices.",
    sources: "Sources",
  };

  // ─── STATE ────────────────────────────────────────────────────
  // messages: [{ role: "user"|"assistant", content, sources?, isError? }]
  let state = loadState();
  let pending = false;
  // Open/close animation sequencing (see setOpen)
  const CLOSE_FALLBACK_MS = 400; // > CSS closing duration (220ms)
  let hideTimer = null;

  // ─── DOM ──────────────────────────────────────────────────────
  const root = el("div", "bmw-chat");
  root.innerHTML = `
    <button type="button" class="bmw-chat__launcher" aria-label="Open chat assistant" aria-expanded="false" aria-controls="bmw-chat-panel">
      <svg class="bmw-chat__icon-open" viewBox="0 0 24 24" aria-hidden="true"><path d="M4 4h16v12H7l-3 3V4z" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linejoin="round"/></svg>
      <svg class="bmw-chat__icon-close" viewBox="0 0 24 24" aria-hidden="true"><path d="M6 6l12 12M18 6L6 18" stroke="currentColor" stroke-width="2" stroke-linecap="round"/></svg>
    </button>
    <section class="bmw-chat__panel" id="bmw-chat-panel" role="dialog" aria-label="BMW chat assistant" hidden>
      <header class="bmw-chat__header">
        <div>
          <p class="bmw-chat__title"></p>
          <p class="bmw-chat__subtitle"></p>
        </div>
        <div class="bmw-chat__header-actions">
          <button type="button" class="bmw-chat__clear" aria-label="Clear conversation">Clear</button>
          <button type="button" class="bmw-chat__close" aria-label="Close chat">
            <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M6 6l12 12M18 6L6 18" stroke="currentColor" stroke-width="2" stroke-linecap="round"/></svg>
          </button>
        </div>
      </header>
      <div class="bmw-chat__messages" role="log" aria-live="polite"></div>
      <form class="bmw-chat__form">
        <textarea class="bmw-chat__input" name="bmw-chat-message" id="bmw-chat-message" rows="1" aria-label="Your message"></textarea>
        <button type="submit" class="bmw-chat__send" aria-label="Send message">
          <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 12l16-8-6 16-2.5-6.5L4 12z" fill="currentColor"/></svg>
        </button>
      </form>
      <p class="bmw-chat__disclaimer"></p>
    </section>`;

  const launcher = root.querySelector(".bmw-chat__launcher");
  const panel = root.querySelector(".bmw-chat__panel");
  const messagesEl = root.querySelector(".bmw-chat__messages");
  const form = root.querySelector(".bmw-chat__form");
  const input = root.querySelector(".bmw-chat__input");
  const sendBtn = root.querySelector(".bmw-chat__send");
  const clearBtn = root.querySelector(".bmw-chat__clear");
  const closeBtn = root.querySelector(".bmw-chat__close");

  root.querySelector(".bmw-chat__title").textContent = TEXT.title;
  root.querySelector(".bmw-chat__subtitle").textContent = TEXT.subtitle;
  root.querySelector(".bmw-chat__disclaimer").textContent = TEXT.disclaimer;
  input.placeholder = TEXT.placeholder;
  input.maxLength = CONFIG.maxMessageLength;

  // ─── EVENTS ───────────────────────────────────────────────────
  launcher.addEventListener("click", () => setOpen(!state.open));
  closeBtn.addEventListener("click", () => setOpen(false));
  clearBtn.addEventListener("click", clearConversation);

  form.addEventListener("submit", (e) => {
    e.preventDefault();
    sendMessage(input.value);
  });

  // Enter sends, Shift+Enter adds a new line
  input.addEventListener("keydown", (e) => {
    if (e.key === "Enter" && !e.shiftKey && !e.isComposing) {
      e.preventDefault();
      sendMessage(input.value);
    }
  });

  input.addEventListener("input", autoResize);

  root.addEventListener("keydown", (e) => {
    if (e.key === "Escape" && state.open) {
      setOpen(false);
      launcher.focus();
    }
  });

  // ─── INIT ─────────────────────────────────────────────────────
  if (document.body) mount();
  else document.addEventListener("DOMContentLoaded", mount);

  function mount() {
    document.body.appendChild(root);
    render();
    // A panel left open on the previous page reappears without animating
    root.classList.add("bmw-chat--instant");
    setOpen(state.open, false);
    requestAnimationFrame(() => requestAnimationFrame(() => root.classList.remove("bmw-chat--instant")));
  }

  // ─── OPEN / CLOSE ─────────────────────────────────────────────
  // Animation is pure CSS (opacity + transform transitions on
  // .bmw-chat__panel--visible). JS only sequences the states:
  //   open:  remove [hidden] → flush styles → add --visible (animates in)
  //   close: remove --visible → after transition set [hidden]
  // Rapid clicks: each call cancels the previous pending close step.

  function setOpen(open, focus = true) {
    state.open = open;
    root.classList.toggle("bmw-chat--open", open);
    launcher.setAttribute("aria-expanded", String(open));
    launcher.setAttribute("aria-label", open ? "Close chat assistant" : "Open chat assistant");
    saveState();

    stopCloseWatch(); // cancels a pending close step (rapid clicks)

    if (open) {
      panel.inert = false;
      const wasHidden = panel.hidden;
      panel.hidden = false;
      scrollToBottom();
      if (focus) input.focus({ preventScroll: true });
      // Commit the start state (transparent, slightly lower, 96%) before
      // adding --visible, otherwise the browser skips the transition.
      // When reopened mid-close the panel simply reverses from where it is.
      if (wasHidden) void panel.offsetWidth;
      panel.classList.add("bmw-chat__panel--visible");
    } else if (!panel.hidden) {
      panel.inert = true; // no focus or clicks while fading out
      panel.classList.remove("bmw-chat__panel--visible");
      panel.addEventListener("transitionend", onCloseEnd);
      hideTimer = setTimeout(finishClose, CLOSE_FALLBACK_MS); // in case transitionend never fires
    }
  }

  function onCloseEnd(e) {
    if (e.target === panel && e.propertyName === "opacity") finishClose();
  }

  function finishClose() {
    stopCloseWatch();
    if (!state.open) panel.hidden = true; // reopened meanwhile → stay visible
  }

  function stopCloseWatch() {
    clearTimeout(hideTimer);
    panel.removeEventListener("transitionend", onCloseEnd);
  }

  function clearConversation() {
    if (pending) return;
    state.messages = [];
    saveState();
    render();
    input.focus();
  }

  // ─── SENDING ──────────────────────────────────────────────────
  async function sendMessage(rawText) {
    const text = String(rawText || "").trim();
    if (!text || pending) return; // no empty messages, no duplicates

    // History = previous successful turns only (errors are not sent)
    const history = state.messages
      .filter((m) => !m.isError)
      .slice(-CONFIG.maxHistoryMessages)
      .map((m) => ({ role: m.role, content: m.content }));

    state.messages.push({ role: "user", content: text });
    input.value = "";
    autoResize();
    setPending(true);
    saveState();
    render();

    let assistantMessage;
    try {
      const data = await postJson(CONFIG.apiUrl, { message: text, history });
      assistantMessage = parseReply(data);
    } catch (err) {
      assistantMessage = { role: "assistant", content: errorText(err), isError: true };
    }

    state.messages.push(assistantMessage);
    setPending(false);
    saveState();
    render();
    input.focus();
  }

  async function postJson(url, body) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), CONFIG.requestTimeoutMs);
    try {
      const res = await fetch(url, {
        method: "POST",
        headers: { "Content-Type": "application/json", Accept: "application/json" },
        body: JSON.stringify(body),
        signal: controller.signal,
      });
      if (!res.ok) throw new ChatError("unavailable");
      try {
        return await res.json();
      } catch (_) {
        throw new ChatError("invalid");
      }
    } catch (err) {
      if (err instanceof ChatError) throw err;
      if (err && err.name === "AbortError") throw new ChatError("timeout");
      throw new ChatError("unavailable"); // network / CORS / server down
    } finally {
      clearTimeout(timer);
    }
  }

  // Validate the Backend response; never trust its shape.
  function parseReply(data) {
    if (!data || typeof data.reply !== "string" || !data.reply.trim()) {
      throw new ChatError("invalid");
    }
    const sources = Array.isArray(data.sources)
      ? data.sources
          .filter((s) => s && typeof s.title === "string" && typeof s.url === "string")
          .map((s) => ({ title: s.title.trim(), url: s.url.trim() }))
          .filter((s) => s.title && isSafeUrl(s.url))
      : [];
    return { role: "assistant", content: data.reply.trim(), sources };
  }

  function errorText(err) {
    if (err && err.kind === "invalid") return TEXT.errorInvalid;
    if (err && err.kind === "timeout") return TEXT.errorTimeout;
    return TEXT.errorUnavailable;
  }

  function ChatError(kind) {
    this.kind = kind;
  }

  // Only relative site links or http(s) links — blocks javascript: etc.
  function isSafeUrl(url) {
    try {
      const u = new URL(url, window.location.href);
      return u.protocol === "http:" || u.protocol === "https:";
    } catch (_) {
      return false;
    }
  }

  function isExternal(url) {
    try {
      return new URL(url, window.location.href).origin !== window.location.origin;
    } catch (_) {
      return true;
    }
  }

  function setPending(value) {
    pending = value;
    sendBtn.disabled = value;
    clearBtn.disabled = value;
    input.setAttribute("aria-busy", String(value));
  }

  // ─── RENDERING ────────────────────────────────────────────────
  // All text is inserted with textContent, never innerHTML.
  function render() {
    messagesEl.textContent = "";

    if (state.messages.length === 0) {
      messagesEl.appendChild(bubble("assistant", TEXT.welcome));
      const list = el("div", "bmw-chat__suggestions");
      SUGGESTED_QUESTIONS.forEach((q) => {
        const b = el("button", "bmw-chat__suggestion");
        b.type = "button";
        b.textContent = q;
        b.addEventListener("click", () => sendMessage(q));
        list.appendChild(b);
      });
      messagesEl.appendChild(list);
    }

    state.messages.forEach((m) => {
      const b = bubble(m.role, m.content, m.isError);
      if (m.sources && m.sources.length) b.appendChild(sourceList(m.sources));
      messagesEl.appendChild(b);
    });

    if (pending) {
      const loading = el("div", "bmw-chat__msg bmw-chat__msg--assistant bmw-chat__loading");
      loading.setAttribute("aria-label", TEXT.thinking);
      loading.innerHTML = "<span></span><span></span><span></span>";
      messagesEl.appendChild(loading);
    }

    scrollToBottom();
  }

  function bubble(role, text, isError) {
    const b = el("div", `bmw-chat__msg bmw-chat__msg--${role}`);
    if (isError) b.classList.add("bmw-chat__msg--error");
    const p = el("p", "bmw-chat__text");
    p.textContent = text;
    b.appendChild(p);
    return b;
  }

  function sourceList(sources) {
    const wrap = el("div", "bmw-chat__sources");
    const label = el("span", "bmw-chat__sources-label");
    label.textContent = TEXT.sources + ":";
    wrap.appendChild(label);
    sources.filter((s) => isSafeUrl(s.url)).forEach((s) => {
      const a = el("a", "bmw-chat__source");
      a.href = s.url;
      a.textContent = s.title;
      if (isExternal(s.url)) {
        a.target = "_blank";
        a.rel = "noopener noreferrer";
      }
      wrap.appendChild(a);
    });
    return wrap;
  }

  function scrollToBottom() {
    messagesEl.scrollTop = messagesEl.scrollHeight;
  }

  function autoResize() {
    input.style.height = "auto";
    input.style.height = Math.min(input.scrollHeight, 120) + "px";
  }

  function el(tag, className) {
    const node = document.createElement(tag);
    if (className) node.className = className;
    return node;
  }

  // ─── PERSISTENCE (this browser tab only) ──────────────────────
  // Keeps the conversation while the visitor moves between pages.
  function loadState() {
    try {
      const saved = JSON.parse(sessionStorage.getItem(STORAGE_KEY));
      if (saved && Array.isArray(saved.messages)) {
        return { open: !!saved.open, messages: saved.messages.slice(-50) };
      }
    } catch (_) {
      /* storage unavailable or corrupt — start fresh */
    }
    return { open: false, messages: [] };
  }

  function saveState() {
    try {
      sessionStorage.setItem(STORAGE_KEY, JSON.stringify(state));
    } catch (_) {
      /* storage unavailable — conversation simply won't persist */
    }
  }
})();
