"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { perfMark, perfSummary } from "@/lib/perf-marks";

const SPLASH_KEY = "stockelec_splash_seen_v2";
const MAX_DURATION_MS = 15000;

/** ?intro=1 dans l'URL force le rejeu (utile pour tester). */
const forcePlay = () =>
  typeof window !== "undefined" &&
  new URLSearchParams(window.location.search).has("intro");

/** Splash désactivé par l'utilisateur dans Paramètres ? */
const SPLASH_PREF_KEY = "stockelec_splash_enabled";
const splashDisabled = () => {
  try {
    return !forcePlay() && localStorage.getItem(SPLASH_PREF_KEY) === "0";
  } catch {
    return false;
  }
};

/** Splash déjà vu cette session ? (lu une fois, au montage) */
const alreadySeen = () => {
  try {
    return !forcePlay() && Boolean(sessionStorage.getItem(SPLASH_KEY));
  } catch {
    return false;
  }
};

/** Décision initiale : masquer si désactivé OU déjà vu. */
const shouldSkip = () => splashDisabled() || alreadySeen();

/**
 * Vidéo de lancement plein écran, jouée une fois par session navigateur.
 * - Autoplay muet : muted + playsInline forcés sur l'élément DOM (iOS/Android)
 * - Si l'autoplay est bloqué (mobile) : un tap relance la lecture (geste autorisé)
 * - Fermeture : fin de vidéo, bouton « Passer », erreur de chargement, ou durée max
 */
export function SplashVideo() {
  const [state, setState] = useState<"hidden" | "visible" | "fading">(() =>
    alreadySeen() ? "hidden" : "visible",
  );
  const [needTapToPlay, setNeedTapToPlay] = useState(false);
  const videoRef = useRef<HTMLVideoElement>(null);

  const dismiss = useCallback(() => {
    perfMark("splash:dismiss");
    setState("fading");
  }, []);

  // Une seule fois par session : marque le splash comme vu quand il s'affiche
  useEffect(() => {
    if (state !== "visible") return;
    try {
      sessionStorage.setItem(SPLASH_KEY, "1");
    } catch {
      /* sessionStorage indisponible : sans conséquence */
    }
  }, [state]);

  // Retire le nœud du DOM une fois le fondu terminé
  const handleTransitionEnd = () => {
    if (state === "fading") {
      perfMark("splash:hidden");
      setState("hidden");
      perfSummary();
    }
  };

  const tryPlay = useCallback(() => {
    const video = videoRef.current;
    if (!video || !video.paused || !video.currentSrc) return;
    // React n'applique pas toujours muted/playsInline au DOM : on force
    video.muted = true;
    video.defaultMuted = true;
    video.playsInline = true;
    video
      .play()
      .then(() => setNeedTapToPlay(false))
      .catch(() => {
        // N'affiche le badge que si la vidéo est réellement en pause
        // (AbortError dev peut survenir pendant que la lecture démarre)
        if (video.paused) setNeedTapToPlay(true);
      });
  }, []);

  useEffect(() => {
    if (state !== "visible") return;
    perfMark("splash:mount");

    const video = videoRef.current;
    // La source n'est affectée qu'après le montage (post-hydratation, de façon
    // impérative) : le navigateur télécharge d'abord les chunks JS du dashboard,
    // puis la vidéo. Le src SSR de 7,5 Mo monopolisait la bande passante et
    // retardait l'initialisation du tableau de bord.
    if (video && !video.currentSrc) video.src = "/video.mp4";
    tryPlay();

    // Retente quand la vidéo est prête (play() peut être rejeté si appelé trop tôt)
    const onReady = () => tryPlay();
    video?.addEventListener("loadeddata", onReady);
    video?.addEventListener("canplay", onReady);

    // Retries temporisés : certains navigateurs mobiles rejettent play()
    // appelé immédiatement après l'hydratation
    const retry1 = setTimeout(tryPlay, 300);
    const retry2 = setTimeout(tryPlay, 1000);

    // iOS/Android exigent parfois un geste : le PREMIER touch n'importe où
    // lance la vidéo (pas besoin de viser un bouton précis)
    const onFirstTouch = () => {
      if (video && !video.paused) return;
      tryPlay();
    };
    document.addEventListener("pointerdown", onFirstTouch);
    document.addEventListener("touchstart", onFirstTouch);

    // Sécurité : ne jamais rester bloqué sur l'écran de lancement
    const timer = setTimeout(dismiss, MAX_DURATION_MS);

    return () => {
      clearTimeout(timer);
      clearTimeout(retry1);
      clearTimeout(retry2);
      video?.removeEventListener("loadeddata", onReady);
      video?.removeEventListener("canplay", onReady);
      document.removeEventListener("pointerdown", onFirstTouch);
      document.removeEventListener("touchstart", onFirstTouch);
    };
  }, [state, tryPlay, dismiss]);

  if (state === "hidden") return null;

  return (
    <div
      role="dialog"
      aria-label="Vidéo de lancement StockElec"
      onTransitionEnd={handleTransitionEnd}
      onClick={needTapToPlay ? tryPlay : undefined}
      className={`fixed inset-0 z-9999 flex items-center justify-center bg-black transition-opacity duration-700 ${
        state === "fading" ? "pointer-events-none opacity-0" : "opacity-100"
      }`}
    >
      <video
        ref={videoRef}
        muted
        playsInline
        autoPlay
        preload="auto"
        {...{ "webkit-playsinline": "true" }}
        onLoadedData={() => perfMark("video:loadeddata")}
        onEnded={() => {
          perfMark("video:ended");
          dismiss();
        }}
        onError={dismiss}
        onPlaying={() => {
          perfMark("video:playing");
          setNeedTapToPlay(false);
        }}
        className="h-full w-full object-contain"
      />

      {needTapToPlay && (
        <div className="pointer-events-none absolute inset-0 flex items-center justify-center">
          <span className="rounded-full bg-white/10 px-6 py-3 text-sm font-medium text-white backdrop-blur">
            Touchez pour lancer la vidéo
          </span>
        </div>
      )}

      <button
        type="button"
        onClick={(e) => {
          e.stopPropagation();
          dismiss();
        }}
        className="absolute bottom-6 right-6 rounded-full border border-white/20 bg-white/5 px-4 py-2 text-xs font-medium text-slate-300 backdrop-blur transition-colors hover:bg-white/15"
      >
        Passer l&apos;introduction
      </button>
    </div>
  );
}
