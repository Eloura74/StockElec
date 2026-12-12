// Tests navigateur réel (Playwright Chromium) — formulaire de connexion complet.
import { createRequire } from "node:module";
import path from "node:path";
const require = createRequire(path.resolve(".diag/package.json"));
const { chromium } = require("playwright");

const BASE = "http://127.0.0.1:3210";
const ok = (n, c, x = "") =>
  console.log(`${c ? "PASS" : "FAIL"}  ${n}${x ? " — " + x : ""}`);
const step = async (n, fn) => {
  try {
    await fn();
  } catch (e) {
    ok(n, false, e.message.slice(0, 100));
  }
};

const browser = await chromium.launch();
const ctx = await browser.newContext({
  viewport: { width: 1280, height: 800 },
});
const page = await ctx.newPage();

// --- 1. Page login + nouveau bouton ---
await page.goto(`${BASE}/login`, { waitUntil: "networkidle" });
const btn = page.locator("button[type=submit]");
ok(
  "page login affichée",
  await page.locator("input[name=username]").isVisible(),
);
const btnBox = await btn.boundingBox();
ok(
  "bouton : hauteur tactile ≥44px",
  (btnBox?.height ?? 0) >= 44,
  `${Math.round(btnBox?.height ?? 0)}px`,
);
const bg = await btn.evaluate((el) => getComputedStyle(el).backgroundColor);
ok("bouton : fond opaque lisible", !bg.includes("rgba(0, 0, 0, 0)"), bg);

// --- 2. Identifiants incorrects ---
await step("identifiants KO", async () => {
  await page.fill("input[name=username]", "test-gerant");
  await page.fill("input[name=password]", "mauvais");
  await btn.click();
  await page.waitForTimeout(2500);
  ok(
    "identifiants KO → message erreur",
    await page
      .locator("text=/incorrect/i")
      .first()
      .isVisible()
      .catch(() => false),
  );
});
ok(
  "aucun cookie session après KO",
  !(await ctx.cookies(BASE)).some((c) => c.name === "session"),
);

// --- 3. Connexion gérant ---
await step("login gérant", async () => {
  await page.fill("input[name=username]", "test-gerant");
  await page.fill("input[name=password]", "TestOnly!2026");
  await btn.click();
  await page.waitForURL((u) => !u.pathname.includes("login"), {
    timeout: 15000,
  });
  ok("login gérant → quitte /login", true, page.url());
});
const sessionCookie = (await ctx.cookies(BASE)).find(
  (c) => c.name === "session",
);
ok(
  "cookie session httpOnly posé",
  !!sessionCookie?.httpOnly,
  sessionCookie ? "httpOnly" : "absent",
);

// --- 4. Persistance : page protégée ---
await step("session persiste", async () => {
  await page.goto(`${BASE}/mon-stock`, { waitUntil: "domcontentloaded" });
  await page.waitForTimeout(1200);
  ok(
    "session persiste → /mon-stock",
    !page.url().includes("/login"),
    page.url().slice(0, 60),
  );
});

// --- 5. Sans session → redirection ---
await step("protection page privée", async () => {
  const ctx2 = await browser.newContext();
  const p2 = await ctx2.newPage();
  await p2.goto(`${BASE}/mon-stock`, { waitUntil: "domcontentloaded" });
  await p2.waitForTimeout(800);
  ok(
    "sans session → redirection login",
    p2.url().includes("login"),
    p2.url().slice(0, 60),
  );
  await ctx2.close();
});

// --- 6. Déconnexion (icône LogOut dans la Sidebar) ---
await step("logout", async () => {
  const logoutBtn = page
    .locator(
      "button:has(svg.lucide-log-out), form:has(svg.lucide-log-out) button",
    )
    .first();
  const visible = await logoutBtn.isVisible().catch(() => false);
  ok("bouton déconnexion (icône) visible", visible);
  if (!visible) return;
  await logoutBtn.click();
  await page.waitForTimeout(2000);
  ok(
    "logout → retour login",
    page.url().includes("login"),
    page.url().slice(0, 60),
  );
  ok(
    "cookie session supprimé après logout",
    !(await ctx.cookies(BASE)).some((c) => c.name === "session"),
  );
});

// --- 7. Connexion chef d'équipe + rôle ---
await step("login chef", async () => {
  await page.goto(`${BASE}/login`, { waitUntil: "domcontentloaded" });
  await page.fill("input[name=username]", "test-chef");
  await page.fill("input[name=password]", "TestOnly!2026");
  await page.locator("button[type=submit]").click();
  await page.waitForTimeout(2500);
  ok(
    "login chef → quitte /login",
    !page.url().includes("/login"),
    page.url().slice(0, 60),
  );
  await page.goto(`${BASE}/catalogue`, { waitUntil: "domcontentloaded" });
  await page.waitForTimeout(1500);
  ok(
    "chef exclu de /catalogue (gérant only)",
    !page.url().includes("/catalogue"),
    page.url().slice(0, 60),
  );
});

// --- 8. Mobile iPhone ---
await step("mobile", async () => {
  const mob = await browser.newContext({
    viewport: { width: 390, height: 844 },
    userAgent:
      "Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15",
    isMobile: true,
    hasTouch: true,
  });
  const pm = await mob.newPage();
  await pm.goto(`${BASE}/login`, { waitUntil: "networkidle" });
  const mBox = await pm.locator("button[type=submit]").boundingBox();
  ok(
    "mobile : bouton visible et ≥44px",
    (mBox?.height ?? 0) >= 44,
    `${Math.round(mBox?.height ?? 0)}px`,
  );
  await pm.fill("input[name=username]", "test-gerant");
  await pm.fill("input[name=password]", "TestOnly!2026");
  await pm.locator("button[type=submit]").tap();
  await pm.waitForTimeout(2500);
  ok(
    "mobile : connexion fonctionne",
    !pm.url().includes("/login"),
    pm.url().slice(0, 60),
  );
  await mob.close();
});

await browser.close();
console.log("--- FIN PLAYWRIGHT ---");
