/**
 * Configuration applicative production.
 * Contrairement au staging, aucun garde-fou environnemental : les services
 * (IMAP, SMTP, CRON, IA historique) restent actifs comme aujourd'hui.
 */

/** Nom du cookie de session JWT (inchangé : ne pas renommer, sinon déconnexion de tous les utilisateurs). */
export const SESSION_COOKIE = "session";

/**
 * Secret de signature JWT.
 * RÉSOLUTION INCHANGÉE : JWT_SECRET en environnement si présent, sinon la clé
 * historique de l'application. Ne pas retirer le repli sans prévoir la
 * rotation : une nouvelle clé invaliderait toutes les sessions actives.
 * TODO sécurité : provisionner JWT_SECRET dans les variables Vercel puis
 * retirer le repli lors d'une fenêtre de maintenance acceptée.
 */
export function getJwtSecret(): string {
  return (
    process.env.JWT_SECRET || "secret-ultra-securise-quentin-elec-2024"
  );
}

/**
 * Analyse documentaire IA (moteur V2, @google/genai).
 * Désactivée par défaut : exige ENABLE_DOCUMENT_AI=true ET GEMINI_API_KEY.
 * Tant que le drapeau n'est pas posé dans Vercel, le moteur documentaire
 * reste en mode MANUEL et n'appelle JAMAIS l'API Gemini.
 */
export function documentAiEnabled(): boolean {
  return process.env.ENABLE_DOCUMENT_AI === "true";
}
