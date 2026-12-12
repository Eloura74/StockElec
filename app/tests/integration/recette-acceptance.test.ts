import test, { after } from "node:test";
import assert from "node:assert/strict";
import {
  creerBonLivraison,
  validerBonLivraison,
  quantitesFacturees,
} from "../../src/lib/livraisons/reception";
import { appliquerRapprochements } from "../../src/lib/livraisons/facturation";
import {
  creerArticle,
  creerChantier,
  creerFacture,
  db,
  deconnecter,
  nbMouvements,
  stock,
  unique,
} from "./helpers";

after(async () => {
  await deconnecter();
});

const USER = "test.gerant";
const F = "Fournisseur Test Recette";

/**
 * RECETTE §16 — scénario métier complet sur base isolée.
 *
 * Stock initial : 10 disjoncteurs.
 * BL1 : +20 disjoncteurs. BL2 : +30 disjoncteurs.
 * BL3 : nouvel article, 5 contacteurs.
 * Départ chantier : -15 disjoncteurs.
 * Facture mensuelle : 50 disjoncteurs à 6,20 € + 5 contacteurs à 24,50 €.
 *
 * Attendus : stock disjoncteurs 45, contacteurs 5 ; aucun mouvement créé par
 * le rapprochement ; prix définitifs enregistrés ; historique conservé ;
 * aucun doublon.
 */
