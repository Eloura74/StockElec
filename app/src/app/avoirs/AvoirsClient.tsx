"use client";

import { useRef, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import { Loader2, Plus, Upload } from "lucide-react";
import {
  changerCategorieAction,
  contesterAvoirAction,
  enregistrerAvoirAction,
  enregistrerRetourAction,
  facturesPourImputation,
  imputerAvoirAction,
  suggererCategorie,
  validerAvoirAction,
  type AvoirResume,
} from "@/app/actions/avoirs";
import { chercherArticles } from "@/app/actions/livraisons";
import { CATEGORIES_AVOIR, type CategorieAvoir } from "@/lib/avoirs/categories";
import {
  Badge,
  Carte,
  EnTete,
  Kpi,
  LIBELLE_CATEGORIE_AVOIR,
  LIBELLE_STATUT_AVOIR,
  classeBouton,
  classeChamp,
  dateFr,
  euro,
} from "@/components/v2/ui";

type Retour = {
  id: string;
  fournisseur: string;
  quantite: number;
  motif: string | null;
  date: string;
  article: { reference: string; designation: string };
};
type Facture = {
  id: string;
  numero: string | null;
  date: string;
  lignes: {
    id: string;
    reference: string;
    quantite: number;
    prixUnitaire: number;
    alerteHausse: boolean;
  }[];
};
type LigneForm = {
  reference: string;
  designation: string;
  montantHT: string;
  quantite: string;
};

const STATUTS = [
  "TOUS",
  "ATTENDU",
  "A_VERIFIER",
  "RECU",
  "PARTIELLEMENT_RAPPROCHE",
  "RAPPROCHE",
  "NON_RAPPROCHE",
  "CONTESTE",
];

export function AvoirsClient({
  avoirs,
  retours,
  filtres,
}: {
  avoirs: AvoirResume[];
  retours: Retour[];
  filtres: { statut: string; fournisseur: string; q: string };
}) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [formOuvert, setFormOuvert] = useState(false);
  const [ouvert, setOuvert] = useState<string | null>(null);
  const [documentId, setDocumentId] = useState<string | null>(null);
  const [moteur, setMoteur] = useState<string | null>(null);
  const [controle, setControle] = useState<{
    score: number;
    fiabilite: "FORTE" | "MOYENNE" | "FAIBLE";
    qualite: { niveau: string; raisons: string[] };
    incertitudes: { motif: string; severite: string }[];
  } | null>(null);
  const [f, setF] = useState({
    fournisseur: "",
    numero: "",
    date: "",
    motif: "",
    totalHT: "",
    numeroFactureOrigine: "",
    categorie: "A_CONFIRMER" as CategorieAvoir,
    avoirAttenduId: "",
  });
  const [lignes, setLignes] = useState<LigneForm[]>([
    { reference: "", designation: "", montantHT: "", quantite: "" },
  ]);
  const [propositionCat, setPropositionCat] = useState<string | null>(null);
  const refFichier = useRef<HTMLInputElement>(null);

  const agir = async <T extends { success: boolean; error?: string }>(
    fn: () => Promise<T>,
    ok: string,
  ) => {
    setBusy(true);
    const r = await fn();
    setBusy(false);
    if (!r.success) {
      toast.error(r.error || "Action impossible.");
      return false;
    }
    toast.success(ok);
    router.refresh();
    return true;
  };

  const total = avoirs.reduce((s, a) => s + Number(a.totalHT), 0);
  const impute = avoirs.reduce((s, a) => s + Number(a.impute), 0);
  const attendu = avoirs
    .filter((a) => a.statut === "ATTENDU")
    .reduce((s, a) => s + Number(a.montantAttendu ?? a.totalHT), 0);

  const importer = async (fichiers: FileList | null) => {
    if (!fichiers?.[0]) return;
    setBusy(true);
    try {
      const fd = new FormData();
      fd.append("file", fichiers[0]);
      const res = await fetch("/api/documents/analyser", {
        method: "POST",
        body: fd,
      });
      const d = await res.json();
      if (!res.ok) return toast.error(d.error || "Analyse impossible.");
      setDocumentId(d.documentId);
      setMoteur(d.moteur);
      setControle(d.controle ?? null);
      setFormOuvert(true);
      if (d.dejaUtilise)
        toast.warning(
          "Ce document a déjà été importé (voir avoirs existants).",
        );
      const x = d.extraction;
      const type = x?.type ?? d.classification?.type;
      if (type && type !== "AVOIR" && type !== "INCONNU")
        toast.warning(
          `Ce document semble être de type « ${String(type).toLowerCase().replace("_", " ")} », pas un avoir.`,
        );
      if (x) {
        setF((p) => ({
          ...p,
          fournisseur: x.fournisseur ?? p.fournisseur,
          numero: x.numero ?? p.numero,
          date: x.dateDocument ?? p.date,
          motif: x.motif ?? p.motif,
          totalHT: x.totalHT != null ? String(x.totalHT) : p.totalHT,
          numeroFactureOrigine:
            x.numeroFactureOrigine ?? p.numeroFactureOrigine,
        }));
        if (x.lignes?.length) {
          // Les montants sont repris TELS QU'IMPRIMÉS (avec leur signe) : la normalisation positive est faite une seule fois côté serveur
          setLignes(
            x.lignes.map(
              (l: {
                reference: string;
                designation: string;
                montantHT: number | null;
                prixUnitaire: number | null;
                quantiteDocument: number | null;
              }) => ({
                reference: l.reference,
                designation: l.designation,
                montantHT: String(
                  l.montantHT ??
                    (l.prixUnitaire != null && l.quantiteDocument != null
                      ? l.prixUnitaire * l.quantiteDocument
                      : ""),
                ),
                quantite:
                  l.quantiteDocument != null ? String(l.quantiteDocument) : "",
              }),
            ),
          );
        }
        if (x.motif) {
          const c = await suggererCategorie(x.motif);
          setF((p) => ({ ...p, categorie: c.categorie }));
          setPropositionCat(
            `Catégorie proposée d'après le motif (confiance ${Math.round(c.confiance * 100)} %) — modifiable.`,
          );
        }
      }
      if (d.message) toast.message(d.message);
    } finally {
      setBusy(false);
      if (refFichier.current) refFichier.current.value = "";
    }
  };

  const enregistrer = async () => {
    if (!f.fournisseur.trim() || !f.numero.trim())
      return toast.error("Fournisseur et numéro d'avoir obligatoires.");
    const ok = await agir(
      () =>
        enregistrerAvoirAction({
          fournisseur: f.fournisseur,
          numero: f.numero,
          dateAvoir: f.date || null,
          categorie: f.categorie,
          motif: f.motif || null,
          totalHT: f.totalHT === "" ? null : f.totalHT,
          lignes: lignes
            .filter((l) => l.montantHT !== "")
            .map((l) => ({
              reference: l.reference,
              designation: l.designation,
              quantite: l.quantite ? Number(l.quantite) : null,
              montantHT: l.montantHT,
            })),
          numeroFactureOrigine: f.numeroFactureOrigine || null,
          documentId,
          avoirAttenduId: f.avoirAttenduId || null,
        }),
      "Avoir enregistré (à vérifier).",
    );
    if (ok) setFormOuvert(false);
  };

  return (
    <div className="w-full min-w-0 max-w-7xl mx-auto space-y-4 pb-10 animate-in fade-in duration-200">
      <EnTete
        etiquette="Achats & Finance"
        titre="Avoirs fournisseurs"
        sousTitre="Un avoir est une régularisation FINANCIÈRE : il diminue le montant dû et ne modifie jamais le stock. Un retour physique de matériel est enregistré à part (une seule sortie), puis rapproché de l'avoir."
        actions={
          <>
            <input
              ref={refFichier}
              type="file"
              accept=".pdf,.jpg,.jpeg,.png,.webp,.txt,.json"
              className="hidden"
              onChange={(e) => importer(e.target.files)}
            />
            <button
              type="button"
              className={classeBouton.secondaire}
              onClick={() => refFichier.current?.click()}
              disabled={busy}
            >
              <Upload className="h-4 w-4" /> Importer un avoir
            </button>
            <button
              type="button"
              className={classeBouton.primaire}
              onClick={() => setFormOuvert((o) => !o)}
            >
              <Plus className="h-4 w-4" /> Saisir un avoir
            </button>
          </>
        }
      />

      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
        <Kpi titre="Avoirs listés" valeur={avoirs.length} ton="bleu" />
        <Kpi
          titre="Attendus"
          valeur={euro(attendu)}
          aide="Montants HT attendus, pas encore reçus"
          ton="orange"
        />
        <Kpi
          titre="Reçus (HT)"
          valeur={euro(total - attendu)}
          aide={`${euro(impute)} déjà imputés`}
          ton="vert"
        />
        <Kpi
          titre="Restant à rapprocher"
          valeur={euro(total - attendu - impute)}
          aide="Avoirs reçus non encore imputés"
          ton={total - attendu - impute > 0.005 ? "orange" : "gris"}
        />
      </div>

      {retours.length > 0 && (
        <Carte className="p-3 border-amber-300 dark:border-amber-800">
          <p className="text-sm font-semibold">
            {retours.length} retour(s) fournisseur sans avoir : avoir attendu
          </p>
          <ul className="text-xs text-slate-600 dark:text-slate-300 mt-1 space-y-0.5">
            {retours.slice(0, 5).map((r) => (
              <li key={r.id}>
                {dateFr(r.date)} · {r.fournisseur} · {r.quantite} ×{" "}
                {r.article.reference}
                {r.motif ? ` (${r.motif})` : ""}
              </li>
            ))}
          </ul>
        </Carte>
      )}

      {formOuvert && (
        <Carte className="p-4 space-y-3">
          <h2 className="text-sm font-bold">Nouvel avoir</h2>
          {moteur && (
            <Badge
              ton={
                moteur === "SIMULE"
                  ? "orange"
                  : moteur === "GEMINI"
                    ? "vert"
                    : "gris"
              }
            >
              {moteur === "SIMULE"
                ? "Extraction SIMULÉE (test)"
                : moteur === "GEMINI"
                  ? "Lecture IA"
                  : "Saisie manuelle"}
            </Badge>
          )}
          {controle && (
            <Badge
              ton={
                controle.fiabilite === "FORTE"
                  ? "vert"
                  : controle.fiabilite === "MOYENNE"
                    ? "orange"
                    : "rouge"
              }
              titre="Score déterministe du contrôle documentaire (indépendant de la confiance IA)"
            >
              Fiabilité {controle.fiabilite.toLowerCase()} ({controle.score})
            </Badge>
          )}
          {documentId && (
            <a
              className="ml-2 text-sm underline text-blue-700 dark:text-blue-300"
              href={`/api/documents/${documentId}`}
              target="_blank"
              rel="noreferrer"
            >
              Document original
            </a>
          )}
          {controle &&
            (controle.qualite.niveau === "DEGRADE" ||
              controle.qualite.niveau === "ILLISIBLE") && (
              <p className="rounded-xl border border-amber-300 bg-amber-50 p-2 text-sm text-amber-900">
                Qualité du document{" "}
                {controle.qualite.niveau === "ILLISIBLE"
                  ? "quasi illisible"
                  : "dégradée"}{" "}
                — relisez chaque montant sur l'original avant de valider.
                {controle.qualite.raisons.map((r) => (
                  <em key={r} className="block text-xs">
                    • {r}
                  </em>
                ))}
              </p>
            )}
          {controle &&
            controle.incertitudes
              .filter((c) => c.severite === "bloquant")
              .slice(0, 4)
              .map((c) => (
                <p
                  key={c.motif}
                  className="text-sm text-amber-800 dark:text-amber-300"
                >
                  ⚠ {c.motif}
                </p>
              ))}
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
            <label className="text-xs font-semibold">
              Fournisseur *
              <input
                className={`${classeChamp} mt-1`}
                value={f.fournisseur}
                onChange={(e) => setF({ ...f, fournisseur: e.target.value })}
              />
            </label>
            <label className="text-xs font-semibold">
              N° d&apos;avoir *
              <input
                className={`${classeChamp} mt-1`}
                value={f.numero}
                onChange={(e) => setF({ ...f, numero: e.target.value })}
              />
            </label>
            <label className="text-xs font-semibold">
              Date
              <input
                type="date"
                className={`${classeChamp} mt-1`}
                value={f.date}
                onChange={(e) => setF({ ...f, date: e.target.value })}
              />
            </label>
            <label className="text-xs font-semibold">
              Facture d&apos;origine
              <input
                className={`${classeChamp} mt-1`}
                value={f.numeroFactureOrigine}
                onChange={(e) =>
                  setF({ ...f, numeroFactureOrigine: e.target.value })
                }
              />
            </label>
            <label className="text-xs font-semibold sm:col-span-2">
              Motif
              <input
                className={`${classeChamp} mt-1`}
                value={f.motif}
                onChange={(e) => setF({ ...f, motif: e.target.value })}
                onBlur={async () => {
                  if (f.motif && f.categorie === "A_CONFIRMER") {
                    const c = await suggererCategorie(f.motif);
                    setF((p) => ({ ...p, categorie: c.categorie }));
                    setPropositionCat(
                      `Catégorie proposée (confiance ${Math.round(c.confiance * 100)} %) — modifiable.`,
                    );
                  }
                }}
              />
            </label>
            <label className="text-xs font-semibold">
              Nature de l&apos;avoir
              <select
                className={`${classeChamp} mt-1`}
                value={f.categorie}
                onChange={(e) =>
                  setF({ ...f, categorie: e.target.value as CategorieAvoir })
                }
              >
                {CATEGORIES_AVOIR.map((c) => (
                  <option key={c} value={c}>
                    {LIBELLE_CATEGORIE_AVOIR[c]}
                  </option>
                ))}
              </select>
              {propositionCat && (
                <span className="block text-[11px] font-normal text-slate-500">
                  {propositionCat}
                </span>
              )}
            </label>
            <label className="text-xs font-semibold">
              Total HT (signe du document accepté)
              <input
                inputMode="decimal"
                className={`${classeChamp} mt-1`}
                value={f.totalHT}
                onChange={(e) => setF({ ...f, totalHT: e.target.value })}
              />
            </label>
          </div>
          <div className="space-y-2">
            {lignes.map((l, i) => (
              <div key={i} className="grid grid-cols-2 lg:grid-cols-12 gap-2">
                <input
                  aria-label="Référence"
                  className={`${classeChamp} lg:col-span-3`}
                  placeholder="Référence"
                  value={l.reference}
                  onChange={(e) =>
                    setLignes((ls) =>
                      ls.map((x, j) =>
                        j === i ? { ...x, reference: e.target.value } : x,
                      ),
                    )
                  }
                />
                <input
                  aria-label="Désignation"
                  className={`${classeChamp} lg:col-span-5`}
                  placeholder="Désignation"
                  value={l.designation}
                  onChange={(e) =>
                    setLignes((ls) =>
                      ls.map((x, j) =>
                        j === i ? { ...x, designation: e.target.value } : x,
                      ),
                    )
                  }
                />
                <input
                  aria-label="Quantité"
                  inputMode="numeric"
                  className={`${classeChamp} lg:col-span-1`}
                  placeholder="Qté"
                  value={l.quantite}
                  onChange={(e) =>
                    setLignes((ls) =>
                      ls.map((x, j) =>
                        j === i ? { ...x, quantite: e.target.value } : x,
                      ),
                    )
                  }
                />
                <input
                  aria-label="Montant HT"
                  inputMode="decimal"
                  className={`${classeChamp} lg:col-span-2`}
                  placeholder="Montant HT"
                  value={l.montantHT}
                  onChange={(e) =>
                    setLignes((ls) =>
                      ls.map((x, j) =>
                        j === i ? { ...x, montantHT: e.target.value } : x,
                      ),
                    )
                  }
                />
                <button
                  type="button"
                  className={classeBouton.secondaire}
                  onClick={() =>
                    setLignes((ls) =>
                      ls.length > 1 ? ls.filter((_, j) => j !== i) : ls,
                    )
                  }
                >
                  Retirer
                </button>
              </div>
            ))}
            <button
              type="button"
              className={classeBouton.secondaire}
              onClick={() =>
                setLignes((ls) => [
                  ...ls,
                  {
                    reference: "",
                    designation: "",
                    montantHT: "",
                    quantite: "",
                  },
                ])
              }
            >
              Ajouter une ligne
            </button>
          </div>
          <div className="flex gap-2">
            <button
              type="button"
              className={classeBouton.primaire}
              disabled={busy}
              onClick={enregistrer}
            >
              {busy && <Loader2 className="h-4 w-4 animate-spin" />} Enregistrer
              l&apos;avoir
            </button>
            <button
              type="button"
              className={classeBouton.secondaire}
              onClick={() => setFormOuvert(false)}
            >
              Fermer
            </button>
          </div>
          <p className="text-[11px] text-slate-500">
            Positif, négatif ou mixte : le montant est enregistré en valeur
            positive (diminution du montant dû), une seule fois. Aucun mouvement
            de stock n&apos;est créé.
          </p>
        </Carte>
      )}

      <Carte className="p-3">
        <form method="get" className="flex flex-wrap items-end gap-3">
          <label className="text-xs font-semibold">
            Statut
            <select
              name="statut"
              defaultValue={filtres.statut}
              className={`${classeChamp} mt-1`}
            >
              {STATUTS.map((s) => (
                <option key={s} value={s}>
                  {s === "TOUS"
                    ? "Tous"
                    : (LIBELLE_STATUT_AVOIR[s]?.libelle ?? s)}
                </option>
              ))}
            </select>
          </label>
          <label className="text-xs font-semibold">
            Fournisseur
            <input
              name="fournisseur"
              defaultValue={filtres.fournisseur}
              className={`${classeChamp} mt-1`}
            />
          </label>
          <label className="text-xs font-semibold">
            Recherche
            <input
              name="q"
              defaultValue={filtres.q}
              className={`${classeChamp} mt-1`}
              placeholder="n° d'avoir, motif"
            />
          </label>
          <button className={classeBouton.primaire} type="submit">
            Filtrer
          </button>
          <Link href="/avoirs" className={classeBouton.secondaire}>
            Réinitialiser
          </Link>
        </form>
      </Carte>

      <div className="space-y-3">
        {avoirs.length === 0 && (
          <Carte className="p-8 text-center text-sm text-slate-500">
            Aucun avoir pour ces critères.
          </Carte>
        )}
        {avoirs.map((a) => (
          <AvoirCarte
            key={a.id}
            a={a}
            ouvert={ouvert === a.id}
            onToggle={() => setOuvert(ouvert === a.id ? null : a.id)}
            agir={agir}
            busy={busy}
          />
        ))}
      </div>
    </div>
  );
}

