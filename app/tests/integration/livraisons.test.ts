import test, { after } from "node:test";
import assert from "node:assert/strict";
import { calculerStocksDepuisAgregats } from "../../src/lib/stockUtils";
import { creerBonLivraison, validerBonLivraison, annulerBonLivraison, quantitesFacturees, type BonEntree } from "../../src/lib/livraisons/reception";
import { appliquerRapprochements, annulerRapprochement, confirmerReceptionFacture } from "../../src/lib/livraisons/facturation";
import { ErreurMetier } from "../../src/lib/livraisons/db";
import { creerArticle, creerChantier, creerFacture, db, deconnecter, nbMouvements, stock, stockChantier, unique } from "./helpers";

after(async () => {
  await deconnecter();
});

const USER = "test.gerant";
const F = "Fournisseur Test Rexel";

async function bonSimple(articleRef: string, quantite: number, extra: Partial<BonEntree> = {}, ligne: Partial<BonEntree["lignes"][number]> = {}) {
  const numero = unique("BL");
  const c = await creerBonLivraison(
    db,
    { fournisseur: F, numero, lignes: [{ reference: articleRef, designation: "Désignation test", quantiteRecue: quantite, ...ligne }], ...extra },
    USER,
  );
  return { numero, ...c };
}

const refus = async (fn: () => Promise<unknown>, code: string) => {
  await assert.rejects(fn, (e: unknown) => e instanceof ErreurMetier && e.code === code, `attendu ${code}`);
};

test("TEST 01 - réception simple : stock 0 -> 100", async () => {
  const a = await creerArticle();
  const b = await bonSimple(a.reference, 100);
  assert.equal(await stock(a.id), 0, "brouillon : aucun mouvement");
  const r = await validerBonLivraison(db, b.bonId, USER);
  assert.equal(r.mouvementsCrees, 1);
  assert.equal(await stock(a.id), 100);
});

test("TEST 02 + 03 - départ avant facturation, puis facture : stock reste à 70, aucun mouvement ajouté", async () => {
  const a = await creerArticle();
  const ch = await creerChantier();
  const b = await bonSimple(a.reference, 100);
  await validerBonLivraison(db, b.bonId, USER);
  await db.mouvement.create({ data: { type: "Depart", quantite: 30, articleId: a.id, chantierId: ch.id } });
  assert.equal(await stock(a.id), 70);

  const avant = await nbMouvements(a.id);
  const facture = await creerFacture({ fournisseur: F, numero: unique("F"), lignes: [{ reference: a.reference, quantite: 100, prixUnitaire: 4.5 }] });
  const lignes = await db.ligneLivraison.findMany({ where: { bonId: b.bonId } });
  const res = await appliquerRapprochements(db, [{ ligneFactureId: facture.lignes[0].id, ligneLivraisonId: lignes[0].id, quantite: 100, methode: "REFERENCE" }], USER);
  assert.equal(res.crees, 1);
  assert.equal(await stock(a.id), 70, "la facture n'ajoute jamais de matériel déjà réceptionné");
  assert.equal(await nbMouvements(a.id), avant, "aucun mouvement physique supplémentaire");
});

test("TEST 04 - facture regroupant 3 bons (20 + 30 + 50) : tout rapproché, aucun mouvement ajouté", async () => {
  const a = await creerArticle();
  const bons = [] as string[];
  for (const q of [20, 30, 50]) {
    const b = await bonSimple(a.reference, q);
    await validerBonLivraison(db, b.bonId, USER);
    bons.push(b.bonId);
  }
  const avant = await nbMouvements(a.id);
  const facture = await creerFacture({ fournisseur: F, numero: unique("F"), lignes: [{ reference: a.reference, quantite: 100, prixUnitaire: 4.5 }] });
  const lignes = await db.ligneLivraison.findMany({ where: { bonId: { in: bons } }, orderBy: { createdAt: "asc" } });
  const res = await appliquerRapprochements(
    db,
    lignes.map((l) => ({ ligneFactureId: facture.lignes[0].id, ligneLivraisonId: l.id, quantite: l.quantiteRecue, methode: "FIFO_PROPOSE" as const, ambigu: true })),
    USER,
    { confirmeAmbigus: true },
  );
  assert.equal(res.crees, 3);
  assert.equal(await stock(a.id), 100);
  assert.equal(await nbMouvements(a.id), avant);
  const fact = await quantitesFacturees(db, lignes.map((l) => l.id));
  assert.deepEqual(lignes.map((l) => fact.get(l.id)), [20, 30, 50]);
});

