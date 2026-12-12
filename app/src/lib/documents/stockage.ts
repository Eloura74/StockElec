import { Prisma } from "@prisma/client";
import { empreinteSha256 } from "@/lib/livraisons/normalisation";
import { ErreurMetier, type Db, type Tx } from "@/lib/livraisons/db";
import type { TypeDocument } from "./classification";

/**
 * Stockage des documents fournisseurs : PRIVÉ (jamais d'URL publique), durable (base PostgreSQL, pas le disque
 * temporaire de Vercel) et INTERCHANGEABLE : la table `DocumentFournisseur` ne connaît que `stockage` + `cleStockage`.
 * Un futur NAS au dépôt = une nouvelle implémentation de `DocumentStorage` (copie des octets, même table de métadonnées).
 *
 * Limite connue (Neon offre gratuite ~0,5 Go) : le stockage en base convient aux volumes d'un artisan (quelques centaines
 * de Mo de PDF/photos compressées) mais pas à une archive illimitée ; la limite par fichier est volontairement basse.
 */
export interface DocumentStorage {
  readonly nom: string;
  enregistrer(db: Db | Tx, documentId: string, octets: Buffer): Promise<string>;
  lire(db: Db | Tx, cleStockage: string): Promise<Buffer | null>;
}

export class StockagePostgres implements DocumentStorage {
  readonly nom = "POSTGRES";
  async enregistrer(db: Db | Tx, documentId: string, octets: Buffer): Promise<string> {
    await db.documentContenu.upsert({
      where: { documentId },
      update: { data: new Uint8Array(octets) },
      create: { documentId, data: new Uint8Array(octets) },
    });
    return documentId;
  }
  async lire(db: Db | Tx, cleStockage: string): Promise<Buffer | null> {
    const c = await db.documentContenu.findUnique({ where: { documentId: cleStockage } });
    return c ? Buffer.from(c.data) : null;
  }
}

export const stockageParDefaut: DocumentStorage = new StockagePostgres();

/** Limite par fichier : la requête serveur Vercel est plafonnée à ~4,5 Mo ; les photos sont réduites côté navigateur. */
export const TAILLE_MAX_DOCUMENT = 4 * 1024 * 1024;

const MIMES = ["application/pdf", "image/jpeg", "image/png", "image/webp", "text/csv", "text/plain", "application/json", "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet", "application/vnd.ms-excel"] as const;
export type MimeDocument = (typeof MIMES)[number];

/** Vérifie le type réel d'après les premiers octets (le type déclaré par le navigateur n'est pas fiable). */
export function detecterMime(octets: Buffer, declare: string): MimeDocument | null {
  const h = octets.subarray(0, 8);
  if (h.subarray(0, 4).toString("latin1") === "%PDF") return "application/pdf";
  if (h[0] === 0xff && h[1] === 0xd8 && h[2] === 0xff) return "image/jpeg";
  if (h.subarray(0, 4).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47]))) return "image/png";
  if (octets.subarray(0, 4).toString("latin1") === "RIFF" && octets.subarray(8, 12).toString("latin1") === "WEBP") return "image/webp";
  if (h[0] === 0x50 && h[1] === 0x4b) return "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet";
  if (h[0] === 0xd0 && h[1] === 0xcf && h[2] === 0x11 && h[3] === 0xe0) return "application/vnd.ms-excel";
  // Formats texte : aucun octet nul, déclaration cohérente
  if (!octets.includes(0) && ["text/csv", "text/plain", "application/json", "application/vnd.ms-excel"].includes(declare)) {
    return declare === "application/vnd.ms-excel" ? "text/csv" : (declare as MimeDocument);
  }
  return null;
}

export type DocumentEnregistre = { documentId: string; doublon: boolean; mime: MimeDocument; sha256: string };

/** Enregistre un document (ou retrouve l'existant d'après son empreinte SHA-256 : un fichier n'est stocké qu'une fois). */
export async function enregistrerDocument(
  db: Db,
  p: { octets: Buffer; nomFichier: string; mimeDeclare: string; type: TypeDocument; utilisateur: string; stockage?: DocumentStorage },
): Promise<DocumentEnregistre> {
  if (p.octets.length === 0) throw new ErreurMetier("Fichier vide.", "FICHIER_VIDE");
  if (p.octets.length > TAILLE_MAX_DOCUMENT) throw new ErreurMetier(`Fichier trop volumineux (${Math.round(TAILLE_MAX_DOCUMENT / 1048576)} Mo maximum).`, "FICHIER_TROP_GROS");
  const mime = detecterMime(p.octets, p.mimeDeclare);
  if (!mime) throw new ErreurMetier("Type de fichier non pris en charge (PDF, image, Excel ou CSV).", "TYPE_NON_SUPPORTE");
  const sha256 = empreinteSha256(p.octets);
  const stockage = p.stockage ?? stockageParDefaut;
  const nomFichier = p.nomFichier.replace(/[\u0000-\u001f\u007f\\/]/g, "_").slice(0, 150) || "document";

  const existant = await db.documentFournisseur.findUnique({ where: { sha256 }, select: { id: true } });
  if (existant) return { documentId: existant.id, doublon: true, mime, sha256 };
  try {
    const doc = await db.$transaction(async (tx) => {
      const d = await tx.documentFournisseur.create({
        data: { type: p.type, nomFichier, mime, taille: p.octets.length, sha256, stockage: stockage.nom, cleStockage: "pending", utilisateur: p.utilisateur },
        select: { id: true },
      });
      const cle = await stockage.enregistrer(tx, d.id, p.octets);
      await tx.documentFournisseur.update({ where: { id: d.id }, data: { cleStockage: cle } });
      return d;
    });
    return { documentId: doc.id, doublon: false, mime, sha256 };
  } catch (e) {
    if (e instanceof Prisma.PrismaClientKnownRequestError && e.code === "P2002") {
      const ex = await db.documentFournisseur.findUnique({ where: { sha256 }, select: { id: true } });
      if (ex) return { documentId: ex.id, doublon: true, mime, sha256 };
    }
    throw e;
  }
}
