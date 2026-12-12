import test from "node:test";
import assert from "node:assert/strict";
import {
  Decimal,
  cleFournisseur,
  cleNumeroDocument,
  convertirLigneDocument,
  lireMontant,
} from "../../src/lib/livraisons/normalisation";
import { choisirPrixProvisoire, ecartFinancier, valoriserLots } from "../../src/lib/livraisons/prix";
import {
  allocationsAutomatiques,
  detecterEcartsFacture,
  proposerRapprochements,
  statutRapprochementLigne,
  type LigneLivraisonOuverte,
} from "../../src/lib/livraisons/rapprochement";
import { classifierDocument } from "../../src/lib/documents/classification";
import { normaliserAvoir, proposerCategorieAvoir, statutDepuisImputations } from "../../src/lib/avoirs/regles";

test("clés fournisseur et numéros de document normalisées", () => {
  assert.equal(cleFournisseur("Rexel France S.A."), cleFournisseur("REXEL"));
  assert.equal(cleNumeroDocument("BL-00123"), cleNumeroDocument("bl 123"));
  assert.notEqual(cleNumeroDocument("BL-123"), cleNumeroDocument("BL-124"));
});

test("lireMontant : virgule, espaces, parenthèses négatives", () => {
  assert.equal(lireMontant("1 234,56 €")?.toFixed(2), "1234.56");
  assert.equal(lireMontant("(50,00)")?.toFixed(2), "-50.00");
  assert.equal(lireMontant("abc"), null);
});

test("TEST 15 - conditionnements : 10 boîtes de 100 à 150 € la boîte = 1000 unités à 1,5 €", () => {
  const r = convertirLigneDocument({ quantiteDocument: 10, conditionnement: 100, prixDocument: 150 });
  assert.equal(r.quantiteUnites, 1000);
  assert.equal(r.prixUnitaire?.toFixed(4), "1.5000");
  assert.throws(() => convertirLigneDocument({ quantiteDocument: 1.5, conditionnement: 1 }));
  assert.equal(convertirLigneDocument({ quantiteDocument: 5 }).prixUnitaire, null);
});

test("TEST 07 - un prix inconnu n'est jamais un coût de 0 €", () => {
  const p = choisirPrixProvisoire({ prixCatalogue: 0, prixBonLivraison: null });
  assert.equal(p.prix, null);
  assert.equal(p.statut, "PRIX_INCONNU");
  assert.equal(p.fiabilite, "INCONNU");
  const v = valoriserLots([{ quantite: 10, prix: null, statut: "PRIX_INCONNU" }]);
  assert.equal(v.quantiteSansPrix, 10);
  assert.equal(v.confirme.toFixed(2), "0.00");
  assert.equal(v.estime.toFixed(2), "0.00");
});

test("priorité des sources de prix", () => {
  assert.equal(choisirPrixProvisoire({ prixBonLivraison: 4.5, dernierAchatFacture: 4 }).source, "BON_LIVRAISON");
  assert.equal(choisirPrixProvisoire({ prixCommande: 3, dernierAchatFacture: 4 }).source, "COMMANDE");
  assert.equal(choisirPrixProvisoire({ dernierAchatFacture: 4, prixCatalogue: 9 }).source, "DERNIER_ACHAT");
  assert.equal(choisirPrixProvisoire({ prixCatalogue: 9 }).statut, "PRIX_ESTIME");
  assert.equal(choisirPrixProvisoire({ prixManuel: 2 }).statut, "PRIX_PROVISOIRE");
});

test("TEST 08 - régularisation tarifaire : 100 x (4,82 - 4,50) = 32 € HT", () => {
  assert.equal(ecartFinancier(4.5, 4.82, 100)?.toFixed(2), "32.00");
  assert.equal(ecartFinancier(null, 4.82, 100), null);
  assert.equal(ecartFinancier(0, 4.82, 100), null);
});

test("TEST 09/14 - avoir : montants toujours positifs, signe source mémorisé, pas de double inversion", () => {
  const neg = normaliserAvoir({ totalHT: -50, lignes: [{ reference: "A", montantHT: -50 }] });
  const pos = normaliserAvoir({ totalHT: 50, lignes: [{ reference: "A", montantHT: 50 }] });
  assert.equal(neg.totalHT.toFixed(2), "50.00");
  assert.equal(pos.totalHT.toFixed(2), "50.00");
  assert.equal(neg.signeSource, "NEGATIF");
  assert.equal(pos.signeSource, "POSITIF");
  // Idempotent : renormaliser un résultat déjà normalisé ne change rien
  const re = normaliserAvoir({ totalHT: neg.totalHT.toString(), lignes: neg.lignes.map((l) => ({ ...l, montantHT: l.montantHT.toString() })) });
  assert.equal(re.totalHT.toFixed(2), "50.00");
  const mixte = normaliserAvoir({ totalHT: -20, lignes: [{ montantHT: -50 }, { montantHT: 30 }] });
  assert.equal(mixte.signeSource, "MIXTE");
  assert.ok(mixte.anomalies.length > 0);
});

