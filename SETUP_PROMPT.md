# Запит для AI-агента: перший запуск

Скопіюйте текст нижче у Claude Code / Codex, вкажіть URL репозиторію або шлях до отриманого ZIP, якщо проєкт ще не відкритий.

```text
Set up and run the local Connector Builder on this machine. Report to me in Ukrainian.

1. Use the already-open project, or clone the repository / extract the ZIP I supplied into a writable local folder without overwriting existing work. If no source was supplied, ask for its URL/path. Find connector-builder/package.json. Read its AGENTS.md, README.md, CONTRACT.md and applicable parent instructions. Do not run git commit/push/stash/reset/rebase/merge.
2. Check OS, shell, node --version and npm --version. Require Node.js >=24; recommend LTS from .nvmrc (24.13.1), but keep an installed newer Node; do not downgrade solely to match .nvmrc. If missing/old, install through an available version manager within your permissions; if user action is required, give exact steps from nodejs.org. Refresh PATH/terminal afterward. In PowerShell, use npm.cmd if npm.ps1 is blocked; do not change execution policy.
3. Run npm ci in the project folder. Do not copy node_modules from another OS, delete the lockfile or disable TLS verification. If it fails, consult TROUBLESHOOTING.md first and address the cause.
4. Run npm run doctor. Fix each ✗ or explain precisely which user action remains. Do not initiate login or call a model to verify setup. The user logs in themselves with codex login using ChatGPT, or claude → /login. If one CLI is unauthenticated and another works, configure LLM_PROVIDER before launch. Missing CLI affects AI; carrier connectivity affects live lookup. Continue showing available recorded features, explicitly reporting unresolved checks. If the port is occupied, choose a free PORT without stopping someone else's process; use the same PORT for doctor/up and MCP URLs. Use a writable DATA_DIR, one server per directory.
5. Run npm run up. Do not use npm start as a background job of a temporary shell. AFTER up has fully returned AND its shell has ended, use a separate new command to check npm run status and HTTP GET http://127.0.0.1:PORT/ (expect 200) plus /api/provider (JSON). If the agent environment cleans up child processes, explain how the user can run npm run up from a normal local terminal. Claim success only after verifying the URL after the launch command ended.
6. Open the verified URL in the default browser if possible; otherwise provide a clickable URL. Use http://127.0.0.1, not HTTPS or IPv6 localhost. Do not install Playwright for normal setup.
7. Report the URL, npm run down stop command, logs/server.log, which CLI was found/selected and whether login was confirmed. Never display tokens or credential files. Leave the requested server running for me and stop temporary diagnostic processes.
8. Give a short demo walkthrough: select Yang Ming / JSON, inspect the recording and timeline from an available approved parser, enable learning mode. For an AI build, explain quota usage and wait for my request; then inspect code/tests/diff and leave Approve to me. Next is local «Зламати формат» → monitor → review repair → Approve; this changes a recording, not the carrier website. Live depends on network/carrier availability; fixtures are not current shipment positions. Do not globally reset state or approve proposals on my behalf.

If anything fails, consult TROUBLESHOOTING.md before changing code. Do not mask errors with repeated install/reset or claim success when verification failed.
```
