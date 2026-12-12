import { NextResponse } from "next/server";

/**
 * Garde commune des routes CRON (production) :
 * - CRON_SECRET doit être configuré (sinon 503 : aucune exécution non authentifiée) ;
 * - l'appelant doit présenter "Authorization: Bearer <CRON_SECRET>".
 * Fail-closed : sans secret configuré, la route refuse de s'exécuter plutôt
 * que d'accepter n'importe quel appel.
 */
export function guardCron(req: Request): NextResponse | null {
  const secret = process.env.CRON_SECRET;
  if (!secret) {
    return NextResponse.json(
      { error: "CRON non configuré (CRON_SECRET manquant)", disabled: true },
      { status: 503 },
    );
  }
  if (req.headers.get("authorization") !== `Bearer ${secret}`) {
    return NextResponse.json({ error: "Non autorisé" }, { status: 401 });
  }
  return null;
}
