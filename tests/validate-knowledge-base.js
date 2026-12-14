#!/usr/bin/env node
/* Validates data/cars.json and data/site-info.json against the website
   files they were extracted from. No dependencies.
   Run: node tests/validate-knowledge-base.js */

"use strict";
const fs = require("fs");
const path = require("path");

const ROOT = path.join(__dirname, "..");
const read = (f) => fs.readFileSync(path.join(ROOT, f), "utf8");

let failures = 0;
let passes = 0;
function check(name, ok, detail) {
  if (ok) passes++;
  else {
    failures++;
    console.log(`FAIL  ${name}${detail ? "\n      " + detail : ""}`);
  }
}

// Plain text of an HTML page, whitespace collapsed
const pageText = (f) =>
  read(f)
    .replace(/<br\s*\/?>/gi, " ")
    .replace(/<[^>]+>/g, " ")
    .replace(/&amp;/g, "&")
    .replace(/\s+/g, " ");

// ── 1. JSON parses ───────────────────────────────────────────────
let cars, site;
try {
  cars = JSON.parse(read("data/cars.json"));
  check("cars.json parses", true);
} catch (e) {
  check("cars.json parses", false, e.message);
  process.exit(1);
}
try {
  site = JSON.parse(read("data/site-info.json"));
  check("site-info.json parses", true);
} catch (e) {
  check("site-info.json parses", false, e.message);
  process.exit(1);
}

const vehicles = cars.vehicles;
const byId = Object.fromEntries(vehicles.map((v) => [v.id, v]));
const itemsText = pageText("items.html");
// Whitespace-insensitive "appears verbatim" check (the page has e.g. "kW(475")
const squash = (s) => s.replace(/\s+/g, "");
const inItems = (val) => squash(itemsText).includes(squash(val));
const shopText = pageText("shop.html");

// ── 2. Structure ─────────────────────────────────────────────────
const REQUIRED = ["id", "name", "model", "variant", "price", "currency", "specifications", "features", "source_page", "source_url"];
vehicles.forEach((v) => {
  REQUIRED.forEach((k) => check(`${v.id} has field '${k}'`, k in v));
  check(`${v.id} source_url file exists`, fs.existsSync(path.join(ROOT, v.source_url)), v.source_url);
  if (v.price_source_url) check(`${v.id} price_source_url file exists`, fs.existsSync(path.join(ROOT, v.price_source_url)));
});

const ids = vehicles.map((v) => v.id);
check("vehicle ids are unique", new Set(ids).size === ids.length);
const names = vehicles.map((v) => v.name.toLowerCase());
check("vehicle names are unique", new Set(names).size === names.length);

cars.model_families.forEach((f) => {
  f.variant_ids.forEach((id) => check(`family ${f.id} → ${id} exists`, !!byId[id]));
  check(`family ${f.id} source_url exists`, fs.existsSync(path.join(ROOT, f.source_url)));
});
vehicles.forEach((v) => {
  const fam = cars.model_families.find((f) => f.id === v.family_id);
  check(`${v.id} belongs to its family`, fam && fam.variant_ids.includes(v.id));
});

// ── 3. Prices match the shop source exactly ─────────────────────
// Parse the products object in the site's JS (single source of shop prices)
const js = read("workshop-css&js/js.js");
const shopProducts = {};
for (const m of js.matchAll(/car\d+:\s*\{\s*label:\s*"([^"]+)",\s*price:\s*(\d+)\s*\}/g)) {
  shopProducts[m[1]] = Number(m[2]);
}
check("js.js products parsed (11 expected)", Object.keys(shopProducts).length === 11, JSON.stringify(shopProducts));

const pricedVehicles = vehicles.filter((v) => v.price !== null);
check("every shop product has a vehicle record", Object.keys(shopProducts).every((label) => vehicles.some((v) => v.shop_option_label === label)));
check("every priced vehicle is a shop product", pricedVehicles.length === Object.keys(shopProducts).length);

pricedVehicles.forEach((v) => {
  check(`${v.id} price matches js.js`, shopProducts[v.shop_option_label] === v.price, `${v.price} vs ${shopProducts[v.shop_option_label]}`);
  check(`${v.id} currency is USD`, v.currency === "USD");
  check(`${v.id} price_display matches price`, v.price_display === "$" + v.price.toLocaleString("en-US"));
  check(`${v.id} shop option label appears in shop.html`, shopText.includes(v.shop_option_label));
});
// Initially displayed prices in shop.html must exist in cars.json
for (const m of shopText.matchAll(/Price: \$([\d,]+)/g)) {
  const n = Number(m[1].replace(/,/g, ""));
  check(`shop.html displayed price $${m[1]} is in cars.json`, pricedVehicles.some((v) => v.price === n));
}
vehicles.filter((v) => v.price === null).forEach((v) => {
  check(`${v.id} has no price → no currency/display`, v.currency === null && v.price_display === null);
});

// ── 4. No fabricated specifications ─────────────────────────────
// Every non-null specification value must appear verbatim on the Models page
// (except a few labelled descriptive values checked below).
const DESCRIPTIVE = new Set(["co2_emissions"]);
vehicles.forEach((v) => {
  Object.entries(v.specifications).forEach(([k, val]) => {
    if (val === null || DESCRIPTIVE.has(k)) return;
    check(`${v.id}.${k} = "${val}" appears in items.html`, inItems(val));
  });
  v.features.forEach((f) => {
    check(`${v.id} feature appears in items.html: "${f}"`, inItems(f));
  });
});
cars.model_families.forEach((f) => {
  Object.entries(f.family_specifications).forEach(([k, val]) => {
    check(`family ${f.id}.${k} = "${val}" appears in items.html`, inItems(val));
  });
  (f.family_features || []).forEach((x) => {
    check(`family ${f.id} feature appears in items.html: "${x}"`, inItems(x));
  });
});

