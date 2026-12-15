"use client";

import { useRef, useState } from "react";
import Link from "next/link";
import dynamic from "next/dynamic";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import { Camera, FileUp, Loader2, Plus, ScanLine, Trash2 } from "lucide-react";

import {
  analyserTableau,
  chercherArticles,
  enregistrerBon,
  previsualiserBon,
  type ApercuLigne,
  type BonForm,
  type LigneForm,
} from "@/app/actions/livraisons";
import {
  Badge,
  Carte,
  EnTete,
  LIBELLE_PRIX,
  classeBouton,
  classeChamp,
} from "@/components/v2/ui";

// html5-qrcode n'est téléchargé qu'à l'ouverture du scanner.
const BarcodeScanner = dynamic(
  () => import("@/components/BarcodeScanner").then((m) => m.BarcodeScanner),
  { ssr: false },
);

type LigneUI = LigneForm & {
  _id: string;
  prixDocument: string;
  _source?: "EXTRAIT" | "CORRIGE" | "SAISI";
};
type Incertitude = {
  cible: "document" | "ligne";
  numeroLigne?: number;
  champ: string;
  motif: string;
  severite: "bloquant" | "avertissement";
};
type ResultatAnalyse = {
  documentId: string;
  doublon: boolean;
  dejaUtilise: boolean;
  liens: {
    bons: { id: string; numero: string; statut: string }[];
    factures: { id: string; numeroFacture: string | null }[];
    avoirs: { id: string; numero: string }[];
  };
  moteur: "GEMINI" | "SIMULE" | "MANUEL";
  message: string | null;
  /** Contrôle déterministe (qualité fichier, champs incohérents, catalogue) — indépendant de l'IA. */
  controle?: {
    score: number;
    fiabilite: "FORTE" | "MOYENNE" | "FAIBLE";
    qualite: {
      niveau: "OK" | "DEGRADE" | "ILLISIBLE" | "INCONNU";
      raisons: string[];
    };
    incertitudes: Incertitude[];
    catalogue: Record<
      string,
      { statut: "CONNU" | "PROCHE" | "INCONNU"; suggestion?: string }
    >;
  } | null;
  classification: {
    type: string;
    confiance: number;
    ambigu: boolean;
    indices: string[];
  } | null;
  extraction: {
    type: string;
    fournisseur: string | null;
    numero: string | null;
    dateDocument: string | null;
    dateReception: string | null;
    numeroCommande: string | null;
    referenceClient: string | null;
    avertissements: string[];
    lignes: {
      reference: string;
      referenceFabricant: string | null;
      codeBarre: string | null;
      designation: string;
      marque: string | null;
      quantiteDocument: number | null;
      unite: string | null;
      conditionnement: number | null;
      prixUnitaire: number | null;
      observation: string | null;
    }[];
  } | null;
};

const STATUTS = [
  ["OK", "Conforme"],
  ["PARTIELLE", "Livraison partielle"],
  ["MANQUANTE", "Manquant"],
  ["ENDOMMAGEE", "Endommagé"],
  ["SUPPLEMENTAIRE", "Supplémentaire"],
  ["REMPLACEE", "Référence remplacée"],
] as const;

let seq = 0;
const nouvelleLigne = (p: Partial<LigneUI> = {}): LigneUI => ({
  _id: `l${seq++}`,
  reference: "",
  designation: "",
  quantiteRecue: 1,
  prixDocument: "",
  conditionnement: 1,
  statutLigne: "OK",
  _source: "SAISI",
  ...p,
});

/** Classe d'alerte visuelle pour un champ signalé incertain par le contrôle déterministe. */
const classeIncertain = (incertain: boolean) =>
  incertain
    ? " !border-amber-400 !ring-2 !ring-amber-300 dark:!ring-amber-700"
    : "";

/** Réduit une photo de smartphone (limite de requête serveur ~4 Mo) tout en gardant la lisibilité du texte. */
async function reduireImage(f: File): Promise<File> {
  if (!f.type.startsWith("image/") || f.size < 900_000) return f;
  const bmp = await createImageBitmap(f);
  const echelle = Math.min(1, 2000 / Math.max(bmp.width, bmp.height));
  const c = document.createElement("canvas");
  c.width = Math.round(bmp.width * echelle);
  c.height = Math.round(bmp.height * echelle);
  c.getContext("2d")!.drawImage(bmp, 0, 0, c.width, c.height);
  const blob: Blob | null = await new Promise((r) =>
    c.toBlob(r, "image/jpeg", 0.82),
  );
  return blob
    ? new File([blob], f.name.replace(/\.\w+$/, "") + ".jpg", {
        type: "image/jpeg",
      })
    : f;
}

