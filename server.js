const express = require("express");
const path = require("path");
const fs = require("fs");

const app = express();
const PORT = process.env.PORT || 3000;
const OLLAMA_URL = process.env.OLLAMA_URL || "http://127.0.0.1:11434";
const OLLAMA_MODEL = process.env.OLLAMA_MODEL || "llama3.2:3b";
const MAX_MESSAGE_LENGTH = 1000;
const MAX_HISTORY = 10;
const REQUEST_TIMEOUT_MS = 60000;

app.use(express.json({ limit: "32kb" }));

// Serve the static site from the repo root (same origin as /api/chat)
app.use(express.static(__dirname));

// --- Load knowledge base ---
const dataDir = path.join(__dirname, "data");
let carsData;
let siteInfo;

function loadKnowledge() {
  carsData = JSON.parse(fs.readFileSync(path.join(dataDir, "cars.json"), "utf8"));
  siteInfo = JSON.parse(fs.readFileSync(path.join(dataDir, "site-info.json"), "utf8"));
  console.log(
    `[kb] Loaded ${carsData.vehicles.length} vehicles, ${carsData.model_families.length} families, ${siteInfo.pages.length} pages`
  );
}

try {
  loadKnowledge();
} catch (err) {
  console.error("[kb] Failed to load knowledge base:", err.message);
  process.exit(1);
}

