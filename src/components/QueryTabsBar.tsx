import React, { useEffect, useRef, useState } from "react";
import { History, Plus, RotateCcw, X } from "lucide-react";
import { useAppStore } from "../store";
import type { DbKind } from "../types";

const KIND_TAG: Record<DbKind, string> = {
  mysql: "MY",
  postgres: "PG",
  redis: "RD",
  mongo: "MG",
  elasticsearch: "ES",
};

/** 方案 A：编辑器顶部 36px 哑光多查询标签栏（支持双击重命名 / 悬停关闭 / 已关闭历史找回） */
export const QueryTabsBar: React.FC = () => {
  const {
    tabs,
    activeTabId,
    closedTabs,
    connections,
    addTab,
    switchTab,
    closeTab,
    renameTab,
    reopenClosedTab,
    clearClosedTabs,
  } = useAppStore();

  const [editingId, setEditingId] = useState<string | null>(null);
  const [draft, setDraft] = useState("");
  const [historyOpen, setHistoryOpen] = useState(false);
  const editInputRef = useRef<HTMLInputElement>(null);
  const historyRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (editingId) {
      window.setTimeout(() => editInputRef.current?.select(), 10);
    }
  }, [editingId]);

  useEffect(() => {
    const onDocClick = (e: MouseEvent) => {
      if (historyRef.current && !historyRef.current.contains(e.target as Node)) {
        setHistoryOpen(false);
      }
    };
    document.addEventListener("mousedown", onDocClick);
    return () => document.removeEventListener("mousedown", onDocClick);
  }, []);

  const commitRename = () => {
    if (editingId) {
      renameTab(editingId, draft);
      setEditingId(null);
    }
  };

  return (
    <div
      className="h-9 px-2 border-b flex items-center justify-between gap-1 shrink-0 select-none"
      style={{
        backgroundColor: "var(--sidebar)",
        borderColor: "var(--border)",
      }}
    >
      {/* 左侧可滚动标签列表 + 新建 */}
      <div className="flex items-center gap-1 min-w-0 flex-1 overflow-x-auto slim-scroll">
        {tabs.map((tab) => {
          const active = tab.id === activeTabId;
          const conn = connections.find((c) => c.id === tab.connectionId);
          const badge = conn ? KIND_TAG[conn.kind] : "--";
          const isEditing = editingId === tab.id;

          return (
            <div
              key={tab.id}
              onClick={() => {
                if (!isEditing) void switchTab(tab.id);
              }}
              onDoubleClick={() => {
                setDraft(tab.title);
                setEditingId(tab.id);
              }}
              title={
                conn
                  ? `${tab.title}（${conn.name}${tab.database ? ` / ${tab.database}` : ""}）· 双击重命名`
                  : `${tab.title} · 双击重命名`
              }
              className="matte-btn group relative h-7 px-2 rounded-md border flex items-center gap-1.5 shrink-0 max-w-[196px] cursor-pointer text-[11.5px]"
              style={{
                backgroundColor: active ? "var(--card)" : "transparent",
                borderColor: active ? "var(--border)" : "transparent",
                color: active ? "var(--fg)" : "var(--fg-muted)",
              }}
            >
              {active && (
                <span
                  className="absolute inset-x-1.5 bottom-0 h-[1.5px] rounded-full"
                  style={{ backgroundColor: "var(--accent)" }}
                />
              )}

              <span
                className="text-[10px] font-mono px-1 rounded shrink-0"
                style={{
                  backgroundColor: active ? "var(--accent)" : "var(--card-hover)",
                  color: active ? "var(--accent-fg)" : "var(--fg-subtle)",
                }}
              >
                {badge}
              </span>

              {isEditing ? (
                <input
                  ref={editInputRef}
                  value={draft}
                  onChange={(e) => setDraft(e.target.value)}
                  onClick={(e) => e.stopPropagation()}
                  onBlur={commitRename}
                  onKeyDown={(e) => {
                    if (e.key === "Enter") commitRename();
                    if (e.key === "Escape") setEditingId(null);
                  }}
                  className="w-24 h-5 px-1 rounded border text-[11.5px] outline-none"
                  style={{
                    backgroundColor: "var(--bg)",
                    borderColor: "var(--accent)",
                    color: "var(--fg)",
                  }}
                />
              ) : (
                <span className={`truncate ${tabs.length > 1 ? "pr-4" : ""}`}>
                  {tab.title}
                </span>
              )}

              {tabs.length > 1 && !isEditing && (
                <button
                  type="button"
                  title="关闭标签（⌘W）"
                  onClick={(e) => {
                    e.stopPropagation();
                    void closeTab(tab.id);
                  }}
                  className={`matte-btn absolute right-1 top-1/2 -translate-y-1/2 w-4 h-4 rounded flex items-center justify-center cursor-pointer hover:opacity-100 ${
                    active ? "opacity-65" : "opacity-0 group-hover:opacity-65"
                  }`}
                  style={{ color: "var(--fg-muted)" }}
                >
                  <X size={11} />
                </button>
              )}
            </div>
          );
        })}

        <button
          type="button"
          onClick={() => addTab()}
          title="新建查询标签（⌘T）"
          className="matte-btn h-7 w-7 rounded-md border border-transparent hover:border-[var(--border)] flex items-center justify-center shrink-0 cursor-pointer"
          style={{ color: "var(--fg-muted)" }}
        >
          <Plus size={13.5} />
        </button>
      </div>

      {/* 右侧：已关闭标签找回历史 */}
      <div className="relative shrink-0" ref={historyRef}>
        <button
          type="button"
          onClick={() => setHistoryOpen((v) => !v)}
          title="最近关闭的标签（⌘⇧T 一键恢复）"
          className="matte-btn relative h-7 w-7 rounded-md border flex items-center justify-center cursor-pointer"
          style={{
            backgroundColor: historyOpen ? "var(--card)" : "transparent",
            borderColor: historyOpen ? "var(--accent)" : "transparent",
            color: closedTabs.length > 0 ? "var(--fg-muted)" : "var(--fg-subtle)",
          }}
        >
          <History size={13} />
          {closedTabs.length > 0 && (
            <span
              className="absolute top-1 right-1 w-1.5 h-1.5 rounded-full"
              style={{ backgroundColor: "var(--accent)" }}
            />
          )}
        </button>

        {historyOpen && (
          <div
            className="absolute right-0 top-8 z-50 w-72 rounded-lg border overflow-hidden"
            style={{
              backgroundColor: "var(--card)",
              borderColor: "var(--border)",
            }}
          >
            <div
              className="h-8 px-2.5 border-b flex items-center justify-between text-[11px]"
              style={{
                backgroundColor: "var(--surface)",
                borderColor: "var(--border)",
                color: "var(--fg-muted)",
              }}
            >
              <span>最近关闭的标签 ({closedTabs.length})</span>
              {closedTabs.length > 0 && (
                <button
                  type="button"
                  onClick={() => clearClosedTabs()}
                  className="matte-btn cursor-pointer hover:opacity-80"
                  style={{ color: "var(--fg-subtle)" }}
                >
                  清空
                </button>
              )}
            </div>

            <div className="max-h-64 overflow-y-auto slim-scroll p-1 space-y-0.5">
              {closedTabs.length === 0 ? (
                <div className="px-2.5 py-4 text-center text-[11.5px]" style={{ color: "var(--fg-subtle)" }}>
                  暂无记录 · 关闭标签后会自动暂存至此
                </div>
              ) : (
                closedTabs.map((item) => {
                  const conn = connections.find((c) => c.id === item.connectionId);
                  const badge = conn ? KIND_TAG[conn.kind] : "--";
                  const preview = item.query.replace(/\s+/g, " ").trim().slice(0, 48);
                  return (
                    <button
                      key={item.id}
                      type="button"
                      onClick={() => {
                        setHistoryOpen(false);
                        void reopenClosedTab(item.id);
                      }}
                      className="matte-btn w-full px-2 py-1.5 rounded-md text-left space-y-0.5 cursor-pointer"
                      style={{ color: "var(--fg)" }}
                      onMouseEnter={(e) => {
                        e.currentTarget.style.backgroundColor = "var(--card-hover)";
                      }}
                      onMouseLeave={(e) => {
                        e.currentTarget.style.backgroundColor = "transparent";
                      }}
                    >
                      <div className="flex items-center justify-between gap-2 text-[11.5px]">
                        <span className="flex items-center gap-1.5 min-w-0">
                          <span
                            className="text-[9.5px] font-mono px-1 rounded shrink-0"
                            style={{
                              backgroundColor: "var(--surface)",
                              color: "var(--fg-muted)",
                            }}
                          >
                            {badge}
                          </span>
                          <span className="truncate font-medium">{item.title}</span>
                        </span>
                        <RotateCcw size={11} className="shrink-0 opacity-60" />
                      </div>
                      <div
                        className="text-[10.5px] font-mono truncate"
                        style={{ color: "var(--fg-subtle)" }}
                      >
                        {preview || "（空）"}
                      </div>
                    </button>
                  );
                })
              )}
            </div>
          </div>
        )}
      </div>
    </div>
  );
};
