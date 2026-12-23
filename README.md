# vigie

Marketplace de mods personnels pour Claude Code et l'app Claude.

## Installation

```
/plugin marketplace add m27bay/vigie
/plugin install vigie@vigie
```

## Plugins

### vigie

Une bande affichée au-dessus du prompt, sur le terminal, le bureau, VS Code et mobile :

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/bande.svg">
  <img alt="Rendu de la bande sur les surfaces graphiques" src="docs/bande-clair.svg">
</picture>

- **Projet** : nom du dossier de la session, coupé au-delà de 15 caractères.
- **Contexte** : pourcentage de la fenêtre de contexte utilisée.
- **Autocompact** : part du seuil d'auto-compaction atteinte (100 % = la compaction se lance). Le seuil est relu toutes les 30 s, par une estimation locale qui n'envoie aucune requête. Masqué si l'auto-compaction est coupée.
- **Quota 5 heures** et **quota hebdomadaire** : pourcentage consommé et temps avant la remise à zéro (`↻2h05`).
- **Session** : durée depuis le début de la session (`session 1h12`), et temps restant avant que le cache de prompt expire (`cache froid` une fois expiré).
- **Tests** : résultat de la dernière commande de tests lancée (`tests ✓ 128`, ou `tests ✗ 1 ✓ 127` : échecs puis réussites). Seuls les tests du projet en cours comptent : ceux lancés dans un autre dossier (`cd ../autre && pytest`) sont ignorés.

Les pourcentages passent du vert (< 70 %) à l'orange (70-90 %) puis au rouge (> 90 %). Sur les surfaces graphiques, chaque valeur a une barre de progression et la bande a une mascotte ; dans le terminal, la barre est tracée en caractères. Le bouton ▾ / ▸ replie le détail.

Frameworks de tests reconnus : `unittest`, `dotnet test` (sortie anglaise ou française), `pytest`, `jest`, `vitest` et `cargo test`. Le résumé est lu dans la sortie des commandes Bash et PowerShell.

Les tests du plugin sont dans [vigie/vigie.test.tsx](vigie/vigie.test.tsx).

## Structure

```
.claude-plugin/marketplace.json   déclaration du marketplace
vigie/                            plugin (hooks, types, tests)
```

## Licence

[MIT](LICENSE)