// --- Helpers ---
function normalize(text) {
  return String(text || "")
    .toLowerCase()
    .replace(/[^a-z0-9\s\.\-]/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

function tokenize(text) {
  return normalize(text)
    .split(" ")
    .filter((t) => t.length > 1);
}

function includesAny(haystack, needles) {
  return needles.some((n) => haystack.includes(n));
}

// --- Build searchable chunks from knowledge base ---
function buildChunks() {
  const chunks = [];

  // Website overview
  chunks.push({
    id: "site-overview",
    title: "Website overview",
    url: "home.html",
    text:
      `Website: ${siteInfo.website.name}. ${siteInfo.website.summary} ` +
      `Disclaimer: ${siteInfo.website.disclaimer}`,
    keywords: ["website", "about", "bmw", "showcase", "fan", "project", "home", "overview"],
  });

  // Pages
  for (const page of siteInfo.pages) {
    chunks.push({
      id: `page-${page.id}`,
      title: `${page.title} page`,
      url: page.url,
      text:
        `${page.title} page (${page.url}): ${page.summary} ` +
        (page.content || []).join(" "),
      keywords: [page.id, page.title.toLowerCase(), page.nav_label.toLowerCase(), "page"],
    });
  }

  // Navigation
  chunks.push({
    id: "navigation",
    title: "Navigation",
    url: "home.html",
    text:
      `Main menu links: ${siteInfo.navigation.main_menu.map((m) => `${m.label} (${m.url})`).join(", ")}. ` +
      siteInfo.navigation.mobile_menu,
    keywords: ["menu", "navigation", "nav", "links", "pages", "hamburger", "mobile"],
  });

  // Contact
  const c = siteInfo.contact;
  chunks.push({
    id: "contact",
    title: "Contact",
    url: c.source_url || "contact.html",
    text:
      `Contact: ${c.how_to_contact} ${c.page_text} ` +
      `Form fields: ${c.form_fields.join(", ")}. ` +
      `Phone: ${c.phone || "not listed"}. Email: ${c.email || "not listed"}. ` +
      `Address: ${c.address || "not listed"}. Opening hours: ${c.opening_hours || "not listed"}. ` +
      `Dealer locator: ${c.dealer_locator.label} (${c.dealer_locator.url}). ` +
      (c.notes || []).join(" "),
    keywords: ["contact", "email", "phone", "address", "hours", "form", "message", "support", "dealer", "reach", "call"],
  });

  // Shop / buying
  const shop = siteInfo.shop;
  chunks.push({
    id: "shop",
    title: "Shop / How to buy",
    url: shop.source_url || "shop.html",
    text:
      `Shop: ${shop.headline} How to buy: ${shop.how_to_buy.join(" ")} ` +
      `Payment methods: ${shop.payment_methods.join(", ")}. ` +
      `Checkout fields: ${shop.checkout_fields.join(", ")}. ` +
      `Tax: ${shop.tax} Currency: ${shop.currency}. ` +
      `Price disclaimer: ${shop.price_disclaimer} ` +
      (shop.notes || []).join(" "),
    keywords: ["shop", "buy", "purchase", "basket", "cart", "checkout", "payment", "visa", "mastercard", "tax", "order", "price"],
  });

  // Services / external links
  chunks.push({
    id: "services",
    title: "Services and links",
    url: "home.html",
    text:
      `Available on this website: ${siteInfo.services.available_on_this_website.join("; ")}. ` +
      `External links: ${siteInfo.services.external_links.map((l) => `${l.label} (${l.url})`).join(", ")}. ` +
      siteInfo.services.note,
    keywords: ["services", "explained", "dealer", "charging", "links", "external", "video"],
  });

  // Footer
  for (const section of siteInfo.footer.sections || []) {
    chunks.push({
      id: `footer-${section.heading.toLowerCase().replace(/[^a-z0-9]+/g, "-")}`,
      title: `Footer: ${section.heading}`,
      url: "home.html",
      text:
        `Footer section "${section.heading}": ` +
        section.links.map((l) => `${l.label} (${l.url})${l.external ? " [external]" : ""}`).join(", "),
      keywords: ["footer", section.heading.toLowerCase(), ...section.links.flatMap((l) => tokenize(l.label))],
    });
  }

  // Price disclaimer
  chunks.push({
    id: "price-disclaimer",
    title: "Price disclaimer",
    url: "shop.html",
    text: carsData.price_disclaimer,
    keywords: ["price", "official", "usd", "disclaimer", "cost"],
  });

  // Model families
  for (const fam of carsData.model_families) {
    const specs = Object.entries(fam.family_specifications || {})
      .map(([k, v]) => `${k}: ${v}`)
      .join(", ");
    chunks.push({
      id: `family-${fam.id}`,
      title: fam.name,
      url: fam.source_url || "items.html",
      text:
        `Model family: ${fam.name}. Headline: ${fam.headline}. ` +
        `Engine/fuel type: ${fam.engine_and_fuel_type || "not stated for the whole family"}. ` +
        `Family specifications: ${specs || "none listed"}. ` +
        `Note: ${fam.family_specifications_note || ""} ` +
        `Shop card: ${fam.shop_card ? `${fam.shop_card.title} (${fam.shop_card.label})` : "none"}. ` +
        `Variants in this family: ${(fam.variant_ids || []).join(", ")}.`,
      keywords: [
        ...tokenize(fam.name),
        ...tokenize(fam.headline),
        ...(fam.engine_and_fuel_type ? tokenize(fam.engine_and_fuel_type) : []),
        "family", "model", "line",
      ],
    });
  }

  // Vehicles
  for (const v of carsData.vehicles) {
    const specs = Object.entries(v.specifications || {})
      .filter(([, val]) => val !== null && val !== undefined && val !== "")
      .map(([k, val]) => `${k.replace(/_/g, " ")}: ${val}`)
      .join("; ");
    const notes = (v.notes || []).length ? `Notes: ${v.notes.join(" ")}` : "";
    const features = (v.features || []).length ? `Features: ${v.features.join(" ")}` : "";
    const priceText =
      v.price !== null
        ? `Price listed on this website: ${v.price_display} USD (${v.price} USD).`
        : `Price: not listed on this website.`;
    const engineText = v.engine_and_fuel_type
      ? `Engine/fuel type: ${v.engine_and_fuel_type}.`
      : `Engine/fuel type: not stated on this website for this specific variant.`;

    chunks.push({
      id: `vehicle-${v.id}`,
      title: v.name,
      url: v.source_url || "shop.html",
      text:
        `Vehicle: ${v.name}. Model: ${v.model}. Variant: ${v.variant}. ` +
        `${priceText} ${engineText} ` +
        `Shop card label: ${v.shop_card_label || "none"}. ` +
        `Specifications: ${specs || "none listed for this variant"}. ` +
        `${features} ${notes} ` +
        `Source: ${v.source_page}.`,
      keywords: [
        ...tokenize(v.name),
        ...tokenize(v.model),
        ...tokenize(v.variant),
        ...tokenize(v.shop_option_label || ""),
        ...(v.engine_and_fuel_type ? tokenize(v.engine_and_fuel_type) : []),
        v.price !== null ? "price" : "",
        v.price !== null ? "cost" : "",
      ].filter(Boolean),
      price: v.price,
      family_id: v.family_id,
    });
  }

  // Data conflicts
  for (const conflict of carsData.data_conflicts || []) {
    chunks.push({
      id: `conflict-${normalize(conflict.topic).slice(0, 40).replace(/\s+/g, "-")}`,
      title: `Data note: ${conflict.topic}`,
      url: conflict.source_url || "items.html",
      text: `Data conflict/note - ${conflict.topic}: ${conflict.details} Handling: ${conflict.handling}`,
      keywords: [...tokenize(conflict.topic), "conflict", "note", "difference"],
    });
  }

  // General rules that help the model answer accurately
  chunks.push({
    id: "chatbot-rules",
    title: "Answering rules",
    url: "home.html",
    text:
      `Rules: ${siteInfo.chatbot_rules.join(" ")} ` +
      `Important: If a specification is not listed for a specific variant, say it is not listed on this website. ` +
      `Do not guess. Do not use external BMW knowledge.`,
    keywords: ["rules", "policy"],
  });

  return chunks;
}

const CHUNKS = buildChunks();
console.log(`[kb] Built ${CHUNKS.length} knowledge chunks`);

// --- Retrieval ---
function scoreChunk(chunk, query, queryTokens) {
  const hay = normalize(chunk.text + " " + chunk.title + " " + (chunk.keywords || []).join(" "));
  let score = 0;

  // Keyword/name overlap
  for (const token of queryTokens) {
    if (token.length < 2) continue;
    if ((chunk.keywords || []).some((k) => k === token)) score += 6;
    else if ((chunk.keywords || []).some((k) => k.includes(token) || token.includes(k))) score += 3;
    if (hay.includes(token)) score += 1;
  }

  // Direct name match boost
  const qNorm = normalize(query);
  const titleNorm = normalize(chunk.title);
  if (titleNorm.length > 2 && qNorm.includes(titleNorm)) score += 12;

  // Intent boosts
  const wantsPrice = includesAny(qNorm, ["price", "cost", "how much", "usd", "dollar", "$"]);
  const wantsContact = includesAny(qNorm, ["contact", "phone", "email", "address", "hours", "reach", "call", "form"]);
  const wantsBuy = includesAny(qNorm, ["buy", "purchase", "shop", "basket", "cart", "checkout", "payment", "order", "tax", "visa", "mastercard"]);
  const wantsCompare = includesAny(qNorm, ["compare", "difference", "vs", "versus", "better", "between"]);
  const wantsSpecs = includesAny(qNorm, ["spec", "horsepower", "hp", "kw", "torque", "acceleration", "0-100", "range", "battery", "engine", "fuel", "consumption", "emission", "co2", "speed", "power", "performance"]);
  const wantsModels = includesAny(qNorm, ["model", "models", "available", "list", "which cars", "what cars", "all cars", "show me"]);

  if (wantsPrice && (chunk.id.startsWith("vehicle-") || chunk.id === "price-disclaimer" || chunk.id === "shop")) score += 5;
  if (wantsContact && chunk.id === "contact") score += 18;
  if (wantsBuy && (chunk.id === "shop" || chunk.id.startsWith("vehicle-"))) score += 6;
  if (wantsSpecs && (chunk.id.startsWith("vehicle-") || chunk.id.startsWith("family-"))) score += 4;
  if (wantsModels && (chunk.id.startsWith("family-") || chunk.id === "site-overview" || chunk.id.startsWith("page-"))) score += 4;
  if (wantsCompare && chunk.id.startsWith("vehicle-")) score += 2;

  // "all models" / general question -> include overview chunks
  if (wantsModels && chunk.id.startsWith("vehicle-")) score += 1;

  // Penalize generic chunks when query is clearly about a specific vehicle
  if (chunk.id.startsWith("vehicle-") && score < 6) score = Math.max(0, score - 2);

  return score;
}

function retrieveContext(message, history) {
  // Combine recent user messages for context (helps follow-ups like "and the Label Red?")
  const recentUserText = (history || [])
    .filter((m) => m.role === "user")
    .slice(-3)
    .map((m) => m.content)
    .join(" ");
  const query = `${recentUserText} ${message}`.trim();
  const queryTokens = Array.from(new Set(tokenize(query)));

  const scored = CHUNKS.map((chunk) => ({
    chunk,
    score: scoreChunk(chunk, query, queryTokens),
  }))
    .filter((x) => x.score > 0)
    .sort((a, b) => b.score - a.score);

  // Always include the rules chunk so the model stays grounded
  const rulesChunk = CHUNKS.find((c) => c.id === "chatbot-rules");
  const selected = [];
  const seen = new Set();

  function add(item) {
    if (!item || seen.has(item.chunk.id)) return;
    seen.add(item.chunk.id);
    selected.push(item);
  }

  // Top matches (cap to keep prompt small for a 3B model)
  for (const item of scored.slice(0, 8)) add(item);

  // If comparing, make sure we include up to 2 vehicle chunks that matched
  const qNorm = normalize(query);
  if (includesAny(qNorm, ["compare", "difference", "vs", "versus", "between"])) {
    const vehicleMatches = scored.filter((x) => x.chunk.id.startsWith("vehicle-")).slice(0, 4);
    for (const item of vehicleMatches) add(item);
  }

  // If asking about a model family, also include its vehicles
  const matchedFamily = scored.find((x) => x.chunk.id.startsWith("family-"));
  if (matchedFamily) {
    const famId = matchedFamily.chunk.id.replace("family-", "");
    for (const item of scored.filter((x) => x.chunk.family_id === famId).slice(0, 4)) add(item);
  }

  // If nothing matched well, fall back to overview + contact + shop + families
  if (selected.length === 0) {
    for (const id of ["site-overview", "shop", "contact"]) {
      const c = CHUNKS.find((x) => x.id === id);
      if (c) add({ chunk: c, score: 0 });
    }
    for (const c of CHUNKS.filter((x) => x.id.startsWith("family-")).slice(0, 5)) {
      add({ chunk: c, score: 0 });
    }
  }

  // Always include rules
  if (rulesChunk) add({ chunk: rulesChunk, score: 0 });

  // Limit total context size (chars) to fit small model
  const maxChars = 6000;
  let total = 0;
  const finalChunks = [];
  for (const item of selected) {
    const len = item.chunk.text.length + item.chunk.title.length + 40;
    if (total + len > maxChars && finalChunks.length >= 3) break;
    total += len;
    finalChunks.push(item.chunk);
  }

  // Build sources: prefer the most relevant non-rule chunks
  const scoreThreshold = scored.length ? scored[0].score * 0.35 : 0;
  const topForSources = scored
    .filter((x) => x.chunk.id !== "chatbot-rules" && x.score >= scoreThreshold)
    .slice(0, 3);
  const sourcePool = (topForSources.length ? topForSources.map((x) => x.chunk) : finalChunks).filter(
    (c) => c.id !== "chatbot-rules"
  );
  const sources = [];
  const sourceSeen = new Set();
  for (const chunk of sourcePool) {
    const key = `${chunk.title}|${chunk.url}`;
    if (sourceSeen.has(key)) continue;
    sourceSeen.add(key);
    if (chunk.url) sources.push({ title: chunk.title, url: chunk.url });
  }

  return { chunks: finalChunks, sources: sources.slice(0, 3) };
}

function buildSystemPrompt(contextChunks) {
  const contextText = contextChunks
    .map((c, i) => `[${i + 1}] ${c.title} (source: ${c.url})\n${c.text}`)
    .join("\n\n");

  return (
    "You are the BMW Showcase website assistant. " +
    "Answer the user's question using ONLY the CONTEXT below. " +
    "Rules you MUST follow:\n" +
    "- Use only facts from the context. Do NOT use outside knowledge about BMW.\n" +
    "- If the answer is not in the context, say: \"I don't have that information on this website.\" Then suggest what the site does have (Models, Shop, Contact).\n" +
    "- Never invent prices, specs, features, contact details, or availability.\n" +
    "- Prices are prices listed on this website (USD), not official or current BMW prices. Say that when mentioning prices.\n" +
    "- Never transfer specifications from one variant to another. If a variant has no specs listed, say so.\n" +
    "- Keep answers short, clear, and factual. Use plain text only.\n" +
    "- Answer in English.\n\n" +
    "CONTEXT:\n" + contextText
  );
}

// --- Ollama call ---
async function callOllama(messages) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), REQUEST_TIMEOUT_MS);
  try {
    const res = await fetch(`${OLLAMA_URL}/api/chat`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        model: OLLAMA_MODEL,
        messages,
        stream: false,
        options: {
          temperature: 0.1,
          top_p: 0.9,
          num_predict: 350,
        },
      }),
      signal: controller.signal,
    });

    if (!res.ok) {
      const body = await res.text().catch(() => "");
      throw new Error(`Ollama error ${res.status}: ${body.slice(0, 200)}`);
    }

    const data = await res.json();
    const content = data && data.message && typeof data.message.content === "string"
      ? data.message.content.trim()
      : "";
    if (!content) throw new Error("Empty response from Ollama");
    return content;
  } finally {
    clearTimeout(timer);
  }
}

