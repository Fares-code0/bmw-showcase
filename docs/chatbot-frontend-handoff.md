# Chatbot Frontend Handoff (Person A → Person B)

This document is everything the Backend needs to connect to the chatbot frontend.
The frontend is finished and contains **no AI logic, no knowledge retrieval, no mock and no secrets**.
Until a Backend answers on `/api/chat`, visitors see "Sorry, the assistant is not available right now."

## 1. Files

| Path | Owner | Purpose |
|------|-------|---------|
| `data/cars.json` | A | Vehicle knowledge base (12 variants in 5 model families) |
| `data/site-info.json` | A | Pages, navigation, footer, contact, shop and checkout info |
| `chatbot/chatbot.js` | A | Widget: UI, state, `POST /api/chat`, rendering |
| `chatbot/chatbot.css` | A | Widget styles (all prefixed `.bmw-chat`) |
| `tests/validate-knowledge-base.js` | A | Checks the JSON against the HTML/JS sources (`node tests/validate-knowledge-base.js`) |
| `tests/chatbot-ui.test.js` | A | Browser tests with Playwright (`node tests/chatbot-ui.test.js`) |
| `home.html`, `items.html`, `shop.html`, `contact.html` | site | Each page has exactly two added lines: the chatbot `<link>` and `<script>` |

## 2. API contract

### Endpoint

```
POST /api/chat
Content-Type: application/json
```

The URL is set in one place, the `CONFIG.apiUrl` constant at the top of `chatbot/chatbot.js`, and defaults to the relative path `/api/chat`.
For local development against a Backend on another port, either change that constant or define this before the chatbot script:

```html
<script>window.BMW_CHATBOT_CONFIG = { apiUrl: "http://localhost:3000/api/chat" };</script>
```

### Request

```json
{
  "message": "And the Label Red?",
  "history": [
    { "role": "user", "content": "How much does the BMW XM cost?" },
    { "role": "assistant", "content": "The BMW XM is listed at $159,995 on this website." }
  ]
}
```