test("catégorie d'avoir proposée d'après le motif (jamais imposée)", () => {
  assert.equal(proposerCategorieAvoir("Erreur de prix sur la facture").categorie, "CORRECTION_TARIFAIRE");
  assert.equal(proposerCategorieAvoir("Retour de 10 disjoncteurs").categorie, "RETOUR_PHYSIQUE");
  assert.equal(proposerCategorieAvoir("Facture en double").categorie, "FACTURATION_DOUBLE");
  assert.equal(proposerCategorieAvoir("").categorie, "A_CONFIRMER");
});

test("statut d'avoir dérivé des imputations", () => {
  assert.equal(statutDepuisImputations({ totalHT: 50, impute: 0, statutActuel: "A_VERIFIER" }), "A_VERIFIER");
  assert.equal(statutDepuisImputations({ totalHT: 50, impute: 20, statutActuel: "RECU" }), "PARTIELLEMENT_RAPPROCHE");
  assert.equal(statutDepuisImputations({ totalHT: 50, impute: 50, statutActuel: "RECU" }), "RAPPROCHE");
  assert.equal(statutDepuisImputations({ totalHT: 50, impute: 50, statutActuel: "CONTESTE" }), "CONTESTE");
});

test("classification par contenu : avoir, facture, bon de livraison, bon de retour, inconnu", () => {
  const avoir = classifierDocument({ texte: "REXEL FRANCE\nFACTURE D'AVOIR N° AV-2026-0042\nSur facture F-123 du 02/03/2026\nTotal HT : 50,00" });
  assert.equal(avoir.type, "AVOIR");
  const noteCredit = classifierDocument({ texte: "NOTE DE CREDIT n° 77\nrelatif à la facture 998", totalHT: -12 });
  assert.equal(noteCredit.type, "AVOIR");
  const facture = classifierDocument({ texte: "SONEPAR\nFACTURE N° 061-007\nÉchéance : 30 jours\nTotal TTC 1 200,00" });
  assert.equal(facture.type, "FACTURE");
  const bl = classifierDocument({ texte: "YESSS ELECTRIQUE\nBON DE LIVRAISON N° 884412\nQté livrée   Qté commandée   Reliquat" });
  assert.equal(bl.type, "BON_LIVRAISON");
  const retour = classifierDocument({ texte: "BON DE RETOUR N° R-12\nMatériel renvoyé au fournisseur" });
  assert.equal(retour.type, "BON_RETOUR");
  assert.equal(classifierDocument({ texte: "lorem ipsum dolor sit amet consectetur" }).type, "INCONNU");
});

test("classification : un total négatif ou un nom de fichier ne suffisent jamais", () => {
  const r = classifierDocument({ texte: "Récapitulatif de compte client.\nTotal HT -120,00", nomFichier: "avoir_mars.pdf", totalHT: -120 });
  assert.equal(r.type, "INCONNU");
  const f = classifierDocument({ texte: "FACTURE N° 5 Total TTC 10,00 échéance 30 jours", nomFichier: "avoir.pdf" });
  assert.equal(f.type, "FACTURE");
});

const ouverte = (o: Partial<LigneLivraisonOuverte> & { id: string; bonId: string; bonNumeroCle: string; quantiteRecue: number }): LigneLivraisonOuverte => ({
  dateReception: new Date("2026-03-01"),
  articleId: "art1",
  cles: ["REF1"],
  quantiteDejaFacturee: 0,
  prixProvisoire: 4.5,
  bonDejaComptabilise: false,
  ...o,
});

test("TEST 04 - facture de 100 regroupant BL de 20 + 30 + 50 : répartition proposée sur les trois bons", () => {
  const ouvertes = [
    ouverte({ id: "l1", bonId: "b1", bonNumeroCle: "BL1", quantiteRecue: 20, dateReception: new Date("2026-03-01") }),
    ouverte({ id: "l2", bonId: "b2", bonNumeroCle: "BL2", quantiteRecue: 30, dateReception: new Date("2026-03-05") }),
    ouverte({ id: "l3", bonId: "b3", bonNumeroCle: "BL3", quantiteRecue: 50, dateReception: new Date("2026-03-09") }),
  ];
  const [prop] = proposerRapprochements({
    lignesFacture: [{ id: "f1", reference: "REF1", referenceCle: "REF1", quantite: 100, quantiteDejaRapprochee: 0, prixUnitaire: 4.82 }],
    ouvertes,
  });
  assert.equal(prop.allocations.length, 3);
  assert.deepEqual(prop.allocations.map((a) => a.quantite), [20, 30, 50]);
  assert.equal(prop.quantiteNonCouverte, 0);
  assert.ok(prop.allocations.every((a) => a.ambigu), "FIFO multi-bons : confirmation obligatoire");
  assert.equal(allocationsAutomatiques([prop]).length, 0, "aucune application automatique en cas d'ambiguïté");
  // Si la facture cite les numéros de BL : exact, non ambigu
  const [cite] = proposerRapprochements({
    lignesFacture: [{ id: "f1", reference: "REF1", referenceCle: "REF1", quantite: 100, quantiteDejaRapprochee: 0, prixUnitaire: 4.82 }],
    ouvertes,
    numerosBlCites: ["BL1", "BL2", "BL3"],
  });
  assert.ok(cite.allocations.every((a) => a.methode === "NUMERO_BL" && !a.ambigu));
  assert.equal(allocationsAutomatiques([cite]).length, 3);
});