export function NouvelleReceptionClient({
  chantiers,
}: {
  chantiers: { id: string; nom: string }[];
}) {
  const router = useRouter();
  const [fournisseur, setFournisseur] = useState("");
  const [numero, setNumero] = useState("");
  const [dateDocument, setDateDocument] = useState("");
  const [dateReception, setDateReception] = useState(
    new Date().toISOString().slice(0, 10),
  );
  const [numeroCommande, setNumeroCommande] = useState("");
  const [destination, setDestination] = useState<"DEPOT" | "CHANTIER">("DEPOT");
  const [chantierId, setChantierId] = useState("");
  const [observation, setObservation] = useState("");
  const [lignes, setLignes] = useState<LigneUI[]>([nouvelleLigne()]);
  const [documentId, setDocumentId] = useState<string | null>(null);
  const [origine, setOrigine] = useState<BonForm["origine"]>("SAISIE");
  const [analyse, setAnalyse] = useState<ResultatAnalyse | null>(null);
  const [apercu, setApercu] = useState<ApercuLigne[] | null>(null);
  const [verifie, setVerifie] = useState(false);
  const [incertainsConfirmes, setIncertainsConfirmes] = useState(false);
  const [busy, setBusy] = useState<string | null>(null);
  const [scanLigne, setScanLigne] = useState<string | null>(null);
  const [suggestions, setSuggestions] = useState<{
    ligne: string;
    items: { id: string; reference: string; designation: string }[];
  } | null>(null);
  const [idempotence] = useState(() => Math.random().toString(36).slice(2));
  const refCamera = useRef<HTMLInputElement>(null);
  const refFichier = useRef<HTMLInputElement>(null);

  const maj = (id: string, p: Partial<LigneUI>) => {
    // Une ligne extraite puis modifiée à la main devient « corrigée » : la provenance reste visible.
    setLignes((ls) =>
      ls.map((l) =>
        l._id === id
          ? {
              ...l,
              ...p,
              _source:
                l._source === "EXTRAIT" ? "CORRIGE" : (l._source ?? "SAISI"),
            }
          : l,
      ),
    );
    setApercu(null);
    setVerifie(false);
  };

  const appliquerExtraction = (
    x: NonNullable<ResultatAnalyse["extraction"]>,
  ) => {
    if (x.fournisseur) setFournisseur(x.fournisseur);
    if (x.numero) setNumero(x.numero);
    if (x.dateDocument) setDateDocument(x.dateDocument);
    if (x.numeroCommande) setNumeroCommande(x.numeroCommande);
    setIncertainsConfirmes(false);
    if (x.lignes.length) {
      setLignes(
        x.lignes.map((l) =>
          nouvelleLigne({
            _source: "EXTRAIT",
            reference: l.reference,
            referenceFabricant: l.referenceFabricant,
            codeBarre: l.codeBarre,
            designation: l.designation,
            marque: l.marque,
            quantiteAnnoncee: l.quantiteDocument,
            // Quantité "reçue" proposée = quantité du document, à CONFIRMER physiquement par le gérant
            quantiteRecue: l.quantiteDocument ?? 0,
            uniteDocument: l.unite,
            conditionnement: l.conditionnement ?? 1,
            prixDocument: l.prixUnitaire != null ? String(l.prixUnitaire) : "",
            observation: l.observation,
          }),
        ),
      );
    }
    setApercu(null);
    setVerifie(false);
  };

  const televerser = async (fichiers: FileList | null) => {
    if (!fichiers?.length) return;
    setBusy("Analyse du document…");
    try {
      for (const brut of Array.from(fichiers)) {
        const nom = brut.name.toLowerCase();
        if (/\.(xlsx|xls|csv)$/.test(nom)) {
          // Chargement à la demande : xlsx n'entre pas dans le bundle initial.
          const XLSX = await import("xlsx");
          const wb = XLSX.read(await brut.arrayBuffer(), { type: "array" });
          const rows = XLSX.utils.sheet_to_json<unknown[]>(
            wb.Sheets[wb.SheetNames[0]],
            { header: 1, raw: false, defval: "" },
          );
          const r = await analyserTableau(rows);
          if (!r.success) {
            toast.error(r.error);
            continue;
          }
          setOrigine("EXCEL");
          setAnalyse(null);
          appliquerExtraction(
            r.extraction as NonNullable<ResultatAnalyse["extraction"]>,
          );
          toast.success(
            `${r.extraction.lignes.length} ligne(s) lue(s) depuis le tableur — à vérifier.`,
          );
          for (const a of r.extraction.avertissements) toast.message(a);
          continue;
        }
        const fichier = await reduireImage(brut);
        const fd = new FormData();
        fd.append("file", fichier);
        const res = await fetch("/api/documents/analyser", {
          method: "POST",
          body: fd,
        });
        const data = (await res.json()) as ResultatAnalyse & { error?: string };
        if (!res.ok) {
          toast.error(data.error || "Analyse impossible.");
          continue;
        }
        setAnalyse(data);
        setDocumentId(data.documentId);
        setOrigine(brut.type.startsWith("image/") ? "SCAN" : "IMPORT");
        if (data.dejaUtilise)
          toast.warning(
            "Ce document a déjà été importé : vérifiez les liens ci-dessous avant de continuer.",
          );
        if (data.extraction) appliquerExtraction(data.extraction);
        else
          toast.message(
            data.message ||
              "Document conservé : complétez la saisie manuellement.",
          );
      }
    } catch (e) {
      toast.error("Erreur pendant l'import : " + (e as Error).message);
    } finally {
      setBusy(null);
      if (refCamera.current) refCamera.current.value = "";
      if (refFichier.current) refFichier.current.value = "";
    }
  };

  const formulaire = (): BonForm => ({
    fournisseur,
    numero,
    dateDocument: dateDocument || null,
    dateReception: dateReception || null,
    numeroCommande: numeroCommande || null,
    destination,
    chantierId: destination === "CHANTIER" ? chantierId : null,
    origine,
    observation: observation || null,
    documentId,
    lignes: lignes
      .filter((l) => l.reference.trim() || l.designation.trim())
      .map(({ _id, ...l }) => {
        void _id;
        return {
          ...l,
          prixDocument: l.prixDocument === "" ? null : l.prixDocument,
        };
      }),
  });

  const verifier = async () => {
    setBusy("Vérification…");
    const r = await previsualiserBon(formulaire());
    setBusy(null);
    if (!r.success) return toast.error(r.error);
    setApercu(r.lignes);
    setLignes((ls) => {
      const actives = ls.filter(
        (l) => l.reference.trim() || l.designation.trim(),
      );
      return ls.map((l) => {
        const i = actives.findIndex((a) => a._id === l._id);
        const ap = i >= 0 ? r.lignes[i] : null;
        return ap?.articleId && !l.articleId
          ? { ...l, articleId: ap.articleId }
          : l;
      });
    });
  };

  const enregistrer = async (valider: boolean) => {
    if (!fournisseur.trim() || !numero.trim())
      return toast.error("Fournisseur et numéro de bon obligatoires.");
    if (destination === "CHANTIER" && !chantierId)
      return toast.error("Choisissez le chantier de la livraison directe.");
    if (valider && !verifie)
      return toast.error(
        "Confirmez d'abord avoir contrôlé les quantités physiquement reçues.",
      );
    if (valider && incertainsBloquants.length > 0 && !incertainsConfirmes)
      return toast.error(
        "Des champs signalés incertains doivent être confirmés avant la validation.",
      );
    setBusy(valider ? "Validation de la réception…" : "Enregistrement…");
    const r = await enregistrerBon(formulaire(), valider);
    setBusy(null);
    if (!r.success) {
      toast.error(r.error);
      if ("doublon" in r && r.doublon && r.bonId)
        router.push(`/livraisons/${r.bonId}`);
      return;
    }
    toast.success(
      valider
        ? `Réception validée : ${r.validation?.mouvementsCrees ?? 0} mouvement(s), ${r.validation?.articlesCrees ?? 0} article(s) créé(s).`
        : "Brouillon enregistré.",
    );
    router.push(`/livraisons/${r.bonId}`);
  };

  const rechercher = async (ligne: string, q: string) => {
    const items = await chercherArticles(q);
    setSuggestions({ ligne, items });
  };

  const typeDoc = analyse?.extraction?.type ?? analyse?.classification?.type;
  const mauvaisType =
    typeDoc && typeDoc !== "BON_LIVRAISON" && typeDoc !== "INCONNU";

  // Incertitudes déterministes : indexées pour surligner les champs concernés.
  const incertitudes = analyse?.controle?.incertitudes ?? [];
  const incertainsBloquants = incertitudes.filter(
    (c) => c.severite === "bloquant",
  );
  const estIncertain = (champ: string, numeroLigne?: number) =>
    incertitudes.some(
      (c) =>
        c.champ === champ &&
        (numeroLigne === undefined
          ? c.cible === "document"
          : c.numeroLigne === numeroLigne),
    );
  const qualiteDegradee =
    analyse?.controle &&
    analyse.controle.qualite.niveau !== "OK" &&
    analyse.controle.qualite.niveau !== "INCONNU";

  return (
    <div className="w-full min-w-0 max-w-7xl mx-auto space-y-4 pb-24 animate-in fade-in duration-200">
      <EnTete
        etiquette="Réception fournisseur"
        titre="Nouvelle réception"
        sousTitre="Photographiez ou importez le bon de livraison, vérifiez les quantités réellement reçues, puis validez : le stock est mis à jour immédiatement."
        actions={
          <Link href="/livraisons" className={classeBouton.secondaire}>
            Retour à la liste
          </Link>
        }
      />

      <Carte className="p-4 space-y-3">
        <h2 className="text-sm font-bold text-slate-900 dark:text-white">
          1. Document (facultatif — la saisie manuelle reste toujours possible)
        </h2>
        <div className="flex flex-wrap gap-2">
          <input
            ref={refCamera}
            type="file"
            accept="image/*"
            capture="environment"
            className="hidden"
            onChange={(e) => televerser(e.target.files)}
          />
          <input
            ref={refFichier}
            type="file"
            multiple
            accept=".pdf,.jpg,.jpeg,.png,.webp,.csv,.xlsx,.xls,.txt,.json,application/pdf,image/*"
            className="hidden"
            onChange={(e) => televerser(e.target.files)}
          />
          <button
            type="button"
            className={classeBouton.secondaire}
            onClick={() => refCamera.current?.click()}
            disabled={!!busy}
          >
            <Camera className="h-4 w-4" /> Photographier le bon
          </button>
          <button
            type="button"
            className={classeBouton.secondaire}
            onClick={() => refFichier.current?.click()}
            disabled={!!busy}
          >
            <FileUp className="h-4 w-4" /> Importer PDF / image / Excel / CSV
          </button>
          {busy && (
            <span className="inline-flex items-center gap-2 text-sm text-slate-600 dark:text-slate-300">
              <Loader2 className="h-4 w-4 animate-spin" /> {busy}
            </span>
          )}
        </div>
        {analyse && (
          <div className="space-y-2 text-sm">
            <div className="flex flex-wrap items-center gap-2">
              <Badge
                ton={
                  analyse.moteur === "GEMINI"
                    ? "vert"
                    : analyse.moteur === "SIMULE"
                      ? "orange"
                      : "gris"
                }
                titre="Moteur ayant produit l'extraction"
              >
                {analyse.moteur === "GEMINI"
                  ? "Lecture IA"
                  : analyse.moteur === "SIMULE"
                    ? "Extraction SIMULÉE (test)"
                    : "Saisie manuelle"}
              </Badge>
              {analyse.classification && (
                <Badge ton="bleu">
                  Type détecté :{" "}
                  {analyse.classification.type.replace("_", " ").toLowerCase()}{" "}
                  ({Math.round(analyse.classification.confiance * 100)} %)
                </Badge>
              )}
              {analyse.controle && (
                <Badge
                  ton={
                    analyse.controle.fiabilite === "FORTE"
                      ? "vert"
                      : analyse.controle.fiabilite === "MOYENNE"
                        ? "orange"
                        : "rouge"
                  }
                  titre="Score déterministe : règles vérifiables respectées (indépendant de la confiance déclarée par l'IA)"
                >
                  Fiabilité {analyse.controle.fiabilite.toLowerCase()} (
                  {analyse.controle.score})
                </Badge>
              )}
              {documentId && (
                <a
                  className="text-blue-700 dark:text-blue-300 underline"
                  href={`/api/documents/${documentId}`}
                  target="_blank"
                  rel="noreferrer"
                >
                  Voir le document original
                </a>
              )}
            </div>
            {qualiteDegradee && (
              <div className="rounded-xl border border-amber-300 bg-amber-50 p-2 text-amber-900 space-y-1">
                <p className="font-semibold">
                  Qualité du document{" "}
                  {analyse.controle!.qualite.niveau === "ILLISIBLE"
                    ? "quasi illisible"
                    : "dégradée"}{" "}
                  — les valeurs lues peuvent être fausses.
                </p>
                {analyse.controle!.qualite.raisons.map((r) => (
                  <p key={r} className="text-xs">
                    • {r}
                  </p>
                ))}
                <button
                  type="button"
                  className={`${classeBouton.secondaire} !min-h-8 text-xs`}
                  onClick={() => refCamera.current?.click()}
                  disabled={!!busy}
                >
                  <Camera className="h-3.5 w-3.5" /> Reprendre la photo
                </button>
              </div>
            )}
            {analyse.message && (
              <p className="text-slate-600 dark:text-slate-300">
                {analyse.message}
              </p>
            )}
            {mauvaisType && (
              <p className="rounded-xl border border-amber-300 bg-amber-50 p-2 text-amber-900">
                Ce document semble être de type «{" "}
                {typeDoc?.replace("_", " ").toLowerCase()} », pas un bon de
                livraison.{" "}
                {typeDoc === "AVOIR" ? (
                  <Link className="underline font-semibold" href="/avoirs">
                    Importez-le plutôt dans Avoirs.
                  </Link>
                ) : typeDoc === "FACTURE" ? (
                  <Link
                    className="underline font-semibold"
                    href="/fournisseurs"
                  >
                    Importez-le plutôt dans Fournisseurs (factures).
                  </Link>
                ) : null}
              </p>
            )}
            {analyse.dejaUtilise && (
              <p className="rounded-xl border border-rose-300 bg-rose-50 p-2 text-rose-900">
                Document déjà importé :{" "}
                {[
                  ...analyse.liens.bons.map((b) => (
                    <Link
                      key={b.id}
                      className="underline"
                      href={`/livraisons/${b.id}`}
                    >
                      BL {b.numero} ({b.statut})
                    </Link>
                  )),
                  ...analyse.liens.factures.map((f) => (
                    <span key={f.id}>facture {f.numeroFacture}</span>
                  )),
                  ...analyse.liens.avoirs.map((a) => (
                    <span key={a.id}>avoir {a.numero}</span>
                  )),
                ].map((el, i) => (
                  <span key={i}>
                    {i > 0 ? ", " : ""}
                    {el}
                  </span>
                ))}
              </p>
            )}
            {analyse.extraction?.avertissements.map((a) => (
              <p key={a} className="text-amber-800 dark:text-amber-300">
                ⚠ {a}
              </p>
            ))}
          </div>
        )}
      </Carte>

      <Carte className="p-4 space-y-3">
        <h2 className="text-sm font-bold text-slate-900 dark:text-white">
          2. Livraison
        </h2>
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
          <label className="text-xs font-semibold">
            Fournisseur *
            <input
              className={`${classeChamp} mt-1${classeIncertain(estIncertain("fournisseur"))}`}
              value={fournisseur}
              onChange={(e) => setFournisseur(e.target.value)}
              placeholder="ex : Rexel"
            />
          </label>
          <label className="text-xs font-semibold">
            N° du bon de livraison *
            <input
              className={`${classeChamp} mt-1${classeIncertain(estIncertain("numero"))}`}
              value={numero}
              onChange={(e) => setNumero(e.target.value)}
            />
          </label>
          <label className="text-xs font-semibold">
            Date du document
            <input
              type="date"
              className={`${classeChamp} mt-1`}
              value={dateDocument}
              onChange={(e) => setDateDocument(e.target.value)}
            />
          </label>
          <label className="text-xs font-semibold">
            Date réelle de réception
            <input
              type="date"
              className={`${classeChamp} mt-1`}
              value={dateReception}
              onChange={(e) => setDateReception(e.target.value)}
            />
          </label>
          <label className="text-xs font-semibold">
            N° de commande
            <input
              className={`${classeChamp} mt-1`}
              value={numeroCommande}
              onChange={(e) => setNumeroCommande(e.target.value)}
            />
          </label>
          <label className="text-xs font-semibold">
            Destination
            <select
              className={`${classeChamp} mt-1`}
              value={destination}
              onChange={(e) =>
                setDestination(e.target.value as "DEPOT" | "CHANTIER")
              }
            >
              <option value="DEPOT">Dépôt (stock)</option>
              <option value="CHANTIER">Livraison directe sur chantier</option>
            </select>
          </label>
          {destination === "CHANTIER" && (
            <label className="text-xs font-semibold">
              Chantier *
              <select
                className={`${classeChamp} mt-1`}
                value={chantierId}
                onChange={(e) => setChantierId(e.target.value)}
              >
                <option value="">— choisir —</option>
                {chantiers.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.nom}
                  </option>
                ))}
              </select>
            </label>
          )}
          <label className="text-xs font-semibold sm:col-span-2">
            Observation
            <input
              className={`${classeChamp} mt-1`}
              value={observation}
              onChange={(e) => setObservation(e.target.value)}
            />
          </label>
        </div>
      </Carte>

      <Carte className="p-4 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h2 className="text-sm font-bold text-slate-900 dark:text-white">
            3. Lignes — quantités réellement reçues
          </h2>
          <button
            type="button"
            className={classeBouton.secondaire}
            onClick={() => setLignes((l) => [...l, nouvelleLigne()])}
          >
            <Plus className="h-4 w-4" /> Ajouter une ligne
          </button>
        </div>
        <p className="text-xs text-slate-500">
          « Annoncée » vient du document ; « Reçue » est la quantité que vous
          confirmez physiquement (elle seule entre en stock). Conditionnement :
          unités de stock par unité du document (ex. 100 pour une boîte de 100).
        </p>
        <div className="space-y-3">
          {lignes.map((l, i) => {
            const ap =
              apercu?.[
                lignes
                  .filter((x) => x.reference.trim() || x.designation.trim())
                  .findIndex((x) => x._id === l._id)
              ] ?? null;
            const prix = ap ? LIBELLE_PRIX[ap.prixStatut] : null;
            const numLigne = i + 1;
            const catStatut = l.reference
              ? analyse?.controle?.catalogue?.[l.reference]
              : undefined;
            return (
              <div
                key={l._id}
                className="rounded-xl border border-slate-200 dark:border-white/10 p-3 space-y-2"
              >
                <div className="grid grid-cols-2 lg:grid-cols-12 gap-2 items-end">
                  <label className="col-span-2 lg:col-span-3 text-[11px] font-semibold">
                    Référence fournisseur
                    <div className="flex gap-1 mt-1">
                      <input
                        className={`${classeChamp}${classeIncertain(estIncertain("reference", numLigne))}`}
                        value={l.reference}
                        onChange={(e) =>
                          maj(l._id, {
                            reference: e.target.value,
                            articleId: null,
                          })
                        }
                      />
                      <button
                        type="button"
                        aria-label="Scanner un code-barres"
                        title="Scanner un code-barres"
                        className={classeBouton.secondaire}
                        onClick={() => setScanLigne(l._id)}
                      >
                        <ScanLine className="h-4 w-4" />
                      </button>
                    </div>
                  </label>
                  <label className="col-span-2 lg:col-span-4 text-[11px] font-semibold">
                    Désignation
                    <input
                      className={`${classeChamp} mt-1`}
                      value={l.designation}
                      onChange={(e) =>
                        maj(l._id, { designation: e.target.value })
                      }
                    />
                  </label>
                  <label className="text-[11px] font-semibold lg:col-span-1">
                    Annoncée
                    <input
                      type="number"
                      min={0}
                      className={`${classeChamp} mt-1`}
                      value={l.quantiteAnnoncee ?? ""}
                      onChange={(e) =>
                        maj(l._id, {
                          quantiteAnnoncee:
                            e.target.value === ""
                              ? null
                              : Number(e.target.value),
                        })
                      }
                    />
                  </label>
                  <label className="text-[11px] font-semibold lg:col-span-1">
                    Reçue *
                    <input
                      type="number"
                      min={0}
                      className={`${classeChamp} mt-1${classeIncertain(estIncertain("quantiteDocument", numLigne))}`}
                      value={l.quantiteRecue}
                      onChange={(e) =>
                        maj(l._id, { quantiteRecue: Number(e.target.value) })
                      }
                    />
                  </label>
                  <label className="text-[11px] font-semibold lg:col-span-1">
                    Conditionn.
                    <input
                      type="number"
                      min={1}
                      className={`${classeChamp} mt-1${classeIncertain(estIncertain("conditionnement", numLigne))}`}
                      value={l.conditionnement ?? 1}
                      onChange={(e) =>
                        maj(l._id, {
                          conditionnement: Math.max(
                            1,
                            Number(e.target.value) || 1,
                          ),
                        })
                      }
                    />
                  </label>
                  <label className="text-[11px] font-semibold lg:col-span-1">
                    Prix HT doc.
                    <input
                      inputMode="decimal"
                      className={`${classeChamp} mt-1${classeIncertain(estIncertain("prixUnitaire", numLigne))}`}
                      value={l.prixDocument}
                      placeholder="inconnu"
                      onChange={(e) =>
                        maj(l._id, { prixDocument: e.target.value })
                      }
                    />
                  </label>
                  <button
                    type="button"
                    aria-label="Supprimer la ligne"
                    className={`${classeBouton.danger} lg:col-span-1`}
                    onClick={() =>
                      setLignes((ls) =>
                        ls.length > 1 ? ls.filter((x) => x._id !== l._id) : ls,
                      )
                    }
                  >
                    <Trash2 className="h-4 w-4" />
                  </button>
                </div>
                <div className="flex flex-wrap items-center gap-2">
                  {l._source === "EXTRAIT" && (
                    <Badge
                      ton="bleu"
                      titre="Valeurs lues automatiquement sur le document — à vérifier"
                    >
                      lu
                    </Badge>
                  )}
                  {l._source === "CORRIGE" && (
                    <Badge
                      ton="orange"
                      titre="Valeur modifiée manuellement après extraction"
                    >
                      corrigé
                    </Badge>
                  )}
                  {l._source === "SAISI" && (
                    <Badge ton="gris" titre="Ligne saisie manuellement">
                      saisi
                    </Badge>
                  )}
                  {catStatut?.statut === "CONNU" && (
                    <Badge
                      ton="vert"
                      titre="Référence reconnue dans le catalogue"
                    >
                      catalogue
                    </Badge>
                  )}
                  {catStatut?.statut === "PROCHE" && (
                    <Badge
                      ton="rouge"
                      titre="Ressemble à une référence catalogue — possible erreur de lecture, confirmez l'article"
                    >
                      ≈ {catStatut.suggestion}
                    </Badge>
                  )}
                  <select
                    aria-label={`Statut de la ligne ${i + 1}`}
                    className={`${classeChamp} !w-auto !min-h-9 text-xs`}
                    value={l.statutLigne}
                    onChange={(e) =>
                      maj(l._id, {
                        statutLigne: e.target.value as LigneForm["statutLigne"],
                      })
                    }
                  >
                    {STATUTS.map(([v, t]) => (
                      <option key={v} value={v}>
                        {t}
                      </option>
                    ))}
                  </select>
                  <input
                    className={`${classeChamp} !w-48 !min-h-9 text-xs`}
                    placeholder="Chercher un article du catalogue…"
                    onChange={(e) => rechercher(l._id, e.target.value)}
                  />
                  {l.articleId && <Badge ton="vert">Article choisi</Badge>}
                  {!l.articleId &&
                    (!ap || ap.statutRapprochement !== "RAPPROCHE") && (
                      <label className="inline-flex items-center gap-1.5 text-xs">
                        <input
                          type="checkbox"
                          checked={!!l.creerArticle}
                          onChange={(e) =>
                            maj(l._id, { creerArticle: e.target.checked })
                          }
                        />{" "}
                        Créer l&apos;article s&apos;il est inconnu
                      </label>
                    )}
                </div>
                {suggestions?.ligne === l._id &&
                  suggestions.items.length > 0 && (
                    <ul className="rounded-xl border border-slate-200 dark:border-white/10 divide-y text-sm">
                      {suggestions.items.map((s) => (
                        <li key={s.id}>
                          <button
                            type="button"
                            className="w-full text-left px-3 py-2 hover:bg-slate-50 dark:hover:bg-white/5"
                            onClick={() => {
                              maj(l._id, { articleId: s.id });
                              setSuggestions(null);
                            }}
                          >
                            <span className="font-semibold">{s.reference}</span>{" "}
                            — {s.designation}
                          </button>
                        </li>
                      ))}
                    </ul>
                  )}
                {ap && (
                  <div className="flex flex-wrap items-center gap-2 text-xs text-slate-600 dark:text-slate-300">
                    {ap.statutRapprochement === "RAPPROCHE" ? (
                      <Badge ton="vert">{ap.articleReference}</Badge>
                    ) : ap.statutRapprochement === "A_CREER" ? (
                      <Badge ton="bleu">Article à créer</Badge>
                    ) : (
                      <Badge ton="rouge">Article non rapproché</Badge>
                    )}
                    {ap.stockActuel !== null && (
                      <span>
                        Stock actuel {ap.stockActuel} → prévisionnel{" "}
                        {ap.stockPrevisionnel}{" "}
                        {destination === "CHANTIER" && "(dépôt inchangé)"}
                      </span>
                    )}
                    <span>{ap.quantiteUnites} unité(s) de stock</span>
                    {prix && (
                      <Badge ton={prix.ton} titre={prix.aide}>
                        {prix.libelle}
                        {ap.prixUnitaire
                          ? ` · ${Number(ap.prixUnitaire).toFixed(4)} € / u.`
                          : ""}
                      </Badge>
                    )}
                    {ap.erreur && (
                      <span className="text-rose-700">{ap.erreur}</span>
                    )}
                  </div>
                )}
              </div>
            );
          })}
        </div>
      </Carte>

      <div className="fixed inset-x-0 bottom-0 z-30 border-t border-slate-200 dark:border-white/10 bg-white/95 dark:bg-[#0c1017]/95 p-3 backdrop-blur">
        <div className="mx-auto max-w-7xl flex flex-col sm:flex-row sm:items-center gap-3 justify-between">
          <div className="space-y-2">
            <label className="inline-flex items-start gap-2 text-sm">
              <input
                type="checkbox"
                className="mt-1"
                checked={verifie}
                disabled={!apercu}
                onChange={(e) => setVerifie(e.target.checked)}
              />
              <span>
                J&apos;ai contrôlé les quantités{" "}
                <strong>réellement reçues</strong> (la lecture du document ne
                prouve pas la réception).
                {!apercu && (
                  <em className="block text-xs text-slate-500">
                    Lancez d&apos;abord « Vérifier ».
                  </em>
                )}
              </span>
            </label>
            {incertainsBloquants.length > 0 && (
              <label className="inline-flex items-start gap-2 text-sm text-amber-900 dark:text-amber-200">
                <input
                  type="checkbox"
                  className="mt-1"
                  checked={incertainsConfirmes}
                  onChange={(e) => setIncertainsConfirmes(e.target.checked)}
                />
                <span>
                  J&apos;ai relu et confirmé les{" "}
                  <strong>
                    {incertainsBloquants.length} champ(s) signalé(s)
                  </strong>{" "}
                  sur le document original
                  {incertainsBloquants.slice(0, 3).map((c) => (
                    <em key={c.motif} className="block text-xs">
                      • {c.motif}
                    </em>
                  ))}
                </span>
              </label>
            )}
          </div>
          <div className="flex flex-wrap gap-2">
            <button
              type="button"
              className={classeBouton.secondaire}
              onClick={verifier}
              disabled={!!busy}
            >
              Vérifier le tableau
            </button>
            <button
              type="button"
              className={classeBouton.secondaire}
              onClick={() => enregistrer(false)}
              disabled={!!busy}
            >
              Enregistrer en brouillon
            </button>
            <button
              type="button"
              className={classeBouton.primaire}
              onClick={() => enregistrer(true)}
              disabled={
                !!busy ||
                !verifie ||
                (incertainsBloquants.length > 0 && !incertainsConfirmes)
              }
              data-idem={idempotence}
            >
              {busy?.startsWith("Validation") ? (
                <Loader2 className="h-4 w-4 animate-spin" />
              ) : null}{" "}
              Valider la réception
            </button>
          </div>
        </div>
      </div>

      {scanLigne && (
        <BarcodeScanner
          onClose={() => setScanLigne(null)}
          onScan={(code) => {
            maj(scanLigne, {
              reference: code,
              codeBarre: code,
              articleId: null,
            });
            setScanLigne(null);
            toast.success(`Code lu : ${code}`);
          }}
        />
      )}
    </div>
  );
}
