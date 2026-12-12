import test from "node:test";
import assert from "node:assert/strict";
import { coutChantier, coutMoyenArticle } from "../../src/lib/livraisons/couts";

test("CUMP : prix facturé prioritaire, estimé sinon, aucune valeur à 0 €", () => {
  const c = coutMoyenArticle([
    { quantite: 100, prixFacture: 4.82, prixUnitaire: 4.5 },
    { quantite: 50, prixFacture: null, prixUnitaire: 5 },
    { quantite: 30, prixFacture: null, prixUnitaire: null },
  ]);
  assert.equal(c.quantiteValorisee, 150);
  assert.equal(c.quantiteSansPrix, 30);
  assert.equal(c.confirme, false, "une réception estimée rend le coût moyen non confirmé");
  assert.equal(c.cump?.toFixed(4), "4.8800");
});

test("coût confirmé uniquement si toutes les réceptions valorisées sont facturées", () => {
  const c = coutMoyenArticle([{ quantite: 10, prixFacture: 2, prixUnitaire: 1.5 }, { quantite: 10, prixFacture: 3, prixUnitaire: null }]);
  assert.equal(c.confirme, true);
  assert.equal(c.cump?.toFixed(4), "2.5000");
});

test("aucun prix : pas de coût, jamais 0 €", () => {
  const c = coutMoyenArticle([{ quantite: 8, prixFacture: null, prixUnitaire: null }]);
  assert.equal(c.cump, null);
  assert.equal(c.confirme, false);
  const ch = coutChantier([{ quantite: 8, cout: c }]);
  assert.equal(ch.quantiteSansValorisation, 8);
  assert.equal(ch.confirme.toFixed(2), "0.00");
  assert.equal(ch.estime.toFixed(2), "0.00");
});

test("coût chantier : confirmé et estimé séparés, jamais additionnés", () => {
  const a = coutMoyenArticle([{ quantite: 100, prixFacture: 2, prixUnitaire: null }]);
  const b = coutMoyenArticle([{ quantite: 100, prixFacture: null, prixUnitaire: 3 }]);
  const ch = coutChantier([{ quantite: 10, cout: a }, { quantite: 10, cout: b }]);
  assert.equal(ch.confirme.toFixed(2), "20.00");
  assert.equal(ch.estime.toFixed(2), "30.00");
});
