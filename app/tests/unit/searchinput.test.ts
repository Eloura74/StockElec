import test from "node:test";
import assert from "node:assert/strict";
import { resolveSearchHref } from "../../src/components/SearchInput";

// Non-régression : le filtre catégorie arrivé via l'URL (clic sur le graphique
// « Répartition de la valeur en stock » du tableau de bord) était effacé
// ~300 ms après l'arrivée sur /catalogue par le debounce de SearchInput, qui
// poussait `/catalogue` sans préserver les paramètres existants.

test("montage sur /catalogue?c=X sans saisie : aucune navigation (le filtre est préservé)", () => {
  assert.equal(resolveSearchHref("c=C%C3%A2blage", ""), null);
  assert.equal(resolveSearchHref("c=Outillage&stock=in_stock", ""), null);
  assert.equal(resolveSearchHref("", ""), null);
});

test("montage sur /catalogue?q=X : aucune navigation si la saisie est identique", () => {
  assert.equal(resolveSearchHref("q=disjoncteur&c=Outillage", "disjoncteur"), null);
});

test("saisie d'une recherche : q ajouté, catégorie et autres filtres préservés, pagination réinitialisée", () => {
  const href = resolveSearchHref("c=C%C3%A2blage&f=Rexel&p=4", "hager");
  assert.ok(href);
  const url = new URL(href!, "https://x.test");
  assert.equal(url.searchParams.get("q"), "hager");
  assert.equal(url.searchParams.get("c"), "Câblage");
  assert.equal(url.searchParams.get("f"), "Rexel");
  assert.equal(url.searchParams.get("p"), null);
});

test("effacement de la recherche : q retiré, catégorie préservée", () => {
  const href = resolveSearchHref("q=hager&c=Outillage", "");
  assert.ok(href);
  const url = new URL(href!, "https://x.test");
  assert.equal(url.searchParams.get("q"), null);
  assert.equal(url.searchParams.get("c"), "Outillage");
});

test("effacement de la seule recherche : URL propre /catalogue", () => {
  assert.equal(resolveSearchHref("q=hager", ""), "/catalogue");
});

test("recherche avec caractères spéciaux et accents : encodage correct", () => {
  const href = resolveSearchHref("c=Appareillage", "l'éléctrique & cie");
  assert.ok(href);
  const url = new URL(href!, "https://x.test");
  assert.equal(url.searchParams.get("q"), "l'éléctrique & cie");
  assert.equal(url.searchParams.get("c"), "Appareillage");
});
