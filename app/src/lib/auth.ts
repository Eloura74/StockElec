import { SignJWT, jwtVerify } from "jose";
import { cookies } from "next/headers";
import { NextRequest, NextResponse } from "next/server";

import { SESSION_COOKIE, getJwtSecret } from "./app-config";

// Secret JWT : JWT_SECRET en env, sinon clé historique (résolution inchangée,
// voir app-config.ts — la rotation invaliderait toutes les sessions actives)
const getKey = () => new TextEncoder().encode(getJwtSecret());

export async function encrypt(payload: any, expirationTime: string = "30d") {
  return await new SignJWT(payload)
    .setProtectedHeader({ alg: "HS256" })
    .setIssuedAt()
    .setExpirationTime(expirationTime)
    .sign(getKey());
}

export async function decrypt(input: string): Promise<any> {
  const { payload } = await jwtVerify(input, getKey(), {
    algorithms: ["HS256"],
  });
  return payload;
}

/**
 * Déchiffre un cookie de session. Refuse tout JWT qui n'est pas un jeton de connexion
 * (ex. jeton de réinitialisation de mot de passe signé avec la même clé).
 */
export async function decryptSession(input: string): Promise<any> {
  const payload = await decrypt(input);
  const roleValide =
    payload.role === "GERANT" || payload.role === "CHEF_EQUIPE";
  if (!payload.userId || payload.purpose || !roleValide) {
    throw new Error("Session invalide");
  }
  return payload;
}

export async function getSession() {
  const cookieStore = await cookies();
  const session = cookieStore.get(SESSION_COOKIE)?.value;
  if (!session) return null;
  try {
    return await decryptSession(session);
  } catch (error) {
    return null;
  }
}

export async function updateSession(request: NextRequest) {
  const session = request.cookies.get(SESSION_COOKIE)?.value;
  if (!session) return;

  try {
    const parsed = await decrypt(session);
    parsed.expires = new Date(Date.now() + 30 * 24 * 60 * 60 * 1000);
    const res = NextResponse.next();
    res.cookies.set({
      name: SESSION_COOKIE,
      value: await encrypt(parsed),
      httpOnly: true,
      expires: parsed.expires,
    });
    return res;
  } catch (e) {
    return NextResponse.next();
  }
}
