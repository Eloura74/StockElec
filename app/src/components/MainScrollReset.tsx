"use client";

import { usePathname } from "next/navigation";
import { useEffect } from "react";

/**
 * Replace le défilement du conteneur principal (<main>) en haut à chaque
 * changement de route.
 *
 * Contexte : le défilement de l'application se fait dans <main> (le body est
 * en overflow-hidden). Next.js ne remonte que le défilement de la fenêtre,
 * donc le conteneur conservait son ancienne position après une navigation —
 * sur mobile, l'écran pouvait atterrir sur une zone vide tant qu'aucun
 * relayout ne recalait le rendu.
 */
export function MainScrollReset() {
  const pathname = usePathname();

  useEffect(() => {
    const main = document.querySelector("main");
    if (main && main.scrollTop !== 0) {
      main.scrollTo({ top: 0, left: 0, behavior: "instant" as ScrollBehavior });
    }
  }, [pathname]);

  return null;
}
