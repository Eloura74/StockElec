/**
 * Configuration applicative production.
 * Contrairement au staging, aucun garde-fou environnemental : les services
 * (IMAP, SMTP, CRON, IA historique) restent actifs comme aujourd'hui.
 */

/** Nom du cookie de session JWT (inchangé : ne pas renommer, sinon déconnexion de tous les utilisateurs). */
export const SESSION_COOKIE = "session";

/**
 * Secret de signature JWT — OBLIGATOIRE via variable d'environnement.
 * Plus aucun repli codé en dur : sans JWT_SECRET, toute opération de session
 * lève une erreur explicite. Rotation = voir docs/v22-transfert/NO-DB-CHANGE.md.
 */
export function getJwtSecret(): string {
  const secret = process.env.JWT_SECRET;
  if (!secret) {
    // Plus aucun repli codé en dur : la clé DOIT être provisionnée.
    // Déploiement : poser JWT_SECRET dans Vercel AVANT la mise en ligne.
    // Rotation : poser la valeur historique d'abord (sessions conservées),
    // puis une nouvelle valeur (invalide toutes les sessions → reconnexion).
    throw new Error(
      "JWT_SECRET manquant dans l'environnement — configuration requise.",
    );
  }
  return secret;
}

/**
 * Analyse documentaire IA (moteur V2, @google/genai).
 * DÉSACTIVÉE PAR DÉFAUT : exige ENABLE_DOCUMENT_AI=true dans l'environnement
 * (la GEMINI_API_KEY existante n'active rien à elle seule).
 * Tant que le drapeau n'est pas posé, le moteur reste en mode MANUEL et
 * n'appelle JAMAIS l'API Gemini — activation réservée à validation explicite.
 */
export function documentAiEnabled(): boolean {
  return process.env.ENABLE_DOCUMENT_AI === "true";
}
