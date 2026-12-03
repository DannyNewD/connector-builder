# Connector Builder

A local demonstration of self-healing shipping tracking connectors, an MCP server, and agent chat. An LLM writes a parser and tests from recorded carrier responses. A monitor detects simulated format changes and proposes repairs. A reviewer approves every version before activation.

## Quickstart — Windows, macOS, Linux

1. Install **Node.js 24 or newer** with npm (recommended LTS: 24.13.1) (`.nvmrc`; `nvm use` if supported by your version manager). Clone or extract the project and open a terminal in this folder.
2. Run `npm install` (or `npm ci` for locked versions). For AI generation, install and sign in to [Codex CLI](https://developers.openai.com/codex/cli/) or [Claude Code](https://code.claude.com/docs/en/setup). Detection prefers Codex, then Claude. Calls use your CLI account and may consume quota. No API key or browser installation is needed for the server.
3. Run `npm run up` and open **http://127.0.0.1:4317**. The command exits while the server keeps running independently of the terminal. Logs: `logs/server.log`; PID: `logs/server.pid`. Use `npm run status` and `npm run down`. An occupied port prevents a second start. First launch creates `data/state.json` with one approved demo parser: Yang Ming JSON (format 1, healthy). The other sources are unbuilt. No existing data directory is needed.

Agents **must** use `npm run up`, never a background `npm start` inside a temporary command session. After the command exits, verify the URL responds with a new request. Humans can also use `npm start` in a terminal kept open, then Ctrl+C to stop. If the UI loses the server, a prominent banner explains how to restart it.

You can tell an AI agent: **“Read AGENTS.md, set this up and run it.”** The interface is Ukrainian. Without a CLI, it displays **«встановіть Codex або Claude CLI»**. Source listings, recorded payload inspection, and MCP discovery still work. Tracking and live lookup require an approved parser; existing approved parsers work without an LLM. A fresh copy includes a Codex-generated Yang Ming JSON parser validated against the current contract, oracle and generated tests. This is a bundled demo approval (automated validation, not a claim of human review); new builds and repairs still require review. Ordinary chat uses an LLM; external MCP calls do not.

## Demo: build → approve → break → repair → approve

1. To demonstrate the first build, click **Почати з нуля** (backs up existing state and clears approvals). Select **Yang Ming / JSON** (`yangming`), click **Побудувати парсер**, and wait for a proposal (possibly several minutes). Review diagnosis, code, tests, and diff.
2. Enter a reviewer label and click **Approve**. The recorded timeline becomes available.
3. Click **Зламати формат**, then **Перевірити зараз**. This changes only the local recording. The monitor queues an AI repair; the active version stays unchanged.
4. Review the repair diff and tests, then **Approve**. The timeline reads through the repaired version.
5. Try chat, explicit live lookup, or MCP `list_sources`, `connector_health`, and `track_container`.

Learning mode explains controls without executing actions. **Почати з нуля** resets all connectors to unbuilt fixture seeds and saves a state backup.

## External MCP clients

Start with `npm run up` (or keep the `npm start` terminal open). Streamable HTTP endpoint: **http://127.0.0.1:4317/mcp**.

Claude Code project `.mcp.json`:

```json
{"mcpServers":{"connector-builder":{"type":"http","url":"http://127.0.0.1:4317/mcp"}}}
```

Codex `~/.codex/config.toml`:

```toml
[mcp_servers.connector_builder]
url = "http://127.0.0.1:4317/mcp"
```

Alternatively: `codex mcp add connector-builder --url http://127.0.0.1:4317/mcp` or `claude mcp add --transport http connector-builder http://127.0.0.1:4317/mcp`.

Stdio adapter: `node src/mcp-stdio.ts`, connecting to the already-running backend. Replace the placeholder with your extracted project's absolute path; forward slashes work on Windows too.

```json
{"mcpServers":{"connector-builder":{"command":"node","args":["/path/to/connector-builder/src/mcp-stdio.ts"],"env":{"BACKEND_URL":"http://127.0.0.1:4317"}}}}
```

Codex stdio equivalent:

```toml
[mcp_servers.connector_builder]
command = "node"
args = ["/path/to/connector-builder/src/mcp-stdio.ts"]
env = { BACKEND_URL = "http://127.0.0.1:4317" }
```

Ten tools: `list_sources`, `connector_health`, `track_container`, `get_eta`, `get_route`, `get_vessel`, `check_delay`, `list_events`, `compare_containers`, `watch_container`. Approval is only available in the local UI/API. Watch is an in-memory SSE demo without external callbacks or carrier polling.

Configuration references: [Codex](https://developers.openai.com/learn/docs-mcp), [Claude Code](https://code.claude.com/docs/en/mcp), accessed 2026-12-03.

## Configuration

Set environment variables before starting; `.env` files are not loaded automatically.

| Variable | Meaning |
| --- | --- |
| `LLM_PROVIDER` | `codex` or `claude`; overrides auto-detection for build/repair and default chat selection. Detection checks installation, not login/quota. |
| `LLM_COMMAND` | Custom executable; takes precedence. Reads stdin prompt, returns stdout JSON. |
| `LLM_ARGS` | JSON array of custom executable arguments; default `[]`. |
| `PORT` | Server port, default `4317`; update MCP client URLs too. |
| `DATA_DIR` | State directory, default `data` relative to working directory; one server per directory. |
| `BACKEND_URL` | Backend URL for stdio adapter only. |

PowerShell: `$env:LLM_PROVIDER='claude'; npm start`. macOS/Linux: `LLM_PROVIDER=claude npm start`. Restart after installing a CLI or changing the environment. Chat allows per-request selection; Claude chat requires explicit quota consent. Failed calls surface errors without silently switching accounts. Custom generation returns `{code,diagnosis,tests}`; chat returns `{tool,args}` or `{answer}` depending on the prompt.

## Architecture

- `src/server.ts`: loopback HTTP, REST control API, SSE, MCP Streamable HTTP.
- `src/engine.ts`: fixture seeding, persistent state, sequential jobs, monitoring, review, rollback.
- `src/provider.ts`: noninteractive CLI calls; no bundled credentials.
- `src/sandbox*`: generated JavaScript in separate processes with VM timeout and memory limits; independent checks validate normalized events.
- `src/ask.ts`, `src/mcp.ts`: chat discovers and calls actual MCP tools; HTTP and stdio share the tracking engine.
- `fixtures/`: public response recordings and examples. See [SOURCES.md](SOURCES.md) for provenance and [CONTRACT.md](CONTRACT.md) for API details.

## Tests and distribution

`npm test`: deterministic backend tests with stubbed providers, without browser, LLM, or live carrier access. `npm run check`: TypeScript checks. Optional browser regressions: `npx playwright install chromium`, then `npm run test:ui`. Playwright is development-only; `npm ci --omit=dev` is sufficient to run the server.

`npm run demo` is an opt-in real-LLM integration demo with isolated temporary state and automatic **test** approvals; it consumes model quota and stops its server. `src/chat-matrix.ts` is an advanced live integration script requiring existing `data/state.json`; it is not part of setup.

After a full install, `npm run zip` creates **connector-builder.zip** with one project folder. Its explicit file list excludes dependencies, generated state, backups, environment files, and repository history. The recipient extracts it and follows the quickstart. Nothing is published.

## Limitations

Local prototype without authentication or production isolation: keep it on loopback. Review generated code; VM/process limits are not a hardened hostile-code boundary. Reviewer names are audit labels, not verified identities.

Only public carrier pages/endpoints; no login, CAPTCHA solving, anti-bot bypass, arbitrary browser-form automation, or availability guarantee. The monitor checks recordings, not continuous live traffic. Fixtures are snapshots, not current shipment positions. Yang Ming HTML is a browser-rendered recording without live lookup. Unknown time zones, vessel details, and ETA remain unknown. The normalized model is inspired by DCSA, not a complete implementation. Carrier content retains third-party rights; MIT covers project code.

Українською: встановіть Node.js 24 або новіший (рекомендована LTS: 24.13.1), виконайте `npm install` і `npm run up`. Для генерації потрібен авторизований Codex або Claude CLI. Демо змінює локальний запис; кожну нову версію парсера потрібно переглянути й схвалити.
