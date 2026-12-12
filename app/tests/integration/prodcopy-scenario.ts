/**
 * Scénario de validation GO/NO-GO sur copie de production (base `prodcopy`).
 * Garde-fou identique aux tests : 127.0.0.1 + nom de base `prodcopy` uniquement.
 * Touche uniquement la copie locale isolée — jamais la production.
 *
 *   npx tsx tests/integration/prodcopy-scenario.ts
 */
import { PrismaClient } from "@prisma/client";
import {
  creerBonLivraison,
  validerBonLivraison,
} from "../../src/lib/livraisons/reception";
import { appliquerRapprochements } from "../../src/lib/livraisons/facturation";
import { stockDepot } from "../../src/lib/livraisons/db";

function ok(cond: boolean, msg: string) {
  if (!cond) throw new Error(`ECHEC : ${msg}`);
  console.log(`  OK  ${msg}`);
}

async function main() {
  const url = "postgresql://postgres:localcopy@127.0.0.1:5546/prodcopy";
  const u = new URL(url);
  if (u.hostname !== "127.0.0.1" || u.pathname !== "/prodcopy") {
    throw new Error(
      "Refus : ce scénario ne cible que la copie locale prodcopy.",
    );
  }
  const db = new PrismaClient({ datasources: { db: { url } } });
  const USER = "validation.prodcopy";
  const TAG = `PC-${Date.now().toString(36).toUpperCase()}`;

  const article = await db.article.findFirstOrThrow(); // vrai article prod copié
  const stockAvant = await stockDepot(db, article.id);
  const mvtAvant = await db.mouvement.count({
    where: { articleId: article.id },
  });
  const totAvant = await db.mouvement.count();
  console.log(
    `Article cible : ref=${article.reference} (anonyme), stock=${stockAvant}, mouvements=${mvtAvant}`,
  );

  // 1. BL +3 sur article réel -> stock + mouvement physique
  const bl = await creerBonLivraison(
    db,
    {
      fournisseur: "FOURNISSEUR TEST VALIDATION",
      numero: `${TAG}-BL1`,
      lignes: [
        {
          reference: article.reference,
          designation: article.designation,
          quantiteRecue: 3,
          prixDocument: 1.23,
        },
      ],
    },
    USER,
  );
  const v1 = await validerBonLivraison(db, bl.bonId, USER);
  ok(v1.mouvementsCrees === 1, "BL validé : 1 mouvement créé");
  ok(
    (await stockDepot(db, article.id)) === stockAvant + 3,
    `stock ${stockAvant} -> ${stockAvant + 3}`,
  );

  // 2. Rejeu de la même validation -> idempotent, aucun doublon
  const v2 = await validerBonLivraison(db, bl.bonId, USER);
  ok(
    v2.dejaValide === true && v2.mouvementsCrees === 0,
    "revalidation idempotente : 0 mouvement",
  );

  // 3. Facture mensuelle + rapprochement -> aucun mouvement de stock
  const fact = await db.factureFournisseur.create({
    data: {
      fournisseur: "FOURNISSEUR TEST VALIDATION",
      numeroFacture: `${TAG}-F1`,
      statutStock: "SANS_STOCK",
      lignes: {
        create: [
          {
            reference: article.reference,
            designation: article.designation,
            quantite: 3,
            prixUnitaire: 1.25,
          },
        ],
      },
    },
    include: { lignes: true },
  });
  const ligneLiv = await db.ligneLivraison.findFirstOrThrow({
    where: { bonId: bl.bonId },
  });
  const res = await appliquerRapprochements(
    db,
    [
      {
        ligneFactureId: fact.lignes[0].id,
        ligneLivraisonId: ligneLiv.id,
        quantite: 3,
        methode: "NUMERO_BL",
      },
    ],
    USER,
  );
  ok(res.crees === 1, "rapprochement enregistré");
  const mvtApres = await db.mouvement.count({
    where: { articleId: article.id },
  });
  ok(
    mvtApres === mvtAvant + 1,
    "rapprochement : aucun mouvement supplémentaire",
  );
  const ligneApres = await db.ligneLivraison.findUniqueOrThrow({
    where: { id: ligneLiv.id },
  });
  ok(ligneApres.prixStatut === "PRIX_FACTURE", "prix définitif enregistré");
  ok(
    ligneApres.prixFacture?.toFixed(2) === "1.25",
    "prix facture régularisé 1.25",
  );
  console.log(
    `Mouvements article : avant=${mvtAvant} après=${mvtApres} | Total base : avant=${totAvant} après=${await db.mouvement.count()}`,
  );
  await db.$disconnect();
  console.log("SCENARIO PRODCOPY : TOUT OK");
}

main().catch((e) => {
  console.error(e instanceof Error ? e.message : e);
  process.exit(1);
});
