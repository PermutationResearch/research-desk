# Research Desk

A research chat for the markets. It reads public market sources (exchanges, DeFi protocols, prediction markets, macro data), follows written playbooks, and checks the numbers in its answers against the evidence it fetched before it shows them.

- `core/`: the harness; entry `core/index.mjs` → `createResearchDesk`
- `sources/<id>/`: one reader per data source, each with a `manifest.json`
- `playbooks/<id>/SKILL.md`: research playbooks
- `eval/`: the grading and grounding checks
- `ui/`: the chat client

This repository is extracted from a larger private workspace that hosts it. That workspace's memory module (`memory/`) is not included, so this is the package rather than a standalone app.

## Tests

```bash
(cd core/json-runtime && npm ci)
(cd ui && npm ci)
node --test tests/*.test.mjs
```

State is written under `RESEARCH_HOME` (default `~/.market-desk`).

Third-party UI components and fonts keep their own licences; see the licence files in `ui/`.
