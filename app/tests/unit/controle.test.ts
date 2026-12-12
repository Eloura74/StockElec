import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import {
  SEUILS,
  analyserQualite,
  controlerExtraction,
  distanceEdition,
} from "../../src/lib/documents/controle";
import {
  validerExtraction,
  type DocumentExtrait,
  type LigneExtraite,
} from "../../src/lib/documents/extraction";

const FIX = path.resolve("tests/e2e/docs-fixtures");

const ligne = (p: Partial<LigneExtraite> = {}): LigneExtraite => ({
  reference: "TEST-0001",
  referenceFabricant: null,
  codeBarre: null,
  designation: "Disjoncteur de test",
  marque: null,
  quantiteCommandee: null,
  quantiteDocument: 20,
  quantiteRestante: null,
  unite: "pce",
  conditionnement: null,
  prixUnitaire: 6.5,
  remise: null,
  montantHT: 130,
  tva: null,
  observation: null,
  chantier: null,
  ...p,
});

const doc = (p: Partial<DocumentExtrait> = {}): DocumentExtrait => ({
  type: "BON_LIVRAISON",
  sousType: null,
  fournisseur: "Distrib'Elec TEST SARL",
  numero: "TEST-BL-1042",
  dateDocument: "2026-03-04",
  dateReception: null,
  numeroCommande: "TEST-CMD-778",
  referenceClient: null,
  adresseLivraison: null,
  chantier: null,
  numeroFactureOrigine: null,
  numeroBonLivraison: null,
  motif: null,
  totalHT: null,
  totalTVA: null,
  totalTTC: null,
  lignes: [ligne()],
  confiance: 1,
  texteEnTete: "BON DE LIVRAISON N° TEST-BL-1042",
  avertissements: [],
  ...p,
});

test("document cohérent : score élevé, fiabilité FORTE, aucun avertissement forcé", () => {
  const c = controlerExtraction(doc());
  assert.equal(c.fiabilite, "FORTE");
  assert.ok(c.score >= SEUILS.scoreMinFiable);
  assert.equal(c.avertissements.length, 0);
  assert.equal(c.incertitudes.length, 0);
});

test("confiance IA sans avertissement : des incohérences génèrent quand même avertissements + incertitudes", () => {
  // Cas réel : confiance 0.95 affichée, 0 avertissement IA, mais montants faux
  const c = controlerExtraction(
    doc({
      confiance: 0.95,
      totalHT: 167.75,
      lignes: [
        ligne({ montantHT: 999, prixUnitaire: 6.5, quantiteDocument: 20 }), // 20×6.5=130 ≠ 999
        ligne({
          reference: "TEST-0002",
          montantHT: 50,
          prixUnitaire: null,
          quantiteDocument: null,
        }),
      ],
    }),
  );
  assert.ok(c.incertitudes.some((i) => i.champ === "montantHT"));
  assert.ok(c.avertissements.some((a) => a.includes("Somme des lignes")));
});

test("informations manquantes : fournisseur/numéro bloquants, fiabilité dégradée, avertissement forcé", () => {
  const c = controlerExtraction(
    doc({ fournisseur: null, numero: null, dateDocument: null }),
  );
  const champs = c.incertitudes
    .filter((i) => i.severite === "bloquant")
    .map((i) => i.champ);
  assert.ok(champs.includes("fournisseur") && champs.includes("numero"));
  assert.ok(c.avertissements.some((a) => a.includes("Fiabilité")));
});

test("avoir : quantité négative acceptée ; BL : quantité négative bloquante", () => {
  const neg = ligne({
    quantiteDocument: -1,
    prixUnitaire: -0.3,
    montantHT: -0.3,
  });
  const avoir = controlerExtraction(doc({ type: "AVOIR", lignes: [neg] }));
  assert.equal(
    avoir.incertitudes.filter((i) => i.severite === "bloquant").length,
    0,
  );
  const bl = controlerExtraction(doc({ lignes: [neg] }));
  assert.ok(
    bl.incertitudes.some(
      (i) => i.champ === "quantiteDocument" && i.severite === "bloquant",
    ),
  );
});

test("quantité illisible (null) : incertitude bloquante ligne par ligne", () => {
  const c = controlerExtraction(
    doc({ lignes: [ligne({ quantiteDocument: null })] }),
  );
  assert.ok(
    c.incertitudes.some(
      (i) =>
        i.champ === "quantiteDocument" &&
        i.severite === "bloquant" &&
        i.numeroLigne === 1,
    ),
  );
});

test("unité inconnue, quantité non entière, quantité anormale", () => {
  const c = controlerExtraction(
    doc({
      lignes: [
        ligne({ unite: "flurble" }),
        ligne({ reference: "TEST-0002", quantiteDocument: 2.5 }),
        ligne({ reference: "TEST-0003", quantiteDocument: 50000 }),
      ],
    }),
  );
  const champs = c.incertitudes.map((i) => i.champ);
  assert.ok(champs.includes("unite"));
  assert.ok(
    c.incertitudes.filter((i) => i.champ === "quantiteDocument").length >= 2,
  );
});

test("reliquat incohérent : livré + restant ≠ commandé", () => {
  const c = controlerExtraction(
    doc({
      lignes: [
        ligne({
          quantiteCommandee: 30,
          quantiteDocument: 20,
          quantiteRestante: 15,
        }),
      ],
    }),
  );
  assert.ok(c.incertitudes.some((i) => i.champ === "quantiteRestante"));
});

