import { create } from "zustand";
import { invoke } from "@tauri-apps/api/core";
import { applyTheme } from "./themes";
import {
  DB_KIND_META,
  type AiChatMessage,
  type AiGenerateResponse,
  type AppSettings,
  type AuditEntry,
  type ConnectionProfile,
  type EnvImportResult,
  type LlmProviderId,
  type QueryResult,
  type SaveConnectionRequest,
  type SchemaSummary,
  type SecretBackend,
  type SecurityDecision,
  type ThemeId,
  type UiChatItem,
} from "./types";

const DEFAULT_SETTINGS: AppSettings = {
  theme: "slate-teal",
  readOnlyMode: false,
  activeProvider: "deepseek",
  defaultLimit: 50,
  secretBackend: "vault",
  providers: [
    { provider: "deepseek", baseUrl: "https://api.deepseek.com/v1", model: "deepseek-flash", hasApiKey: false },
    { provider: "kimi", baseUrl: "https://api.moonshot.cn/v1", model: "kimi-k3.2-flash", hasApiKey: false },
    { provider: "glm", baseUrl: "https://open.bigmodel.cn/api/paas/v4", model: "glm-5.3-flash", hasApiKey: false },
    { provider: "qwen", baseUrl: "https://dashscope.aliyuncs.com/compatible-mode/v1", model: "qwen3.6-plus", hasApiKey: false },
  ],
};

interface AppStore {
  settings: AppSettings;
  connections: ConnectionProfile[];
  activeConnectionId: string | null;
  activeDatabaseByConn: Record<string, string>;
  schemas: Record<string, SchemaSummary>;
  schemaLoading: boolean;
  query: string;
  queryResult: QueryResult | null;
  pendingConfirmQuery: string | null;
  executing: boolean;
  queryError: string | null;
  viewMode: "table" | "json";
  aiOpen: boolean;
  aiFocusNonce: number;
  aiLoading: boolean;
  chat: UiChatItem[];
  settingsOpen: boolean;
  connectionModalOpen: boolean;
  editingConnection: ConnectionProfile | null;
  audits: AuditEntry[];
  toast: string | null;

  init: () => Promise<void>;
  setToast: (msg: string | null) => void;
  setQuery: (q: string) => void;
  setViewMode: (m: "table" | "json") => void;
  toggleAiOpen: () => void;
  focusAiCopilot: () => void;
  setSettingsOpen: (open: boolean) => void;
  openConnectionModal: (conn?: ConnectionProfile | null) => void;
  closeConnectionModal: () => void;

  setTheme: (theme: ThemeId) => Promise<void>;
  setSecretBackend: (backend: SecretBackend) => Promise<void>;
  migrateKeychainToVault: () => Promise<number>;
  toggleReadOnlyMode: () => Promise<void>;
  setActiveProvider: (provider: LlmProviderId) => Promise<void>;
  saveLlmProvider: (params: {
    provider: LlmProviderId;
    baseUrl: string;
    model: string;
    apiKey?: string | null;
    setActive: boolean;
  }) => Promise<void>;
  testLlmProvider: (params: {
    provider: LlmProviderId;
    baseUrl: string;
    model: string;
    apiKey?: string | null;
  }) => Promise<string>;

  selectConnection: (id: string) => Promise<void>;
  switchDatabase: (database: string) => Promise<void>;
  refreshSchema: (id?: string, databaseOverride?: string) => Promise<void>;
  saveConnection: (req: SaveConnectionRequest) => Promise<ConnectionProfile>;
  deleteConnection: (id: string) => Promise<void>;
  testConnectionById: (id: string) => Promise<string>;
  importEnv: (filePath: string) => Promise<EnvImportResult>;

  inspectQuery: () => Promise<SecurityDecision | null>;
  executeQuery: (
    confirmed?: boolean,
    overrideQuery?: string,
    source?: "manual" | "ai",
    overrideConfirmText?: string
  ) => Promise<void>;
  dismissPendingGuard: () => void;

  sendAiPrompt: (prompt: string) => Promise<void>;
  loadAudits: () => Promise<void>;
}

let toastTimer: number | undefined;

