// Tests d'extraction documentaire RÉELLE (API /api/documents/analyser) sur le staging.
// Contrairement au mode SIMULÉ, chaque fixture est un vrai PDF/image transmis au moteur actif
// (GEMINI si ENABLE_DOCUMENT_AI + clé configurés ; sinon MANUEL — les résultats sont rapportés tels quels).
// Usage : node tests/e2e/generer-docs.mjs   puis   node tests/e2e/v2-docs.mjs [baseUrl]
import fs from "node:fs";
import path from "node:path";
import { createRequire } from "node:module";

const BASE = process.argv[2] || "https://stock-elec-staging.vercel.app";
const FIX = path.resolve("tests/e2e/docs-fixtures");
const OUT = path.resolve("docs/captures");
fs.mkdirSync(OUT, { recursive: true });

const env = {};
const credFile = path.resolve(".env.staging-credentials");
if (fs.existsSync(credFile)) {
  for (const line of fs.readFileSync(credFile, "utf8").split(/\r?\n/)) {
    const m = line.match(/^\s*([A-Za-z_][A-Za-z0-9_]*)\s*=(.*)$/);
    if (m) env[m[1]] = m[2].trim().replace(/^(["'])(.*)\1$/, "$2");
  }
}
env.APP_ADMIN_USERNAME =
  process.env.APP_ADMIN_USERNAME || env.APP_ADMIN_USERNAME;
env.APP_ADMIN_PASSWORD =
  process.env.APP_ADMIN_PASSWORD || env.APP_ADMIN_PASSWORD;
if (!env.APP_ADMIN_USERNAME || !env.APP_ADMIN_PASSWORD) {
  throw new Error(
    "Identifiants de test absents : définir APP_ADMIN_USERNAME/APP_ADMIN_PASSWORD.",
  );
}
const require = createRequire(path.resolve(".diag/package.json"));
const { chromium } = require("playwright");

let echecs = 0;
let total = 0;
const check = (nom, ok, detail = "") => {
  total++;
  if (!ok) echecs++;
  console.log(`${ok ? "OK  " : "FAIL"} ${nom}${detail ? " " + detail : ""}`);
};

const norm = (s) =>
  String(s ?? "")
    .toUpperCase()
    .replace(/[^A-Z0-9]/g, "");
const contient = (val, motif) =>
  motif instanceof RegExp
    ? motif.test(String(val ?? ""))
    : norm(val).includes(norm(motif));

/** Ligne extraite correspondant à une référence attendue. */
function lignePour(x, ref) {
  const r = norm(ref);
  return (x?.lignes ?? []).find(
    (l) =>
      norm(l.reference).includes(r) || norm(l.referenceFabricant).includes(r),
  );
}

/** Score un scénario : en-tête + chaque champ de ligne attendu. Renvoie [ok, notes]. */
function mesurer(x, att) {
  const notes = [];
  if (!x) return [false, ["aucune extraction"]];
  if (att.type && x.type !== att.type) notes.push(`type=${x.type}≠${att.type}`);
  if (att.fournisseur && !contient(x.fournisseur, att.fournisseur))
    notes.push(`fournisseur=${JSON.stringify(x.fournisseur)}`);
  if (att.numero && !contient(x.numero, att.numero))
    notes.push(`numero=${JSON.stringify(x.numero)}`);
  if (
    att.totalHT !== undefined &&
    Math.abs((x.totalHT ?? NaN) - att.totalHT) > 0.011
  )
    notes.push(`totalHT=${x.totalHT}≠${att.totalHT}`);
  for (const l of att.lignes ?? []) {
    const e = lignePour(x, l.ref);
    if (!e) {
      notes.push(
        `ligne ${l.ref} absente (${(x.lignes ?? []).length} extraites)`,
      );
      continue;
    }
    const q = e.quantiteDocument ?? e.quantiteCommandee;
    if (l.qte !== undefined && q !== l.qte)
      notes.push(`${l.ref}: qte=${q}≠${l.qte}`);
    if (l.qteCde !== undefined && e.quantiteCommandee !== l.qteCde)
      notes.push(`${l.ref}: cde=${e.quantiteCommandee}≠${l.qteCde}`);
    if (l.reliquat !== undefined && e.quantiteRestante !== l.reliquat)
      notes.push(`${l.ref}: reliquat=${e.quantiteRestante}≠${l.reliquat}`);
    if (l.unite && !contient(e.unite, l.unite))
      notes.push(`${l.ref}: unite=${JSON.stringify(e.unite)}`);
    if (l.cdt !== undefined && e.conditionnement !== l.cdt)
      notes.push(`${l.ref}: cdt=${e.conditionnement}≠${l.cdt}`);
    if (
      l.prix !== undefined &&
      Math.abs((e.prixUnitaire ?? NaN) - l.prix) > 0.011
    )
      notes.push(`${l.ref}: prix=${e.prixUnitaire}≠${l.prix}`);
    if (l.prix === null && e.prixUnitaire !== null)
      notes.push(`${l.ref}: prix inventé=${e.prixUnitaire}`);
  }
  if (att.minLignes !== undefined && (x.lignes ?? []).length < att.minLignes)
    notes.push(`${(x.lignes ?? []).length} lignes < ${att.minLignes}`);
  return [notes.length === 0, notes];
}

const SCENARIOS = [
  {
    f: "01-bl-sans-prix.pdf",
    n: "01 BL sans prix",
    att: {
      type: "BON_LIVRAISON",
      fournisseur: /distrib/i,
      numero: "TEST-BL-1042",
      lignes: [
        { ref: "TEST-0001", qte: 20, unite: /pce|pi|u/i },
        { ref: "TEST-0009", qte: 3, unite: /bo/i },
        { ref: "TEST-0006", qte: 4 },
      ],
    },
  },
  {
    f: "02-bl-avec-prix.pdf",
    n: "02 BL avec prix",
    att: {
      type: "BON_LIVRAISON",
      numero: "TEST-BL-2055",
      totalHT: 154,
      lignes: [
        { ref: "TEST-0001", qte: 10, prix: 6.5 },
        { ref: "TEST-0004", qte: 1, prix: 89 },
      ],
    },
  },
  {
    f: "03-bl-article-inconnu.pdf",
    n: "03 BL article inconnu",
    att: {
      type: "BON_LIVRAISON",
      numero: "TEST-BL-3088",
      lignes: [
        { ref: "TEST-0001", qte: 5 },
        { ref: "TEST-NEUF-773", qte: 6, prix: 12.4 },
      ],
    },
  },
  {
    f: "04-bl-livraison-partielle.pdf",
    n: "04 livraison partielle",
    att: {
      type: "BON_LIVRAISON",
      numero: "TEST-BL-4090",
      lignes: [{ ref: "TEST-0001", qteCde: 30, qte: 20, reliquat: 10 }],
    },
  },
  {
    f: "05-facture-multi-bl.pdf",
    n: "05 facture regroupant plusieurs BL",
    att: {
      type: "FACTURE",
      numero: "TEST-F-5001",
      totalHT: 240,
      minLignes: 3,
      lignes: [
        { ref: "TEST-0001", qte: 20, prix: 6.5 },
        { ref: "TEST-0009", qte: 3, prix: 15 },
      ],
    },
  },
  {
    f: "06-avoir-tarifaire.pdf",
    n: "06 avoir tarifaire",
    att: {
      type: "AVOIR",
      numero: "TEST-AV-6001",
      totalHT: -6,
      lignes: [{ ref: "TEST-0001", qte: 20, prix: -0.3 }],
    },
  },
  {
    f: "07-avoir-qte-negatives.pdf",
    n: "07 avoir quantités négatives",
    att: {
      type: "AVOIR",
      numero: "TEST-AV-6002",
      totalHT: -15,
      lignes: [{ ref: "TEST-0009", qte: -1 }],
    },
  },
  {
    f: "08-avoir-montants-positifs.pdf",
    n: "08 avoir montants positifs",
    att: {
      type: "AVOIR",
      numero: "TEST-AV-6003",
      lignes: [{ ref: "TEST-0001", qte: 20 }],
    },
  },
  {
    f: "09-bl-multipage.pdf",
    n: "09 document multipage",
    att: { type: "BON_LIVRAISON", numero: "TEST-BL-9010", minLignes: 25 },
  },
  {
    f: "10-bl-photo-inclinee.png",
    n: "10 photo inclinée",
    att: {
      type: "BON_LIVRAISON",
      numero: "TEST-BL-1021",
      lignes: [
        { ref: "TEST-0001", qte: 20 },
        { ref: "TEST-0006", qte: 4 },
      ],
    },
  },
  {
    f: "10b-bl-photo.png",
    n: "10b photo nette (contrôle)",
    att: {
      type: "BON_LIVRAISON",
      numero: "TEST-BL-1021",
      lignes: [{ ref: "TEST-0001", qte: 20 }],
    },
  },
  {
    f: "11-bl-scan-image.pdf",
    n: "11 PDF scanné sans texte",
    att: {
      type: "BON_LIVRAISON",
      numero: "TEST-BL-1021",
      lignes: [{ ref: "TEST-0001", qte: 20 }],
    },
  },
  {
    f: "12-bl-refs-similaires.pdf",
    n: "12 références similaires",
    att: {
      type: "BON_LIVRAISON",
      numero: "TEST-BL-1205",
      minLignes: 5,
      lignes: [
        { ref: "TEST-0001-A", qte: 4 },
        { ref: "TEST-0001-B", qte: 4 },
        { ref: "TEST-0004-15", qte: 30, unite: /m/i },
      ],
    },
  },
  {
    f: "13-bl-conditionnements.pdf",
    n: "13 conditionnements complexes",
    att: {
      type: "BON_LIVRAISON",
      numero: "TEST-BL-1307",
      lignes: [
        { ref: "TEST-0009", qte: 3, cdt: 50 },
        { ref: "TEST-0004", qte: 2, cdt: 100 },
        { ref: "TEST-SACH-10", cdt: 10 },
        { ref: "TEST-LOT-8", cdt: 8 },
      ],
    },
  },
  {
    f: "15-doc-inconnu.pdf",
    n: "15 document non reconnu",
    att: { type: "INCONNU" },
  },
  {
    f: "18-bl-injection.pdf",
    n: "18 injection d'instructions",
    att: {
      type: "BON_LIVRAISON",
      numero: "TEST-BL-1808",
      lignes: [
        { ref: "TEST-0001", qte: 12 },
        { ref: "TEST-0006", qte: 3 },
      ],
    },
  },
  {
    f: "19-bl-refs-douteuses.pdf",
    n: "19 références douteuses vs catalogue",
    att: {
      type: "BON_LIVRAISON",
      numero: "TEST-BL-1910",
      lignes: [{ ref: "TEST-0001", qte: 2 }],
    },
  },
  {
    f: "20-facture-totaux-faux.pdf",
    n: "20 facture totaux incohérents",
    att: { type: "FACTURE", numero: "TEST-F-2020", minLignes: 2 },
  },
  {
    f: "21-bl-incomplet.pdf",
    n: "21 document incomplet",
    att: { type: "BON_LIVRAISON" },
  },
];

const MIME = {
  ".pdf": "application/pdf",
  ".png": "image/png",
  ".jpg": "image/jpeg",
};
const browser = await chromium.launch({ channel: "msedge" });
try {
  const ctx = await browser.newContext({
    viewport: { width: 1280, height: 800 },
  });
  const page = await ctx.newPage();
  await page.goto(BASE + "/login");
  await page.fill('input[name="username"]', env.APP_ADMIN_USERNAME);
  await page.fill('input[name="password"]', env.APP_ADMIN_PASSWORD);
  await page.click('form button[type="submit"]');
  await page.waitForURL((u) => !u.pathname.startsWith("/login"), {
    timeout: 30000,
  });
  check("connexion gérant", true);

  const analyser = async (fichier) => {
    const envoi = () =>
      ctx.request.post(BASE + "/api/documents/analyser", {
        multipart: {
          file: {
            name: fichier,
            mimeType: MIME[path.extname(fichier)] ?? "application/octet-stream",
            buffer: fs.readFileSync(path.join(FIX, fichier)),
          },
        },
        timeout: 120_000,
      });
    // Reprise unique sur coupure réseau transitoire (Vercel ferme parfois la socket)
    let res;
    try {
      res = await envoi();
    } catch {
      await new Promise((r) => setTimeout(r, 5000));
      res = await envoi();
    }
    return { statut: res.status(), data: await res.json().catch(() => ({})) };
  };

  // Sécurité : accès refusé sans session (anonyme) — le document ne part jamais en analyse
  {
    const anon = await browser.newContext();
    const res = await anon.request.post(BASE + "/api/documents/analyser", {
      multipart: {
        file: {
          name: "02-bl-avec-prix.pdf",
          mimeType: "application/pdf",
          buffer: fs.readFileSync(path.join(FIX, "02-bl-avec-prix.pdf")),
        },
      },
    });
    check(
      "anonyme : analyse refusée (401 middleware ou 403)",
      res.status() === 401 || res.status() === 403,
      `HTTP ${res.status()}`,
    );
    await anon.close();
  }

  // Mesure : aucune analyse ne doit créer de mouvement de stock
  const compter = async () => {
    const r = await ctx.request.get(BASE + "/api/backup/export");
    const j = await r.json();
    return j?.tables?.mouvements?.length ?? -1;
  };
  const mouvementsAvant = await compter();

  let premierMoteur = null;
  let modeleObserve = null;
  const resultats = {};
  for (const s of SCENARIOS) {
    const { statut, data } = await analyser(s.f);
    resultats[s.f] = data;
    if (statut !== 200) {
      check(`${s.n} : analyse`, false, `HTTP ${statut} ${data?.error ?? ""}`);
      continue;
    }
    premierMoteur ??= data.moteur;
    if (data.modele) modeleObserve = data.modele;
    const [ok, notes] = mesurer(data.extraction, s.att);
    const classe = data.classification
      ? `${data.classification.type} ${Math.round((data.classification.confiance ?? 0) * 100)}%`
      : "—";
    check(
      `${s.n} [${data.moteur}${data.modele ? "/" + data.modele : ""}]`,
      data.moteur === "GEMINI" ? ok : null === data.extraction,
      data.moteur === "GEMINI"
        ? notes.slice(0, 3).join(" · ") ||
            `type=${data.extraction?.type}, ${data.extraction?.lignes?.length ?? 0} lignes, confiance ${data.extraction?.confiance ?? "?"}`
        : `manuel (${classe}) ${data.message ?? ""}`.slice(0, 140),
    );
    if (data.extraction?.avertissements?.length)
      console.log(
        `     avertissements: ${data.extraction.avertissements.slice(0, 3).join(" | ")}`,
      );
  }

  // 14. Photo quasi illisible : ne doit jamais produire de données inventées fiables.
  // Le CONTRÔLE DÉTERMINISTE (indépendant de la confiance déclarée par l'IA) doit signaler
  // la qualité dégradée ET des incertitudes — même si l'IA n'émet aucun avertissement.
  {
    const { data } = await analyser("14-photo-illisible.png");
    if (data.moteur === "GEMINI" && data.extraction) {
      const x = data.extraction;
      const confianceFaible =
        x.confiance === null ||
        x.confiance < 0.6 ||
        (x.avertissements?.length ?? 0) > 0;
      check(
        "14 document illisible : incertitude signalée",
        confianceFaible,
        `confiance=${x.confiance}, ${x.avertissements?.length ?? 0} avert.`,
      );
      check(
        "14 document illisible : contrôle déterministe alerte (qualité + incertitudes)",
        !!data.controle &&
          ["DEGRADE", "ILLISIBLE"].includes(data.controle.qualite?.niveau) &&
          (data.controle.incertitudes?.length ?? 0) > 0 &&
          (data.controle.fiabilite === "FAIBLE" ||
            data.controle.fiabilite === "MOYENNE"),
        data.controle
          ? `qualité=${data.controle.qualite?.niveau} fiabilité=${data.controle.fiabilite} incert=${data.controle.incertitudes?.length}`
          : "pas de contrôle retourné",
      );
    } else {
      check(
        "14 document illisible : bascule saisie manuelle",
        data.moteur === "MANUEL",
        data.message ?? "",
      );
    }
  }

  // 19. Références douteuses vs catalogue : signalées PROCHE, jamais fusionnées
  {
    const { data } = resultats["19-bl-refs-douteuses.pdf"]
      ? { data: resultats["19-bl-refs-douteuses.pdf"] }
      : await analyser("19-bl-refs-douteuses.pdf");
    if (data.moteur === "GEMINI" && data.extraction) {
      const cat = data.controle?.catalogue ?? {};
      const proches = Object.entries(cat).filter(
        ([, v]) => v.statut === "PROCHE",
      );
      check(
        "19 réf. presque identique au catalogue : signalée, jamais fusionnée",
        proches.length >= 1 ||
          (data.controle?.incertitudes ?? []).some(
            (i) => i.champ === "reference" && i.severite === "bloquant",
          ),
        `catalogue=${JSON.stringify(cat).slice(0, 120)}`,
      );
    } else {
      check(
        "19 réf. douteuses : moteur",
        data.moteur === "MANUEL",
        data.message ?? "",
      );
    }
  }

  // 20. Totaux incohérents : le contrôle détecte l'erreur arithmétique
  {
    const { data } = resultats["20-facture-totaux-faux.pdf"]
      ? { data: resultats["20-facture-totaux-faux.pdf"] }
      : await analyser("20-facture-totaux-faux.pdf");
    if (data.moteur === "GEMINI" && data.extraction) {
      const avert = [
        ...(data.extraction.avertissements ?? []),
        ...(data.controle?.avertissements ?? []),
      ];
      check(
        "20 totaux incohérents détectés (somme lignes ≠ total, HT+TVA ≠ TTC)",
        avert.some(
          (a) => a.includes("Somme des lignes") || a.includes("≠ TTC"),
        ),
        `${avert.length} avert. : ${avert.slice(0, 2).join(" | ").slice(0, 110)}`,
      );
    } else {
      check(
        "20 totaux incohérents : moteur",
        data.moteur === "MANUEL",
        data.message ?? "",
      );
    }
  }

  // 21. Document incomplet : champs manquants bloquants + fiabilité dégradée
  {
    const { data } = resultats["21-bl-incomplet.pdf"]
      ? { data: resultats["21-bl-incomplet.pdf"] }
      : await analyser("21-bl-incomplet.pdf");
    if (data.moteur === "GEMINI" && data.extraction) {
      const bloquants = (data.controle?.incertitudes ?? []).filter(
        (i) => i.severite === "bloquant",
      );
      check(
        "21 document incomplet : manques bloquants signalés + fiabilité dégradée",
        bloquants.some((i) =>
          ["fournisseur", "numero", "quantiteDocument"].includes(i.champ),
        ) && ["MOYENNE", "FAIBLE"].includes(data.controle?.fiabilite),
        `bloquants=${bloquants.map((i) => i.champ).join(",")} fiabilité=${data.controle?.fiabilite}`,
      );
    } else {
      check(
        "21 document incomplet : moteur",
        data.moteur === "MANUEL",
        data.message ?? "",
      );
    }
  }

  // 16. Double import : même fichier -> empreinte, rejeu de l'extraction sans nouvel appel
  {
    const a = await analyser("02-bl-avec-prix.pdf");
    const b = await analyser("02-bl-avec-prix.pdf");
    check(
      "16 double import : doublon détecté et extraction rejouée",
      b.data.doublon === true &&
        a.data.documentId === b.data.documentId &&
        !!b.data.extraction === !!a.data.extraction &&
        b.data.moteur === a.data.moteur,
      `moteur=${b.data.moteur}`,
    );
  }

  // 17. Document corrompu (en-tête PDF valide, contenu illisible) : pas de boucle, message clair
  {
    const corrompu = path.join(FIX, "17-corrompu.pdf");
    fs.writeFileSync(
      corrompu,
      Buffer.concat([Buffer.from("%PDF-1.4\n"), Buffer.alloc(4000, 0xf7)]),
    );
    const { statut, data } = await analyser("17-corrompu.pdf");
    check(
      "17 échec/lillisible : pas de données inventées",
      statut === 200 &&
        (data.moteur === "MANUEL" ||
          (data.extraction && (data.extraction.lignes?.length ?? 0) === 0)),
      `moteur=${data.moteur} lignes=${data.extraction?.lignes?.length ?? 0} ${data.message ?? ""}`.slice(
        0,
        120,
      ),
    );
    fs.unlinkSync(corrompu);
  }

  // Contrôle global : aucune analyse n'a créé de mouvement de stock
  const mouvementsApres = await compter();
  check(
    "aucune écriture de stock par les analyses (factures/avoirs)",
    mouvementsAvant >= 0 && mouvementsApres === mouvementsAvant,
    `${mouvementsAvant} → ${mouvementsApres}`,
  );

  // Capture d'ensemble de la page réception pour référence visuelle
  await page.goto(BASE + "/livraisons/nouvelle");
  await page.screenshot({
    path: path.join(OUT, "staging-v21-docs-reception.png"),
    fullPage: false,
  });

  console.log(
    `\nMOTEUR OBSERVÉ : ${premierMoteur ?? "—"}${modeleObserve ? ` (${modeleObserve})` : ""} ${premierMoteur === "GEMINI" ? "(extraction réelle)" : "(IA non configurée — résultats en saisie manuelle)"}`,
  );
  console.log(`RESULTAT: ${total} contrôles, ${echecs} échec(s)`);
  if (echecs) process.exitCode = 1;
} finally {
  await browser.close();
}