test("TEST 22 - une correspondance ambiguë est refusée sans confirmation explicite", async () => {
  const a = await creerArticle();
  const b = await bonSimple(a.reference, 10);
  await validerBonLivraison(db, b.bonId, USER);
  const f = await creerFacture({ fournisseur: F, numero: unique("F"), lignes: [{ reference: a.reference, quantite: 10, prixUnitaire: 2 }] });
  const l = await db.ligneLivraison.findFirstOrThrow({ where: { bonId: b.bonId } });
  await refus(() => appliquerRapprochements(db, [{ ligneFactureId: f.lignes[0].id, ligneLivraisonId: l.id, quantite: 10, methode: "FIFO_PROPOSE", ambigu: true }], USER), "CONFIRMATION_REQUISE");
  assert.equal((await quantitesFacturees(db, [l.id])).get(l.id) ?? 0, 0);
});

test("TEST 05 - facturation partielle 60 + 40 : reste à facturer 0, stock inchangé, pas de dépassement", async () => {
  const a = await creerArticle();
  const b = await bonSimple(a.reference, 100);
  await validerBonLivraison(db, b.bonId, USER);
  const l = await db.ligneLivraison.findFirstOrThrow({ where: { bonId: b.bonId } });
  const f1 = await creerFacture({ fournisseur: F, numero: unique("F"), lignes: [{ reference: a.reference, quantite: 60, prixUnitaire: 4.5 }] });
  const f2 = await creerFacture({ fournisseur: F, numero: unique("F"), lignes: [{ reference: a.reference, quantite: 40, prixUnitaire: 4.5 }] });
  const f3 = await creerFacture({ fournisseur: F, numero: unique("F"), lignes: [{ reference: a.reference, quantite: 5, prixUnitaire: 4.5 }] });
  await appliquerRapprochements(db, [{ ligneFactureId: f1.lignes[0].id, ligneLivraisonId: l.id, quantite: 60, methode: "REFERENCE" }], USER);
  await appliquerRapprochements(db, [{ ligneFactureId: f2.lignes[0].id, ligneLivraisonId: l.id, quantite: 40, methode: "REFERENCE" }], USER);
  assert.equal((await quantitesFacturees(db, [l.id])).get(l.id), 100);
  assert.equal(await stock(a.id), 100);
  await refus(() => appliquerRapprochements(db, [{ ligneFactureId: f3.lignes[0].id, ligneLivraisonId: l.id, quantite: 5, methode: "REFERENCE" }], USER), "DEPASSE_LIVRAISON");
});

test("TEST 06 - nouveau produit : article créé à la validation, immédiatement utilisable en départ chantier", async () => {
  const ref = unique("NOUVEAU");
  const ch = await creerChantier();
  const c = await creerBonLivraison(db, { fournisseur: F, numero: unique("BL"), lignes: [{ reference: ref, designation: "Produit inconnu du catalogue", quantiteRecue: 12, creerArticle: true }] }, USER);
  assert.equal(await db.article.count({ where: { reference: ref } }), 0, "aucune création avant validation");
  const r = await validerBonLivraison(db, c.bonId, USER);
  assert.equal(r.articlesCrees, 1);
  const art = await db.article.findUniqueOrThrow({ where: { reference: ref } });
  assert.equal(await stock(art.id), 12);
  await db.mouvement.create({ data: { type: "Depart", quantite: 5, articleId: art.id, chantierId: ch.id } });
  assert.equal(await stock(art.id), 7);
  assert.equal(await stockChantier(art.id, ch.id), 5);
});

test("TEST 06 bis - un article non rapproché sans demande de création bloque la validation entière", async () => {
  const ref = unique("INCONNU");
  const c = await creerBonLivraison(db, { fournisseur: F, numero: unique("BL"), lignes: [{ reference: ref, designation: "Inconnu", quantiteRecue: 3 }] }, USER);
  await refus(() => validerBonLivraison(db, c.bonId, USER), "ARTICLE_NON_RAPPROCHE");
  const b = await db.bonLivraison.findUniqueOrThrow({ where: { id: c.bonId } });
  assert.equal(b.statut, "BROUILLON");
});

