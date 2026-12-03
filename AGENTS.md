# Connector Builder agent instructions

This folder is a standalone local demonstration of tracking connector generation, reviewed repairs, MCP, and agent chat. Read README.md and CONTRACT.md before changing behavior. Do not publish, deploy, contact people, or mutate git state without explicit user instructions.

## Install and run

1. Work in this directory. Use Node.js 24 or newer; .nvmrc recommends LTS 24.13.1 (supported range in package.json). Do not downgrade an installed newer version solely to match .nvmrc. Check node and npm versions.
2. Run `npm ci` when the lockfile exists (`npm install` also works). No database, environment file, browser, or existing data directory is needed.
3. Agents MUST use `npm run up`: it detaches the server from the calling shell, writes logs/server.log and logs/server.pid, prints the URL, and exits. NEVER launch npm start as a background job in a temporary shell/session. After the command finishes, make a NEW request to http://127.0.0.1:4317 and verify it responds (use PORT for another port). `npm run status` reports status; `npm run down` stops only the managed PID. Do not stop a pre-existing server. Humans may use npm start in a terminal they keep open. First launch seeds Yang Ming JSON with a bundled approved demo parser (format 1, healthy); other sources are unbuilt; existing state is preserved. Global reset deliberately returns them to unbuilt.

Detection prefers Codex CLI, then Claude CLI on PATH. The user must install and authenticate one for AI generation/chat. Do not initiate account login or consume real model quota merely to verify setup. Without a CLI, show the installation message and keep non-LLM endpoints usable. LLM_PROVIDER overrides selection; LLM_COMMAND/LLM_ARGS configure a custom provider. README.md documents other variables.

## Verify

Run `npm test` for deterministic backend tests and `npm run check` for TypeScript changes. Neither requires live carriers or an LLM. Optional browser regressions: `npx playwright install chromium`, then `npm run test:ui`. Do not require Playwright at server runtime.

Verify the page at / and MCP at /mcp using an MCP client: tools/list should list ten tools. A browser GET is not an MCP handshake. `node src/mcp-stdio.ts` adapts to an already-running server; set BACKEND_URL for another port. Client configuration examples are in README.md.

## Demo

With permission to consume model quota, select Yang Ming / JSON, build, inspect generated tests and diff, and leave approval to the reviewer. After approval, break the local format and run the monitor; inspect the repair and obtain approval again. Do not call automatic test approval human review. Live lookup requires an approved parser. The break/repair demo changes no carrier page.

`npm run demo` is an opt-in real-LLM integration run with isolated state and test approvals, not a setup requirement. Global UI reset creates a backup and removes generated versions; do not reset user work without being asked.

## Distribution and boundaries

`npm run zip` creates connector-builder.zip using an explicit file list. Exclude state, backups, node_modules, environment files, credentials, personal information, and local paths. Keep package-lock.json aligned. MIT covers project code; retain recording provenance and third-party rights.

Use public endpoints only. Do not bypass login, CAPTCHA, anti-bot challenges, or private-network checks. Keep recorded/live modes, capture times, unknown zones, and unsupported fields explicit. Preserve the approval gate, source validation, and local API protections.
