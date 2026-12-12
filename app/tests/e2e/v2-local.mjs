// Test de bout en bout V2 (navigateur réel) contre un serveur local branché sur la base PostgreSQL JETABLE.
// Usage : node tests/e2e/v2-local.mjs [baseUrl]   (refuse toute base de données non locale pour les contrôles directs)
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { createRequire } from "node:module";
import { PrismaClient } from "@prisma/client";

const BASE = process.argv[2] || "http://localhost:3999";
const PWD = process.env.E2E_PASSWORD || "E2e-local-only-1234";
const OUT = path.resolve("docs/captures");
fs.mkdirSync(OUT, { recursive: true });
const testDbUrl =
  process.env.TEST_DATABASE_URL ||
  "postgresql://test:test_only_local@127.0.0.1:5544/stockelec_test";
const testDb = new URL(testDbUrl);
if (
  !["127.0.0.1", "localhost"].includes(testDb.hostname) ||
  testDb.pathname !== "/stockelec_test"
) {
  throw new Error("E2E refusé : base non locale ou nom de base inattendu.");
}
const db = new PrismaClient({
  datasources: {
    db: {
      url: testDbUrl,
    },
  },
});
const require = createRequire(path.resolve(".diag/package.json"));
const { chromium } = require("playwright");

let echecs = 0;
let total = 0;
const check = (nom, ok, detail = "") => {
  total++;
  if (!ok) echecs++;
  console.log(`${ok ? "OK  " : "FAIL"} ${nom}${detail ? " " + detail : ""}`);
};

const suffixe = Date.now().toString(36).toUpperCase();
const MARQUEUR = "STOCKELEC-TEST-DOC";
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "stockelec-e2e-"));
const ecrire = (nom, obj) => {
  const p = path.join(tmp, nom);
  fs.writeFileSync(p, `${MARQUEUR}\n${JSON.stringify(obj)}`);
  return p;
};
const NUM_BL = `BL-E2E-${suffixe}`;
const REF_NEW = `E2E-NEW-${suffixe}`;
const fichierBl = ecrire(`bl-${suffixe}.txt`, {
  type: "BON_LIVRAISON",
  fournisseur: "Fournisseur E2E",
  numero: NUM_BL,
  dateDocument: "2026-03-02",
  texteEnTete: "BON DE LIVRAISON N° " + NUM_BL,
  lignes: [
    {
      reference: "E2E-DISJ-16A",
      designation: "Disjoncteur 16A (test)",
      quantiteDocument: 100,
      prixUnitaire: 4.5,
    },
    {
      reference: "E2E-CABLE-25",
      designation: "Câble 3G2.5 (test)",
      quantiteDocument: 10,
      conditionnement: 100,
      prixUnitaire: 150,
      unite: "couronne",
    },
    {
      reference: REF_NEW,
      designation: "Produit nouveau sans prix (test)",
      quantiteDocument: 5,
    },
  ],
});
const NUM_AV = `AV-E2E-${suffixe}`;
const fichierAvoir = ecrire(`avoir-${suffixe}.txt`, {
  type: "AVOIR",
  fournisseur: "Fournisseur E2E",
  numero: NUM_AV,
  dateDocument: "2026-03-20",
  motif: "Erreur de prix sur la facture",
  totalHT: -50,
  texteEnTete: "FACTURE D'AVOIR N° " + NUM_AV,
  lignes: [
    {
      reference: "E2E-DISJ-16A",
      designation: "Régularisation prix",
      quantiteDocument: 100,
      montantHT: -50,
    },
  ],
});

const stock = async (reference) => {
  const a = await db.article.findUnique({ where: { reference } });
  if (!a) return null;
  const m = await db.mouvement.findMany({ where: { articleId: a.id } });
  return m.reduce(
    (s, x) =>
      s +
      (["Achat", "Correction", "Correction_Plus", "Retour"].includes(x.type)
        ? x.quantite
        : ["Depart", "Correction_Moins"].includes(x.type)
          ? -x.quantite
          : 0),
    a.stockInitial,
  );
};