test("TEST 07 - nouveau produit sans prix : prix inconnu, jamais 0 €", async () => {
  const ref = unique("SANSPRIX");
  const c = await creerBonLivraison(db, { fournisseur: F, numero: unique("BL"), lignes: [{ reference: ref, designation: "Sans prix", quantiteRecue: 4, creerArticle: true }] }, USER);
  await validerBonLivraison(db, c.bonId, USER);
  const l = await db.ligneLivraison.findFirstOrThrow({ where: { bonId: c.bonId } });
  assert.equal(l.prixUnitaire, null);
  assert.equal(l.prixStatut, "PRIX_INCONNU");
  const art = await db.article.findUniqueOrThrow({ where: { reference: ref } });
  assert.equal(art.prixUnitaire, null, "pas de coût 0 € présenté comme confirmé");
});

test("TEST 08 - régularisation tarifaire : 100 x (4,82 - 4,50) = 32 € HT, stock inchangé", async () => {
  const a = await creerArticle();
  const b = await bonSimple(a.reference, 100, {}, { prixDocument: 4.5 });
  await validerBonLivraison(db, b.bonId, USER);
  const l = await db.ligneLivraison.findFirstOrThrow({ where: { bonId: b.bonId } });
  assert.equal(l.prixStatut, "PRIX_PROVISOIRE");
  assert.equal(l.prixUnitaire?.toFixed(4), "4.5000");
  const f = await creerFacture({ fournisseur: F, numero: unique("F"), lignes: [{ reference: a.reference, quantite: 100, prixUnitaire: 4.82 }] });
  const res = await appliquerRapprochements(db, [{ ligneFactureId: f.lignes[0].id, ligneLivraisonId: l.id, quantite: 100, methode: "REFERENCE" }], USER);
  assert.equal(res.ecartTotal.toFixed(2), "32.00");
  const apres = await db.ligneLivraison.findUniqueOrThrow({ where: { id: l.id } });
  assert.equal(apres.prixStatut, "PRIX_FACTURE");
  assert.equal(apres.prixFacture?.toFixed(4), "4.8200");
  assert.equal(apres.prixUnitaire?.toFixed(4), "4.5000", "le prix estimé d'origine est conservé");
  assert.ok(Array.isArray(apres.historiquePrix) && (apres.historiquePrix as unknown[]).length >= 2, "historique des prix conservé");
  assert.equal(await stock(a.id), 100);
});

test("TEST 11 - facturation excessive : 90 reçus, 100 facturés -> refus du dépassement, stock 90", async () => {
  const a = await creerArticle();
  const b = await bonSimple(a.reference, 90);
  await validerBonLivraison(db, b.bonId, USER);
  const l = await db.ligneLivraison.findFirstOrThrow({ where: { bonId: b.bonId } });
  const f = await creerFacture({ fournisseur: F, numero: unique("F"), lignes: [{ reference: a.reference, quantite: 100, prixUnitaire: 3 }] });
  await refus(() => appliquerRapprochements(db, [{ ligneFactureId: f.lignes[0].id, ligneLivraisonId: l.id, quantite: 100, methode: "REFERENCE" }], USER), "DEPASSE_LIVRAISON");
  await appliquerRapprochements(db, [{ ligneFactureId: f.lignes[0].id, ligneLivraisonId: l.id, quantite: 90, methode: "REFERENCE" }], USER);
  assert.equal(await stock(a.id), 90, "une quantité facturée supérieure n'est pas une preuve de réception");
});