// --- Input validation ---
function validateChatRequest(body) {
  if (!body || typeof body !== "object" || Array.isArray(body)) {
    return { error: "Invalid JSON body." };
  }
  const { message, history } = body;

  if (typeof message !== "string" || !message.trim()) {
    return { error: "Field 'message' is required and must be a non-empty string." };
  }
  if (message.trim().length > MAX_MESSAGE_LENGTH) {
    return { error: `Message too long (max ${MAX_MESSAGE_LENGTH} characters).` };
  }

  let safeHistory = [];
  if (history !== undefined) {
    if (!Array.isArray(history)) {
      return { error: "Field 'history' must be an array." };
    }
    safeHistory = history
      .filter(
        (m) =>
          m &&
          typeof m === "object" &&
          (m.role === "user" || m.role === "assistant") &&
          typeof m.content === "string" &&
          m.content.trim()
      )
      .slice(-MAX_HISTORY)
      .map((m) => ({ role: m.role, content: m.content.trim().slice(0, 1000) }));
  }

  return { message: message.trim(), history: safeHistory };
}

// --- API endpoint ---
app.post("/api/chat", async (req, res) => {
  const validated = validateChatRequest(req.body);
  if (validated.error) {
    return res.status(400).json({ error: validated.error });
  }

  const { message, history } = validated;

  try {
    const { chunks, sources } = retrieveContext(message, history);
    const systemPrompt = buildSystemPrompt(chunks);

    // Build messages: system + short history + current user message
    const messages = [{ role: "system", content: systemPrompt }];
    for (const m of history.slice(-6)) {
      messages.push({ role: m.role, content: m.content });
    }
    messages.push({ role: "user", content: message });

    const reply = await callOllama(messages);

    // Safety: if the model somehow returns empty/whitespace
    const cleanReply = reply.replace(/\s+/g, " ").trim() ? reply.trim() : "I don't have that information on this website.";

    return res.json({ reply: cleanReply, sources });
  } catch (err) {
    console.error("[/api/chat] error:", err.message);
    // Do not leak Ollama/internal details to the browser
    return res.status(502).json({ error: "The assistant is temporarily unavailable. Please try again." });
  }
});

