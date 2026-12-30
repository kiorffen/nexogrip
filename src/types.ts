export type DbKind = "mysql" | "postgres" | "redis" | "mongo" | "elasticsearch";

export type LlmProviderId = "deepseek" | "kimi" | "glm" | "qwen";

export type RiskLevel = "L0" | "L1" | "L2" | "L3" | "L4";

export type ThemeId = "slate-teal" | "sage-charcoal" | "warm-clay" | "mono-paper";

export interface ConnectionProfile {
  id: string;
  name: string;
  kind: DbKind;
  host: string;
  port: number;
  username: string;
  database: string;
  extra?: string | null;
  hasPassword: boolean;
  createdAt: string;
}

export interface SaveConnectionRequest {
  id?: string | null;
  name: string;
  kind: DbKind;
  host: string;
  port: number;
  username: string;
  database: string;
  extra?: string | null;
  password?: string | null;
}

export interface SchemaField {
  name: string;
  fieldType: string;
  nullable: boolean;
  isKey: boolean;
}

export interface SchemaObject {
  name: string;
  objectType: string;
  meta: string;
  fields: SchemaField[];
  sampleQuery: string;
}

export interface SchemaSummary {
  connectionId: string;
  kind: DbKind;
  database: string;
  availableDatabases: string[];
  objects: SchemaObject[];
  note: string;
}

export interface SecurityDecision {
  level: RiskLevel;
  allowed: boolean;
  requiresConfirmation: boolean;
  rule: string;
  reason: string;
  sanitizedQuery: string;
  estimatedRows?: number | null;
  overrideToken?: string | null;
}

export interface QueryResult {
  columns: string[];
  rows: Record<string, unknown>[];
  affectedRows?: number | null;
  elapsedMs: number;
  message: string;
  security: SecurityDecision;
  needsConfirmation: boolean;
  switchedDatabase?: string | null;
}

export interface QueryTab {
  id: string;
  title: string;
  connectionId: string | null;
  database: string | null;
  query: string;
  queryResult: QueryResult | null;
  pendingConfirmQuery: string | null;
  queryError: string | null;
  viewMode: "table" | "json";
}

export interface ClosedQueryTab {
  id: string;
  title: string;
  connectionId: string | null;
  database: string | null;
  query: string;
  viewMode: "table" | "json";
  closedAt: string;
}

export interface LlmProviderConfig {
  provider: LlmProviderId;
  baseUrl: string;
  model: string;
  hasApiKey: boolean;
}

export type SecretBackend = "vault" | "keychain";

export interface AppSettings {
  theme: ThemeId;
  readOnlyMode: boolean;
  activeProvider: LlmProviderId;
  providers: LlmProviderConfig[];
  defaultLimit: number;
  secretBackend: SecretBackend;
}

export interface AiChatMessage {
  role: "user" | "assistant";
  content: string;
}

export interface AiGenerateResponse {
  intent: "connect" | "query" | "answer" | string;
  targetConnectionId?: string | null;
  query?: string | null;
  explanation: string;
  provider: LlmProviderId;
  model: string;
  security?: SecurityDecision | null;
}

export interface UiChatItem {
  id: string;
  role: "user" | "assistant";
  text: string;
  title?: string;
  query?: string | null;
  targetConnectionId?: string | null;
  security?: SecurityDecision | null;
  modelLabel?: string;
  isError?: boolean;
}

export interface AuditEntry {
  id: number;
  createdAt: string;
  connectionName: string;
  kind: string;
  riskLevel: string;
  status: string;
  queryPreview: string;
  affectedRows?: number | null;
  elapsedMs?: number | null;
}

export interface EnvImportResult {
  imported: ConnectionProfile[];
  skipped: string[];
}

export const DB_KIND_META: Record<DbKind, { label: string; defaultPort: number; dialect: string; defaultDb: string; sample: string }> = {
  mysql: {
    label: "MySQL",
    defaultPort: 3306,
    dialect: "SQL · MySQL",
    defaultDb: "app",
    sample: "SELECT 1 AS ok;",
  },
  postgres: {
    label: "PostgreSQL",
    defaultPort: 5432,
    dialect: "SQL · PostgreSQL",
    defaultDb: "app",
    sample: "SELECT current_database(), current_user;",
  },
  redis: {
    label: "Redis",
    defaultPort: 6379,
    dialect: "CMD · Redis",
    defaultDb: "0",
    sample: "SCAN 0 MATCH * COUNT 30",
  },
  mongo: {
    label: "MongoDB",
    defaultPort: 27017,
    dialect: "JSON · MongoDB",
    defaultDb: "admin",
    sample: '{\n  "op": "listCollections"\n}',
  },
  elasticsearch: {
    label: "Elasticsearch",
    defaultPort: 9200,
    dialect: "ES|QL / REST · ES",
    defaultDb: "",
    sample: "GET /_cat/indices?format=json",
  },
};

export const LLM_PROVIDER_META: Record<LlmProviderId, { name: string; defaultUrl: string; defaultModel: string; models: string[] }> = {
  deepseek: {
    name: "DeepSeek",
    defaultUrl: "https://api.deepseek.com/v1",
    defaultModel: "deepseek-flash",
    models: ["deepseek-flash", "deepseek-v4-pro", "deepseek-chat"],
  },
  kimi: {
    name: "Kimi（Moonshot）",
    defaultUrl: "https://api.moonshot.cn/v1",
    defaultModel: "kimi-k3.2-flash",
    models: ["kimi-k3.2-flash", "kimi-k3.1-pro", "kimi-k3.1-pro-highspeed", "kimi-k3"],
  },
  glm: {
    name: "GLM（智谱）",
    defaultUrl: "https://open.bigmodel.cn/api/paas/v4",
    defaultModel: "glm-5.3-flash",
    models: ["glm-5.4", "glm-5.3-flash", "glm-5-turbo", "glm-5"],
  },
  qwen: {
    name: "通义千问（Qwen）",
    defaultUrl: "https://dashscope.aliyuncs.com/compatible-mode/v1",
    defaultModel: "qwen3.6-plus",
    models: ["qwen3.6-plus", "qwen3.6-flash", "qwen3.8-max", "qwen3-coder-plus", "qwen3-coder-flash"],
  },
};

export function maskedConnectionUri(c: ConnectionProfile): string {
  const auth = c.username ? `${c.username}@` : "";
  switch (c.kind) {
    case "mysql":
      return `mysql://${auth}${c.host}:${c.port}/${c.database}`;
    case "postgres":
      return `postgres://${auth}${c.host}:${c.port}/${c.database}`;
    case "redis":
      return `redis://${auth}${c.host}:${c.port}/${c.database || "0"}`;
    case "mongo":
      return `mongodb://${auth}${c.host}:${c.port}/${c.database || "admin"}`;
    case "elasticsearch":
      return `http://${c.host}:${c.port}/${c.database}`;
  }
}
