import test, { after } from "node:test";
import assert from "node:assert/strict";
import {
  creerBonLivraison,
  validerBonLivraison,
} from "../../src/lib/livraisons/reception";
import { appliquerRapprochements } from "../../src/lib/livraisons/facturation";
import { ErreurMetier } from "../../src/lib/livraisons/db";
import {
  declarerAvoirAttendu,
  enregistrerAvoir,
  enregistrerRetourFournisseur,
  imputerAvoir,
  validerAvoir,
} from "../../src/lib/avoirs/service";
import {
  creerArticle,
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
const F = "Fournisseur Test Sonepar";

const refus = async (fn: () => Promise<unknown>, code: string) => {
  await assert.rejects(
    fn,
    (e: unknown) => e instanceof ErreurMetier && e.code === code,
    `attendu ${code}`,
  );
};

async function receptionner(articleRef: string, quantite: number) {
  const c = await creerBonLivraison(
    db,
    {
      fournisseur: F,
      numero: unique("BL"),
      lignes: [
        {
          reference: articleRef,
          designation: "x",
          quantiteRecue: quantite,
          prixDocument: 4.5,
        },
      ],
    },
    USER,
  );
  await validerBonLivraison(db, c.bonId, USER);
  return c.bonId;
}

test("TEST 09 - avoir financier de 50 € HT (erreur tarifaire) : coût net -50 €, stock inchangé", async () => {
  const a = await creerArticle();
  await receptionner(a.reference, 100);
  const f = await creerFacture({
    fournisseur: F,
    numero: unique("F"),
    lignes: [{ reference: a.reference, quantite: 100, prixUnitaire: 4.82 }],
  });
  const avant = await nbMouvements(a.id);

  const r = await enregistrerAvoir(
    db,
    {
      fournisseur: F,
      numero: unique("AV"),
      categorie: "CORRECTION_TARIFAIRE",
      motif: "Erreur de prix",
      totalHT: -50,
      lignes: [
        {
          reference: a.reference,
          designation: "Régularisation prix",
          montantHT: -50,
          ligneFactureId: f.lignes[0].id,
        },
      ],
      numeroFactureOrigine: f.numeroFacture,
    },
    USER,
  );
  assert.equal(r.doublon, false);
  const avoir = await db.avoirFournisseur.findUniqueOrThrow({
    where: { id: r.avoirId },
  });
  assert.equal(
    avoir.totalHT.toFixed(2),
    "50.00",
    "montant stocké positif malgré la présentation négative",
  );
  assert.equal(avoir.signeSource, "NEGATIF");
  assert.equal(avoir.factureOrigineId, f.id);

  await refus(
    () =>
      imputerAvoir(db, r.avoirId, { ligneFactureId: f.lignes[0].id }, 50, USER),
    "AVOIR_NON_VALIDE",
  );
  await validerAvoir(db, r.avoirId, USER);
  const imp = await imputerAvoir(
    db,
    r.avoirId,
    { ligneFactureId: f.lignes[0].id },
    50,
    USER,
  );
  assert.equal(imp.statut, "RAPPROCHE");
  assert.equal(imp.reste.toFixed(2), "0.00");
  assert.equal(
    await stock(a.id),
    100,
    "un avoir financier ne modifie jamais le stock",
  );
  assert.equal(await nbMouvements(a.id), avant);
  const ligne = await db.ligneFactureFournisseur.findUniqueOrThrow({
    where: { id: f.lignes[0].id },
  });
  assert.equal(ligne.statutAvoir, "AVOIR_RECU");
  assert.equal(ligne.montantAvoir, 50);
});

test("TEST 10 - avoir avec retour physique : 100 reçus, 10 retournés = 90 ; l'avoir associé ne retire rien de plus", async () => {
  const a = await creerArticle();
  await receptionner(a.reference, 100);
  const cle = unique("RET");
  const ret = await enregistrerRetourFournisseur(
    db,
    {
      fournisseur: F,
      articleId: a.id,
      quantite: 10,
      motif: "Matériel défectueux",
      cleIdempotence: cle,
    },
    USER,
  );
  assert.equal(ret.dejaEnregistre, false);
  assert.equal(await stock(a.id), 90);
  const rejeu = await enregistrerRetourFournisseur(
    db,
    { fournisseur: F, articleId: a.id, quantite: 10, cleIdempotence: cle },
    USER,
  );
  assert.equal(rejeu.dejaEnregistre, true);
  assert.equal(
    await stock(a.id),
    90,
    "rejeu du même retour : aucune seconde sortie",
  );

  const avant = await nbMouvements(a.id);
  const av = await enregistrerAvoir(
    db,
    {
      fournisseur: F,
      numero: unique("AV"),
      categorie: "RETOUR_PHYSIQUE",
      totalHT: 45,
      lignes: [
        {
          reference: a.reference,
          designation: "Retour",
          quantite: 10,
          montantHT: 45,
          retourId: ret.retourId,
        },
      ],
      retourIds: [ret.retourId],
    },
    USER,
  );
  assert.equal(av.retourPhysiqueAConfirmer, false);
  await validerAvoir(db, av.avoirId, USER);
  assert.equal(
    await stock(a.id),
    90,
    "l'avoir rapproché du retour n'effectue aucune seconde sortie",
  );
  assert.equal(await nbMouvements(a.id), avant);
  const r = await db.retourFournisseur.findUniqueOrThrow({
    where: { id: ret.retourId },
  });
  assert.equal(r.avoirId, av.avoirId);
  assert.equal(r.statutAvoir, "AVOIR_RECU");

  await refus(
    () =>
      enregistrerRetourFournisseur(
        db,
        {
          fournisseur: F,
          articleId: a.id,
          quantite: 500,
          cleIdempotence: unique("RET"),
        },
        USER,
      ),
    "STOCK_INSUFFISANT",
  );
  assert.equal(
    await stock(a.id),
    90,
    "sortie incohérente avec l'état du stock refusée",
  );
});

test("TEST 10 bis - avoir de retour physique sans retour enregistré : aucune sortie automatique, confirmation distincte exigée", async () => {
  const a = await creerArticle();
  await receptionner(a.reference, 20);
  const avant = await nbMouvements(a.id);
  const av = await enregistrerAvoir(
    db,
    {
      fournisseur: F,
      numero: unique("AV"),
      categorie: "RETOUR_PHYSIQUE",
      totalHT: 30,
      lignes: [
        {
          reference: a.reference,
          designation: "Retour annoncé",
          quantite: 5,
          montantHT: 30,
        },
      ],
    },
    USER,
  );
  assert.equal(av.retourPhysiqueAConfirmer, true);
  await refus(() => validerAvoir(db, av.avoirId, USER), "RETOUR_NON_CONFIRME");
  assert.equal(
    await nbMouvements(a.id),
    avant,
    "aucun mouvement créé par l'import d'un avoir",
  );
  assert.equal(await stock(a.id), 20);
});

test("TEST 14 - doublon d'avoir : même avoir importé deux fois = un seul enregistrement ; jamais de double régularisation", async () => {
  const a = await creerArticle();
  await receptionner(a.reference, 10);
  const f = await creerFacture({
    fournisseur: F,
    numero: unique("F"),
    lignes: [{ reference: a.reference, quantite: 10, prixUnitaire: 20 }],
  });
  const numero = unique("AV");
  const entree = {
    fournisseur: F,
    numero,
    categorie: "REMISE_COMMERCIALE" as const,
    totalHT: 40,
    lignes: [{ reference: a.reference, designation: "Remise", montantHT: 40 }],
  };
  const r1 = await enregistrerAvoir(db, entree, USER);
  const r2 = await enregistrerAvoir(
    db,
    { ...entree, numero: numero.toLowerCase() },
    USER,
  );
  assert.equal(r1.doublon, false);
  assert.equal(r2.doublon, true);
  assert.equal(r2.avoirId, r1.avoirId);
  const cree = await db.avoirFournisseur.findUniqueOrThrow({
    where: { id: r1.avoirId },
  });
  assert.equal(
    await db.avoirFournisseur.count({
      where: { fournisseurCle: cree.fournisseurCle, numeroCle: cree.numeroCle },
    }),
    1,
  );

  await validerAvoir(db, r1.avoirId, USER);
  await imputerAvoir(
    db,
    r1.avoirId,
    { ligneFactureId: f.lignes[0].id },
    25,
    USER,
  );
  await refus(
    () =>
      imputerAvoir(
        db,
        r1.avoirId,
        { ligneFactureId: f.lignes[0].id },
        15,
        USER,
      ),
    "DOUBLE_IMPUTATION",
  );
  await refus(
    () => imputerAvoir(db, r1.avoirId, { factureId: f.id }, 16, USER),
    "DEPASSE_AVOIR",
  );
  const ok = await imputerAvoir(db, r1.avoirId, { factureId: f.id }, 15, USER);
  assert.equal(ok.statut, "RAPPROCHE");
  await refus(
    () => imputerAvoir(db, r1.avoirId, { factureId: f.id }, 1, USER),
    "DOUBLE_IMPUTATION",
  );
  const total = await db.imputationAvoir.aggregate({
    where: { avoirId: r1.avoirId },
    _sum: { montant: true },
  });
  assert.equal(
    total._sum.montant?.toFixed(2),
    "40.00",
    "jamais plus que le montant de l'avoir",
  );
});

test("TEST 14 bis - imputations simultanées : le total ne dépasse jamais le montant de l'avoir", async () => {
  const a = await creerArticle();
  await receptionner(a.reference, 10);
  const f1 = await creerFacture({
    fournisseur: F,
    numero: unique("F"),
    lignes: [{ reference: a.reference, quantite: 10, prixUnitaire: 20 }],
  });
  const f2 = await creerFacture({
    fournisseur: F,
    numero: unique("F"),
    lignes: [{ reference: a.reference, quantite: 10, prixUnitaire: 20 }],
  });
  const r = await enregistrerAvoir(
    db,
    {
      fournisseur: F,
      numero: unique("AV"),
      categorie: "REMISE_COMMERCIALE",
      totalHT: 50,
      lignes: [
        { reference: a.reference, designation: "Remise", montantHT: 50 },
      ],
    },
    USER,
  );
  await validerAvoir(db, r.avoirId, USER);
  const res = await Promise.allSettled([
    imputerAvoir(db, r.avoirId, { ligneFactureId: f1.lignes[0].id }, 40, USER),
    imputerAvoir(db, r.avoirId, { ligneFactureId: f2.lignes[0].id }, 40, USER),
  ]);
  assert.equal(res.filter((x) => x.status === "fulfilled").length, 1);
  const total = await db.imputationAvoir.aggregate({
    where: { avoirId: r.avoirId },
    _sum: { montant: true },
  });
  assert.equal(total._sum.montant?.toFixed(2), "40.00");
});

test("avoir attendu puis honoré par le document reçu ; montants positifs, signe mixte signalé", async () => {
  const att = await declarerAvoirAttendu(
    db,
    {
      fournisseur: F,
      montantAttendu: 32,
      motif: "Hausse tarifaire constatée",
      categorie: "CORRECTION_TARIFAIRE",
    },
    USER,
  );
  const avant = await db.avoirFournisseur.findUniqueOrThrow({
    where: { id: att.id },
  });
  assert.equal(avant.statut, "ATTENDU");
  const recu = await enregistrerAvoir(
    db,
    {
      fournisseur: F,
      numero: unique("AV"),
      avoirAttenduId: att.id,
      categorie: "CORRECTION_TARIFAIRE",
      totalHT: "32,00",
      lignes: [{ reference: "X", designation: "Régul", montantHT: "(32,00)" }],
    },
    USER,
  );
  assert.equal(
    recu.avoirId,
    att.id,
    "l'avoir attendu est honoré, pas dupliqué",
  );
  const apres = await db.avoirFournisseur.findUniqueOrThrow({
    where: { id: att.id },
  });
  assert.equal(apres.statut, "A_VERIFIER");
  assert.equal(apres.montantAttendu?.toFixed(2), "32.00");
  assert.equal(apres.totalHT.toFixed(2), "32.00");

  const mixte = await enregistrerAvoir(
    db,
    {
      fournisseur: F,
      numero: unique("AV"),
      totalHT: -20,
      lignes: [
        { reference: "A", designation: "a", montantHT: -50 },
        { reference: "B", designation: "b", montantHT: 30 },
      ],
    },
    USER,
  );
  assert.ok(mixte.anomalies.some((m) => /signes mélangés/.test(m)));
  const m = await db.avoirFournisseur.findUniqueOrThrow({
    where: { id: mixte.avoirId },
  });
  assert.equal(m.signeSource, "MIXTE");
});

test("avoir sur facture rapprochée : montant imputé borné par la valeur de la ligne", async () => {
  const a = await creerArticle();
  const bonId = await receptionner(a.reference, 5);
  const f = await creerFacture({
    fournisseur: F,
    numero: unique("F"),
    lignes: [{ reference: a.reference, quantite: 5, prixUnitaire: 10 }],
  });
  const l = await db.ligneLivraison.findFirstOrThrow({ where: { bonId } });
  await appliquerRapprochements(
    db,
    [
      {
        ligneFactureId: f.lignes[0].id,
        ligneLivraisonId: l.id,
        quantite: 5,
        methode: "REFERENCE",
      },
    ],
    USER,
  );
  const r = await enregistrerAvoir(
    db,
    {
      fournisseur: F,
      numero: unique("AV"),
      categorie: "AUTRE",
      totalHT: 80,
      lignes: [{ reference: a.reference, designation: "x", montantHT: 80 }],
    },
    USER,
  );
  await validerAvoir(db, r.avoirId, USER);
  await refus(
    () =>
      imputerAvoir(db, r.avoirId, { ligneFactureId: f.lignes[0].id }, 60, USER),
    "DEPASSE_LIGNE",
  );
  assert.equal(await stock(a.id), 5);
});