// Health check (useful for testing)
app.get("/api/health", async (_req, res) => {
  const health = {
    ok: true,
    model: OLLAMA_MODEL,
    ollama: "unknown",
    knowledge: {
      vehicles: carsData.vehicles.length,
      families: carsData.model_families.length,
      chunks: CHUNKS.length,
    },
  };

  try {
    const r = await fetch(`${OLLAMA_URL}/api/tags`, { signal: AbortSignal.timeout(3000) });
    if (r.ok) {
      const data = await r.json();
      const models = (data.models || []).map((m) => m.name);
      health.ollama = "reachable";
      health.models = models;
      health.modelAvailable = models.some((n) => n === OLLAMA_MODEL || n.startsWith(OLLAMA_MODEL + ":"));
    } else {
      health.ollama = `error ${r.status}`;
    }
  } catch (e) {
    health.ollama = "unreachable";
    health.ollamaError = e.message;
  }

  res.json(health);
});

// Fallback: serve home page for root
app.get("/", (_req, res) => {
  res.sendFile(path.join(__dirname, "home.html"));
});

app.listen(PORT, () => {
  console.log(`[server] BMW Showcase chatbot backend running on http://localhost:${PORT}`);
  console.log(`[server] API: POST http://localhost:${PORT}/api/chat`);
  console.log(`[server] Ollama: ${OLLAMA_URL} | model: ${OLLAMA_MODEL}`);
  console.log(`[server] Set OLLAMA_MODEL=phi3:mini to use the smaller model if needed.`);
});
