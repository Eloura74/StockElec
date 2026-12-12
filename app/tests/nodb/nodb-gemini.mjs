// Validation RÉELLE du moteur Gemini — 5 contrôles sur documents synthétiques.
// Prérequis : GEMINI_API_KEY dédiée aux tests (JAMAIS la clé de production) et
// ENABLE_DOCUMENT_AI=true dans l'environnement du serveur isolé ou de ce script.
//
// Usage (copie isolée) : GEMINI_API_KEY=... ENABLE_DOCUMENT_AI=true tsx nodb-gemini.mjs
// Aucun secret n'est lu depuis un fichier ni affiché.
import { PrismaClient } from "@prisma/client";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";

const prisma = new PrismaClient();
const ok = (n, c, x = "") =>
  console.log(`${c ? "PASS" : "FAIL"}  ${n}${x ? " — " + x : ""}`);
const here = dirname(fileURLToPath(import.meta.url));
const FIX = join(here, "..", "e2e", "docs-fixtures");

if (!process.env.GEMINI_API_KEY) {
  console.log("BLOQUÉ : GEMINI_API_KEY absente — fournir une clé de TEST dédiée");
  console.log("(variable d'environnement jetable, jamais la clé de production).");
  process.exit(2);
}
process.env.ENABLE_DOCUMENT_AI = "true";
const { analyserDocument } = await import("../../src/lib/documents/moteur.ts");

const catalogue = [
  { id: "a1", reference: "TEST-REF-001", designation: "Disjoncteur test 20A", codeBarre: null, referenceFournisseur: "F-TEST-001", fournisseur: "TEST", prixUnitaire: 12.5 },
];
const doc = async (f, mime) => analyserDocument({ octets: readFileSync(join(FIX, f)), mime, catalogue });
const counts = async () => ({
  mv: await prisma.mouvement.count(),
  f: await prisma.factureFournisseur.count(),
});

// 1. BL PDF lisible
const avant = await counts();
const bl = await doc("02-bl-avec-prix.pdf", "application/pdf");
ok("BL PDF : moteur GEMINI réel", bl?.moteur === "GEMINI" || bl?.moteur === "gemini", `moteur=${bl?.moteur}`);
ok("BL PDF : type BON_LIVRAISON", bl?.extraction?.type === "BON_LIVRAISON", bl?.extraction?.type);
ok("BL PDF : lignes extraites", (bl?.extraction?.lignes?.length ?? 0) > 0, `${bl?.extraction?.lignes?.length ?? 0} lignes`);

// 2. BL photographié
const photo = await doc("10-bl-photo-inclinee.png", "image/png");
ok("BL photo : extraction réalisée", !!photo?.extraction && photo.moteur !== "MANUEL", `moteur=${photo?.moteur}`);

// 3. Facture d'avoir
const av = await doc("06-avoir-tarifaire.pdf", "application/pdf");
ok("Avoir : type AVOIR reconnu", av?.extraction?.type === "AVOIR", av?.extraction?.type);

// 4. Document flou → qualité dégradée/incertitudes
const flou = await doc("11-photo-illisible.png", "image/png");
const qualiteBas = flou?.qualite?.note === "DEGRADEE" || flou?.qualite?.note === "MAUVAISE" ||
  (flou?.controle?.incertitudes?.length ?? 0) > 0 || (flou?.avertissements?.length ?? 0) > 0;
ok("Document flou : qualité dégradée signalée", qualiteBas, `note=${flou?.qualite?.note} avert=${flou?.avertissements?.length ?? 0}`);

// 5. Zéro écriture métier
const apres = await counts();
ok("0 écriture après 4 analyses", apres.mv === avant.mv && apres.f === avant.f, `mv ${avant.mv}→${apres.mv} factures ${avant.f}→${apres.f}`);

await prisma.$disconnect();
console.log("--- FIN GEMINI ---");