test("TEST 11 - facturation excessive : 90 reçus, 100 facturés -> anomalie, aucune couverture inventée", () => {
  const [prop] = proposerRapprochements({
    lignesFacture: [{ id: "f1", reference: "REF1", referenceCle: "REF1", quantite: 100, quantiteDejaRapprochee: 0, prixUnitaire: 4.5 }],
    ouvertes: [ouverte({ id: "l1", bonId: "b1", bonNumeroCle: "BL1", quantiteRecue: 90 })],
  });
  assert.equal(prop.allocations[0].quantite, 90);
  assert.equal(prop.quantiteNonCouverte, 10);
  assert.ok(prop.anomalies.some((a) => /supérieure/.test(a)));
  const ecarts = detecterEcartsFacture({ lignes: [{ id: "f1", reference: "REF1", quantite: 100, prixUnitaire: 4.5, quantiteRapprochee: 90, prixMoyenProvisoire: 4.5 }] });
  assert.ok(ecarts.some((e) => e.code === "FACTURE_SUPERIEURE_LIVRAISON"));
});

test("TEST 22 - rapprochement ambigu : plusieurs articles pour une même clé -> choix manuel", () => {
  const [prop] = proposerRapprochements({
    lignesFacture: [{ id: "f1", reference: "REF1", referenceCle: "REF1", quantite: 5, quantiteDejaRapprochee: 0, prixUnitaire: 4 }],
    ouvertes: [
      ouverte({ id: "l1", bonId: "b1", bonNumeroCle: "BL1", quantiteRecue: 5, articleId: "artA" }),
      ouverte({ id: "l2", bonId: "b2", bonNumeroCle: "BL2", quantiteRecue: 5, articleId: "artB" }),
    ],
  });
  assert.equal(prop.allocations.length, 0);
  assert.equal(prop.choixAmbigus.length, 2);
});

test("TEST 20 - livraison déjà comptabilisée par l'ancien système : jamais rapprochée", () => {
  const [prop] = proposerRapprochements({
    lignesFacture: [{ id: "f1", reference: "REF1", referenceCle: "REF1", quantite: 5, quantiteDejaRapprochee: 0, prixUnitaire: 4 }],
    ouvertes: [ouverte({ id: "l1", bonId: "b1", bonNumeroCle: "BL1", quantiteRecue: 5, bonDejaComptabilise: true })],
  });
  assert.equal(prop.allocations.length, 0);
  assert.ok(prop.anomalies.some((a) => /ancien système/.test(a)));
});

test("TEST 05 - facturation partielle 60 + 40 : le reste à facturer tombe à 0", () => {
  const l = ouverte({ id: "l1", bonId: "b1", bonNumeroCle: "BL1", quantiteRecue: 100 });
  const [p1] = proposerRapprochements({
    lignesFacture: [{ id: "f1", reference: "REF1", referenceCle: "REF1", quantite: 60, quantiteDejaRapprochee: 0, prixUnitaire: 4.5 }],
    ouvertes: [l],
  });
  assert.equal(p1.allocations[0].quantite, 60);
  const [p2] = proposerRapprochements({
    lignesFacture: [{ id: "f2", reference: "REF1", referenceCle: "REF1", quantite: 40, quantiteDejaRapprochee: 0, prixUnitaire: 4.5 }],
    ouvertes: [{ ...l, quantiteDejaFacturee: 60 }],
  });
  assert.equal(p2.allocations[0].quantite, 40);
  assert.equal(statutRapprochementLigne({ quantiteRecue: 100, quantiteFacturee: 60 }), "PARTIELLEMENT_FACTURE");
  assert.equal(statutRapprochementLigne({ quantiteRecue: 100, quantiteFacturee: 100 }), "FACTURE");
});

test("états de rapprochement dérivés des quantités et montants", () => {
  assert.equal(statutRapprochementLigne({ quantiteRecue: 10, quantiteFacturee: 0 }), "NON_FACTURE");
  assert.equal(statutRapprochementLigne({ quantiteRecue: 10, quantiteFacturee: 11 }), "ECART_DE_QUANTITE");
  assert.equal(statutRapprochementLigne({ quantiteRecue: 10, quantiteFacturee: 10, ecartPrixTotal: new Decimal(3) }), "ECART_DE_PRIX");
  assert.equal(statutRapprochementLigne({ quantiteRecue: 10, quantiteFacturee: 10, ecartPrixTotal: 3, ecartRegularise: true }), "REGULARISE");
  assert.equal(statutRapprochementLigne({ quantiteRecue: 10, quantiteFacturee: 10, litige: true }), "LITIGE");
});