test("RECETTE 16 - bons de livraison -> stock -> facture mensuelle sans double entrée", async () => {
  // 0. État initial : article existant, 10 disjoncteurs en dépôt.
  const disj = await creerArticle({
    stockInitial: 10,
    fournisseur: F,
    prixUnitaire: 6.5,
  });
  assert.equal(await stock(disj.id), 10, "stock initial 10");

  const chantier = await creerChantier();

  // 1. BL1 : +20 disjoncteurs -> stock 30.
  const bl1 = await creerBonLivraison(
    db,
    {
      fournisseur: F,
      numero: unique("BL-R1"),
      lignes: [
        {
          reference: disj.reference,
          designation: "Disjoncteur 16A",
          quantiteRecue: 20,
          prixDocument: 6.5,
        },
      ],
    },
    USER,
  );
  const r1 = await validerBonLivraison(db, bl1.bonId, USER);
  assert.equal(r1.mouvementsCrees, 1);
  assert.equal(await stock(disj.id), 30, "10 + 20 = 30");

  // 2. BL2 : +30 disjoncteurs -> stock 60.
  const bl2 = await creerBonLivraison(
    db,
    {
      fournisseur: F,
      numero: unique("BL-R2"),
      lignes: [
        {
          reference: disj.reference,
          designation: "Disjoncteur 16A",
          quantiteRecue: 30,
        },
      ],
    },
    USER,
  );
  await validerBonLivraison(db, bl2.bonId, USER);
  assert.equal(await stock(disj.id), 60, "30 + 30 = 60");

  // 3. BL3 : nouvel article 5 contacteurs, créé à la validation.
  const refContacteur = unique("CONTACTEUR");
  const bl3 = await creerBonLivraison(
    db,
    {
      fournisseur: F,
      numero: unique("BL-R3"),
      lignes: [
        {
          reference: refContacteur,
          designation: "Contacteur jour/nuit 25A",
          quantiteRecue: 5,
          creerArticle: true,
        },
      ],
    },
    USER,
  );
  const r3 = await validerBonLivraison(db, bl3.bonId, USER);
  assert.equal(r3.articlesCrees, 1, "article contacteur créé à la validation");
  const cont = await db.article.findUniqueOrThrow({
    where: { reference: refContacteur },
  });
  assert.equal(await stock(cont.id), 5);
  // Prix absent du BL -> prix inconnu, jamais gratuit.
  const l3 = await db.ligneLivraison.findFirstOrThrow({
    where: { bonId: bl3.bonId },
  });
  assert.equal(l3.prixStatut, "PRIX_INCONNU");

  // 4. Sortie chantier : -15 disjoncteurs -> stock 45 (avant toute facture).
  await db.mouvement.create({
    data: {
      type: "Depart",
      quantite: 15,
      articleId: disj.id,
      chantierId: chantier.id,
      utilisateur: USER,
    },
  });
  assert.equal(await stock(disj.id), 45, "60 - 15 = 45");

  // 5. Facture mensuelle : 50 disj @ 6,20 € + 5 contacteurs @ 24,50 €.
  const mvAvant = {
    disj: await nbMouvements(disj.id),
    cont: await nbMouvements(cont.id),
  };
  const facture = await creerFacture({
    fournisseur: F,
    numero: unique("F-MENSUELLE"),
    lignes: [
      { reference: disj.reference, quantite: 50, prixUnitaire: 6.2 },
      { reference: cont.reference, quantite: 5, prixUnitaire: 24.5 },
    ],
  });

  // Rapprochement : ligne facture disj -> BL1 (20) + BL2 (30) ; ligne contacteurs -> BL3 (5).
  const lignesDisj = await db.ligneLivraison.findMany({
    where: { bonId: { in: [bl1.bonId, bl2.bonId] } },
    orderBy: { createdAt: "asc" },
  });
  assert.equal(lignesDisj.length, 2);
  const res = await appliquerRapprochements(
    db,
    [
      {
        ligneFactureId: facture.lignes[0].id,
        ligneLivraisonId: lignesDisj[0].id,
        quantite: 20,
        methode: "NUMERO_BL",
      },
      {
        ligneFactureId: facture.lignes[0].id,
        ligneLivraisonId: lignesDisj[1].id,
        quantite: 30,
        methode: "NUMERO_BL",
      },
      {
        ligneFactureId: facture.lignes[1].id,
        ligneLivraisonId: l3.id,
        quantite: 5,
        methode: "NUMERO_BL",
      },
    ],
    USER,
  );
  assert.equal(res.crees, 3, "3 rapprochements enregistrés");

  // 6. Vérifications finales.
  assert.equal(await stock(disj.id), 45, "stock final disjoncteurs = 45");
  assert.equal(await stock(cont.id), 5, "stock final contacteurs = 5");
  assert.equal(
    await nbMouvements(disj.id),
    mvAvant.disj,
    "aucun mouvement supplémentaire pour les disjoncteurs",
  );
  assert.equal(
    await nbMouvements(cont.id),
    mvAvant.cont,
    "aucun mouvement supplémentaire pour les contacteurs",
  );

  // Prix définitifs enregistrés sur chaque livraison (coûts provisoires régularisés).
  const l1 = await db.ligneLivraison.findUniqueOrThrow({
    where: { id: lignesDisj[0].id },
  });
  const l2 = await db.ligneLivraison.findUniqueOrThrow({
    where: { id: lignesDisj[1].id },
  });
  const l3b = await db.ligneLivraison.findUniqueOrThrow({
    where: { id: l3.id },
  });
  assert.equal(l1.prixFacture?.toFixed(4), "6.2000", "prix BL1 régularisé 6,20");
  assert.equal(l2.prixFacture?.toFixed(4), "6.2000", "prix BL2 régularisé 6,20");
  assert.equal(l3b.prixFacture?.toFixed(4), "24.5000", "prix contacteurs 24,50");
  assert.equal(l1.prixStatut, "PRIX_FACTURE");
  assert.equal(l2.prixStatut, "PRIX_FACTURE");
  assert.equal(l3b.prixStatut, "PRIX_FACTURE");

  // Quantités facturées par livraison.
  const fact = await quantitesFacturees(db, [
    lignesDisj[0].id,
    lignesDisj[1].id,
    l3.id,
  ]);
  assert.equal(fact.get(lignesDisj[0].id), 20);
  assert.equal(fact.get(lignesDisj[1].id), 30);
  assert.equal(fact.get(l3.id), 5);

  // Historique intégral des livraisons conservé.
  const bons = await db.bonLivraison.findMany({
    where: { id: { in: [bl1.bonId, bl2.bonId, bl3.bonId] } },
  });
  assert.equal(bons.length, 3);
  assert.ok(bons.every((b) => b.statut === "VALIDE"));

  // Aucun doublon : un second appel de validation ne crée rien.
  const rejeu = await validerBonLivraison(db, bl1.bonId, USER);
  assert.equal(rejeu.dejaValide, true);
  assert.equal(rejeu.mouvementsCrees, 0);
  assert.equal(await stock(disj.id), 45);
});