export const useAppStore = create<AppStore>((set, get) => ({
  settings: DEFAULT_SETTINGS,
  connections: [],
  activeConnectionId: null,
  activeDatabaseByConn: {},
  schemas: {},
  schemaLoading: false,
  query: "",
  queryResult: null,
  pendingConfirmQuery: null,
  executing: false,
  queryError: null,
  viewMode: "table",
  aiOpen: true,
  aiFocusNonce: 0,
  aiLoading: false,
  chat: [
    {
      id: "welcome",
      role: "assistant",
      title: "NexoGrip 已就绪",
      text: "可先在左侧点击「+」新增连接或「导入 env.sh」接入本地 dbstack（MySQL / PostgreSQL / Redis / MongoDB / ES），并在顶栏 Key 配置 DeepSeek / Kimi / GLM / 通义千问。",
    },
  ],
  settingsOpen: false,
  connectionModalOpen: false,
  editingConnection: null,
  audits: [],
  toast: null,

  setToast: (msg) => {
    set({ toast: msg });
    if (toastTimer) window.clearTimeout(toastTimer);
    if (msg) {
      toastTimer = window.setTimeout(() => set({ toast: null }), 3200);
    }
  },

  init: async () => {
    try {
      const [settings, connections] = await Promise.all([
        invoke<AppSettings>("get_settings"),
        invoke<ConnectionProfile[]>("list_connections"),
      ]);
      applyTheme(settings.theme);
      set({ settings, connections });
      if (connections.length > 0) {
        await get().selectConnection(connections[0].id);
      }
    } catch (e) {
      applyTheme(DEFAULT_SETTINGS.theme);
      get().setToast(`初始化失败：${String(e)}`);
    }
  },

  setQuery: (query) => set({ query }),
  setViewMode: (viewMode) => set({ viewMode }),
  toggleAiOpen: () => set((s) => ({ aiOpen: !s.aiOpen })),
  focusAiCopilot: () => set((s) => ({ aiOpen: true, aiFocusNonce: s.aiFocusNonce + 1 })),
  setSettingsOpen: (settingsOpen) => {
    set({ settingsOpen });
    if (settingsOpen) void get().loadAudits();
  },
  openConnectionModal: (editingConnection = null) =>
    set({ connectionModalOpen: true, editingConnection }),
  closeConnectionModal: () =>
    set({ connectionModalOpen: false, editingConnection: null }),

  setTheme: async (theme) => {
    applyTheme(theme);
    set((s) => ({ settings: { ...s.settings, theme } }));
    try {
      const next = await invoke<AppSettings>("update_settings", { theme });
      set({ settings: next });
    } catch (e) {
      get().setToast(`保存主题失败：${String(e)}`);
    }
  },

  setSecretBackend: async (secretBackend) => {
    try {
      const next = await invoke<AppSettings>("update_settings", { secretBackend });
      set({ settings: next });
      get().setToast(
        secretBackend === "vault"
          ? "已切换为「本地加密保险箱」（免 macOS 密码弹窗）"
          : "已切换为「macOS 钥匙串」"
      );
    } catch (e) {
      get().setToast(`切换存储方式失败：${String(e)}`);
    }
  },

  migrateKeychainToVault: async () => {
    const count = await invoke<number>("migrate_keychain_to_vault");
    const [settings, connections] = await Promise.all([
      invoke<AppSettings>("get_settings"),
      invoke<ConnectionProfile[]>("list_connections"),
    ]);
    set({ settings, connections });
    get().setToast(`已迁移 ${count} 条凭据至本地加密保险箱，后续不再弹钥匙串`);
    return count;
  },

  toggleReadOnlyMode: async () => {
    const nextMode = !get().settings.readOnlyMode;
    try {
      const next = await invoke<AppSettings>("update_settings", { readOnlyMode: nextMode });
      set({ settings: next });
      get().setToast(nextMode ? "已切换为「仅只读锁定」" : "已切换为「读写安全模式」（L3 写入需确认）");
    } catch (e) {
      get().setToast(`切换模式失败：${String(e)}`);
    }
  },

  setActiveProvider: async (activeProvider) => {
    try {
      const next = await invoke<AppSettings>("update_settings", { activeProvider });
      set({ settings: next });
    } catch (e) {
      get().setToast(`切换模型失败：${String(e)}`);
    }
  },

  saveLlmProvider: async (params) => {
    const next = await invoke<AppSettings>("save_llm_provider", {
      provider: params.provider,
      baseUrl: params.baseUrl,
      model: params.model,
      apiKey: params.apiKey ?? null,
      setActive: params.setActive,
    });
    set({ settings: next });
    get().setToast(`已保存 ${params.provider.toUpperCase()} 配置（Key 存 macOS 钥匙串）`);
  },

  testLlmProvider: async (params) => {
    return invoke<string>("test_llm_provider", {
      provider: params.provider,
      baseUrl: params.baseUrl,
      model: params.model,
      apiKey: params.apiKey ?? null,
    });
  },

  selectConnection: async (id) => {
    const conn = get().connections.find((c) => c.id === id);
    if (!conn) return;
    const dbOverride = get().activeDatabaseByConn[id];
    set({
      activeConnectionId: id,
      query: DB_KIND_META[conn.kind].sample,
      queryResult: null,
      pendingConfirmQuery: null,
      queryError: null,
    });
    await get().refreshSchema(id, dbOverride);
  },

  switchDatabase: async (database) => {
    const id = get().activeConnectionId;
    if (!id) return;
    set((s) => ({
      activeDatabaseByConn: { ...s.activeDatabaseByConn, [id]: database },
      queryResult: null,
      pendingConfirmQuery: null,
      queryError: null,
    }));
    await get().refreshSchema(id, database);
  },

  refreshSchema: async (targetId, databaseOverride) => {
    const id = targetId ?? get().activeConnectionId;
    if (!id) return;
    const override = databaseOverride ?? get().activeDatabaseByConn[id] ?? null;
    set({ schemaLoading: true });
    try {
      const summary = await invoke<SchemaSummary>("fetch_schema", {
        id,
        databaseOverride: override,
      });
      set((s) => ({
        schemas: { ...s.schemas, [id]: summary },
        activeDatabaseByConn: summary.database
          ? { ...s.activeDatabaseByConn, [id]: summary.database }
          : s.activeDatabaseByConn,
        schemaLoading: false,
      }));
    } catch (e) {
      set({ schemaLoading: false });
      get().setToast(`拉取 Schema 失败：${String(e)}`);
    }
  },

  saveConnection: async (req) => {
    const saved = await invoke<ConnectionProfile>("save_connection", { req });
    const connections = await invoke<ConnectionProfile[]>("list_connections");
    set({ connections, connectionModalOpen: false, editingConnection: null });
    get().setToast(`已保存连接：${saved.name}`);
    if (!get().activeConnectionId || get().activeConnectionId === saved.id) {
      await get().selectConnection(saved.id);
    }
    return saved;
  },

  deleteConnection: async (id) => {
    await invoke("delete_connection", { id });
    const connections = await invoke<ConnectionProfile[]>("list_connections");
    const nextActive = get().activeConnectionId === id ? connections[0]?.id ?? null : get().activeConnectionId;
    set({ connections, activeConnectionId: nextActive });
    get().setToast("已删除连接与钥匙串凭据");
    if (nextActive) await get().refreshSchema(nextActive);
  },

  testConnectionById: async (id) => {
    return invoke<string>("test_connection", { id });
  },

  importEnv: async (filePath) => {
    const res = await invoke<EnvImportResult>("import_env_connections", { filePath });
    const connections = await invoke<ConnectionProfile[]>("list_connections");
    set({ connections });
    const msg = `导入 ${res.imported.length} 个新连接` + (res.skipped.length ? `，更新/跳过 ${res.skipped.length} 个` : "");
    get().setToast(msg);
    if (!get().activeConnectionId && connections.length > 0) {
      await get().selectConnection(connections[0].id);
    }
    return res;
  },

  inspectQuery: async () => {
    const { activeConnectionId, query } = get();
    if (!activeConnectionId || !query.trim()) return null;
    try {
      const decision = await invoke<SecurityDecision>("inspect_query_security", {
        connectionId: activeConnectionId,
        query,
        databaseOverride: get().activeDatabaseByConn[activeConnectionId] ?? null,
      });
      set({
        queryError: null,
        pendingConfirmQuery: decision.requiresConfirmation ? query : null,
        queryResult: {
          columns: [],
          rows: [],
          affectedRows: null,
          elapsedMs: 0,
          message: decision.estimatedRows != null
            ? `${decision.reason}（预计影响 ${decision.estimatedRows} 行）`
            : decision.reason,
          security: decision,
          needsConfirmation: decision.requiresConfirmation,
        },
      });
      return decision;
    } catch (e) {
      set({ queryError: String(e) });
      return null;
    }
  },

  executeQuery: async (confirmed = false, overrideQuery, source = "manual", overrideConfirmText) => {
    const { activeConnectionId } = get();
    const targetQuery = (overrideQuery ?? get().query).trim();
    if (!activeConnectionId) {
      get().setToast("请先选择或新增一个数据库连接");
      return;
    }
    if (!targetQuery) return;
    if (overrideQuery) set({ query: overrideQuery });

    set({ executing: true, queryError: null });
    try {
      const res = await invoke<QueryResult>("execute_query", {
        connectionId: activeConnectionId,
        query: targetQuery,
        confirmed,
        databaseOverride: get().activeDatabaseByConn[activeConnectionId] ?? null,
        source,
        overrideConfirmText: overrideConfirmText ?? null,
      });
      set({
        queryResult: res,
        executing: false,
        pendingConfirmQuery: res.needsConfirmation ? targetQuery : null,
      });
      if (res.switchedDatabase) {
        set((s) => ({
          activeDatabaseByConn: {
            ...s.activeDatabaseByConn,
            [activeConnectionId]: res.switchedDatabase!,
          },
        }));
        get().setToast(`已切换至数据库：${res.switchedDatabase}`);
        void get().refreshSchema(activeConnectionId, res.switchedDatabase);
      } else if (confirmed && !res.needsConfirmation && res.security.allowed) {
        get().setToast(`执行完成：${res.message}`);
        void get().refreshSchema(activeConnectionId);
      }
    } catch (e) {
      set({ executing: false, queryError: String(e) });
    }
  },

  dismissPendingGuard: () => set({ pendingConfirmQuery: null, queryResult: null }),

  sendAiPrompt: async (prompt) => {
    const trimmed = prompt.trim();
    if (!trimmed || get().aiLoading) return;
    const userItem: UiChatItem = {
      id: `u-${Date.now()}`,
      role: "user",
      text: trimmed,
    };
    const history: AiChatMessage[] = get()
      .chat.slice(-6)
      .map((m) => ({ role: m.role, content: m.query ? `${m.text}\nSQL/CMD: ${m.query}` : m.text }));

    set((s) => ({
      chat: [...s.chat, userItem],
      aiLoading: true,
      aiOpen: true,
    }));

    try {
      const res = await invoke<AiGenerateResponse>("ai_generate", {
        connectionId: get().activeConnectionId,
        prompt: trimmed,
        history,
      });

      if (res.intent === "connect" && res.targetConnectionId) {
        await get().selectConnection(res.targetConnectionId);
      }
      if (res.query) {
        set({ query: res.query });
      }

      const botItem: UiChatItem = {
        id: `a-${Date.now()}`,
        role: "assistant",
        title: res.intent === "connect" ? "已切换数据库连接" : res.query ? "已生成指令" : "AI 回复",
        text: res.explanation,
        query: res.query,
        targetConnectionId: res.targetConnectionId,
        security: res.security,
        modelLabel: `${res.provider} · ${res.model}`,
      };
      set((s) => ({ chat: [...s.chat, botItem], aiLoading: false }));
    } catch (e) {
      set((s) => ({
        chat: [
          ...s.chat,
          {
            id: `e-${Date.now()}`,
            role: "assistant",
            title: "调用失败",
            text: String(e),
            isError: true,
          },
        ],
        aiLoading: false,
      }));
    }
  },

  loadAudits: async () => {
    try {
      const audits = await invoke<AuditEntry[]>("list_audits", { limit: 80 });
      set({ audits });
    } catch {
      // 忽略首次空库错误
    }
  },
}));
