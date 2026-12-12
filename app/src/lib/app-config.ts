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
  return process.env.JWT_SECRET || "secret-ultra-securise-quentin-elec-2024";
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