function AvoirCarte({
  a,
  ouvert,
  onToggle,
  agir,
  busy,
}: {
  a: AvoirResume;
  ouvert: boolean;
  onToggle: () => void;
  agir: <T extends { success: boolean; error?: string }>(
    fn: () => Promise<T>,
    ok: string,
  ) => Promise<boolean>;
  busy: boolean;
}) {
  const st = LIBELLE_STATUT_AVOIR[a.statut] ?? {
    libelle: a.statut,
    ton: "gris" as const,
  };
  const [factures, setFactures] = useState<Facture[] | null>(null);
  const [cible, setCible] = useState("");
  const [montant, setMontant] = useState(a.restant);
  const [motifContestation, setMotifContestation] = useState("");
  const [retour, setRetour] = useState<{
    q: string;
    articles: { id: string; reference: string; designation: string }[];
    articleId: string;
    quantite: string;
    cle: string;
  }>({ q: "", articles: [], articleId: "", quantite: "", cle: "" });

  const charger = async () => {
    if (!factures)
      setFactures((await facturesPourImputation(a.fournisseur)) as Facture[]);
  };
  const peutImputer =
    ["RECU", "PARTIELLEMENT_RAPPROCHE", "NON_RAPPROCHE"].includes(a.statut) &&
    Number(a.restant) > 0;

  return (
    <Carte className="p-4">
      <button
        type="button"
        onClick={() => {
          onToggle();
          void charger();
        }}
        className="w-full text-left flex flex-wrap items-center gap-2 justify-between"
        aria-expanded={ouvert}
      >
        <span className="font-semibold">
          {a.numero}{" "}
          <span className="font-normal text-slate-500">
            · {a.fournisseur} · {dateFr(a.date)}
          </span>
        </span>
        <span className="flex flex-wrap items-center gap-2">
          <Badge ton={st.ton}>{st.libelle}</Badge>
          <Badge>{LIBELLE_CATEGORIE_AVOIR[a.categorie] ?? a.categorie}</Badge>
          {a.retourPhysiqueAConfirmer && (
            <Badge ton="rouge">Retour physique à confirmer</Badge>
          )}
          <span className="tabular-nums text-sm font-bold">
            {euro(a.totalHT)}
          </span>
        </span>
      </button>
      {ouvert && (
        <div className="mt-3 space-y-3 border-t border-slate-100 dark:border-white/10 pt-3 text-sm">
          <div className="grid grid-cols-2 lg:grid-cols-5 gap-2 text-xs">
            <div>
              <div className="text-slate-500">Montant attendu</div>
              <div className="font-semibold">
                {a.montantAttendu ? euro(a.montantAttendu) : "—"}
              </div>
            </div>
            <div>
              <div className="text-slate-500">Montant reçu</div>
              <div className="font-semibold">{euro(a.totalHT)}</div>
            </div>
            <div>
              <div className="text-slate-500">Imputé</div>
              <div className="font-semibold">{euro(a.impute)}</div>
            </div>
            <div>
              <div className="text-slate-500">Restant à obtenir/imputer</div>
              <div className="font-semibold">{euro(a.restant)}</div>
            </div>
            <div>
              <div className="text-slate-500">Facture d&apos;origine</div>
              <div className="font-semibold">
                {a.factureOrigine ? (
                  <Link
                    className="underline"
                    href={`/rapprochement/${a.factureOrigine.id}`}
                  >
                    {a.factureOrigine.numero}
                  </Link>
                ) : (
                  (a.numeroFactureOrigine ?? "—")
                )}
              </div>
            </div>
          </div>
          {a.motif && <p>Motif : {a.motif}</p>}
          {a.documentId && (
            <a
              className="underline text-blue-700 dark:text-blue-300"
              href={`/api/documents/${a.documentId}`}
              target="_blank"
              rel="noreferrer"
            >
              Justificatif (document original)
            </a>
          )}

          <div className="flex flex-wrap items-center gap-2">
            <select
              aria-label="Nature de l'avoir"
              className={`${classeChamp} !w-auto`}
              value={a.categorie}
              onChange={(e) =>
                agir(
                  () =>
                    changerCategorieAction(
                      a.id,
                      e.target.value as CategorieAvoir,
                    ),
                  "Nature modifiée.",
                )
              }
              disabled={busy}
            >
              {CATEGORIES_AVOIR.map((c) => (
                <option key={c} value={c}>
                  {LIBELLE_CATEGORIE_AVOIR[c]}
                </option>
              ))}
            </select>
            {a.statut === "A_VERIFIER" && (
              <button
                type="button"
                className={classeBouton.primaire}
                disabled={busy}
                onClick={() =>
                  agir(() => validerAvoirAction(a.id), "Avoir validé.")
                }
              >
                Valider l&apos;avoir
              </button>
            )}
            {a.statut !== "CONTESTE" && (
              <>
                <input
                  className={`${classeChamp} !w-56`}
                  placeholder="Motif de contestation"
                  value={motifContestation}
                  onChange={(e) => setMotifContestation(e.target.value)}
                />
                <button
                  type="button"
                  className={classeBouton.danger}
                  disabled={busy || !motifContestation.trim()}
                  onClick={() =>
                    agir(
                      () => contesterAvoirAction(a.id, motifContestation),
                      "Avoir marqué contesté.",
                    )
                  }
                >
                  Contester
                </button>
              </>
            )}
          </div>

          {a.retourPhysiqueAConfirmer && (
            <div className="rounded-xl border border-amber-300 bg-amber-50 dark:bg-amber-950/30 p-3 space-y-2">
              <p className="text-xs font-semibold text-amber-900 dark:text-amber-200">
                Aucune sortie de stock n&apos;a été créée par cet avoir. Si le
                matériel a réellement été renvoyé, confirmez-le ici (une seule
                sortie sera créée, refusée si le stock est insuffisant) :
              </p>
              <div className="flex flex-wrap items-center gap-2">
                <input
                  className={`${classeChamp} !w-56`}
                  placeholder="Chercher l'article retourné…"
                  value={retour.q}
                  onChange={async (e) => {
                    const q = e.target.value;
                    setRetour((r) => ({
                      ...r,
                      q,
                      cle:
                        r.cle ||
                        `RET-${a.id}-${Math.random().toString(36).slice(2, 8)}`,
                    }));
                    setRetour((r) => ({ ...r, articles: [] }));
                    const items = await chercherArticles(q);
                    setRetour((r) => ({ ...r, articles: items }));
                  }}
                />
                <select
                  aria-label="Article retourné"
                  className={`${classeChamp} !w-auto`}
                  value={retour.articleId}
                  onChange={(e) =>
                    setRetour((r) => ({ ...r, articleId: e.target.value }))
                  }
                >
                  <option value="">— article —</option>
                  {retour.articles.map((x) => (
                    <option key={x.id} value={x.id}>
                      {x.reference} — {x.designation}
                    </option>
                  ))}
                </select>
                <input
                  aria-label="Quantité retournée"
                  inputMode="numeric"
                  className={`${classeChamp} !w-24`}
                  placeholder="Qté"
                  value={retour.quantite}
                  onChange={(e) =>
                    setRetour((r) => ({ ...r, quantite: e.target.value }))
                  }
                />
                <button
                  type="button"
                  className={classeBouton.secondaire}
                  disabled={
                    busy || !retour.articleId || !Number(retour.quantite)
                  }
                  onClick={() =>
                    agir(
                      () =>
                        enregistrerRetourAction({
                          fournisseur: a.fournisseur,
                          articleId: retour.articleId,
                          quantite: Number(retour.quantite),
                          motif: a.motif ?? undefined,
                          cleIdempotence:
                            retour.cle ||
                            `RET-${a.id}-${retour.articleId}-${retour.quantite}`,
                        }),
                      "Retour enregistré (sortie unique). Rattachez-le à l'avoir en le ré-important ou via la saisie.",
                    )
                  }
                >
                  Confirmer le retour physique
                </button>
              </div>
            </div>
          )}

          {peutImputer && (
            <div className="space-y-2">
              <p className="text-xs font-semibold">
                Imputer sur une facture (régularisation financière, jamais deux
                fois la même cible) :
              </p>
              <div className="flex flex-wrap items-center gap-2">
                <select
                  aria-label="Cible d'imputation"
                  className={`${classeChamp} !w-auto max-w-full`}
                  value={cible}
                  onChange={(e) => setCible(e.target.value)}
                >
                  <option value="">— facture ou ligne —</option>
                  {(factures ?? []).map((fa) => (
                    <optgroup
                      key={fa.id}
                      label={`Facture ${fa.numero ?? "?"} (${dateFr(fa.date)})`}
                    >
                      <option value={`F:${fa.id}`}>Toute la facture</option>
                      {fa.lignes.map((l) => (
                        <option key={l.id} value={`L:${l.id}`}>
                          {l.reference} · {l.quantite} × {l.prixUnitaire} €
                          {l.alerteHausse ? " · hausse de prix" : ""}
                        </option>
                      ))}
                    </optgroup>
                  ))}
                </select>
                <input
                  aria-label="Montant à imputer"
                  inputMode="decimal"
                  className={`${classeChamp} !w-32`}
                  value={montant}
                  onChange={(e) => setMontant(e.target.value)}
                />
                <button
                  type="button"
                  className={classeBouton.primaire}
                  disabled={busy || !cible || !Number(montant)}
                  onClick={() =>
                    agir(
                      () =>
                        imputerAvoirAction(
                          a.id,
                          cible.startsWith("L:")
                            ? { ligneFactureId: cible.slice(2) }
                            : { factureId: cible.slice(2) },
                          montant,
                        ),
                      "Avoir imputé.",
                    )
                  }
                >
                  Imputer
                </button>
              </div>
            </div>
          )}

          {a.historique.length > 0 && (
            <details className="text-xs">
              <summary className="cursor-pointer font-semibold">
                Historique ({a.historique.length})
              </summary>
              <ul className="mt-1 space-y-0.5">
                {(
                  a.historique as {
                    date: string;
                    evenement: string;
                    par?: string;
                    montant?: string;
                    motif?: string;
                  }[]
                ).map((h, i) => (
                  <li key={i}>
                    {dateFr(h.date)} · {h.evenement}
                    {h.montant ? ` ${euro(h.montant)}` : ""}
                    {h.motif ? ` — ${h.motif}` : ""}
                    {h.par ? ` (${h.par})` : ""}
                  </li>
                ))}
              </ul>
            </details>
          )}
          {a.statut !== "ATTENDU" ? null : (
            <p className="text-xs text-slate-500">
              Avoir attendu : importez ou saisissez le document reçu en
              choisissant cet avoir attendu pour l&apos;honorer.
            </p>
          )}
        </div>
      )}
    </Carte>
  );
}
