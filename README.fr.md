![CoTerm — Super AI Terminal](assets/branding/banner.png)

# CoTerm · Super AI Terminal

[![License: MIT](https://img.shields.io/badge/License-MIT-yellow.svg)](LICENSE)
[![Node.js](https://img.shields.io/badge/Node.js-%E2%89%A520-339933?logo=node.js&logoColor=white)](https://nodejs.org/)
[![Electron](https://img.shields.io/badge/Electron-30-47848F?logo=electron&logoColor=white)](https://www.electronjs.org/)
[![TypeScript](https://img.shields.io/badge/TypeScript-5-3178C6?logo=typescript&logoColor=white)](https://www.typescriptlang.org/)
[![MCP](https://img.shields.io/badge/MCP-ready-6E56CF)](https://modelcontextprotocol.io/)
[![Version](https://img.shields.io/badge/version-0.1.0-blue)](https://github.com/GodDragonStr/CoTerm/releases)
[![Platform](https://img.shields.io/badge/platform-Linux%20x86__64-lightgrey)](https://github.com/GodDragonStr/CoTerm)
[![GitHub stars](https://img.shields.io/github/stars/GodDragonStr/CoTerm?style=social)](https://github.com/GodDragonStr/CoTerm/stargazers)

[简体中文](README.zh-CN.md) | [English](README.md) | [日本語](README.ja.md) | [한국어](README.ko.md) | [Deutsch](README.de.md) | **Français** | [Español](README.es.md) | [Русский](README.ru.md)

CoTerm est un terminal de bureau natif pour l'IA. Il prend en charge SSH / Telnet / console série / shell local / FTP / SFTP et embarque un **serveur MCP (Model Context Protocol)**, permettant aux humains et aux agents IA de travailler dans la même session de terminal. Il offre également l'enregistrement et la relecture des sessions, l'export de rapports, des plugins de coloration syntaxique, des intentions d'opération et une vue trajectoire / graphe d'activité.

<p align="center">
  <img src="docs/img/coterm-ai-panel.png" alt="Terminal CoTerm avec panneau d'activité IA" width="100%">
</p>
<p align="center">
  <img src="docs/img/coterm-terminal.png" alt="Terminal CoTerm" width="49%">
  <img src="docs/img/coterm-trajectory.png" alt="Chronologie de trajectoire CoTerm" width="49%">
</p>

## Fonctionnalités

![CoTerm features](assets/branding/features.png)

- **Connectivité multiprotocole** : SSH (algorithmes anciens, connexion par clé privée, vérification d'empreinte d'hôte), Telnet, console série, shell local ; transfert de fichiers FTP/SFTP.
- **Détection d'équipements** : reconnaissance automatique des invites ZTE ZXR10 / Huawei VRP / génériques, désactivation de la pagination, gestion de l'écho et des jeux de caractères (UTF-8 / GBK / Big5).
- **Expérience terminal** : onglets et volets fractionnés, rendu xterm.js, numéros de ligne et horodatages, recherche, écran alternatif, reconnexion, prise en charge CJK et repli des glyphes manquants.
- **Enregistrement et relecture** : flux d'octets brut + transcription structurée sur disque, relecture en lecture seule des sessions passées, export de rapports PNG / PDF / HTML.
- **Natif IA (MCP)** : serveur MCP local intégré au processus principal (uniquement `127.0.0.1`, jeton Bearer) exposant 22 outils `coterm_*` — ouverture parallèle de sessions, commandes groupées sur jusqu'à 200 fenêtres, tâches asynchrones, étiquettes d'intention et d'agent, validation humaine et piste d'audit complète ; les sessions ouvertes par une IA apparaissent en direct dans la fenêtre CoTerm.
- **Trajectoire et graphe d'activité** : vues chronologie, graphe et synthèse des sessions, commandes, fichiers, validations et intentions, unifiées avec les sources Git, Dagu et PostgreSQL.
- **Plugins et coloration** : plugin de coloration natif avec import de règles Tabby ; les plugins s'exécutent isolés dans un processus hôte dédié.

## Structure du dépôt

| Chemin | Description |
|---|---|
| `packages/core` | Cœur indépendant d'Electron : sessions, profils d'équipement, découpage VT/lignes, transcription, exécuteur, politiques de sécurité, vérifications préalables |
| `packages/app-main` | Processus principal Electron : IPC, gestion des sessions, enregistrement, serveur MCP, trajectoire, graphe d'activité, gestion des plugins |
| `packages/app-renderer` | Rendu React : onglets terminal, barre latérale, recherche, panneau d'activité IA, vues en graphe |
| `packages/transport-*` | Implémentations de transport : `ssh`, `telnet`, `serial`, `local`, `ftp` |
| `packages/plugin-sdk` / `plugin-host` | Protocole de plugin et hôte isolé |
| `packages/record` / `report` | Enregistrement, masquage, lecture de relecture, export de rapports |
| `packages/test-fixtures` | Serveurs d'équipements simulés et jeux de données de relecture |
| `plugins/` | Plugins intégrés (règles de coloration) et guide de développement |
| `scripts/` | Scripts de build, packaging, tests de connectivité, proxy MCP et configuration client |
| `e2e/` | Tests de bout en bout Playwright + Electron |

## Démarrage rapide

Prérequis : Node.js ≥ 20, npm ; Linux x86_64 (glibc ≥ 2.28, X11 pour exécuter Electron).

```bash
git clone https://github.com/GodDragonStr/CoTerm.git
cd CoTerm
npm install
npm start
```

Le script tout-en-un gère automatiquement un `$HOME` en lecture seule et les environnements restreints :

```bash
sh scripts/quickstart.sh
```

Empaquetage :

```bash
npm run package
# résultat : out/dist/CoTerm-0.1.0-linux-x64.tar.gz
```

## Tests

```bash
npm test            # Vitest : unitaires + intégration
npm run lint        # ESLint
npx playwright test # E2E Electron (nécessite X11/DISPLAY et un build)
```

Les tests d'acceptation nécessitant des équipements réels s'activent par variables d'environnement (ignorés si absentes), par exemple :

```bash
COTERM_HOST=… COTERM_PORT=… COTERM_USER=… COTERM_PASS=… npx vitest run scripts/accept-zte.test.ts
```

## Documentation

- [Manuel d'utilisation](docs/USAGE.md) (chinois)
- [Intégration Agent / MCP](docs/AGENT_INTEGRATION.md) (chinois)
- [Guide MCP pour opencode](docs/OPENCODE_MCP.md) (chinois)
- [Performances et limites de données](docs/PERFORMANCE_HISTORY.md) (chinois)
- [Guide de développement de plugins](plugins/PLUGIN_GUIDE.md) (chinois)

## Sécurité

- Le serveur MCP n'écoute que sur un port aléatoire de `127.0.0.1`, s'authentifie avec un jeton Bearer aléatoire et écrit son fichier de découverte dans `<dataDir>/mcp.json` (mode `0600`). Ne jamais committer le jeton ni l'exposer publiquement.
- Les commandes dangereuses sont bloquées par une politique et attendent une validation humaine ; les agents ne peuvent pas contourner ce contrôle.
- Les mots de passe ne sont enregistrés que si l'utilisateur choisit explicitement « se souvenir du mot de passe », chiffrés via Electron `safeStorage`.
- Pour signaler une vulnérabilité, voir [SECURITY.md](SECURITY.md).

## Contribution

Les Issues et Pull Requests sont bienvenus. Merci de lire [CONTRIBUTING.md](CONTRIBUTING.md) au préalable.

## Ressources de marque

Les icônes d'application se trouvent dans [`assets/icons`](assets/icons), les logos, bannières et images d'aperçu social dans [`assets/branding`](assets/branding) — voir le [guide de marque](assets/branding/README.md).

## Licence

[MIT](LICENSE) © 2026 Hairui Gao

CoTerm est un projet open source indépendant, sans affiliation ni approbation de ZTE, Huawei ou d'un autre fournisseur ; les noms et marques cités appartiennent à leurs propriétaires respectifs.

> Cette traduction est fournie pour convenance ; le [README anglais](README.md) fait référence.
