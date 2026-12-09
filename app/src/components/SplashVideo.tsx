"use client";

import { useEffect, useRef, useState } from "react";

const SPLASH_KEY = "stockelec_splash_seen";

/**
 * Écran de démarrage plein écran : lit /video.mp4 une fois par session
 * navigateur, puis se referme (fin de vidéo, clic/tap, ou durée max).
 */
export function SplashVideo() {
  const [visible, setVisible] = useState(false);
  const [fading, setFading] = useState(false);
  const videoRef = useRef<HTMLVideoElement>(null);

  useEffect(() => {
    // Une seule fois par session (nouvel onglet/app ouvert = nouveau lancement)
    try {
      if (sessionStorage.getItem(SPLASH_KEY)) return;
      sessionStorage.setItem(SPLASH_KEY, "1");
    } catch {
      // sessionStorage indisponible → on joue quand même
    }
    setVisible(true);
  }, []);

  useEffect(() => {
    if (!visible) return;

    const video = videoRef.current;
    const dismiss = () => setFading(true);
    const MAX_DURATION_MS = 15000;
    const timer = setTimeout(dismiss, MAX_DURATION_MS);

    video?.addEventListener("ended", dismiss);
    video?.play().catch(() => dismiss()); // autoplay bloqué → on ferme

    return () => {
      clearTimeout(timer);
      video?.removeEventListener("ended", dismiss);
    };
  }, [visible]);

  if (!visible) return null;

  return (
    <div
      role="button"
      aria-label="Passer l'introduction"
      onClick={() => setFading(true)}
      className={`fixed inset-0 z-9999 flex items-center justify-center bg-[#0b0f17] cursor-pointer transition-opacity duration-700 ${
        fading ? "opacity-0 pointer-events-none" : "opacity-100"
      }`}
      onTransitionEnd={() => {
        if (fading) setVisible(false);
      }}
    >
      <video
        ref={videoRef}
        src="/video.mp4"
        muted
        playsInline
        autoPlay
        preload="auto"
        className="h-full w-full object-contain"
      />
      <span className="absolute bottom-6 right-6 text-xs text-slate-400/70 select-none">
        Appuyer pour continuer
      </span>
    </div>
  );
}