- `message`: the trimmed text the visitor typed. It is never empty, because the frontend blocks empty messages, and it is at most 1000 characters (the input's `maxlength`).
- `history`: up to the **10 most recent** earlier messages, oldest first. It does **not** include the current `message`.
  - `role` is always `"user"` or `"assistant"`.
  - The frontend's own error messages (such as "not available") are **never** included.
  - `history` is `[]` on the first message.
- The Backend must still validate both fields (type, length, roles) itself. Never trust the browser.

### Success response (HTTP 200)

```json
{
  "reply": "The BMW XM is listed at $159,995 on this website.",
  "sources": [
    { "title": "BMW XM", "url": "items.html" }
  ]
}
```

- `reply` (required): a non-empty string. It is shown as **plain text**. HTML and Markdown are not rendered, and line breaks (`\n`) are preserved.
- `sources` (optional): an array of `{ "title": string, "url": string }`, rendered as link chips under the reply.
  - Use the knowledge base's `source_url` / `price_source_url` values: `home.html`, `items.html`, `shop.html`, `contact.html`. All pages are in the site root, so these relative URLs work from every page.
  - Internal links open in the same tab. `http(s)` links to another origin open in a new tab.
  - Entries with a missing or non-string title or url, or a non-http(s) scheme such as `javascript:`, are silently dropped.
  - Omit `sources` or send `[]` when there are none.

### Errors

| Backend behaviour | What the visitor sees |
|---|---|
| Any non-2xx status | "Sorry, the assistant is not available right now. Please try again later." |
| Network failure / server down / CORS blocked | same as above |
| 200 with invalid JSON, or missing/empty `reply` | "Sorry, I could not understand the response. Please try again." |
| No response within 60 s (`CONFIG.requestTimeoutMs`) | "Sorry, the assistant took too long to respond. Please try again." |

The frontend never displays the Backend's error body, so Ollama or server details cannot leak to visitors.
You may still return `{ "error": "..." }` with a 4xx/5xx status for your own logs.

### Behaviour notes

- Only one request is in flight at a time: Send, Enter and Clear are disabled while a request is pending.
- The conversation (and whether the panel is open) is kept in `sessionStorage` so it survives page navigation within a tab. Nothing is stored on a server.

## 3. Knowledge base schema

### `data/cars.json`

```jsonc
{
  "schema_version": "1.0",
  "price_disclaimer": "All prices are the prices listed on this website's Shop page (USD). They are not official or current BMW prices.",
  "model_families": [
    {
      "id": "bmw-xm-family",
      "name": "BMW XM",
      "headline": "THE NEW BMW XM AUTOMOBILES.",
      "engine_and_fuel_type": "Plug-in Hybrid",
      "family_specifications": { "performance": "350-550 kW (475-748 PS)" },  // model-line values, NOT per variant
      "family_specifications_note": "...",
      "shop_card": { "title": "THE XM", "label": "PLUG-IN HYBRID" },
      "variant_ids": ["bmw-xm", "bmw-xm-label-red"],
      "source_page": "...", "source_url": "items.html"
    }
  ],
  "vehicles": [
    {
      "id": "bmw-xm",
      "name": "BMW XM",
      "model": "BMW XM",
      "variant": "BMW XM",
      "family_id": "bmw-xm-family",
      "price": 159995,              // number, or null if the site lists no price
      "currency": "USD",            // null when price is null
      "price_display": "$159,995",
      "shop_option_label": "BMW XM", // exact text of the Shop dropdown option
      "engine_and_fuel_type": "Plug-in Hybrid", // null if not confirmed for THIS variant
      "shop_card_label": "PLUG-IN HYBRID",      // label of the Shop card (shared by all options on it)
      "specifications": { "power": "480 kW (653 hp)", "torque": "800 Nm", "acceleration_0_100_kmh": "4.3 s", "...": "..." },
      "features": ["..."],          // verbatim from the Models page
      "notes": ["..."],             // caveats the model should respect
      "source_page": "Models page (specifications) and Shop page (price)",
      "source_url": "items.html",
      "price_source_url": "shop.html"
    }
  ],
  "data_conflicts": [ { "topic": "...", "details": "...", "handling": "...", "source_url": "..." } ]
}
```

Specification values are strings copied verbatim from the page, including units and ranges.
Specification keys differ by vehicle, because each page section lists different facts, so iterate over the object instead of expecting fixed keys.

**Vehicles (12):**

| id | Price listed | Specs on site? |
|---|---|---|
| `bmw-xm` | $159,995 | yes |
| `bmw-xm-label-red` | $185,995 | no (price only) |
| `bmw-m8-competition-gran-coupe` | — (not in Shop) | yes |
| `bmw-m8` | $150,975 | no |
| `bmw-m8-gran-coupe` | $140,795 | no |
| `bmw-m850i-xdrive-gran-coupe` | $106,300 | no |
| `bmw-ix3-impressive` | $70,000 | features only |
| `bmw-ix3-inspiring` | $114,900 | no |
| `bmw-i7-m70-xdrive` | $169,495 | yes |
| `bmw-m760e-xdrive-sedan` | $214,000 | no |
| `bmw-x6-m-competition` | $128,195 | yes |
| `bmw-x6-m60i-xdrive` | $94,300 | no |

### `data/site-info.json`

Top-level keys:
- `website`: name, summary, fan-project disclaimer.
- `pages[]`: `id`, `title`, `nav_label`, `url`, `summary`, `content[]`, `source_url`.
- `navigation`: the main menu and mobile menu behaviour.
- `footer.sections[]`: footer links, with `external: true/false`.
- `contact`: how to contact, page text, form fields. `phone`, `email`, `address` and `opening_hours` are `null` because the site lists none.
- `shop`: how to buy, payment methods, checkout fields, 10% tax rule, price disclaimer.
- `services`: what visitors can do on the site, plus external links.
- `chatbot_rules[]`: suggested grounding rules for your system prompt. Using them is optional, and the prompt is yours to own.

## 4. Assumptions the Backend must follow

1. **Answer only from `data/cars.json` and `data/site-info.json`.** If the answer is not there, say the website does not provide it.
2. **Never move specs between variants.** Use only a vehicle's own `specifications`. `family_specifications` describe a model line, so present them as such. A shop-only variant with empty specs must get "not listed on this website".
3. **Prices:** always "listed on this website" (USD). Never call them official or current BMW prices.
4. Reply in **English**.
5. Respect each vehicle's `notes` and the `data_conflicts` list. For example, the i7 shows both 659 hp and 660 hp, and the iX3 Impressive costs less than Inspiring on the Shop page.
6. Keep Ollama server-side only. The browser must never reach Ollama (port 11434) directly.
7. **Hosting / origin:** serve `/api/chat` from the **same origin** as the website (for example, the Backend also serves the static files, or a reverse proxy). Then the default `apiUrl` works and no CORS is needed. If you use a different origin, allow CORS for `POST` with `Content-Type: application/json` (this triggers a preflight `OPTIONS`). Opening the HTML via `file://` will not reach the API.
8. **Case-sensitive file paths (important if you serve the site from Linux):** see Open questions #1.

## 5. Quick manual check once the Backend runs

```bash
curl -s -X POST http://localhost:PORT/api/chat \
  -H 'Content-Type: application/json' \
  -d '{"message":"How much does the BMW XM cost?","history":[]}'
```

Expect `{"reply":"...$159,995...","sources":[{"title":"...","url":"items.html"}]}`. Then open any page, click the chat button and ask a suggested question.

## 6. Open questions / decisions needed

1. **Existing path case mismatch (pre-existing, not changed).** The files are lowercase (`home.html`, `items.html`, `workshop-css&js/style.css`, `js.js`, `images/logo_bmw.svg`, …). The pages reference them in mixed case (`Home.html`, `Items.html`, `workshop-CSS&JS/Style.css`, `JS.js`, `images/Logo_BMW.svg`, `images/BMW_M_M.png`, …). On a case-sensitive server (Linux, Express static, nginx), the site's own CSS, JS, navigation links and several images return 404. The chatbot files use correct lowercase paths and load either way. The site owner needs to decide whether to fix those references. That falls outside both Person A's and Person B's chatbot scope.
2. Should the Backend serve the static site too (simplest, same origin), or run behind a proxy? See assumption 7.
3. Is the 10-message history window and 1000-character message limit acceptable for the chosen model's context size? Both are adjustable in `CONFIG`.
4. Data conflicts kept as listed on the site (see `data_conflicts` in `cars.json`): the i7 hp values 659 vs 660, iX3 Impressive/Inspiring prices, which Shop M8 option (if any) is the "M8 Competition Gran Coupé", and Shop card labels shared across variants. The site owner should confirm the intended values.
