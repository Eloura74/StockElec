import { NextResponse } from "next/server";
import type { NextRequest } from "next/server";
import { decryptSession } from "./lib/auth";
import { SESSION_COOKIE } from "./lib/app-config";

// L'accès repose uniquement sur l'authentification applicative StockElec
// (cookie JWT httpOnly + rôles GERANT / CHEF_EQUIPE). Aucun autre mécanisme d'accès.
//  - pages : redirection vers /login sans session valide ;
//  - /api/*  : 401 sans session valide (les routes vérifient en plus le rôle) ;
//  - /api/cron/* : s'authentifient elles-mêmes via CRON_SECRET (comportement historique, voir lib/cron-guard.ts) ;
//  - fichiers statiques : liste blanche stricte (aucun chemin dynamique ne peut y échapper).
//  - Les Server Actions vérifient elles-mêmes session et rôle (src/lib/authz.ts).
const PUBLIC_STATIC =
  /^\/(?:_next\/|images\/|icon-\d+x\d+\.png$|manifest\.json$|robots\.txt$|favicon\.ico$|sw\.js$|(?:workbox|swe-worker|fallback)-[\w-]+\.js$|video\.mp4$|(?:file|globe|next|vercel|window)\.svg$)/;

const NO_STORE = {
  "Cache-Control": "no-store",
  "X-Robots-Tag": "noindex, nofollow",
};

// Specify which routes are protected (Gérant only)
const protectedRoutes = [
  "/",
  "/catalogue",
  "/chantiers",
  "/mouvements",
  "/outillage",
  "/reassort",
  "/inventaire",
  "/equipe",
  "/fournisseurs",
  "/rentabilite",
  "/reception-magique",
  "/livraisons",
  "/avoirs",
  "/rapprochement",
  "/analyse-doc",
  "/journal",
];
const chefRoutes = ["/depart-matin"];

export async function middleware(request: NextRequest) {
  const { pathname } = request.nextUrl;

  // Fichiers statiques publics (liste blanche stricte)
  if (PUBLIC_STATIC.test(pathname)) {
    return NextResponse.next();
  }

  // Routes CRON : authentification portée par la route elle-même (CRON_SECRET si configuré)
  if (pathname.startsWith("/api/cron/")) {
    return NextResponse.next();
  }

  const sessionCookie = request.cookies.get(SESSION_COOKIE)?.value;
  let session = null;
  if (sessionCookie) {
    try {
      session = await decryptSession(sessionCookie);
    } catch {
      session = null;
    }
  }

  // API : session obligatoire (réponse 401 JSON, jamais de redirection)
  if (pathname === "/api" || pathname.startsWith("/api/")) {
    if (!session) {
      return NextResponse.json(
        { error: "Non autorisé" },
        { status: 401, headers: NO_STORE },
      );
    }
    return NextResponse.next();
  }

  // 1. Unauthenticated users -> Redirect to login (sauf pages publiques)
  const publicPaths = ["/login", "/mot-de-passe-oublie", "/reset-password"];
  const isPublicPath = publicPaths.some(
    (p) => pathname === p || pathname.startsWith(`${p}/`),
  );

  if (!session && !isPublicPath) {
    // Server Action appelée sans session : refus explicite (pas de redirection)
    if (request.headers.has("next-action")) {
      return NextResponse.json(
        { error: "Non autorisé" },
        { status: 401, headers: NO_STORE },
      );
    }
    return NextResponse.redirect(new URL("/login", request.url));
  }

  // 2. Authenticated users going to public pages -> Redirect to their respective dashboard
  if (session && isPublicPath) {
    if (session.role === "GERANT") {
      return NextResponse.redirect(new URL("/", request.url));
    } else {
      return NextResponse.redirect(new URL("/depart-matin", request.url));
    }
  }

  // 3. Chefs d'équipe trying to access Gerant routes -> Redirect to depart-matin
  if (
    session &&
    session.role === "CHEF_EQUIPE" &&
    protectedRoutes.some((r) => pathname === r || pathname.startsWith(`${r}/`))
  ) {
    return NextResponse.redirect(new URL("/depart-matin", request.url));
  }

  return NextResponse.next();
}

export const config = {
  matcher: [
    /*
     * Match all request paths except for the ones starting with:
     * - api (API routes)
     * - _next/static (static files)
     * - _next/image (image optimization files)
     * - favicon.ico, sitemap.xml, robots.txt (metadata files)
     */
    "/:path*",
  ],
};