test("TEST 12 - doublon de bon de livraison : une seule réception, même après deux validations", async () => {
  const a = await creerArticle();
  const numero = unique("BL");
  const entree: BonEntree = { fournisseur: F, numero, lignes: [{ reference: a.reference, designation: "x", quantiteRecue: 25 }] };
  const c1 = await creerBonLivraison(db, entree, USER);
  const c2 = await creerBonLivraison(db, { ...entree, fournisseur: "REXEL SA", numero: numero.toLowerCase().replace(/-/g, " ") }, USER);
  assert.equal(c1.doublon, false);
  assert.equal(c2.doublon, false, "fournisseur différent : documents distincts");
  const c3 = await creerBonLivraison(db, { ...entree, numero: numero.toLowerCase() }, USER);
  assert.equal(c3.doublon, true);
  assert.equal(c3.bonId, c1.bonId);
  await validerBonLivraison(db, c1.bonId, USER);
  const r2 = await validerBonLivraison(db, c1.bonId, USER);
  assert.equal(r2.dejaValide, true);
  assert.equal(r2.mouvementsCrees, 0);
  assert.equal(await stock(a.id), 25);
});

test("TEST 13 - doublon de facture : contrainte en base sur (fournisseur, numéro) normalisés", async () => {
  const { cleFournisseur, cleNumeroDocument } = await import("../../src/lib/livraisons/normalisation");
  const numero = unique("F");
  const data = (n: string, f: string) => ({ fournisseur: f, numeroFacture: n, fournisseurCle: cleFournisseur(f), numeroCle: cleNumeroDocument(n), statutStock: "SANS_STOCK" });
  await db.factureFournisseur.create({ data: data(numero, "Rexel France") });
  await assert.rejects(() => db.factureFournisseur.create({ data: data(numero.toLowerCase(), "REXEL") }), /Unique constraint/);
});

test("TEST 15 - conditionnements : 10 boîtes de 100 à 150 € = 1000 unités à 1,5 €", async () => {
  const a = await creerArticle();
  const b = await bonSimple(a.reference, 10, {}, { conditionnement: 100, prixDocument: 150, uniteDocument: "boîte" });
  await validerBonLivraison(db, b.bonId, USER);
  const l = await db.ligneLivraison.findFirstOrThrow({ where: { bonId: b.bonId } });
  assert.equal(l.quantiteRecue, 1000);
  assert.equal(l.prixUnitaire?.toFixed(4), "1.5000");
  assert.equal(await stock(a.id), 1000);
});

test("TEST 16 - livraison directe chantier : stock chantier +100, aucune quantité fictive au dépôt", async () => {
  const a = await creerArticle();
  const ch = await creerChantier();
  const b = await bonSimple(a.reference, 100, { destination: "CHANTIER", chantierId: ch.id });
  await validerBonLivraison(db, b.bonId, USER);
  assert.equal(await stock(a.id), 0);
  assert.equal(await stockChantier(a.id, ch.id), 100);
  const agg = await db.mouvement.groupBy({ by: ["articleId", "type", "chantierId"], where: { articleId: a.id }, _sum: { quantite: true } });
  const s = calculerStocksDepuisAgregats(agg).get(a.id)!;
  assert.deepEqual({ depot: s.stockDepot, chantiers: s.stockChantiersTotal }, { depot: 0, chantiers: 100 });
});

test("TEST 17 - panne en cours de validation : aucune écriture partielle (mouvements, articles, statut)", async () => {
  const a1 = await creerArticle();
  const a2 = await creerArticle();
  const refNouveau = unique("PANNE-NEW");
  const c = await creerBonLivraison(
    db,
    {
      fournisseur: F,
      numero: unique("BL"),
      lignes: [
        { reference: a1.reference, designation: "l1", quantiteRecue: 10 },
        { reference: a2.reference, designation: "l2", quantiteRecue: 20 },
        { reference: refNouveau, designation: "l3 nouvelle", quantiteRecue: 5, creerArticle: true },
      ],
    },
    USER,
  );
  await assert.rejects(
    () =>
      validerBonLivraison(db, c.bonId, USER, {
        surLigneTraitee: (i) => {
          if (i === 1) throw new Error("panne simulée");
        },
      }),
    /panne simulée/,
  );
  assert.equal(await nbMouvements(a1.id), 0);
  assert.equal(await nbMouvements(a2.id), 0);
  assert.equal(await db.article.count({ where: { reference: refNouveau } }), 0);
  assert.equal((await db.bonLivraison.findUniqueOrThrow({ where: { id: c.bonId } })).statut, "BROUILLON");
  // Réessai après la panne : tout passe, une seule fois
  const r = await validerBonLivraison(db, c.bonId, USER);
  assert.equal(r.mouvementsCrees, 3);
});