// ── 5. Variants are not mixed ───────────────────────────────────
// Shop-only variants must not carry specifications or features.
const SHOP_ONLY = ["bmw-xm-label-red", "bmw-m8", "bmw-m8-gran-coupe", "bmw-m850i-xdrive-gran-coupe", "bmw-m760e-xdrive-sedan", "bmw-x6-m60i-xdrive"];
SHOP_ONLY.forEach((id) => {
  const v = byId[id];
  check(`${id} exists`, !!v);
  if (!v) return;
  check(`${id} has no specifications`, Object.values(v.specifications).every((x) => x === null));
  check(`${id} has no features`, v.features.length === 0);
  check(`${id} fuel type not inferred`, v.engine_and_fuel_type === null);
});

const PAIRS = [
  ["bmw-xm", "bmw-xm-label-red"],
  ["bmw-m8-competition-gran-coupe", "bmw-m850i-xdrive-gran-coupe"],
  ["bmw-m8", "bmw-m850i-xdrive-gran-coupe"],
  ["bmw-ix3-impressive", "bmw-ix3-inspiring"],
  ["bmw-i7-m70-xdrive", "bmw-m760e-xdrive-sedan"],
  ["bmw-x6-m-competition", "bmw-x6-m60i-xdrive"],
];
PAIRS.forEach(([a, b]) => {
  const A = byId[a], B = byId[b];
  check(`${a} and ${b} are separate records`, A && B && A !== B && A.name !== B.name);
  check(`${a} and ${b} have different prices or one is unpriced`, A.price !== B.price || A.price === null);
  const shared = A.features.filter((f) => B.features.includes(f));
  check(`${a} and ${b} share no features`, shared.length === 0, shared.join("; "));
});

// Key values preserved exactly
const EXPECT = {
  "bmw-xm": { price: 159995, power: "480 kW (653 hp)", torque: "800 Nm" },
  "bmw-xm-label-red": { price: 185995 },
  "bmw-m8": { price: 150975 },
  "bmw-m8-gran-coupe": { price: 140795 },
  "bmw-m850i-xdrive-gran-coupe": { price: 106300 },
  "bmw-m8-competition-gran-coupe": { price: null, power: "460 kW (625 hp)", torque: "750 Nm" },
  "bmw-ix3-impressive": { price: 70000 },
  "bmw-ix3-inspiring": { price: 114900 },
  "bmw-i7-m70-xdrive": { price: 169495, power: "485 kW (659 hp)" },
  "bmw-m760e-xdrive-sedan": { price: 214000 },
  "bmw-x6-m-competition": { price: 128195, power: "460 kW (625 hp)", torque: "750 Nm" },
  "bmw-x6-m60i-xdrive": { price: 94300 },
};
Object.entries(EXPECT).forEach(([id, exp]) => {
  const v = byId[id];
  check(`${id} price = ${exp.price}`, v && v.price === exp.price);
  if (exp.power) check(`${id} power = ${exp.power}`, v.specifications.power === exp.power);
  if (exp.torque) check(`${id} torque = ${exp.torque}`, v.specifications.torque === exp.torque);
});
check("iX3 range kept at family level", cars.model_families.find((f) => f.id === "bmw-ix3-family").family_specifications.electric_range === "up to 461 km*");

// ── 6. site-info.json ───────────────────────────────────────────
const htmlPages = ["home.html", "items.html", "shop.html", "contact.html"];
check("site-info lists all 4 pages", htmlPages.every((p) => site.pages.some((x) => x.url === p)));
site.pages.forEach((p) => {
  check(`page ${p.id} url exists`, fs.existsSync(path.join(ROOT, p.url)));
  check(`page ${p.id} has source_url`, !!p.source_url);
});
check("contact has source_url", site.contact.source_url === "contact.html");
check("contact phone/email/address not invented", site.contact.phone === null && site.contact.email === null && site.contact.address === null);
const contactText = pageText("contact.html");
check("contact page text quoted verbatim", contactText.includes(site.contact.page_text));
check("shop headline appears in shop.html", shopText.includes(site.shop.headline));
site.footer.sections.forEach((s) =>
  s.links.forEach((l) => check(`footer link '${l.label}' exists in home.html`, read("home.html").includes(`href="${l.url}"`) || l.url === "home.html"))
);
site.navigation.main_menu.forEach((l) => check(`nav ${l.label} target exists`, fs.existsSync(path.join(ROOT, l.url))));

// ── 7. No secrets in frontend / data files ──────────────────────
const SCAN = ["data/cars.json", "data/site-info.json", "chatbot/chatbot.js", "chatbot/chatbot.css"];
SCAN.forEach((f) => {
  const s = read(f);
  check(`${f} has no secrets`, !/(api[_-]?key|secret|password|bearer\s+[a-z0-9]|sk-[a-z0-9]{10,})/i.test(s));
  check(`${f} has no direct Ollama call`, !/11434|ollama/i.test(s));
});

console.log(`\n${passes} passed, ${failures} failed`);
process.exit(failures ? 1 : 0);
