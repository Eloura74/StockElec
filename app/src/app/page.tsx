import prisma from "@/lib/prisma";
import { getArticlesActifsAvecStocks } from "@/app/actions/articles";
import { DynamicDashboardClient } from "@/components/DynamicDashboardClient";
import { SplashVideo } from "@/components/SplashVideo";

export default async function Home() {
  const septJoursAvant = new Date();
  septJoursAvant.setDate(septJoursAvant.getDate() - 7);

  const [
    articles,
    articlesCount,
    chantiersActifsCount,
    chantiersComplets,
    mouvements7Jours,
  ] = await Promise.all([
    getArticlesActifsAvecStocks(),
    prisma.article.count(),
    prisma.chantier.count({ where: { statut: "Actif" } }),
    prisma.chantier.findMany({
      select: {
        id: true,
        nom: true,
        statut: true,
        adresse: true,
        mouvements: {
          select: {
            articleId: true,
            type: true,
            quantite: true,
            article: {
              select: {
                reference: true,
                designation: true,
                prixUnitaire: true,
              },
            },
          },
        },
      },
      orderBy: { createdAt: "desc" },
    }),
    prisma.mouvement.findMany({
      where: {
        date: { gte: septJoursAvant },
        type: { in: ["Depart", "Consomme"] },
      },
      select: {
        date: true,
        quantite: true,
        article: { select: { designation: true } },
      },
    }),
  ]);

  // 1. Calculer les statistiques réelles de stock
  let articlesEnAlerte = 0;
  let valeurTotaleDépôt = 0;
  let valeurTotaleChantiers = 0;
  let articlesEnStockCount = 0;
  let totalPiecesStock = 0;

  const alertesList = [];

  for (const article of articles) {
    const stock = article.stockInfo;
    const prix = article.prixUnitaire || 0;
    valeurTotaleDépôt += stock.stockDepot * prix;
    valeurTotaleChantiers += stock.stockChantiersTotal * prix;

    if (stock.stockDepot > 0 || stock.stockChantiersTotal > 0) {
      articlesEnStockCount++;
      totalPiecesStock +=
        Math.max(0, stock.stockDepot) + Math.max(0, stock.stockChantiersTotal);
    }

    if (stock.enAlerte) {
      articlesEnAlerte++;
      const aCommander = Math.max(
        0,
        article.stockMinimum * 2 - stock.stockDepot,
      );
      alertesList.push({
        id: article.id,
        reference: article.reference,
        designation: article.designation,
        categorie: article.categorie,
        unite: article.unite || "u",
        stockDepot: stock.stockDepot,
        stockMinimum: article.stockMinimum,
        prixUnitaire: prix,
        aCommander,
      });
    }
  }

  // 2. Top 3 immobilisations
  const topImmobilisations = [...articles]
    .map((article) => ({
      article,
      valeur: article.stockInfo.stockDepot * (article.prixUnitaire || 0),
    }))
    .filter((item) => item.valeur > 0)
    .sort((a, b) => b.valeur - a.valeur)
    .slice(0, 3);

  // 3. Données complètes des chantiers et matériel affecté

  const dataChantiers: any[] = [];
  const chantiersList = chantiersComplets.map((chantier) => {
    const materielMap = new Map<string, { article: any; quantite: number }>();
    chantier.mouvements.forEach((mvt: any) => {
      if (!materielMap.has(mvt.articleId))
        materielMap.set(mvt.articleId, { article: mvt.article, quantite: 0 });
      const current = materielMap.get(mvt.articleId)!;
      if (mvt.type === "Depart") current.quantite += mvt.quantite;
      if (mvt.type === "Retour" || mvt.type === "Consomme")
        current.quantite -= mvt.quantite;
    });

    let valeurSurSite = 0;
    let materielCount = 0;
    const materielDetails: any[] = [];

    materielMap.forEach((m) => {
      if (m.quantite > 0) {
        const itemVal = m.quantite * (m.article.prixUnitaire || 0);
        valeurSurSite += itemVal;
        materielCount++;
        materielDetails.push({
          reference: m.article.reference,
          designation: m.article.designation,
          quantite: m.quantite,
          prixUnitaire: m.article.prixUnitaire || 0,
        });

        dataChantiers.push({
          Chantier: chantier.nom,
          Statut: chantier.statut,
          Référence: m.article.reference,
          Désignation: m.article.designation,
          "Quantité sur site": m.quantite,
          "Valeur (€)": itemVal,
        });
      }
    });

    return {
      id: chantier.id,
      nom: chantier.nom,
      statut: chantier.statut,
      adresse: chantier.adresse || null,
      client: null,
      materielCount,
      valeurSurSite,
      materielDetails,
    };
  });

  // 4. Données d'export Excel pour le Dépôt (uniquement articles ayant du stock valorisable)
  const dataDepot = articles
    .filter((article) => article.stockInfo.stockDepot > 0)
    .map((article) => {
      const stock = article.stockInfo;
      return {
        Référence: article.reference,
        Désignation: article.designation,
        Catégorie: article.categorie || "-",
        "Stock Dépôt": stock.stockDepot,
        "Prix Unitaire (€)": article.prixUnitaire || 0,
        "Valeur Totale (€)": stock.stockDepot * (article.prixUnitaire || 0),
      };
    });

  // 5. Préparation optimisée des graphiques côté serveur (ultra-léger pour le client)
  const categoriesMap = new Map<string, number>();
  for (const article of articles) {
    if (article.stockInfo.stockDepot > 0) {
      const val = article.stockInfo.stockDepot * (article.prixUnitaire || 0);
      const cat = article.categorie || "Autre";
      categoriesMap.set(cat, (categoriesMap.get(cat) || 0) + val);
    }
  }
  const pieData = Array.from(categoriesMap.entries())
    .map(([name, value]) => ({ name, value }))
    .filter((item) => item.value > 0);

  const last7Days = [...Array(7)].map((_, i) => {
    const d = new Date();
    d.setDate(d.getDate() - (6 - i));
    return d.toLocaleDateString("fr-FR", { weekday: "short" });
  });

  const sortiesData = last7Days.map((dayStr) => ({ name: dayStr, sorties: 0 }));

  mouvements7Jours.forEach((mvt) => {
    const dayStr = new Date(mvt.date).toLocaleDateString("fr-FR", {
      weekday: "short",
    });
    const dayData = sortiesData.find((d) => d.name === dayStr);
    if (dayData) {
      dayData.sorties += mvt.quantite;
    }
  });

  const consoMap = new Map<string, number>();
  mouvements7Jours.forEach((mvt) => {
    if (mvt.article?.designation) {
      consoMap.set(
        mvt.article.designation,
        (consoMap.get(mvt.article.designation) || 0) + mvt.quantite,
      );
    }
  });
  const topConsoData = Array.from(consoMap.entries())
    .map(([name, quantite]) => ({ name, quantite }))
    .sort((a, b) => b.quantite - a.quantite)
    .slice(0, 5);

  const dashboard = (
    <DynamicDashboardClient
      articlesCount={articlesCount}
      articlesEnStockCount={articlesEnStockCount}
      totalPiecesStock={totalPiecesStock}
      chantiersActifsCount={chantiersActifsCount}
      valeurTotaleDépôt={valeurTotaleDépôt}
      valeurTotaleChantiers={valeurTotaleChantiers}
      articlesEnAlerte={articlesEnAlerte}
      chantiersList={chantiersList}
      alertesList={alertesList}
      topImmobilisations={topImmobilisations}
      dataDepot={dataDepot}
      dataChantiers={dataChantiers}
      sortiesData={sortiesData}
      pieData={pieData}
      topConsoData={topConsoData}
    />
  );

  return (
    <>
      <SplashVideo />
      {dashboard}
    </>
  );
}
