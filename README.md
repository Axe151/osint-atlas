# OSINT Atlas

Annuaire d'outils **OSINT** (renseignement en sources ouvertes) : plusieurs milliers de ressources classées par type de donnée, avec une interface moderne.

Sources :
- [OSINT Framework](https://github.com/lockfale/OSINT-Framework) (licence MIT) : base principale, avec descriptions et métadonnées
- [OSINT Guide](https://www.osintguide.com) : liens complémentaires (nom, adresse et rubrique uniquement), dans `data/extra.js`
- Ajouts propres à OSINT Atlas, avec descriptions originales, dans `data/custom.js` (c'est là qu'on ajoute ses propres outils)

## Fonctions exclusives (absentes d'OSINT Framework)

### 🕵️ Mode enquête
- **Détection automatique** de la cible : e-mail, pseudo, domaine, URL, IP (v4/v6), téléphone, adresse Bitcoin ou Ethereum, nom
- **Liens directs pré-remplis** vers les services clés (Have I Been Pwned, WhatsMyName, crt.sh, Shodan, AbuseIPDB, Wayback Machine, Etherscan…)
- **Générateur de Google dorks** adaptés au type de cible (copie en un clic)
- **Outils recommandés** de l'annuaire (passifs et gratuits en premier)

### 📁 Dossier d'enquête
- Checklist des sources à consulter, avec **notes par source** et barre de progression
- Notes générales
- **Export d'un rapport Markdown** prêt à partager

### Autres
- **Consultés récemment** sur la page d'accueil
- **Partage d'une sélection** de favoris par simple lien
- **Sauvegarde / import** (JSON) des favoris et du dossier
- **Raccourcis clavier** (`?` pour l'aide, `e` enquête, `f` favoris, `r` hasard…)
- **Application installable et utilisable hors ligne** (PWA)
- **Filtre par source** (OSINT Framework / OSINT Guide / Mes ajouts)

## Améliorations de l'interface

- **Recherche instantanée** sur tout l'annuaire (nom, description, entrée/sortie, catégorie), raccourci clavier `/`
- **Filtres** : prix (gratuit / freemium / payant), OpSec (passif / actif), installation locale, sans inscription, API, Google Dork
- Masquage des outils **hors service** (activé par défaut)
- **Fiche détaillée** de chaque outil : usage idéal, entrée, sortie, note OpSec, statut
- **Favoris** enregistrés dans le navigateur, exportables en Markdown
- Deux vues : **liste en cartes** et **arbre interactif** (zoom, déplacement, tout déplier)
- **Liens partageables** : catégorie, recherche et fiche sont dans l'URL
- Thème **sombre / clair**, design **responsive** (mobile)
- Bouton « outil au hasard » 🎲

## Lancer en local

Aucune installation nécessaire : ouvrez `index.html` dans un navigateur.
(La vue arbre charge D3 depuis un CDN, il faut donc une connexion internet.)

Ou avec un petit serveur :

```bash
python -m http.server 8000
# puis http://localhost:8000
```

## Publier sur GitHub Pages

```bash
git init
git add .
git commit -m "OSINT Atlas"
git branch -M main
git remote add origin https://github.com/<votre-compte>/osint-atlas.git
git push -u origin main
```

Puis sur GitHub : **Settings → Pages → Source : Deploy from a branch → `main` / `(root)`**.
Le site sera disponible sur `https://<votre-compte>.github.io/osint-atlas/`.

> Après une mise à jour du site, changez `VERSION` dans `sw.js` pour forcer le rafraîchissement du cache hors ligne.

## Mettre à jour les données

```bash
python scripts/update_data.py
```

## Structure

```
index.html          page principale
assets/style.css    styles
assets/app.js       logique (recherche, filtres, favoris, arbre, enquête)
assets/icon.svg     icône de l'application
manifest.webmanifest + sw.js   application installable / hors ligne
data/data.js        base des outils (OSINT Framework)
data/custom.js      vos propres ajouts
data/extra.js       outils complémentaires (OSINT Guide)
scripts/update_data.py
```

## Confidentialité

Aucune donnée n'est envoyée à un serveur : favoris, dossier d'enquête et historique restent dans le navigateur (localStorage). Les liens du mode enquête ouvrent les services tiers directement. Seules les icônes des sites sont chargées via le service d'icônes de DuckDuckGo, et la bibliothèque D3 via le CDN jsDelivr.

## Avertissement

Ces outils doivent être utilisés de manière légale et éthique. Certains outils marqués **Actif** peuvent interagir avec la cible : vérifiez la note OpSec avant de les utiliser.

## Licence

MIT. Les données proviennent d'OSINT Framework © 2017 Justin Nordine (MIT) — voir [LICENSE](LICENSE).