const base0 = {
  disj: await stock("E2E-DISJ-16A"),
  cable: await stock("E2E-CABLE-25"),
};
const attendre = async (fn, ms = 12000) => {
  const t0 = Date.now();
  while (Date.now() - t0 < ms) {
    if (await fn()) return true;
    await new Promise((r) => setTimeout(r, 300));
  }
  return false;
};
const browser = await chromium.launch();
try {
  async function connexion(user, viewport = { width: 1280, height: 800 }) {
    const ctx = await browser.newContext({ viewport });
    const page = await ctx.newPage();
    await page.goto(BASE + "/login");
    await page.fill('input[name="username"]', user);
    await page.fill('input[name="password"]', PWD);
    await page.click('form button[type="submit"]');
    await page.waitForURL((u) => !u.pathname.startsWith("/login"), {
      timeout: 30000,
    });
    return { ctx, page };
  }

  // ---------- Gérant ----------
  const { ctx: admin, page } = await connexion("admin.test");
  await page.goto(BASE + "/livraisons");
  check(
    "gérant : /livraisons accessible",
    (await page.locator("h1").innerText()).includes("Réceptions"),
  );
  await page.screenshot({ path: path.join(OUT, "v2-livraisons-desktop.png") });

  await page.goto(BASE + "/livraisons/nouvelle");
  await page.setInputFiles('input[type="file"][multiple]', fichierBl);
  await page.waitForSelector("text=Extraction SIMULÉE", { timeout: 30000 });
  check(
    "import : moteur SIMULÉ clairement indiqué (pas une lecture réelle)",
    true,
  );
  check(
    "import : numéro du bon pré-rempli",
    (await page
      .locator('label:has-text("N° du bon de livraison") input')
      .inputValue()) === NUM_BL,
  );
  check(
    "import : 3 lignes extraites",
    (await page
      .locator("input[aria-label],input")
      .filter({ hasText: "" })
      .count()) > 0 && (await page.locator("text=Annoncée").count()) >= 3,
  );

  // la ligne inconnue : demander la création
  const lignes = page.locator("div.rounded-xl.border.p-3");
  check(
    "import : 3 blocs de ligne",
    (await lignes.count()) === 3,
    `(${await lignes.count()})`,
  );
  await lignes
    .nth(2)
    .locator('label:has-text("Créer l\'article") input[type="checkbox"]')
    .check();
  await page.click('button:has-text("Vérifier le tableau")');
  await page.waitForSelector("text=Stock actuel", { timeout: 20000 });
  const apercu = await page.locator("body").innerText();
  check(
    "vérification : conditionnement 10 x 100 = 1000 unités de stock",
    apercu.includes("1000 unité(s) de stock"),
  );
  check(
    "vérification : prix inconnu signalé (jamais 0 €)",
    apercu.includes("Prix inconnu"),
  );
  check(
    "vérification : article à créer signalé",
    apercu.includes("Article à créer"),
  );
  await page.screenshot({
    path: path.join(OUT, "v2-reception-desktop.png"),
    fullPage: true,
  });

  const btnValider = page.locator('button:has-text("Valider la réception")');
  check(
    "validation bloquée tant que les quantités ne sont pas confirmées physiquement",
    await btnValider.isDisabled(),
  );
  await page
    .locator('label:has-text("J\'ai contrôlé") input[type="checkbox"]')
    .check();
  await btnValider.click();
  await page.waitForURL(
    (u) => /^\/livraisons\/(?!nouvelle)[a-z0-9]+$/i.test(u.pathname),
    { timeout: 30000 },
  );
  const bonUrl = page.url();
  check(
    "validation : bon enregistré et validé",
    (await page.locator("body").innerText()).includes("Réception validée"),
  );
  check(
    "stock disjoncteur +100",
    (await stock("E2E-DISJ-16A")) === base0.disj + 100,
  );
  check(
    "stock câble +1000 (10 couronnes x 100)",
    (await stock("E2E-CABLE-25")) === base0.cable + 1000,
  );
  check("article inconnu créé et stock = 5", (await stock(REF_NEW)) === 5);
  const nouveau = await db.article.findUnique({
    where: { reference: REF_NEW },
  });
  check(
    "article créé sans prix : prix NULL (pas 0 €)",
    nouveau && nouveau.prixUnitaire === null,
  );
  await page.screenshot({
    path: path.join(OUT, "v2-bon-detail-desktop.png"),
    fullPage: true,
  });

  // Doublon : même fichier + même numéro
  await page.goto(BASE + "/livraisons/nouvelle");
  await page.setInputFiles('input[type="file"][multiple]', fichierBl);
  await page.waitForSelector("text=Document déjà importé", { timeout: 30000 });
  check("doublon : le document déjà importé est signalé avec lien", true);
  await page.click('button:has-text("Vérifier le tableau")');
  await page.waitForSelector("text=Stock actuel", { timeout: 20000 });
  await page
    .locator('label:has-text("J\'ai contrôlé") input[type="checkbox"]')
    .check();
  await page.locator('button:has-text("Valider la réception")').click();
  await page.waitForURL(
    (u) => /^\/livraisons\/(?!nouvelle)[a-z0-9]+$/i.test(u.pathname),
    { timeout: 30000 },
  );
  check(
    "doublon : redirigé vers le bon existant (aucune seconde réception)",
    page.url() === bonUrl,
  );
  check(
    "doublon : stock inchangé (+100 / +1000 / 5)",
    (await stock("E2E-DISJ-16A")) === base0.disj + 100 &&
      (await stock("E2E-CABLE-25")) === base0.cable + 1000 &&
      (await stock(REF_NEW)) === 5,
  );

  // Liste et recherche
  await page.goto(BASE + "/livraisons?q=" + encodeURIComponent(NUM_BL));
  check(
    "liste : recherche par numéro de bon",
    (await page.locator("body").innerText()).includes(NUM_BL),
  );

  // Avoir
  await page.goto(BASE + "/avoirs");
  await page.setInputFiles('input[type="file"]', fichierAvoir);
  await page.waitForSelector("text=Extraction SIMULÉE", { timeout: 30000 });
  const motifVal = await page
    .locator('label:has-text("Motif") input')
    .inputValue();
  check(
    "avoir : motif repris du document",
    motifVal.includes("Erreur de prix"),
  );
  check(
    "avoir : catégorie proposée = correction tarifaire (modifiable)",
    (await page
      .locator('label:has-text("Nature de l\'avoir") select')
      .inputValue()) === "CORRECTION_TARIFAIRE",
  );
  await page.screenshot({
    path: path.join(OUT, "v2-avoir-desktop.png"),
    fullPage: true,
  });
  await page.click('button:has-text("Enregistrer l\'avoir")');
  await page.waitForSelector(`text=${NUM_AV}`, { timeout: 20000 });
  const av = await db.avoirFournisseur.findFirst({ where: { numero: NUM_AV } });
  check(
    "avoir : montant stocké positif malgré le signe négatif du document",
    av && av.totalHT.toString() === "50" && av.signeSource === "NEGATIF",
  );
  check(
    "avoir : aucun mouvement de stock créé (stock disjoncteur inchangé)",
    (await stock("E2E-DISJ-16A")) === base0.disj + 100,
  );
  // doublon d'avoir
  await page.goto(BASE + "/avoirs");
  await page.setInputFiles('input[type="file"]', fichierAvoir);
  await page
    .waitForSelector("text=Ce document a déjà été importé", { timeout: 20000 })
    .catch(() => {});
  await page.click('button:has-text("Enregistrer l\'avoir")');
  await page.waitForTimeout(1500);
  check(
    "avoir : doublon refusé (un seul enregistrement)",
    (await db.avoirFournisseur.count({ where: { numero: NUM_AV } })) === 1,
  );

  // Rapprochement : facture créée directement en base (l'import PDF réel n'est pas testable sans IA)
  const bon = await db.bonLivraison.findFirst({
    where: { numero: NUM_BL },
    include: { lignes: true },
  });
  const facture = await db.factureFournisseur.create({
    data: {
      fournisseur: "Fournisseur E2E",
      numeroFacture: `F-E2E-${suffixe}`,
      statutStock: "SANS_STOCK",
      totalHT: 482,
      lignes: {
        create: [
          {
            reference: "E2E-DISJ-16A",
            designation: "Disjoncteur 16A (test)",
            quantite: 100,
            prixUnitaire: 4.82,
          },
        ],
      },
    },
    include: { lignes: true },
  });
  await page.goto(
    BASE + "/rapprochement/" + facture.id + "?bl=" + encodeURIComponent(NUM_BL),
  );
  await page.waitForSelector("text=Rapprochement", { timeout: 20000 });
  await page.screenshot({
    path: path.join(OUT, "v2-rapprochement-desktop.png"),
    fullPage: true,
  });
  await page.click('button:has-text("Appliquer les correspondances exactes")');
  await attendre(
    async () =>
      (await db.rapprochementLivraisonFacture.count({
        where: { ligneFactureId: facture.lignes[0].id },
      })) > 0,
  );
  const rap = await db.rapprochementLivraisonFacture.findMany({
    where: { ligneFactureId: facture.lignes[0].id },
  });
  check(
    "rapprochement : exact appliqué (numéro de bon cité)",
    rap.length === 1 &&
      rap[0].quantite === 100 &&
      rap[0].montantEcart.toString() === "32",
  );
  check(
    "rapprochement : stock inchangé",
    (await stock("E2E-DISJ-16A")) === base0.disj + 100,
  );
  const ligneBl = bon.lignes.find(
    (l) => l.referenceOriginale === "E2E-DISJ-16A",
  );
  const apres = await db.ligneLivraison.findUnique({
    where: { id: ligneBl.id },
  });
  check(
    "rapprochement : prix passé à PRIX_FACTURE, estimation conservée",
    apres.prixStatut === "PRIX_FACTURE" &&
      apres.prixUnitaire.toString() === "4.5" &&
      apres.prixFacture.toString() === "4.82",
  );

  // Imputation de l'avoir sur la ligne de facture (validation puis imputation)
  await page.goto(BASE + "/avoirs?q=" + encodeURIComponent(NUM_AV));
  await page.click(`button[aria-expanded]:has-text("${NUM_AV}")`);
  await page.click('button:has-text("Valider l\'avoir")');
  await page.waitForTimeout(1200);
  const av2 = await db.avoirFournisseur.findFirst({
    where: { numero: NUM_AV },
  });
  check("avoir : validé (A_VERIFIER -> RECU)", av2.statut === "RECU");

  // Rentabilité : coût confirmé / estimé distingués
  await page.goto(BASE + "/rentabilite");
  check(
    "rentabilité : section coût matériel confirmé / à confirmer",
    (await page.locator("body").innerText()).includes(
      "coût confirmé et coût à confirmer",
    ),
  );

  // Vue mobile
  const { ctx: mob, page: pm } = await connexion("admin.test", {
    width: 390,
    height: 844,
  });
  for (const [chemin, nom] of [
    ["/livraisons", "livraisons"],
    ["/livraisons/nouvelle", "reception"],
    ["/avoirs", "avoirs"],
  ]) {
    await pm.goto(BASE + chemin);
    await pm.waitForLoadState("networkidle").catch(() => {});
    const debordement = await pm.evaluate(
      () => document.documentElement.scrollWidth > window.innerWidth + 2,
    );
    check(
      `mobile : ${chemin} sans défilement horizontal de la page`,
      !debordement,
    );
    await pm.screenshot({ path: path.join(OUT, `v2-${nom}-mobile.png`) });
  }
  await mob.close();
  await admin.close();

  // ---------- Chef d'équipe ----------
  const { ctx: chef, page: pc } = await connexion("chef.test");
  for (const p of [
    "/livraisons",
    "/livraisons/nouvelle",
    "/avoirs",
    "/rapprochement",
  ]) {
    await pc.goto(BASE + p);
    check(
      `chef : ${p} refusé (redirigé vers /depart-matin)`,
      new URL(pc.url()).pathname === "/depart-matin",
      `(${new URL(pc.url()).pathname})`,
    );
  }
  const doc = await db.documentFournisseur.findFirst();
  const r1 = await chef.request.get(BASE + "/api/documents/" + doc.id, {
    failOnStatusCode: false,
    maxRedirects: 0,
  });
  check(
    "chef : téléchargement de document refusé",
    r1.status() === 403,
    `(${r1.status()})`,
  );
  const r2 = await chef.request.post(BASE + "/api/documents/analyser", {
    failOnStatusCode: false,
    maxRedirects: 0,
    multipart: {
      file: { name: "x.txt", mimeType: "text/plain", buffer: Buffer.from("x") },
    },
  });
  check(
    "chef : analyse de document refusée",
    r2.status() === 403,
    `(${r2.status()})`,
  );
  await chef.close();

  // ---------- Anonyme ----------
  const anon = await browser.newContext();
  const a1 = await anon.request.get(BASE + "/api/documents/" + doc.id, {
    failOnStatusCode: false,
    maxRedirects: 0,
  });
  check("anonyme : document refusé", a1.status() === 401, `(${a1.status()})`);
  const a2 = await anon.request.get(BASE + "/livraisons", {
    failOnStatusCode: false,
    maxRedirects: 0,
  });
  check(
    "anonyme : /livraisons redirigé vers /login",
    [307, 308].includes(a2.status()) &&
      (a2.headers()["location"] || "").endsWith("/login"),
    `(${a2.status()})`,
  );
  await anon.close();
} finally {
  await browser.close();
  await db.$disconnect();
  fs.rmSync(tmp, { recursive: true, force: true });
}
console.log(
  echecs === 0
    ? `RESULTAT: ${total} contrôles, tous OK`
    : `RESULTAT: ${echecs} échec(s) sur ${total}`,
);
process.exit(echecs === 0 ? 0 : 1);
