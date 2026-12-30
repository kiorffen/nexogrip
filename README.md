<p align="center">
  <img src="./assets/logo.svg" width="88" alt="NexoGrip Logo" />
</p>

<h1 align="center">NexoGrip</h1>

<p align="center">
  轻量、克制、安全可控的 macOS 多库 AI 客户端 · <code>Tauri v2 + Rust + React 19</code>
</p>

<p align="center">
  <a href="./README.en.md">English</a> · <a href="#下载安装">下载 DMG</a> · <a href="#核心亮点">核心亮点</a> · <a href="#安全架构l0l4-网关">安全网关</a>
</p>

---

## 为什么做 NexoGrip？

主流多库 AI 客户端大多基于 Electron，动辄 150–250 MB 安装包与数百 MB 常驻内存，且对自然语言生成的写/删/改操作往往只靠 Prompt 软约束。

**NexoGrip** 用纯 Rust 重构多模驱动与安全网关，打包仅 **~5.6 MiB**（macOS `.dmg`），将 **MySQL / PostgreSQL / Redis / MongoDB / Elasticsearch** 收拢进一个冷静哑光的原生工作台。

## 核心亮点

- **五类异构数据库统一驱动（纯 Rust）**
  - **MySQL 8.4 / PostgreSQL 18**：`sqlx` 异步连接、同实例多库自动发现与切换、原生支持 `USE <db>`、`SHOW`/`EXPLAIN` 自动走 MySQL 文本协议避免 `1295` 报错、兼容 `information_schema` 显式 `CAST` 解码。
  - **Redis 7**：强制使用非阻塞 `SCAN` 采样聚合 Key 前缀，硬拦阻塞式 `KEYS *`。
  - **MongoDB 8.0**：自动抽样推断文档字段 Schema，支持 `find` / `aggregate` / CRUD JSON 指令。
  - **Elasticsearch 8.19**：支持 **ES\|QL** 与标准 REST 请求，自动拉取索引 `_mapping`。
- **代码层 L0–L4 强制安全网关（绝不靠 Prompt 软约束）**
  - SQL 基于 `sqlparser` AST 静态解析，Redis / MongoDB / ES 基于命令与操作语义校验；
  - `L0/L1`（`USE` / `SELECT` / `SHOW` / `SCAN` / `find` / `ES|QL`）只读直行，不刷屏审计日志；
  - `L2`（无 `LIMIT` 的简单 `SELECT`）自动追加行数护栏；
  - `L3`（`INSERT` / 带 `WHERE` 的 `UPDATE`/`DELETE` / 写命令）强制预检影响行数并弹窗人工确认后执行，记录至本地 SQLite 审计库；
  - `L4`（`DROP` / `TRUNCATE` / 无 `WHERE` 或 `WHERE 1=1` 删改 / `FLUSHALL` / `KEYS *` / `DELETE /*`）**AI 通道硬拦截**；**手动编辑器通道**（非只读锁下）支持输入目标表名 / `CONFIRM` 二次确认放行并强制写 `OVERRIDE_OK` 审计日志。
- **凭据零泄漏**
  - 所有数据库密码与大模型 API Key 默认存放在本地 **AES-256-GCM 加密保险箱**（`vault.enc`，`0600` 仅本人可读权限），解决未签名 macOS 应用每次更新反复弹 Keychain 密码框的问题；设置中可随时切回 **macOS Keychain** 或一键从旧钥匙串迁移；
  - 发给大模型的上下文仅含蒸馏后的 Schema 摘要（表/字段/索引名），不含密码、连接串或主机地址；
  - 支持一键脱敏导入本地 `.env` / `env.sh`（兼容单行多 `export` 变量与 `$VAR` 展开）。
- **开箱即用 4 家最新大模型（OpenAI 兼容协议）**
  - **DeepSeek**：`deepseek-flash`、`deepseek-v4-pro`、`deepseek-chat`
  - **Kimi（Moonshot）**：`kimi-k3.2-flash`、`kimi-k3.1-pro`、`kimi-k3.1-pro-highspeed`、`kimi-k3`
  - **GLM（智谱）**：`glm-5.4`、`glm-5.3-flash`、`glm-5-turbo`、`glm-5`
  - **通义千问（Qwen）**：`qwen3.6-plus`、`qwen3.6-flash`、`qwen3.8-max`、`qwen3-coder-plus`、`qwen3-coder-flash`
- **打磨过的原生交互细节**
  - **方案 A 三栏布局 + 多查询标签页（Query Tabs）**：支持新建多个独立查询标签（`⌘T` / `⌘W` / `⌘⇧T` 撤销关闭 / `⌘1~9` / 双击重命名），支持从右侧历史菜单找回最近关闭的 20 个标签；每个标签独立绑定连接、库、语句与结果集；AI 卡片支持一键在「新标签」打开；左栏/编辑器/右栏三处边界均可拖拽调尺寸并双击复位；
  - **智能输入补全**：MySQL/PG 原生库名、表名、字段名（`库.` / `表.`）与方言关键词补全；Redis/Mongo/ES 轻量命令与字段补全；
  - **AI 副驾驶细节**：`⌘K` 一键展开聚焦、一体化**自适应拉伸**输入框（`⌘↵` 发送防中文误触）、生成 SQL 自动多行轻格式化与折叠/复制；
  - **四套哑光几何主题**：石板青（默认）、炭墨松绿、暖陶灰黑、浅岩极简（浅色），纯矢量 Logo 随主题自适应。

## 安全架构（L0–L4 网关）

| 级别 | 范围 | 默认行为 |
| :--- | :--- | :--- |
| **L0** | 切换数据库（`USE`）、元数据导航 | 直接放行 |
| **L1** | 只读查询（`SELECT` / `SHOW` / `EXPLAIN` / `SCAN` / `find` / `ES\|QL`） | 直接放行，不记冗余审计 |
| **L2** | 无 `LIMIT` 的简单 `SELECT` | 自动补默认 `LIMIT` 后放行 |
| **L3** | `INSERT` / 带 `WHERE` 的 `UPDATE` & `DELETE` / NoSQL 写入 | 预检影响行数 + 人工确认 + 写 SQLite 审计 |
| **L4** | `DROP` / `TRUNCATE` / 无条件删改 / `FLUSHALL` / `KEYS *` / `DELETE /*` | AI 硬拦截；手动编辑器输目标名/`CONFIRM` 二次确认 + 写审计 |

## 下载安装

前往 [Releases](https://github.com/kiorffen/nexogrip/releases) 下载最新 Apple Silicon 安装包 `NexoGrip_0.1.4_aarch64.dmg`。

> 首次打开若 macOS 提示“未验证的开发者”，请右键应用选择「打开」或在「系统设置 → 隐私与安全性」中放行。

## 本地开发与构建

```bash
npm install
npm run tauri dev                 # 本地热更新开发
npm run tauri build               # 打包 macOS .app 与 .dmg
cd src-tauri && cargo test --lib  # 运行安全网关与导入器单元测试
```

## 技术栈

- **桌面端 / 后端**：Tauri v2、Rust、`sqlx`、`sqlparser`、`redis`、`mongodb`、`reqwest`、`keyring`、`rusqlite`
- **前端**：React 19、TypeScript、Vite 8、Tailwind CSS v4、Zustand 5、CodeMirror 6、Lucide React

## License

[MIT](./LICENSE)
