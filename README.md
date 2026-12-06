# Meet Traducteur EN → FR

Extension Chrome qui traduit **en direct** les sous-titres anglais de Google Meet en français, dans un panneau flottant. Elle garde aussi la transcription de chaque réunion pour la relire après.

![Panneau de traduction](docs/panneau.png)

- 🎧 Aucun son enregistré : l'extension lit le texte des sous-titres que Meet affiche déjà
- 🗣️ Une ligne par intervenant, français en grand, anglais en petit (masquable)
- ⚡ Traduction phrase par phrase, avec cache : seules les nouvelles phrases sont traduites
- 🔒 Traduction hors-ligne possible avec le modèle intégré de Chrome (Translator API, Chrome 138+)
- 📝 Transcription de chaque réunion sauvegardée localement, téléchargeable en `.txt`

## Installation

### Option 1 : avec Git (recommandé, mises à jour faciles)

```bash
git clone https://github.com/Georginio-prod/extension.git meet-traducteur
```

Le dossier `meet-traducteur` créé contient directement `manifest.json` : c'est lui qu'on charge dans Chrome.

### Option 2 : sans Git

Télécharge le zip de la dernière version dans l'onglet **[Releases](../../releases)** (ou **Code → Download ZIP**) et décompresse-le.

### Charger l'extension dans Chrome

1. Ouvre `chrome://extensions`.
2. Active le **Mode développeur** (en haut à droite).
3. Clique sur **Charger l'extension non empaquetée**.
4. Sélectionne le dossier qui contient **directement** `manifest.json`.
   > ⚠️ Sous Windows, la décompression crée souvent un dossier dans un dossier : `meet-traducteur\meet-traducteur`. Choisis celui de l'intérieur.
5. Épingle l'extension : icône puzzle 🧩 → épingle « Meet Traducteur ».

Ça marche aussi dans Edge, Brave et Opera.

## Mise à jour

Les extensions non empaquetées ne se mettent pas à jour toutes seules :

```bash
cd meet-traducteur
git pull
```

Puis, dans `chrome://extensions`, clique sur ↻ sur la carte de l'extension, et actualise l'onglet Meet.

Sans Git : remplace les fichiers **dans le même dossier** par ceux de la nouvelle version, puis ↻.

> Garde toujours le même dossier : Chrome identifie une extension non empaquetée par son emplacement. Changer de dossier = nouvelle extension = historique des réunions perdu.

## Utilisation

1. Rejoins ta réunion Google Meet. Les sous-titres s'activent automatiquement (sinon touche **C**).
2. **Langue des sous-titres de Meet = English** (⚙ Paramètres → Sous-titres).
3. Le panneau affiche la traduction de chaque intervenant.

| Bouton | Action |
|---|---|
| **EN** | Afficher / masquer le texte anglais |
| **A− / A+** | Taille du texte |
| **II / ▶** | Pause / reprise |
| **⌫** | Vider le panneau (la transcription sauvegardée reste) |
| **—** | Réduire le panneau |

Le panneau se déplace par sa barre du haut (position retenue) et se redimensionne par le coin en bas à droite.

### Traduction hors-ligne

Sur Chrome 138+ (ordinateur), un bouton **« Activer la traduction hors-ligne »** apparaît en bas du panneau. Un clic télécharge une fois le modèle anglais → français de Chrome ; ensuite la traduction se fait sur ta machine. Avant ça, l'extension utilise Google Traduction.

### Réglages et historique

![Popup](docs/popup.png)

Clique sur l'icône de l'extension pour les réglages et la liste de tes réunions, avec téléchargement de chaque transcription.

## Confidentialité

- Les transcriptions restent dans le stockage local de Chrome (`chrome.storage.local`).
- Moteur **Google Traduction** : les phrases sont envoyées à `translate.googleapis.com`.
- Moteur **Chrome hors-ligne** : rien ne sort de la machine.

## Dépannage

| Symptôme | Solution |
|---|---|
| « Fichier manifeste absent ou illisible » | Tu as choisi le mauvais dossier : prends celui qui contient `manifest.json` |
| « Sous-titres Meet désactivés » | Appuie sur **C** dans Meet |
| Traduction incompréhensible | Langue des sous-titres de Meet ≠ English |
| Plus rien après une mise à jour | Actualise l'onglet Meet |
| Les sous-titres s'affichent mais pas le panneau | Google a peut-être changé l'interface de Meet : ouvre une *issue* |

## Fonctionnement technique

```
manifest.json   Manifest V3
content.js      Détection des sous-titres (MutationObserver), suivi des blocs,
                traduction phrase par phrase, panneau en Shadow DOM, sauvegarde
background.js   Service worker : traduction de secours via Google Traduction
popup.html/js   Réglages (chrome.storage.sync) + historique (chrome.storage.local)
icons/          Icônes
```

- **Détection** : la zone des sous-titres est cherchée d'abord par repères stables (`[role="region"]` avec un libellé « Captions » / « Sous-titres »), puis par des classes connues de Meet en secours (`REGION_SELECTORS`, `readItems` dans `content.js`).
- **Blocs** : chaque bloc de Meet (avatar + nom + texte) devient une ligne. Quand Meet coupe le début d'un long bloc, le texte est recollé (`mergeText`).
- **Traduction** : anti-rebond de 350 ms (1,2 s max) pendant que la personne parle ; chaque phrase est mise en cache, donc seule la phrase en cours est retraduite.

## Publier une version

Pousse un tag `vX.Y.Z` (en pensant à mettre à jour `version` dans `manifest.json` et `CHANGELOG.md`) :

```bash
git tag v1.1.0
git push origin v1.1.0
```

Le workflow GitHub Actions crée la release avec le zip de l'extension prêt à charger.

## Licence

[MIT](LICENSE) © Georginio — W3-Frame
