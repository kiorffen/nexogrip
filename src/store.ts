import { create } from "zustand";
import { invoke } from "@tauri-apps/api/core";
import { applyTheme } from "./themes";
import {
  DB_KIND_META,
  type AiChatMessage,
  type AiGenerateResponse,
  type AppSettings,
  type AuditEntry,
  type ClosedQueryTab,
  type ConnectionProfile,
  type EnvImportResult,
  type LlmProviderId,
  type QueryResult,
  type QueryTab,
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

const TABS_STORAGE_KEY = "ng_query_tabs_v1";
const CLOSED_TABS_STORAGE_KEY = "ng_closed_tabs_v1";
const MAX_CLOSED_TABS = 20;

function persistClosedTabs(items: ClosedQueryTab[]) {
  try {
    window.localStorage.setItem(CLOSED_TABS_STORAGE_KEY, JSON.stringify(items.slice(0, MAX_CLOSED_TABS)));
  } catch {
    // 忽略本地存储异常
  }
}

function loadClosedTabs(): ClosedQueryTab[] {
  try {
    const raw = window.localStorage.getItem(CLOSED_TABS_STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw) as ClosedQueryTab[];
    return Array.isArray(parsed) ? parsed.slice(0, MAX_CLOSED_TABS) : [];
  } catch {
    return [];
  }
}

let tabCounter = 1;

function nextTabId() {
  return `tab-${Date.now()}-${tabCounter++}`;
}

function makeEmptyTab(
  title: string,
  connectionId: string | null = null,
  database: string | null = null,
  query = ""
): QueryTab {
  return {
    id: nextTabId(),
    title,
    connectionId,
    database,
    query,
    queryResult: null,
    pendingConfirmQuery: null,
    queryError: null,
    viewMode: "table",
  };
}

function persistTabsMeta(tabs: QueryTab[]) {
  try {
    const slim = tabs.map((t) => ({
      id: t.id,
      title: t.title,
      connectionId: t.connectionId,
      database: t.database,
      query: t.query,
      viewMode: t.viewMode,
    }));
    window.localStorage.setItem(TABS_STORAGE_KEY, JSON.stringify(slim));
  } catch {
    // 忽略本地存储异常
  }
}

function loadPersistedTabs(): QueryTab[] {
  try {
    const raw = window.localStorage.getItem(TABS_STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw) as Array<Partial<QueryTab>>;
    if (!Array.isArray(parsed) || parsed.length === 0) return [];
    return parsed.map((p, idx) => ({
      id: p.id || nextTabId(),
      title: p.title || `查询 ${idx + 1}`,
      connectionId: p.connectionId ?? null,
      database: p.database ?? null,
      query: p.query ?? "",
      queryResult: null,
      pendingConfirmQuery: null,
      queryError: null,
      viewMode: p.viewMode === "json" ? "json" : "table",
    }));
  } catch {
    return [];
  }
}

function patchActiveTab(
  state: Pick<AppStore, "tabs" | "activeTabId">,
  updater: (tab: QueryTab) => Partial<QueryTab>
): { tabs: QueryTab[]; activeTab: QueryTab | null } {
  let activeTab: QueryTab | null = null;
  const tabs = state.tabs.map((t) => {
    if (t.id !== state.activeTabId) return t;
    const next = { ...t, ...updater(t) };
    activeTab = next;
    return next;
  });
  return { tabs, activeTab };
}

interface AppStore {
  settings: AppSettings;
  connections: ConnectionProfile[];
  activeConnectionId: string | null;
  activeDatabaseByConn: Record<string, string>;
  schemas: Record<string, SchemaSummary>;
  schemaLoading: boolean;

  tabs: QueryTab[];
  activeTabId: string;
  closedTabs: ClosedQueryTab[];

  // 当前激活 Tab 的镜像字段（方便现有组件零入侵读取）
  query: string;
  queryResult: QueryResult | null;
  pendingConfirmQuery: string | null;
  queryError: string | null;
  viewMode: "table" | "json";
  executing: boolean;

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

  // 多标签查询会话操作
  addTab: (opts?: { title?: string; connectionId?: string | null; query?: string }) => void;
  switchTab: (tabId: string) => Promise<void>;
  closeTab: (tabId: string) => Promise<void>;
  renameTab: (tabId: string, title: string) => void;
  reopenClosedTab: (closedId?: string) => Promise<void>;
  clearClosedTabs: () => void;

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

const INITIAL_TAB = makeEmptyTab("查询 1");

export const useAppStore = create<AppStore>((set, get) => ({
  settings: DEFAULT_SETTINGS,
  connections: [],
  activeConnectionId: null,
  activeDatabaseByConn: {},
  schemas: {},
  schemaLoading: false,

  tabs: [INITIAL_TAB],
  activeTabId: INITIAL_TAB.id,
  closedTabs: loadClosedTabs(),

  query: "",
  queryResult: null,
  pendingConfirmQuery: null,
  queryError: null,
  viewMode: "table",
  executing: false,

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

      const savedTabs = loadPersistedTabs().filter(
        (t) => !t.connectionId || connections.some((c) => c.id === t.connectionId)
      );

      let tabs: QueryTab[];
      if (savedTabs.length > 0) {
        tabs = savedTabs.map((t) =>
          !t.connectionId && connections[0]
            ? {
                ...t,
                connectionId: connections[0].id,
                database: connections[0].database || null,
                query: t.query || DB_KIND_META[connections[0].kind].sample,
              }
            : t
        );
      } else {
        const firstConn = connections[0] ?? null;
        tabs = [
          makeEmptyTab(
            "查询 1",
            firstConn?.id ?? null,
            firstConn?.database || null,
            firstConn ? DB_KIND_META[firstConn.kind].sample : ""
          ),
        ];
      }

      const firstTab = tabs[0];
      const dbMap: Record<string, string> = {};
      if (firstTab.connectionId && firstTab.database) {
        dbMap[firstTab.connectionId] = firstTab.database;
      }

      set({
        settings,
        connections,
        tabs,
        activeTabId: firstTab.id,
        activeConnectionId: firstTab.connectionId,
        activeDatabaseByConn: dbMap,
        query: firstTab.query,
        queryResult: firstTab.queryResult,
        pendingConfirmQuery: firstTab.pendingConfirmQuery,
        queryError: firstTab.queryError,
        viewMode: firstTab.viewMode,
      });

      if (firstTab.connectionId) {
        await get().refreshSchema(firstTab.connectionId, firstTab.database ?? undefined);
      }
    } catch (e) {
      applyTheme(DEFAULT_SETTINGS.theme);
      get().setToast(`初始化失败：${String(e)}`);
    }
  },

  addTab: (opts) => {
    const state = get();
    const curTab = state.tabs.find((t) => t.id === state.activeTabId);
    const connId = opts?.connectionId !== undefined ? opts.connectionId : state.activeConnectionId;
    const conn = state.connections.find((c) => c.id === connId);
    const db =
      connId && state.activeDatabaseByConn[connId]
        ? state.activeDatabaseByConn[connId]
        : conn?.database || curTab?.database || null;

    // 递增标题编号
    let num = state.tabs.length + 1;
    while (state.tabs.some((t) => t.title === `查询 ${num}`)) {
      num += 1;
    }
    const newTab = makeEmptyTab(
      opts?.title || `查询 ${num}`,
      connId ?? null,
      db,
      opts?.query ?? (conn ? DB_KIND_META[conn.kind].sample : "")
    );
    const tabs = [...state.tabs, newTab];
    persistTabsMeta(tabs);
    set({
      tabs,
      activeTabId: newTab.id,
      activeConnectionId: newTab.connectionId,
      query: newTab.query,
      queryResult: null,
      pendingConfirmQuery: null,
      queryError: null,
      viewMode: "table",
    });
    if (newTab.connectionId && !state.schemas[newTab.connectionId]) {
      void get().refreshSchema(newTab.connectionId, newTab.database ?? undefined);
    }
  },

  switchTab: async (tabId) => {
    const state = get();
    if (tabId === state.activeTabId) return;
    const target = state.tabs.find((t) => t.id === tabId);
    if (!target) return;

    const nextDbMap = { ...state.activeDatabaseByConn };
    if (target.connectionId && target.database) {
      nextDbMap[target.connectionId] = target.database;
    }

    const prevConnSchema = target.connectionId ? state.schemas[target.connectionId] : undefined;
    set({
      activeTabId: target.id,
      activeConnectionId: target.connectionId,
      activeDatabaseByConn: nextDbMap,
      query: target.query,
      queryResult: target.queryResult,
      pendingConfirmQuery: target.pendingConfirmQuery,
      queryError: target.queryError,
      viewMode: target.viewMode,
    });

    if (
      target.connectionId &&
      (!prevConnSchema || (target.database && prevConnSchema.database !== target.database))
    ) {
      await get().refreshSchema(target.connectionId, target.database ?? undefined);
    }
  },

  closeTab: async (tabId) => {
    const state = get();
    if (state.tabs.length <= 1) return;
    const idx = state.tabs.findIndex((t) => t.id === tabId);
    if (idx === -1) return;
    const closing = state.tabs[idx];
    const tabs = state.tabs.filter((t) => t.id !== tabId);
    persistTabsMeta(tabs);

    // 保留最近关闭的非空查询标签（最多 20 条，持久化可重启找回）
    let closedTabs = state.closedTabs;
    if (closing.query.trim().length > 0) {
      const entry: ClosedQueryTab = {
        id: `closed-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
        title: closing.title,
        connectionId: closing.connectionId,
        database: closing.database,
        query: closing.query,
        viewMode: closing.viewMode,
        closedAt: new Date().toISOString(),
      };
      closedTabs = [entry, ...closedTabs].slice(0, MAX_CLOSED_TABS);
      persistClosedTabs(closedTabs);
    }

    if (state.activeTabId === tabId) {
      const nextTab = tabs[Math.max(0, idx - 1)];
      set({ tabs, closedTabs });
      await get().switchTab(nextTab.id);
    } else {
      set({ tabs, closedTabs });
    }
  },

  reopenClosedTab: async (closedId) => {
    const state = get();
    if (state.closedTabs.length === 0) {
      get().setToast("暂无已关闭的查询标签");
      return;
    }
    const target = closedId
      ? state.closedTabs.find((c) => c.id === closedId)
      : state.closedTabs[0];
    if (!target) return;

    const closedTabs = state.closedTabs.filter((c) => c.id !== target.id);
    persistClosedTabs(closedTabs);

    const validConnId =
      target.connectionId && state.connections.some((c) => c.id === target.connectionId)
        ? target.connectionId
        : state.activeConnectionId;

    const restored: QueryTab = {
      id: nextTabId(),
      title: target.title,
      connectionId: validConnId,
      database: target.database,
      query: target.query,
      queryResult: null,
      pendingConfirmQuery: null,
      queryError: null,
      viewMode: target.viewMode,
    };

    const tabs = [...state.tabs, restored];
    persistTabsMeta(tabs);
    set({
      tabs,
      closedTabs,
      activeTabId: restored.id,
      activeConnectionId: restored.connectionId,
      query: restored.query,
      queryResult: null,
      pendingConfirmQuery: null,
      queryError: null,
      viewMode: restored.viewMode,
    });
    if (restored.connectionId) {
      await get().refreshSchema(restored.connectionId, restored.database ?? undefined);
    }
    get().setToast(`已恢复标签：${restored.title}`);
  },

  clearClosedTabs: () => {
    persistClosedTabs([]);
    set({ closedTabs: [] });
  },

  renameTab: (tabId, title) => {
    const clean = title.trim();
    if (!clean) return;
    const tabs = get().tabs.map((t) => (t.id === tabId ? { ...t, title: clean } : t));
    persistTabsMeta(tabs);
    set({ tabs });
  },

  setQuery: (query) => {
    const { tabs } = patchActiveTab(get(), () => ({ query }));
    persistTabsMeta(tabs);
    set({ tabs, query });
  },

  setViewMode: (viewMode) => {
    const { tabs } = patchActiveTab(get(), () => ({ viewMode }));
    persistTabsMeta(tabs);
    set({ tabs, viewMode });
  },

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
    get().setToast(`已保存 ${params.provider.toUpperCase()} 配置`);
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
    const dbOverride = get().activeDatabaseByConn[id] || conn.database || null;
    const sample = DB_KIND_META[conn.kind].sample;
    const { tabs } = patchActiveTab(get(), () => ({
      connectionId: id,
      database: dbOverride,
      query: sample,
      queryResult: null,
      pendingConfirmQuery: null,
      queryError: null,
    }));
    persistTabsMeta(tabs);
    set({
      tabs,
      activeConnectionId: id,
      query: sample,
      queryResult: null,
      pendingConfirmQuery: null,
      queryError: null,
    });
    await get().refreshSchema(id, dbOverride ?? undefined);
  },

  switchDatabase: async (database) => {
    const id = get().activeConnectionId;
    if (!id) return;
    const { tabs } = patchActiveTab(get(), () => ({
      database,
      queryResult: null,
      pendingConfirmQuery: null,
      queryError: null,
    }));
    persistTabsMeta(tabs);
    set((s) => ({
      tabs,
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
    const fallbackConn = connections[0] ?? null;
    const tabs = get().tabs.map((t) =>
      t.connectionId === id
        ? {
            ...t,
            connectionId: fallbackConn?.id ?? null,
            database: fallbackConn?.database || null,
            queryResult: null,
            pendingConfirmQuery: null,
            queryError: null,
          }
        : t
    );
    persistTabsMeta(tabs);
    const nextActive = get().activeConnectionId === id ? fallbackConn?.id ?? null : get().activeConnectionId;
    set({ tabs, connections, activeConnectionId: nextActive });
    get().setToast("已删除连接与凭据");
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
      const qr: QueryResult = {
        columns: [],
        rows: [],
        affectedRows: null,
        elapsedMs: 0,
        message: decision.estimatedRows != null
          ? `${decision.reason}（预计影响 ${decision.estimatedRows} 行）`
          : decision.reason,
        security: decision,
        needsConfirmation: decision.requiresConfirmation,
      };
      const pending = decision.requiresConfirmation ? query : null;
      const { tabs } = patchActiveTab(get(), () => ({
        queryError: null,
        pendingConfirmQuery: pending,
        queryResult: qr,
      }));
      set({ tabs, queryError: null, pendingConfirmQuery: pending, queryResult: qr });
      return decision;
    } catch (e) {
      const msg = String(e);
      const { tabs } = patchActiveTab(get(), () => ({ queryError: msg }));
      set({ tabs, queryError: msg });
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
    if (overrideQuery) {
      const { tabs } = patchActiveTab(get(), () => ({ query: overrideQuery }));
      persistTabsMeta(tabs);
      set({ tabs, query: overrideQuery });
    }

    const runTabId = get().activeTabId;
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
      const pending = res.needsConfirmation ? targetQuery : null;
      const tabs = get().tabs.map((t) =>
        t.id === runTabId
          ? {
              ...t,
              queryResult: res,
              pendingConfirmQuery: pending,
              queryError: null,
              database: res.switchedDatabase ?? t.database,
            }
          : t
      );
      persistTabsMeta(tabs);
      const stillActive = get().activeTabId === runTabId;
      set({
        tabs,
        executing: false,
        ...(stillActive
          ? { queryResult: res, pendingConfirmQuery: pending, queryError: null }
          : {}),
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
      const msg = String(e);
      const tabs = get().tabs.map((t) => (t.id === runTabId ? { ...t, queryError: msg } : t));
      const stillActive = get().activeTabId === runTabId;
      set({ tabs, executing: false, ...(stillActive ? { queryError: msg } : {}) });
    }
  },

  dismissPendingGuard: () => {
    const { tabs } = patchActiveTab(get(), () => ({
      pendingConfirmQuery: null,
      queryResult: null,
    }));
    set({ tabs, pendingConfirmQuery: null, queryResult: null });
  },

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
        get().setQuery(res.query);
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
