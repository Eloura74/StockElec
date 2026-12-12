// Seed synthétique pour la validation no-db-change — données 100 % fictives.
// Usage : DATABASE_URL=... node --experimental-strip-types nodb-seed.mjs  (via tsx)
import { PrismaClient } from "@prisma/client";
import bcrypt from "bcryptjs";

const prisma = new PrismaClient();

const hash = await bcrypt.hash("TestOnly!2026", 10);

// Comptes fictifs
const gerant = await prisma.user.upsert({
  where: { username: "test-gerant" },
  update: { password: hash, role: "GERANT" },
  create: {
    username: "test-gerant",
    password: hash,
    role: "GERANT",
    email: "test-gerant@example.invalid",
  },
});
const chef = await prisma.user.upsert({
  where: { username: "test-chef" },
  update: { password: hash, role: "CHEF_EQUIPE" },
  create: {
    username: "test-chef",
    password: hash,
    role: "CHEF_EQUIPE",
    email: "test-chef@example.invalid",
  },
});

// Articles fictifs
const a1 = await prisma.article.upsert({
  where: { reference: "TEST-REF-001" },
  update: {},
  create: {
    reference: "TEST-REF-001",
    designation: "Disjoncteur test 20A",
    referenceFournisseur: "REX-TEST-001",
    codeBarre: "9990000000001",
    fournisseur: "RexelTest",
    prixUnitaire: 12.5,
    quantiteParBoite: 10,
    stockInitial: 50,
  },
});
const a2 = await prisma.article.upsert({
  where: { reference: "TEST-REF-002" },
  update: {},
  create: {
    reference: "TEST-REF-002",
    designation: "Gain ICTA test 20mm",
    fournisseur: "SoneparTest",
    prixUnitaire: 0.85,
    stockInitial: 200,
  },
});
await prisma.referenceAlias
  .upsert({
    where: {
      fournisseur_aliasFournisseur: {
        fournisseur: "RexelTest",
        aliasFournisseur: "ALIAS-TEST-001",
      },
    },
    update: {},
    create: {
      fournisseur: "RexelTest",
      aliasFournisseur: "ALIAS-TEST-001",
      referenceCanonique: "TEST-REF-001",
    },
  })
  .catch(async () => {
    await prisma.referenceAlias.create({
      data: {
        fournisseur: "RexelTest",
        aliasFournisseur: "ALIAS-TEST-001",
        referenceCanonique: "TEST-REF-001",
      },
    });
  });

// Chantier + mouvements historiques fictifs
const chantier = await prisma.chantier.upsert({
  where: { nom: "CHANTIER TEST NODB" },
  update: {},
  create: { nom: "CHANTIER TEST NODB" },
});
await prisma.mouvement.create({
  data: { type: "Achat", quantite: 50, articleId: a1.id, utilisateur: "seed" },
});
await prisma.mouvement.create({
  data: { type: "Achat", quantite: 200, articleId: a2.id, utilisateur: "seed" },
});
await prisma.mouvement.create({
  data: {
    type: "Depart",
    quantite: 5,
    articleId: a1.id,
    chantierId: chantier.id,
    utilisateur: "seed",
  },
});

// Facture fictive
await prisma.factureFournisseur.create({
  data: {
    fournisseur: "RexelTest",
    numeroFacture: "FACT-TEST-0001",
    totalHT: 100,
    totalTVA: 20,
    totalTTC: 120,
    lignes: {
      create: [
        {
          reference: "TEST-REF-001",
          designation: "Disjoncteur test 20A",
          quantite: 4,
          prixUnitaire: 12.5,
        },
        {
          reference: "TEST-REF-002",
          designation: "Gain ICTA test 20mm",
          quantite: 58,
          prixUnitaire: 0.85,
        },
      ],
    },
  },
});

console.log(
  "SEED OK — users: test-gerant/test-chef (mdp: TestOnly!2026), articles TEST-REF-001/002",
);
await prisma.$disconnect();
