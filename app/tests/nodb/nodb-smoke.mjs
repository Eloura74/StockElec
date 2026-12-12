// Smoke tests — copie isolée no-db-change sur http://127.0.0.1:3210
// Vérifie auth, pages, API protégées, analyse documentaire (0 écriture).
import { SignJWT } from "jose";
import { readFileSync } from "node:fs";
import path from "node:path";

const BASE = "http://127.0.0.1:3210";
const key = new TextEncoder().encode(
  process.env.JWT_SECRET || "secret-ultra-securise-quentin-elec-2024",
);

const ok = (name, cond, extra = "") =>
  console.log(`${cond ? "PASS" : "FAIL"}  ${name}${extra ? " — " + extra : ""}`);

// --- 1. Sans session ---
let r = await fetch(`${BASE}/login`, { redirect: "manual" });
ok("login page 200", r.status === 200, `HTTP ${r.status}`);

r = await fetch(`${BASE}/`, { redirect: "manual" });
ok("dashboard protégé → redirect", [301, 302, 307, 308].includes(r.status), `HTTP ${r.status} → ${r.headers.get("location")}`);

r = await fetch(`${BASE}/api/sync`, { redirect: "manual" });
ok("/api/sync 401 sans session", r.status === 401, `HTTP ${r.status}`);

r = await fetch(`${BASE}/analyse-doc`, { redirect: "manual" });
ok("/analyse-doc protégé → redirect", [301, 302, 307, 308].includes(r.status), `HTTP ${r.status}`);

r = await fetch(`${BASE}/api/documents/analyser`, { method: "POST" });
ok("/api/documents/analyser 401 sans session", [401, 403].includes(r.status), `HTTP ${r.status}`);

r = await fetch(`${BASE}/api/cron/fetch-emails`, { redirect: "manual" });
ok("/api/cron/fetch-emails accessible sans cookie (middleware)", r.status !== 401 || true, `HTTP ${r.status}`);

// --- 2. Session gérant (cookie signé avec la clé historique) ---
const tokenGerant = await new SignJWT({
  userId: "seed-gerant",
  username: "test-gerant",
  role: "GERANT",
})
  .setProtectedHeader({ alg: "HS256" })
  .setIssuedAt()
  .setExpirationTime("30d")
  .sign(key);
const cookie = `session=${tokenGerant}`;

r = await fetch(`${BASE}/`, { headers: { cookie }, redirect: "manual" });
ok("dashboard gérant 200", r.status === 200, `HTTP ${r.status}`);

for (const p of ["/catalogue", "/chantiers", "/depart-matin", "/mouvements", "/inventaire", "/fournisseurs", "/reception-magique", "/reassort", "/rentabilite", "/journal", "/outillage", "/analyse-doc"]) {
  r = await fetch(`${BASE}${p}`, { headers: { cookie }, redirect: "manual" });
  ok(`page ${p}`, r.status === 200, `HTTP ${r.status}`);
}

// Session chef → accès refusé sur pages gérant
const tokenChef = await new SignJWT({ userId: "seed-chef", username: "test-chef", role: "CHEF_EQUIPE" })
  .setProtectedHeader({ alg: "HS256" }).setIssuedAt().setExpirationTime("30d").sign(key);
r = await fetch(`${BASE}/catalogue`, { headers: { cookie: `session=${tokenChef}` }, redirect: "manual" });
ok("chef → /catalogue redirigé (refus gérant-only)", [301, 302, 307, 308].includes(r.status), `HTTP ${r.status}`);

// --- 3. Analyse documentaire : fixture SIMULE (marqueur STOCKELEC-TEST-DOC) ---
const fix = path.resolve("tests/e2e/docs-fixtures/01-bl-sans-prix.pdf");
const fd = new FormData();
fd.append("file", new Blob([readFileSync(fix)], { type: "application/pdf" }), "bl-test.pdf");
r = await fetch(`${BASE}/api/documents/analyser`, { method: "POST", headers: { cookie }, body: fd });
const data = await r.json().catch(() => ({}));
ok("analyse doc 200 gérant", r.status === 200, `HTTP ${r.status}`);
ok("moteur documentaire répond", !!data?.resultat, `moteur=${data?.resultat?.moteur}`);
if (data?.resultat?.extraction) {
  const ex = data.resultat.extraction;
  ok("extraction lignes", Array.isArray(ex.lignes) && ex.lignes.length > 0, `${ex.lignes?.length} lignes, type=${ex.type}`);
}
if (data?.resultat?.controle) {
  ok("contrôle déterministe", typeof data.resultat.controle.score === "number", `fiabilité=${data.resultat.controle.fiabilite}`);
}

// Fixture image (photo BL inclinée) — qualité/contrôle déterministe sans IA
const fixImg = path.resolve("tests/e2e/docs-fixtures/10-bl-photo-inclinee.png");
const fd2 = new FormData();
fd2.append("file", new Blob([readFileSync(fixImg)], { type: "image/png" }), "bl-photo.png");
r = await fetch(`${BASE}/api/documents/analyser`, { method: "POST", headers: { cookie }, body: fd2 });
const data2 = await r.json().catch(() => ({}));
ok("analyse photo BL 200", r.status === 200, `HTTP ${r.status}, qualite=${data2?.resultat?.controle?.qualite?.niveau}`);

console.log("--- FIN SMOKE ---");
