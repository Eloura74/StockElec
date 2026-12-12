"use server";

import prisma from "@/lib/prisma";
import { ImapFlow } from "imapflow";
import { revalidatePath } from "next/cache";
import { requireGerant } from "@/lib/authz";
import { synchroniserBoiteMail } from "@/lib/mail-sync";

export async function getConfigMail() {
  try {
    await requireGerant();

    const config = await prisma.configMail.findFirst();
    if (!config) {
      return {
        imapHost: process.env.IMAP_HOST || "imap.gmail.com",
        imapPort: parseInt(process.env.IMAP_PORT || "993", 10),
        imapUser: process.env.IMAP_USER || "",
        imapPassword: process.env.IMAP_PASSWORD || "",
        nomBoite: "Boîte Factures",
        derniereSynchro: null,
      };
    }
    return config;
  } catch (error) {
    console.error("Erreur getConfigMail:", error);
    return null;
  }
}

export async function saveConfigMail(data: {
  imapHost: string;
  imapPort: number;
  imapUser: string;
  imapPassword?: string;
  nomBoite?: string;
}) {
  try {
    await requireGerant();

    const existing = await prisma.configMail.findFirst();

    if (existing) {
      const updated = await prisma.configMail.update({
        where: { id: existing.id },
        data: {
          imapHost: data.imapHost.trim(),
          imapPort: Number(data.imapPort) || 993,
          imapUser: data.imapUser.trim(),
          ...(data.imapPassword ? { imapPassword: data.imapPassword } : {}),
          nomBoite: data.nomBoite || "Boîte Factures",
        },
      });
      revalidatePath("/fournisseurs");
      return { success: true, config: updated };
    } else {
      const created = await prisma.configMail.create({
        data: {
          id: "default",
          imapHost: data.imapHost.trim(),
          imapPort: Number(data.imapPort) || 993,
          imapUser: data.imapUser.trim(),
          imapPassword: data.imapPassword || "",
          nomBoite: data.nomBoite || "Boîte Factures",
        },
      });
      revalidatePath("/fournisseurs");
      return { success: true, config: created };
    }
  } catch (error: any) {
    console.error("Erreur saveConfigMail:", error);
    return {
      success: false,
      error: error?.message || "Erreur lors de la sauvegarde",
    };
  }
}

export async function testConfigMail(data: {
  imapHost: string;
  imapPort: number;
  imapUser: string;
  imapPassword?: string;
}) {
  try {
    await requireGerant();

    // Si pas de mot de passe fourni, on va chercher celui enregistré en base
    let passwordToUse = data.imapPassword;
    if (!passwordToUse) {
      const existing = await prisma.configMail.findFirst();
      passwordToUse = existing?.imapPassword || process.env.IMAP_PASSWORD || "";
    }

    if (!data.imapUser || !passwordToUse || !data.imapHost) {
      return {
        success: false,
        error:
          "Veuillez renseigner le serveur, l'adresse e-mail et le mot de passe.",
      };
    }

    const client = new ImapFlow({
      host: data.imapHost.trim(),
      port: Number(data.imapPort) || 993,
      secure: true,
      auth: {
        user: data.imapUser.trim(),
        pass: passwordToUse,
      },
      logger: false,
    });

    await client.connect();
    const lock = await client.getMailboxLock("INBOX");
    let unreadCount = 0;
    try {
      const status = await client.status("INBOX", {
        unseen: true,
        messages: true,
      });
      unreadCount = status.unseen || 0;
    } finally {
      lock.release();
      await client.logout();
    }

    return {
      success: true,
      message: `Connexion réussie ! Boîte accessible (${unreadCount} e-mail(s) non lu(s) disponible(s)).`,
    };
  } catch (error: any) {
    console.error("Erreur test IMAP:", error);
    let msg = error?.message || "Erreur de connexion inconnue";
    if (
      msg.includes("Invalid credentials") ||
      msg.includes("Authentication failed")
    ) {
      msg =
        "Identifiant ou mot de passe incorrect. Pour Gmail ou Outlook, pensez à utiliser un 'Mot de passe d'application'.";
    }
    return { success: false, error: msg };
  }
}

export async function syncMailboxNow() {
  try {
    await requireGerant();
  } catch {
    return { success: false as const, error: "Non autorisé." };
  }
  return synchroniserBoiteMail();
}
