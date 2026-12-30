import React, { useState } from "react";
import {
  ChevronDown,
  ChevronRight,
  Database,
  Download,
  Pencil,
  Plus,
  RefreshCw,
  Trash2,
} from "lucide-react";
import { useAppStore } from "../store";
import { DB_KIND_META, type DbKind } from "../types";

const KIND_TAG: Record<DbKind, string> = {
  mysql: "MY",
  postgres: "PG",
  redis: "RD",
  mongo: "MG",
  elasticsearch: "ES",
};

interface SidebarProps {
  width: number;
}

export const Sidebar: React.FC<SidebarProps> = ({ width }) => {
  const {
    settings,
    connections,
    activeConnectionId,
    activeDatabaseByConn,
    schemas,
    schemaLoading,
    selectConnection,
    switchDatabase,
    refreshSchema,
    openConnectionModal,
    deleteConnection,
    setQuery,
    executeQuery,
  } = useAppStore();

  const [expandedObjs, setExpandedObjs] = useState<Record<string, boolean>>({});
  const [dbMenuOpen, setDbMenuOpen] = useState(false);
  const activeSchema = activeConnectionId ? schemas[activeConnectionId] : undefined;
  const activeDb = activeConnectionId
    ? activeDatabaseByConn[activeConnectionId] ?? activeSchema?.database ?? ""
    : "";
  const availableDbs = activeSchema?.availableDatabases ?? [];

  const toggleObj = (name: string) => {
    setExpandedObjs((prev) => ({ ...prev, [name]: !prev[name] }));
  };

  return (
    <aside
      className="shrink-0 border-r flex flex-col min-h-0"
      style={{
        width,
        backgroundColor: "var(--sidebar)",
        borderColor: "var(--border)",
      }}
    >
      {/* 连接栏头部 */}
      <div
        className="h-9 px-3 border-b flex items-center justify-between shrink-0"
        style={{ borderColor: "var(--border)" }}
      >
        <span className="text-[11.5px] font-medium" style={{ color: "var(--fg-muted)" }}>
          数据库连接 ({connections.length})
        </span>
        <div className="flex items-center gap-1">
          <button
            type="button"
            onClick={() => openConnectionModal(null)}
            title="新增连接或导入 env.sh"
            className="matte-btn h-6 w-6 rounded flex items-center justify-center cursor-pointer"
            style={{ color: "var(--fg-muted)" }}
          >
            <Plus size={14} />
          </button>
        </div>
      </div>

      {/* 连接列表（固定行高 28px，悬停操作绝对定位无抖动） */}
      <div className="p-2 space-y-0.5 max-h-[42%] overflow-y-auto slim-scroll shrink-0">
        {connections.length === 0 ? (
          <div className="p-2.5 space-y-2">
            <p className="text-[11.5px] leading-relaxed m-0" style={{ color: "var(--fg-muted)" }}>
              尚未添加连接。你可以手动新增，或一键脱敏导入本地 <code className="font-mono">env.sh</code>。
            </p>
            <button
              type="button"
              onClick={() => openConnectionModal(null)}
              className="matte-btn w-full h-7 rounded-md border flex items-center justify-center gap-1.5 text-[11.5px] font-medium cursor-pointer"
              style={{
                backgroundColor: "var(--card)",
                borderColor: "var(--border)",
                color: "var(--fg)",
              }}
            >
              <Download size={12} />
              <span>新增 / 导入连接</span>
            </button>
          </div>
        ) : (
          connections.map((c) => {
            const active = c.id === activeConnectionId;
            return (
              <div
                key={c.id}
                onClick={() => void selectConnection(c.id)}
                className="row-fixed px-2 rounded-md border flex items-center gap-2 cursor-pointer matte-btn"
                style={{
                  backgroundColor: active ? "var(--card)" : "transparent",
                  borderColor: active ? "var(--border)" : "transparent",
                  color: active ? "var(--fg)" : "var(--fg-muted)",
                }}
              >
                <span
                  className="text-[10px] font-mono px-1 rounded shrink-0"
                  style={{
                    backgroundColor: active ? "var(--accent)" : "var(--card-hover)",
                    color: active ? "var(--accent-fg)" : "var(--fg-subtle)",
                  }}
                >
                  {KIND_TAG[c.kind]}
                </span>
                <span className="text-[12px] font-mono truncate pr-12">{c.name}</span>
                <div
                  className="row-hover-actions flex items-center gap-0.5 rounded px-0.5"
                  style={{ backgroundColor: active ? "var(--card)" : "var(--sidebar)" }}
                  onClick={(e) => e.stopPropagation()}
                >
                  <button
                    type="button"
                    title="编辑连接"
                    onClick={() => openConnectionModal(c)}
                    className="p-1 rounded cursor-pointer hover:opacity-80"
                    style={{ color: "var(--fg-muted)" }}
                  >
                    <Pencil size={11.5} />
                  </button>
                  <button
                    type="button"
                    title="删除连接"
                    onClick={() => void deleteConnection(c.id)}
                    className="p-1 rounded cursor-pointer hover:opacity-80"
                    style={{ color: "var(--err)" }}
                  >
                    <Trash2 size={11.5} />
                  </button>
                </div>
              </div>
            );
          })
        )}
      </div>

      {/* Schema 摘要区 */}
      <div
        className="flex-1 min-h-0 border-t flex flex-col"
        style={{ borderColor: "var(--border)" }}
      >
        <div className="h-8 px-3 flex items-center justify-between shrink-0">
          <span className="text-[11.5px] font-medium flex items-center gap-1.5" style={{ color: "var(--fg-muted)" }}>
            <Database size={12} />
            <span>Schema 摘要</span>
          </span>
          <button
            type="button"
            disabled={!activeConnectionId || schemaLoading}
            onClick={() => void refreshSchema()}
            title="重新拉取 Schema"
            className="matte-btn h-5 w-5 rounded flex items-center justify-center cursor-pointer disabled:opacity-40"
            style={{ color: "var(--fg-muted)" }}
          >
            <RefreshCw size={11.5} className={schemaLoading ? "animate-spin" : ""} />
          </button>
        </div>

        {/* 自定义哑光同实例数据库切换器 */}
        {activeConnectionId && availableDbs.length > 1 && (
          <div className="px-2 pb-1.5 relative shrink-0">
            <button
              type="button"
              onClick={() => setDbMenuOpen((v) => !v)}
              className="matte-btn w-full h-7 px-2 rounded-md border flex items-center justify-between gap-1 text-[11.5px] font-mono cursor-pointer"
              style={{
                backgroundColor: "var(--card)",
                borderColor: dbMenuOpen ? "var(--accent)" : "var(--border)",
                color: "var(--fg)",
              }}
            >
              <span className="truncate">库：{activeDb || "default"}</span>
              <span className="flex items-center gap-1 shrink-0 text-[10px]" style={{ color: "var(--fg-subtle)" }}>
                <span>{availableDbs.length}</span>
                <ChevronDown size={11} />
              </span>
            </button>
            {dbMenuOpen && (
              <div
                className="absolute left-2 right-2 top-8 z-40 rounded-lg border p-1 max-h-48 overflow-y-auto slim-scroll space-y-0.5"
                style={{
                  backgroundColor: "var(--card)",
                  borderColor: "var(--border)",
                }}
              >
                {availableDbs.map((dbName) => {
                  const isCur = dbName === activeDb;
                  return (
                    <button
                      key={dbName}
                      type="button"
                      onClick={() => {
                        setDbMenuOpen(false);
                        void switchDatabase(dbName);
                      }}
                      className="matte-btn w-full h-6 px-2 rounded text-left text-[11.5px] font-mono truncate cursor-pointer"
                      style={{
                        backgroundColor: isCur ? "var(--card-hover)" : "transparent",
                        color: isCur ? "var(--accent)" : "var(--fg-muted)",
                      }}
                    >
                      {dbName}
                    </button>
                  );
                })}
              </div>
            )}
          </div>
        )}

        <div className="flex-1 min-h-0 overflow-y-auto slim-scroll px-2 pb-2 space-y-0.5">
          {!activeConnectionId ? (
            <div className="px-2 py-3 text-[11.5px]" style={{ color: "var(--fg-subtle)" }}>
              请先选择左侧连接
            </div>
          ) : schemaLoading ? (
            <div className="px-2 py-3 text-[11.5px]" style={{ color: "var(--fg-subtle)" }}>
              正在蒸馏元数据...
            </div>
          ) : !activeSchema || activeSchema.objects.length === 0 ? (
            <div className="px-2 py-3 text-[11.5px] leading-relaxed" style={{ color: "var(--fg-subtle)" }}>
              当前库 <code className="font-mono">{activeDb || "default"}</code> 暂无表/对象
              {availableDbs.length > 1
                ? "，可点击上方「库」切换同实例其他数据库。"
                : "（可点击右上角刷新重试）。"}
              {activeSchema && (
                <div className="mt-1 font-mono">{DB_KIND_META[activeSchema.kind].label} · {activeSchema.database || "default"}</div>
              )}
            </div>
          ) : (
            activeSchema.objects.map((obj) => {
              const isOpen = !!expandedObjs[obj.name];
              return (
                <div key={obj.name}>
                  <div
                    onClick={() => toggleObj(obj.name)}
                    className="row-fixed px-1.5 rounded-md flex items-center gap-1 cursor-pointer matte-btn"
                    style={{ color: "var(--fg-muted)" }}
                  >
                    {isOpen ? (
                      <ChevronDown size={12} className="shrink-0 opacity-70" />
                    ) : (
                      <ChevronRight size={12} className="shrink-0 opacity-70" />
                    )}
                    <span className="text-[11.5px] font-mono truncate flex-1 pr-10" style={{ color: "var(--fg)" }}>
                      {obj.name}
                    </span>
                    <button
                      type="button"
                      onClick={(e) => {
                        e.stopPropagation();
                        setQuery(obj.sampleQuery);
                        void executeQuery(false, obj.sampleQuery);
                      }}
                      className="row-hover-actions text-[10.5px] px-1.5 py-0.5 rounded border cursor-pointer"
                      style={{
                        backgroundColor: "var(--card)",
                        borderColor: "var(--border)",
                        color: "var(--fg)",
                      }}
                    >
                      查
                    </button>
                  </div>
                  {isOpen && obj.fields.length > 0 && (
                    <div
                      className="ml-4 pl-2 border-l space-y-0.5 py-0.5"
                      style={{ borderColor: "var(--border)" }}
                    >
                      {obj.fields.map((f) => (
                        <div
                          key={f.name}
                          className="h-5 flex items-center justify-between gap-2 text-[11px] font-mono pr-1"
                        >
                          <span className="truncate" style={{ color: f.isKey ? "var(--accent)" : "var(--fg-muted)" }}>
                            {f.name}
                          </span>
                          <span className="truncate text-[10px]" style={{ color: "var(--fg-subtle)" }}>
                            {f.fieldType}
                          </span>
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              );
            })
          )}
        </div>
      </div>

      {/* 底部钥匙串安全承诺 */}
      <div
        className="h-7 px-3 border-t flex items-center justify-between text-[11px] shrink-0"
        style={{
          borderColor: "var(--border)",
          color: "var(--fg-subtle)",
        }}
      >
        <span className="truncate">
          {settings.secretBackend === "keychain" ? "凭据存 macOS Keychain" : "凭据存本地加密保险箱"}
        </span>
        <span className="w-1.5 h-1.5 rounded-full shrink-0" style={{ backgroundColor: "var(--ok)" }} />
      </div>
    </aside>
  );
};