test("TEST 18 - concurrence : 6 validations simultanées du même bon -> mouvements générés une seule fois", async () => {
  const a = await creerArticle();
  const b = await creerArticle();
  const c = await creerBonLivraison(
    db,
    { fournisseur: F, numero: unique("BL"), lignes: [{ reference: a.reference, designation: "a", quantiteRecue: 40 }, { reference: b.reference, designation: "b", quantiteRecue: 60 }] },
    USER,
  );
  const resultats = await Promise.all(Array.from({ length: 6 }, () => validerBonLivraison(db, c.bonId, USER)));
  assert.equal(resultats.filter((r) => !r.dejaValide).length, 1, "un seul appel écrit");
  assert.equal(await stock(a.id), 40);
  assert.equal(await stock(b.id), 60);
  assert.equal(await db.mouvement.count({ where: { ligneLivraison: { bonId: c.bonId } } }), 2);
});

test("TEST 18 bis - concurrence : deux rapprochements simultanés ne dépassent jamais la quantité reçue", async () => {
  const a = await creerArticle();
  const b = await bonSimple(a.reference, 100);
  await validerBonLivraison(db, b.bonId, USER);
  const l = await db.ligneLivraison.findFirstOrThrow({ where: { bonId: b.bonId } });
  const f1 = await creerFacture({ fournisseur: F, numero: unique("F"), lignes: [{ reference: a.reference, quantite: 70, prixUnitaire: 2 }] });
  const f2 = await creerFacture({ fournisseur: F, numero: unique("F"), lignes: [{ reference: a.reference, quantite: 70, prixUnitaire: 2 }] });
  const res = await Promise.allSettled([
    appliquerRapprochements(db, [{ ligneFactureId: f1.lignes[0].id, ligneLivraisonId: l.id, quantite: 70, methode: "REFERENCE" }], USER),
    appliquerRapprochements(db, [{ ligneFactureId: f2.lignes[0].id, ligneLivraisonId: l.id, quantite: 70, methode: "REFERENCE" }], USER),
  ]);
  assert.equal(res.filter((r) => r.status === "fulfilled").length, 1);
  assert.equal(res.filter((r) => r.status === "rejected").length, 1);
  assert.equal((await quantitesFacturees(db, [l.id])).get(l.id), 70);
});

test("TEST 20 - compatibilité historique : BL déjà comptabilisé et facture historique ne créent ni doublon physique ni rapprochement", async () => {
  const a = await creerArticle({ stockInitial: 5 });
  // Ancien système : mouvement Achat déjà généré par une facture historique
  await db.mouvement.create({ data: { type: "Achat", quantite: 20, articleId: a.id, observation: "Facture Rexel n°OLD (#FACTURE:hist)" } });
  const avant = await stock(a.id);
  assert.equal(avant, 25);

  const b = await bonSimple(a.reference, 20, { dejaComptabilise: true, origine: "HISTORIQUE" });
  const r = await validerBonLivraison(db, b.bonId, USER);
  assert.equal(r.mouvementsCrees, 0);
  assert.equal(await stock(a.id), 25, "aucun doublon physique");

  const factureHisto = await creerFacture({ fournisseur: F, numero: unique("F-HISTO"), statutStock: "HISTORIQUE", lignes: [{ reference: a.reference, quantite: 20, prixUnitaire: 3 }] });
  const l = await db.ligneLivraison.findFirstOrThrow({ where: { bonId: b.bonId } });
  await refus(() => appliquerRapprochements(db, [{ ligneFactureId: factureHisto.lignes[0].id, ligneLivraisonId: l.id, quantite: 20, methode: "REFERENCE" }], USER), "DEJA_COMPTABILISE");
  await refus(() => confirmerReceptionFacture(db, factureHisto.id, [{ ligneFactureId: factureHisto.lignes[0].id }], { destination: "DEPOT" }, USER), "FACTURE_HISTORIQUE");
  assert.equal(await stock(a.id), 25);
});

