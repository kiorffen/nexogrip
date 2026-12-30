import React, { useEffect, useState } from "react";
import { TitleBar } from "./components/TitleBar";
import { Sidebar } from "./components/Sidebar";
import { QueryTabsBar } from "./components/QueryTabsBar";
import { QueryEditor } from "./components/QueryEditor";
import { ResultPane } from "./components/ResultPane";
import { AiCopilot } from "./components/AiCopilot";
import { ConnectionModal } from "./components/ConnectionModal";
import { SettingsModal } from "./components/SettingsModal";
import { useAppStore } from "./store";
import { maskedConnectionUri } from "./types";

function readNumber(key: string, fallback: number, min: number, max: number): number {
  try {
    const raw = window.localStorage.getItem(key);
    const n = raw ? Number(raw) : NaN;
    if (Number.isFinite(n)) return Math.min(max, Math.max(min, n));
  } catch {
    // 忽略存储读取异常
  }
  return fallback;
}

function saveNumber(key: string, val: number) {
  try {
    window.localStorage.setItem(key, String(Math.round(val)));
  } catch {
    // 忽略存储写入异常
  }
}

const App: React.FC = () => {
  const {
    init,
    connections,
    activeConnectionId,
    aiOpen,
    toast,
    focusAiCopilot,
    addTab,
    closeTab,
    reopenClosedTab,
    switchTab,
    settings,
  } = useAppStore();

  const [sidebarWidth, setSidebarWidth] = useState(() => readNumber("ng_sidebar_w", 232, 180, 420));
  const [aiWidth, setAiWidth] = useState(() => readNumber("ng_ai_w", 360, 260, 680));
  const [editorHeight, setEditorHeight] = useState(() => readNumber("ng_editor_h", 168, 100, 460));

  useEffect(() => {
    void init();
  }, [init]);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (!(e.metaKey || e.ctrlKey)) return;
      const key = e.key.toLowerCase();
      if (key === "k") {
        e.preventDefault();
        focusAiCopilot();
      } else if (key === "t" && e.shiftKey) {
        e.preventDefault();
        void reopenClosedTab();
      } else if (key === "t") {
        e.preventDefault();
        addTab();
      } else if (key === "w") {
        e.preventDefault();
        const st = useAppStore.getState();
        if (st.tabs.length > 1) void closeTab(st.activeTabId);
      } else if (key >= "1" && key <= "9") {
        const idx = Number(key) - 1;
        const target = useAppStore.getState().tabs[idx];
        if (target) {
          e.preventDefault();
          void switchTab(target.id);
        }
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [focusAiCopilot, addTab, closeTab, reopenClosedTab, switchTab]);

  const startDragX = (
    e: React.PointerEvent,
    startVal: number,
    min: number,
    max: number,
    direction: 1 | -1,
    setter: (v: number) => void,
    storageKey: string
  ) => {
    e.preventDefault();
    const startX = e.clientX;
    let latest = startVal;
    const prevCursor = document.body.style.cursor;
    const prevSelect = document.body.style.userSelect;
    document.body.style.cursor = "col-resize";
    document.body.style.userSelect = "none";

    const onMove = (ev: PointerEvent) => {
      const next = Math.min(max, Math.max(min, startVal + (ev.clientX - startX) * direction));
      latest = next;
      setter(next);
    };
    const onUp = () => {
      document.body.style.cursor = prevCursor;
      document.body.style.userSelect = prevSelect;
      saveNumber(storageKey, latest);
      window.removeEventListener("pointermove", onMove);
      window.removeEventListener("pointerup", onUp);
    };
    window.addEventListener("pointermove", onMove);
    window.addEventListener("pointerup", onUp);
  };

  const startDragY = (e: React.PointerEvent) => {
    e.preventDefault();
    const startY = e.clientY;
    const startVal = editorHeight;
    let latest = startVal;
    const prevCursor = document.body.style.cursor;
    const prevSelect = document.body.style.userSelect;
    document.body.style.cursor = "row-resize";
    document.body.style.userSelect = "none";

    const onMove = (ev: PointerEvent) => {
      const next = Math.min(460, Math.max(100, startVal + (ev.clientY - startY)));
      latest = next;
      setEditorHeight(next);
    };
    const onUp = () => {
      document.body.style.cursor = prevCursor;
      document.body.style.userSelect = prevSelect;
      saveNumber("ng_editor_h", latest);
      window.removeEventListener("pointermove", onMove);
      window.removeEventListener("pointerup", onUp);
    };
    window.addEventListener("pointermove", onMove);
    window.addEventListener("pointerup", onUp);
  };

  const activeConn = connections.find((c) => c.id === activeConnectionId);

  return (
    <div
      className="h-full w-full flex flex-col overflow-hidden"
      style={{
        backgroundColor: "var(--bg)",
        color: "var(--fg)",
      }}
    >
      <TitleBar />

      {/* 方案 A 主工作区：左连接树 + 中编辑器/结果表 + 右可折叠 AI 副驾驶（均支持拖拽调尺寸） */}
      <div className="flex-1 min-h-0 flex overflow-hidden">
        <Sidebar width={sidebarWidth} />
        <div
          role="separator"
          aria-orientation="vertical"
          title="拖拽调整左侧栏宽度（双击恢复默认）"
          onPointerDown={(e) =>
            startDragX(e, sidebarWidth, 180, 420, 1, setSidebarWidth, "ng_sidebar_w")
          }
          onDoubleClick={() => {
            setSidebarWidth(232);
            saveNumber("ng_sidebar_w", 232);
          }}
          className="w-1.5 -mx-[3px] z-20 shrink-0 cursor-col-resize relative group"
        >
          <span
            className="absolute inset-y-0 left-1/2 -translate-x-1/2 w-[2px] opacity-0 group-hover:opacity-100 transition-opacity"
            style={{ backgroundColor: "var(--accent)" }}
          />
        </div>

        <main className="flex-1 min-w-0 flex flex-col overflow-hidden">
          <QueryTabsBar />
          <QueryEditor height={editorHeight} />
          <div
            role="separator"
            aria-orientation="horizontal"
            title="拖拽调整编辑器高度（双击恢复默认）"
            onPointerDown={startDragY}
            onDoubleClick={() => {
              setEditorHeight(168);
              saveNumber("ng_editor_h", 168);
            }}
            className="h-1.5 -my-[3px] z-20 shrink-0 cursor-row-resize relative group"
          >
            <span
              className="absolute inset-x-0 top-1/2 -translate-y-1/2 h-[2px] opacity-0 group-hover:opacity-100 transition-opacity"
              style={{ backgroundColor: "var(--accent)" }}
            />
          </div>
          <ResultPane />
        </main>

        {aiOpen && (
          <>
            <div
              role="separator"
              aria-orientation="vertical"
              title="拖拽调整 AI 副驾驶宽度（双击恢复默认）"
              onPointerDown={(e) =>
                startDragX(e, aiWidth, 260, 680, -1, setAiWidth, "ng_ai_w")
              }
              onDoubleClick={() => {
                setAiWidth(360);
                saveNumber("ng_ai_w", 360);
              }}
              className="w-1.5 -mx-[3px] z-20 shrink-0 cursor-col-resize relative group"
            >
              <span
                className="absolute inset-y-0 left-1/2 -translate-x-1/2 w-[2px] opacity-0 group-hover:opacity-100 transition-opacity"
                style={{ backgroundColor: "var(--accent)" }}
              />
            </div>
            <AiCopilot width={aiWidth} />
          </>
        )}
      </div>

      {/* 底部克制状态栏 */}
      <footer
        className="h-7 px-3 border-t flex items-center justify-between gap-2 text-[11px] shrink-0"
        style={{
          backgroundColor: "var(--surface)",
          borderColor: "var(--border)",
          color: "var(--fg-subtle)",
        }}
      >
        <div className="flex items-center gap-3 min-w-0 truncate">
          <span className="font-mono truncate">
            {activeConn ? maskedConnectionUri(activeConn) : "尚未连接数据库"}
          </span>
          <span className="hidden md:inline shrink-0">
            L0/L1 直行 · L3 预览确认 · L4 代码硬拦
          </span>
        </div>
        <span className="font-mono shrink-0">
          {settings.readOnlyMode ? "仅只读锁定" : "读写安全模式"} · NexoGrip v0.1.4
        </span>
      </footer>

      <ConnectionModal />
      <SettingsModal />

      {/* 轻量哑光 Toast */}
      {toast && (
        <div
          className="fixed bottom-9 left-1/2 -translate-x-1/2 z-50 px-3 py-1.5 rounded-lg border text-[12px]"
          style={{
            backgroundColor: "var(--card)",
            borderColor: "var(--accent)",
            color: "var(--fg)",
          }}
        >
          {toast}
        </div>
      )}
    </div>
  );
};

export default App;
