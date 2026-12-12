import type { Metadata } from "next";
import { AnalyseDocClient } from "./AnalyseDocClient";

export const metadata: Metadata = {
  title: "Analyse documentaire — StockElec",
};

export default function AnalyseDocPage() {
  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-extrabold text-slate-900 dark:text-white">
          Analyse documentaire
        </h1>
        <p className="text-sm text-slate-500 dark:text-slate-400 mt-1 max-w-2xl">
          Lecture automatique des bons de livraison, factures et avoirs
          (PDF ou photo). Le document est analysé en mémoire puis rejeté :
          <strong> rien n&apos;est enregistré</strong> tant que vous ne validez
          pas les informations dans les écrans existants.
        </p>
      </div>
      <AnalyseDocClient />
    </div>
  );
}