test("TEST 21 - facture sans bon : aucun stock automatique ; réception confirmée ensuite = un seul mouvement", async () => {
  const a = await creerArticle();
  const f = await creerFacture({ fournisseur: F, numero: unique("F"), lignes: [{ reference: a.reference, quantite: 8, prixUnitaire: 12.5 }] });
  assert.equal(await stock(a.id), 0, "la facture seule n'entre rien en stock");
  const r1 = await confirmerReceptionFacture(db, f.id, [{ ligneFactureId: f.lignes[0].id }], { destination: "DEPOT" }, USER);
  assert.equal(r1.dejaConfirmee, false);
  assert.equal(r1.mouvementsCrees, 1);
  assert.equal(await stock(a.id), 8);
  const r2 = await confirmerReceptionFacture(db, f.id, [{ ligneFactureId: f.lignes[0].id }], { destination: "DEPOT" }, USER);
  assert.equal(r2.dejaConfirmee, true);
  assert.equal(await stock(a.id), 8, "confirmation répétée : aucun second mouvement");
  const ligne = await db.ligneLivraison.findFirstOrThrow({ where: { articleId: a.id } });
  assert.equal(ligne.prixStatut, "PRIX_FACTURE");
  const concurrent = await Promise.allSettled(Array.from({ length: 4 }, () => confirmerReceptionFacture(db, f.id, [{ ligneFactureId: f.lignes[0].id }], { destination: "DEPOT" }, USER)));
  assert.ok(concurrent.every((x) => x.status === "fulfilled"));
  assert.equal(await stock(a.id), 8);
});

test("TEST 23 - annulation contrôlée : mouvement compensatoire, historique conservé, refus si déjà consommé", async () => {
  const a = await creerArticle();
  const b = await bonSimple(a.reference, 100);
  await validerBonLivraison(db, b.bonId, USER);
  const ch = await creerChantier();
  await db.mouvement.create({ data: { type: "Depart", quantite: 30, articleId: a.id, chantierId: ch.id } });
  await refus(() => annulerBonLivraison(db, b.bonId, USER, "Erreur de saisie"), "DEJA_CONSOMME");
  assert.equal((await db.bonLivraison.findUniqueOrThrow({ where: { id: b.bonId } })).statut, "VALIDE", "annulation refusée : rien n'a changé");
  assert.equal(await stock(a.id), 70);

  const a2 = await creerArticle();
  const b2 = await bonSimple(a2.reference, 100);
  await validerBonLivraison(db, b2.bonId, USER);
  const r = await annulerBonLivraison(db, b2.bonId, USER, "Livraison saisie par erreur");
  assert.equal(r.mouvementsCrees, 1);
  assert.equal(await stock(a2.id), 0);
  assert.equal(await nbMouvements(a2.id), 2, "historique conservé : réception + compensation");
  const encore = await annulerBonLivraison(db, b2.bonId, USER, "rejeu");
  assert.equal(encore.dejaAnnule, true);
  assert.equal(await nbMouvements(a2.id), 2);
});

test("TEST 23 bis - un bon rapproché d'une facture ne s'annule pas avant l'annulation du rapprochement", async () => {
  const a = await creerArticle();
  const b = await bonSimple(a.reference, 10);
  await validerBonLivraison(db, b.bonId, USER);
  const l = await db.ligneLivraison.findFirstOrThrow({ where: { bonId: b.bonId } });
  const f = await creerFacture({ fournisseur: F, numero: unique("F"), lignes: [{ reference: a.reference, quantite: 10, prixUnitaire: 2 }] });
  await appliquerRapprochements(db, [{ ligneFactureId: f.lignes[0].id, ligneLivraisonId: l.id, quantite: 10, methode: "REFERENCE" }], USER);
  await refus(() => annulerBonLivraison(db, b.bonId, USER, "test"), "DEJA_RAPPROCHE");
  const rap = await db.rapprochementLivraisonFacture.findFirstOrThrow({ where: { ligneLivraisonId: l.id } });
  await annulerRapprochement(db, rap.id, USER);
  const l2 = await db.ligneLivraison.findUniqueOrThrow({ where: { id: l.id } });
  assert.equal(l2.prixFacture, null);
  await annulerBonLivraison(db, b.bonId, USER, "test");
  assert.equal(await stock(a.id), 0);
});
