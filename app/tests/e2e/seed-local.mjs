// Jeu de données SYNTHÉTIQUE pour les tests de bout en bout sur la base LOCALE JETABLE (refuse toute autre base).
import { PrismaClient } from '@prisma/client'
import bcrypt from 'bcryptjs'

const url = process.env.TEST_DATABASE_URL || 'postgresql://test:test_only_local@127.0.0.1:5544/stockelec_test'
const u = new URL(url)
if (!['127.0.0.1', 'localhost'].includes(u.hostname) || u.pathname !== '/stockelec_test') throw new Error('Base non locale : refus.')
const db = new PrismaClient({ datasources: { db: { url } } })

const pwd = process.env.E2E_PASSWORD || 'E2e-local-only-1234'
await db.user.upsert({ where: { username: 'admin.test' }, update: {}, create: { username: 'admin.test', password: await bcrypt.hash(pwd, 10), role: 'GERANT' } })
await db.user.upsert({ where: { username: 'chef.test' }, update: {}, create: { username: 'chef.test', password: await bcrypt.hash(pwd, 10), role: 'CHEF_EQUIPE' } })
await db.chantier.upsert({ where: { nom: 'CHANTIER TEST - E2E' }, update: {}, create: { nom: 'CHANTIER TEST - E2E', statut: 'Actif' } })
for (const [reference, designation] of [['E2E-DISJ-16A', 'Disjoncteur 16A (test)'], ['E2E-CABLE-25', 'Câble 3G2.5 (test)']]) {
  await db.article.upsert({ where: { reference }, update: {}, create: { reference, designation, prixUnitaire: null, stockInitial: 0 } })
}
console.log('seed local OK')
await db.$disconnect()
