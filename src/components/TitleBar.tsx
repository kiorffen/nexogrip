import React, { useEffect, useRef, useState } from "react";
import { getCurrentWindow } from "@tauri-apps/api/window";
import {
  KeyRound,
  Lock,
  Palette,
  PanelRight,
  ShieldCheck,
} from "lucide-react";
import { Logo } from "./Logo";
import { THEMES } from "../themes";
import { useAppStore } from "../store";
import { DB_KIND_META, LLM_PROVIDER_META } from "../types";

export const TitleBar: React.FC = () => {
  const {
    settings,
    connections,
    activeConnectionId,
    activeDatabaseByConn,
    aiOpen,
    setTheme,
    toggleReadOnlyMode,
    setSettingsOpen,
    toggleAiOpen,
  } = useAppStore();

  const [themeMenuOpen, setThemeMenuOpen] = useState(false);
  const menuRef = useRef<HTMLDivElement>(null);

  const activeConn = connections.find((c) => c.id === activeConnectionId);
  const currentDb = activeConn ? activeDatabaseByConn[activeConn.id] ?? activeConn.database : "";
  const activeLlm = settings.providers.find((p) => p.provider === settings.activeProvider);
  const llmMeta = LLM_PROVIDER_META[settings.activeProvider];

  useEffect(() => {
    const onDocClick = (e: MouseEvent) => {
      if (menuRef.current && !menuRef.current.contains(e.target as Node)) {
        setThemeMenuOpen(false);
      }
    };
    document.addEventListener("mousedown", onDocClick);
    return () => document.removeEventListener("mousedown", onDocClick);
  }, []);

  const handleDragMouseDown = (e: React.MouseEvent<HTMLElement>) => {
    const target = e.target as HTMLElement;
    if (target.closest(".no-drag")) return;
    if (e.buttons === 1) {
      void getCurrentWindow().startDragging().catch(() => {});
    }
  };

  return (
    <header
      onMouseDown={handleDragMouseDown}
      className="drag-region h-11 pl-[78px] pr-3 border-b flex items-center justify-between gap-2 select-none shrink-0"
      style={{
        backgroundColor: "var(--surface)",
        borderColor: "var(--border)",
      }}
    >
      {/* 左侧品牌标 + 当前连接胶囊 */}
      <div className="flex items-center gap-2.5 min-w-0">
        <div className="flex items-center gap-1.5 shrink-0">
          <Logo size={18} withTile={false} />
          <span className="text-[12.5px] font-semibold tracking-wide" style={{ color: "var(--fg)" }}>
            NexoGrip
          </span>
        </div>
        <span className="h-3.5 w-px shrink-0" style={{ backgroundColor: "var(--border)" }} />
        <div
          className="h-6 px-2 rounded-md border flex items-center gap-1.5 min-w-0 text-[11.5px]"
          style={{
            backgroundColor: "var(--card)",
            borderColor: "var(--border)",
            color: "var(--fg-muted)",
          }}
        >
          <span
            className="w-1.5 h-1.5 rounded-full shrink-0"
            style={{ backgroundColor: activeConn ? "var(--ok)" : "var(--fg-subtle)" }}
          />
          <span className="font-mono truncate">
            {activeConn
              ? `${activeConn.name}${currentDb ? ` / ${currentDb}` : ""} · ${DB_KIND_META[activeConn.kind].label}`
              : "未选择连接"}
          </span>
        </div>
      </div>

      {/* 右侧图标化哑光工具栏 */}
      <div className="no-drag flex items-center gap-1.5 shrink-0">
        {/* 只读 / 读写安全模式切换 */}
        <button
          type="button"
          onClick={() => void toggleReadOnlyMode()}
          title="切换全局只读锁定 / 读写安全模式"
          className="matte-btn h-7 px-2.5 rounded-md border flex items-center gap-1.5 text-[11.5px] font-medium cursor-pointer"
          style={{
            backgroundColor: "var(--card)",
            borderColor: settings.readOnlyMode ? "var(--border)" : "var(--warn)",
            color: settings.readOnlyMode ? "var(--fg-muted)" : "var(--fg)",
          }}
        >
          {settings.readOnlyMode ? (
            <Lock size={12.5} style={{ color: "var(--fg-muted)" }} />
          ) : (
            <ShieldCheck size={12.5} style={{ color: "var(--warn)" }} />
          )}
          <span className="hidden sm:inline">
            {settings.readOnlyMode ? "只读锁定" : "读写安全"}
          </span>
        </button>

        {/* 4 套哑光主题自定义下拉 */}
        <div className="relative" ref={menuRef}>
          <button
            type="button"
            onClick={() => setThemeMenuOpen((v) => !v)}
            title="切换主题（4 套哑光配色）"
            className="matte-btn h-7 w-7 rounded-md border flex items-center justify-center cursor-pointer"
            style={{
              backgroundColor: themeMenuOpen ? "var(--card-hover)" : "var(--card)",
              borderColor: themeMenuOpen ? "var(--accent)" : "var(--border)",
              color: "var(--fg-muted)",
            }}
          >
            <Palette size={13.5} />
          </button>
          {themeMenuOpen && (
            <div
              className="absolute right-0 top-8 z-50 w-48 rounded-lg border p-1.5 space-y-0.5"
              style={{
                backgroundColor: "var(--card)",
                borderColor: "var(--border)",
              }}
            >
              {THEMES.map((t) => {
                const active = t.id === settings.theme;
                return (
                  <button
                    key={t.id}
                    type="button"
                    onClick={() => {
                      void setTheme(t.id);
                      setThemeMenuOpen(false);
                    }}
                    className="matte-btn w-full h-8 px-2 rounded-md flex items-center justify-between text-[12px] cursor-pointer"
                    style={{
                      backgroundColor: active ? "var(--card-hover)" : "transparent",
                      color: active ? "var(--fg)" : "var(--fg-muted)",
                    }}
                  >
                    <span className="flex items-center gap-2">
                      <span className="flex items-center -space-x-1">
                        <span
                          className="w-3 h-3 rounded-full border border-black/20"
                          style={{ backgroundColor: t.swatchTile }}
                        />
                        <span
                          className="w-3 h-3 rounded-full border border-black/20"
                          style={{ backgroundColor: t.swatchAccent }}
                        />
                      </span>
                      <span className={active ? "font-medium" : ""}>{t.name}</span>
                    </span>
                    <span className="text-[10.5px] font-mono" style={{ color: "var(--fg-subtle)" }}>
                      {t.isDark ? "深" : "浅"}
                    </span>
                  </button>
                );
              })}
            </div>
          )}
        </div>

        {/* 大模型 API Key 配置按钮 */}
        <button
          type="button"
          onClick={() => setSettingsOpen(true)}
          title="配置 DeepSeek / Kimi / GLM / 通义千问 API Key"
          className="matte-btn h-7 px-2 rounded-md border flex items-center gap-1.5 text-[11.5px] cursor-pointer"
          style={{
            backgroundColor: "var(--card)",
            borderColor: activeLlm?.hasApiKey ? "var(--border)" : "var(--accent)",
            color: "var(--fg)",
          }}
        >
          <KeyRound
            size={12.5}
            style={{ color: activeLlm?.hasApiKey ? "var(--ok)" : "var(--accent)" }}
          />
          <span className="font-mono hidden md:inline">
            {llmMeta.name.split("（")[0]}
          </span>
        </button>

        {/* 右侧 AI 副驾驶折叠图标 */}
        <button
          type="button"
          onClick={toggleAiOpen}
          title="显示 / 隐藏 AI 副驾驶面板"
          className="matte-btn h-7 w-7 rounded-md border flex items-center justify-center cursor-pointer"
          style={{
            backgroundColor: aiOpen ? "var(--card-hover)" : "var(--card)",
            borderColor: aiOpen ? "var(--accent)" : "var(--border)",
            color: aiOpen ? "var(--fg)" : "var(--fg-muted)",
          }}
        >
          <PanelRight size={13.5} />
        </button>
      </div>
    </header>
  );
};
