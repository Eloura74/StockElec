import prisma from "@/lib/prisma";
import { ImapFlow } from "imapflow";
import { revalidatePath } from "next/cache";
import { simpleParser } from "mailparser";
import { parseInvoiceWithGemini } from "@/lib/gemini-factures";
import { saveFactureAndCheckPrices } from "@/app/actions/factures";

/**
 * Relève de la boîte mail (sans contrôle d'accès : l'appelant DOIT avoir autorisé la requête).
 * Ce module n'est volontairement PAS une Server Action : il ne peut pas être appelé depuis le navigateur.
 * Appelants : action `syncMailboxNow` (gérant authentifié) et route CRON (CRON_SECRET obligatoire).
 */
export async function synchroniserBoiteMail() {
  try {
    const config = await prisma.configMail.findFirst();

    const host = config?.imapHost || process.env.IMAP_HOST;
    const port =
      config?.imapPort || parseInt(process.env.IMAP_PORT || "993", 10);
    const user = config?.imapUser || process.env.IMAP_USER;
    const pass = config?.imapPassword || process.env.IMAP_PASSWORD;

    if (!host || !user || !pass) {
      return {
        success: false,
        error:
          "Configuration e-mail non renseignée. Veuillez cliquer sur 'Paramètres E-mail'.",
      };
    }

    const client = new ImapFlow({
      host: host.trim(),
      port: Number(port) || 993,
      secure: true,
      auth: {
        user: user.trim(),
        pass: pass,
      },
      logger: false,
    });

    await client.connect();
    const lock = await client.getMailboxLock("INBOX");
    let processedCount = 0;
    const importedInvoices: string[] = [];

    try {
      const messages = client.fetch(
        { seen: false },
        { source: true, uid: true },
      );

      for await (const message of messages) {
        try {
          if (!message.source) continue;
          const parsedMail = await simpleParser(message.source as Buffer);
          const pdfAttachment = parsedMail.attachments?.find(
            (att: any) => att.contentType === "application/pdf",
          );

          if (pdfAttachment && pdfAttachment.content) {
            let parsed;
            try {
              const base64Data = (pdfAttachment.content as Buffer).toString(
                "base64",
              );
              const mimeType = pdfAttachment.contentType || "application/pdf";
              parsed = await parseInvoiceWithGemini(base64Data, mimeType);
            } catch (err) {
              console.error(
                "[Email Sync] Erreur lors de l'analyse IA de la pièce jointe:",
                err,
              );
              continue;
            }
            if (
              parsed.fournisseur &&
              parsed.numeroFacture &&
              Array.isArray(parsed.lignes) &&
              parsed.lignes.length > 0
            ) {
              const fournisseur = parsed.fournisseur.trim();
              const numeroFacture = parsed.numeroFacture.trim();

              // Anti-doublon
              const existing = await prisma.factureFournisseur.findFirst({
                where: { fournisseur, numeroFacture },
              });

              if (!existing) {
                const items = parsed.lignes.map((l: any) => ({
                  ...l,
                  originalReference: l.reference,
                  chantier: l.chantier || "STOCK",
                  id: Math.random().toString(36).substring(7),
                }));

                await saveFactureAndCheckPrices(
                  fournisseur,
                  numeroFacture,
                  items,
                  {
                    totalHT: parsed.totalHT || null,
                    totalTVA: parsed.totalTVA || null,
                    totalTTC: parsed.totalTTC || null,
                    dateEcheance: parsed.dateEcheance || null,
                    modePaiement: parsed.modePaiement || null,
                    dateFacture: parsed.dateFacture || null,
                  },
                );

                importedInvoices.push(`${fournisseur} (${numeroFacture})`);
                processedCount++;
              }
            }
          }

          // Marquer comme lu
          await client.messageFlagsAdd({ uid: message.uid }, ["\\Seen"], {
            uid: true,
          });
        } catch (msgErr) {
          console.error("Erreur sur message UID:", msgErr);
        }
      }
    } finally {
      lock.release();
      await client.logout();
    }

    // Mise à jour de la date de dernière synchro
    if (config) {
      await prisma.configMail.update({
        where: { id: config.id },
        data: { derniereSynchro: new Date() },
      });
    }

    revalidatePath("/fournisseurs");

    return {
      success: true,
      processed: processedCount,
      importedInvoices,
      message:
        processedCount > 0
          ? `${processedCount} nouvelle(s) facture(s) importée(s) et contrôlée(s) avec succès !`
          : "Aucune nouvelle facture PDF trouvée dans les e-mails non lus.",
    };
  } catch (error: any) {
    console.error("Erreur syncMailboxNow:", error);
    return {
      success: false,
      error: error?.message || "Erreur de relève de boîte mail",
    };
  }
}
