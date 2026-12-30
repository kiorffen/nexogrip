<p align="center">
  <img src="./assets/logo.svg" width="88" alt="NexoGrip Logo" />
</p>

<h1 align="center">NexoGrip</h1>

<p align="center">
  Featherweight, matte, security-first AI multi-database client for macOS · <code>Tauri v2 + Rust + React 19</code>
</p>

<p align="center">
  <a href="./README.md">简体中文</a> · <a href="#installation">Download DMG</a> · <a href="#highlights">Highlights</a> · <a href="#l0l4-security-gateway">Security Gateway</a>
</p>

---

## Why NexoGrip?

Most AI database clients ship on Electron (150–250 MB bundles, heavy RAM footprint) and rely purely on soft prompt instructions to prevent destructive writes.

**NexoGrip** implements native Rust drivers and a code-level AST security gateway inside a **~5.6 MiB** macOS `.dmg`, unifying **MySQL, PostgreSQL, Redis, MongoDB, and Elasticsearch** in a calm, matte workspace.

## Highlights

- **5 Heterogeneous Engines in Pure Rust**
  - **MySQL 8.4 / PostgreSQL 18**: Async `sqlx` driver, automatic multi-database discovery & switching on the same instance, native `USE <db>` handling, MySQL text-protocol fallback for `SHOW`/`EXPLAIN`/`DESC` (no `1295` errors), and explicit `CAST` decoding for MySQL 8.4 `information_schema`.
  - **Redis 7**: Non-blocking `SCAN` prefix sampling; blocking `KEYS *` is hard-blocked.
  - **MongoDB 8.0**: Automatic document sampling for schema inference; structured JSON commands for `find`, `aggregate`, and CRUD.
  - **Elasticsearch 8.19**: Supports both **ES\|QL** and REST requests with automatic `_mapping` discovery.
- **Code-Level L0–L4 Security Gateway**
  - Powered by `sqlparser` AST inspection and engine-specific command guards;
  - `L0/L1` read/navigation executes immediately without cluttering audit logs;
  - `L2` simple `SELECT` queries without `LIMIT` receive an automatic row guardrail;
  - `L3` bounded writes trigger row-count estimation, explicit human confirmation, and local SQLite auditing;
  - `L4` destructive commands (`DROP`, `TRUNCATE`, unbounded `DELETE`/`UPDATE`, `FLUSHALL`, `KEYS *`, `DELETE /*`) are **hard-blocked for AI execution**; in the **manual editor** (when not read-only locked), you can explicitly type the target table name / `CONFIRM` to execute with forced `OVERRIDE_OK` auditing.
- **Zero-Leak Credential Handling**
  - All database passwords and LLM API keys default to a local **AES-256-GCM encrypted vault** (`vault.enc`, `0600` owner-only permissions) so unsigned macOS builds never spam Keychain prompts across updates; you can switch back to **macOS Keychain** or run one-click migration in Settings;
  - Only distilled schema summaries are sent to LLMs — never passwords, hosts, or URIs;
  - Supports sanitized `.env` / `env.sh` import (including multi-assignment `export` lines and `$VAR` expansion).
- **4 Preconfigured LLM Providers (OpenAI-compatible)**
  - **DeepSeek**: `deepseek-flash`, `deepseek-v4-pro`, `deepseek-chat`
  - **Kimi (Moonshot)**: `kimi-k3.2-flash`, `kimi-k3.1-pro`, `kimi-k3.1-pro-highspeed`, `kimi-k3`
  - **GLM (Zhipu)**: `glm-5.4`, `glm-5.3-flash`, `glm-5-turbo`, `glm-5`
  - **Qwen (DashScope)**: `qwen3.6-plus`, `qwen3.6-flash`, `qwen3.8-max`, `qwen3-coder-plus`, `qwen3-coder-flash`
- **Thoughtful Native Craft**
  - Resizable three-pane workspace with **multi-tab query sessions** (`⌘T` / `⌘W` / `⌘⇧T` reopen closed / `⌘1–9`, double-click rename) and a recent-closed history menu (persists up to 20 tabs); each tab keeps its own connection, database, query, and result set; AI cards can open directly in a new tab;
  - Context-aware autocomplete for MySQL/PostgreSQL (`db.`, `table.`, keywords) and lightweight completion for Redis/MongoDB/ES;
  - `⌘K` focuses the AI copilot, auto-growing input card with `⌘↵` send (IME-safe), collapsible formatted SQL previews with one-click copy;
  - **4 matte geometric themes**: Slate Teal (default), Sage Charcoal, Warm Clay, and Mono Paper (light).

## L0–L4 Security Gateway

| Level | Operations | Action |
| :--- | :--- | :--- |
| **L0** | Database switch (`USE`), metadata browsing | Allowed immediately |
| **L1** | Read-only (`SELECT`, `SHOW`, `EXPLAIN`, `SCAN`, `find`, `ES\|QL`) | Allowed immediately (not audited) |
| **L2** | Simple `SELECT` without `LIMIT` | Auto-appends default `LIMIT` |
| **L3** | `INSERT`, bounded `UPDATE`/`DELETE`, NoSQL writes | Row estimate + confirmation + SQLite audit |
| **L4** | `DROP`, `TRUNCATE`, unbounded deletes/updates, `FLUSHALL`, `KEYS *`, `DELETE /*` | AI hard-blocked; manual editor requires typing target/`CONFIRM` + audit |

## Installation

Download `NexoGrip_0.1.4_aarch64.dmg` from [Releases](https://github.com/kiorffen/nexogrip/releases).

> On first launch, if macOS warns about an unidentified developer, right-click the app and choose **Open** (or allow it in **System Settings → Privacy & Security**).

## Development

```bash
npm install
npm run tauri dev                 # Live dev mode
npm run tauri build               # Build macOS .app & .dmg
cd src-tauri && cargo test --lib  # Run security & env-import tests
```

## License

[MIT](./LICENSE)
