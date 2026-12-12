import { NextResponse } from "next/server";

/**
 * Garde commune des routes CRON — comportement historique CONDITIONNEL :
 * - si CRON_SECRET est configuré : l'appelant doit présenter
 *   "Authorization: Bearer <CRON_SECRET>" (Vercel Cron le fait automatiquement) ;
 * - s'il est absent : exécution autorisée (comportement historique inchangé).
 * Durcissement possible (non activé) : refuser l'exécution sans CRON_SECRET
 * exigerait de poser la variable Vercel AVANT le déploiement — décision
 * d'exploitation à prendre explicitement, hors du périmètre de cette fusion.
 */
export function guardCron(req: Request): NextResponse | null {
  const secret = process.env.CRON_SECRET;
  if (!secret) {
    return null; // comportement historique : pas de secret = pas de contrôle
  }
  if (req.headers.get("authorization") !== `Bearer ${secret}`) {
    return NextResponse.json({ error: "Non autorisé" }, { status: 401 });
  }
  return null;
}