test("totaux incohérents : HT+TVA≠TTC et somme lignes ≠ total HT", () => {
  const c = controlerExtraction(
    doc({
      totalHT: 100,
      totalTVA: 20,
      totalTTC: 500,
      lignes: [
        ligne({ montantHT: 130 }),
        ligne({ reference: "X2", montantHT: 50 }),
      ],
    }),
  );
  assert.ok(c.avertissements.some((a) => a.includes("≠ TTC")));
  assert.ok(c.avertissements.some((a) => a.includes("Somme des lignes")));
});

test("BL sans prix : absence légitime de prix, aucun avertissement prix", () => {
  const c = controlerExtraction(
    doc({ lignes: [ligne({ prixUnitaire: null, montantHT: null })] }),
  );
  assert.equal(
    c.incertitudes.filter((i) => i.champ === "prixUnitaire").length,
    0,
  );
  assert.equal(c.fiabilite, "FORTE");
});

test("références presque identiques entre elles : fusion suspectée signalée", () => {
  const c = controlerExtraction(
    doc({
      lignes: [
        ligne({ reference: "TEST-0001-A" }),
        ligne({ reference: "TEST-0001-B" }),
      ],
    }),
  );
  assert.ok(c.avertissements.some((a) => a.includes("très proches")));
});

test("catalogue : CONNU exact / PROCHE à distance faible jamais fusionné / INCONNU", () => {
  const catalogue = [
    {
      id: "a1",
      reference: "TEST-0001",
      designation: "Disjoncteur",
      codeBarre: null,
      referenceFournisseur: null,
      fournisseur: "Distrib'Elec TEST SARL",
    },
    {
      id: "a2",
      reference: "LEG-45221",
      designation: "Prise",
      codeBarre: null,
      referenceFournisseur: null,
      fournisseur: null,
    },
  ];
  const c = controlerExtraction(
    doc({
      lignes: [
        ligne({ reference: "TEST-0001" }), // exact
        ligne({ reference: "TEST-0001S" }), // 1 caractère de plus → proche
        ligne({ reference: "ZZZ-9999" }), // rien à voir
      ],
    }),
    { catalogue },
  );
  assert.equal(c.catalogue["TEST-0001"].statut, "CONNU");
  assert.equal(c.catalogue["TEST-0001S"].statut, "PROCHE");
  assert.equal(c.catalogue["TEST-0001S"].suggestion, "TEST-0001");
  assert.equal(c.catalogue["ZZZ-9999"].statut, "INCONNU");
  // Le statut PROCHE produit une incertitude BLOQUANTE : jamais de fusion silencieuse
  assert.ok(
    c.incertitudes.some(
      (i) =>
        i.champ === "reference" &&
        i.severite === "bloquant" &&
        i.numeroLigne === 2,
    ),
  );
});

test("qualité dégradée plafonne la fiabilité ; illisible → FAIBLE + bloquant", () => {
  const degrade = controlerExtraction(doc(), {
    qualite: { niveau: "DEGRADE", raisons: ["Image floue"], metriques: {} },
  });
  assert.equal(degrade.fiabilite, "MOYENNE");
  assert.ok(degrade.avertissements.some((a) => a.includes("Qualité document")));
  const illisible = controlerExtraction(doc(), {
    qualite: { niveau: "ILLISIBLE", raisons: ["Image floue"], metriques: {} },
  });
  assert.equal(illisible.fiabilite, "FAIBLE");
  assert.ok(illisible.incertitudes.some((i) => i.severite === "bloquant"));
});

test("placeholders texte : « Non applicable » / « N/A » rejetés à la validation", () => {
  const x = validerExtraction({
    type: "AVOIR",
    lignes: [{ reference: "TEST-0001", quantiteDocument: -1 }],
    numeroCommande: "Non applicable",
    numeroBonLivraison: "N/A",
    numero: "TEST-AV-1",
    fournisseur: "Test",
  });
  assert.equal(x.numeroCommande, null);
  assert.equal(x.numeroBonLivraison, null);
  assert.equal(x.lignes[0].quantiteDocument, -1); // quantité négative d'avoir conservée
});

test("distanceEdition : bornes et abandon anticipé", () => {
  assert.equal(distanceEdition("ABC", "ABC"), 0);
  assert.equal(distanceEdition("TEST-0001", "TEST-0002"), 1);
  assert.equal(distanceEdition("AAAA", "BBBB", 2), 3); // dépasse le max → max+1
  assert.equal(distanceEdition("A", "ABCDEFGHIJ", 2), 3); // différence de longueur
});

test("qualité image — calibration sur fixtures : photo nette lisible, photo floue dégradée", async () => {
  const nette = await analyserQualite(
    fs.readFileSync(path.join(FIX, "10-bl-photo-inclinee.png")),
    "image/png",
  );
  assert.equal(nette.niveau, "OK");
  const floue = await analyserQualite(
    fs.readFileSync(path.join(FIX, "14-photo-illisible.png")),
    "image/png",
  );
  assert.ok(
    floue.niveau === "DEGRADE" || floue.niveau === "ILLISIBLE",
    `niveau=${floue.niveau} netteté=${floue.metriques.nettete}`,
  );
  assert.ok(floue.raisons.length > 0);
});

test("qualité PDF : couche texte détectée, PDF scanné signalé", async () => {
  const natif = await analyserQualite(
    fs.readFileSync(path.join(FIX, "01-bl-sans-prix.pdf")),
    "application/pdf",
  );
  assert.equal(natif.metriques.coucheTexte, true);
  assert.equal(natif.niveau, "OK");
  const scanne = await analyserQualite(
    fs.readFileSync(path.join(FIX, "11-bl-scan-image.pdf")),
    "application/pdf",
  );
  assert.equal(scanne.metriques.coucheTexte, false);
  assert.ok(scanne.raisons.some((r) => r.includes("sans couche texte")));
});
