// Tests comportementaux réels — server actions via protocole Next-Action.
// Correction : multipart pré-sérialisé avec Content-Length (undici chunké → 500).
import { PrismaClient } from "@prisma/client";
import { SignJWT } from "jose";

const BASE = "http://127.0.0.1:3210";
const prisma = new PrismaClient();
const ok = (n, c, x = "") =>
  console.log(`${c ? "PASS" : "FAIL"}  ${n}${x ? " — " + x : ""}`);

const ACTIONS = {
  login: "409433d62b5fffc34d78594e92c2d4d9e9fff1a08e",
  logout: "007f2a17aac38dd14a3c4d077911255fd33d1804c2",
  validerReceptionMagique: "6091225eef706b40856abb57ef02a13b27df6c2443",
};
const B = "----NODB";
const mp = (fields) =>
  Object.entries(fields)
    .map(
      ([k, v]) =>
        `--${B}\r\nContent-Disposition: form-data; name="${k}"\r\n\r\n${v}`,
    )
    .join("\r\n") + `\r\n--${B}--\r\n`;

const post = (
  url,
  actionId,
  { body, type = "text/plain;charset=UTF-8", cookie = "" } = {},
) =>
  fetch(`${BASE}${url}`, {
    method: "POST",
    headers: {
      "Next-Action": actionId,
      "Content-Type": type,
      "Content-Length": Buffer.byteLength(body),
      Origin: BASE,
      Referer: `${BASE}${url}`,
      ...(cookie ? { cookie } : {}),
    },
    body,
    redirect: "manual",
  });

const jwtSecret = process.env.JWT_SECRET;
if (!jwtSecret) {
  console.log("JWT_SECRET requis pour forger la session de test");
  process.exit(2);
}
const token = await new SignJWT({
  userId: "x",
  username: "test-gerant",
  role: "GERANT",
})
  .setProtectedHeader({ alg: "HS256" })
  .setIssuedAt()
  .setExpirationTime("30d")
  .sign(new TextEncoder().encode(jwtSecret));
const gc = `session=${token}`;

const users0 = await prisma.user.count();
const mv0 = await prisma.mouvement.count();

// 1) login KO
let r = await post("/login", ACTIONS.login, {
  body: mp({ username: "test-gerant", password: "mauvais" }),
  type: `multipart/form-data; boundary=${B}`,
});
let txt = await r.text();
ok("login mauvais mdp refusé", txt.includes("incorrect"), `HTTP ${r.status}`);

// 2) login OK → cookie session
r = await post("/login", ACTIONS.login, {
  body: mp({ username: "test-gerant", password: "TestOnly!2026" }),
  type: `multipart/form-data; boundary=${B}`,
});
const sc = r.headers.get("set-cookie") ?? "";
ok(
  "login accepté → cookie session",
  sc.includes("session="),
  `HTTP ${r.status}`,
);
const realCookie = (sc.match(/session=[^;]+/) || [""])[0];
ok("login → redirect/RSC", [200, 303].includes(r.status), `HTTP ${r.status}`);

// initAdmin historique : cedricelec créé si absent (écriture historique documentée)
const usersL = await prisma.user.count();
console.log(
  `   users ${users0}→${usersL} (initAdmin historique si cedricelec absent)`,
);

// 3) session réelle → dashboard
r = await fetch(`${BASE}/`, {
  headers: { cookie: realCookie },
  redirect: "manual",
});
ok("session réelle → dashboard", r.status === 200, `HTTP ${r.status}`);

// 4) BL bloqué (serveur, cookie gérant)
const items = [
  {
    reference: "TEST-REF-001",
    designation: "Disjoncteur test 20A",
    quantite: 3,
  },
];
r = await post("/reception-magique", ACTIONS.validerReceptionMagique, {
  body: JSON.stringify([items, { sourceDocument: true }]),
  cookie: gc,
});
txt = await r.text();
const mvB = await prisma.mouvement.count();
ok(
  "parcours BL BLOQUÉ serveur",
  txt.includes('"blocked":true'),
  `HTTP ${r.status}`,
);
ok("0 mouvement (BL bloqué)", mvB === mv0, `mv ${mv0}→${mvB}`);

// 5) Excel historique → mouvement créé
r = await post("/reception-magique", ACTIONS.validerReceptionMagique, {
  body: JSON.stringify([items, {}]),
  cookie: gc,
});
txt = await r.text();
const mvE = await prisma.mouvement.count();
ok("parcours Excel autorisé", txt.includes("succes"), `HTTP ${r.status}`);
ok("+1 mouvement Achat (Excel)", mvE === mv0 + 1, `mv ${mv0}→${mvE}`);
const mv = await prisma.mouvement.findFirst({ orderBy: { id: "desc" } });
ok(
  "mouvement Achat/gérant/qte",
  mv?.type === "Achat" &&
    mv?.quantite === 3 &&
    mv?.utilisateur === "test-gerant",
);

// 6) référence inconnue Excel → signalée, 0 mouvement
r = await post("/reception-magique", ACTIONS.validerReceptionMagique, {
  body: JSON.stringify([
    [{ reference: "INCONNUE-X", designation: "X", quantite: 2 }],
    {},
  ]),
  cookie: gc,
});
txt = await r.text();
const mvF = await prisma.mouvement.count();
ok(
  "référence inconnue signalée (pas de mouvement)",
  txt.includes("inconnus") && mvF === mvE,
  `mv ${mvE}→${mvF}`,
);

// 7) logout
r = await post("/", ACTIONS.logout, { body: "[]", cookie: gc });
ok("logout exécuté", [200, 303].includes(r.status), `HTTP ${r.status}`);

// 8) stock calculé (source de vérité = mouvements)
const ag = await prisma.mouvement.groupBy({
  by: ["type"],
  _sum: { quantite: true },
  where: { articleId: mv?.articleId },
});
console.log("   stocks TEST-REF-001 par type:", JSON.stringify(ag));

// 9) comptes finaux
const usersF = await prisma.user.count();
const factF = await prisma.factureFournisseur.count();
ok(
  "0 écriture parasite (factures inchangées)",
  factF === 1,
  `factures=${factF} users=${usersF}`,
);

console.log(
  `\nMOUVEMENTS : ${mv0} → ${mvB} (BL bloqué) → ${mvE} (Excel +1) → ${mvF} (inconnue +0)`,
);
await prisma.$disconnect();
console.log("--- FIN ACTIONS ---");
