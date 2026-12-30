import React, { useEffect, useRef, useState } from "react";
import { ArrowUp, Check, ChevronDown, ChevronUp, Copy, Play, Sparkles } from "lucide-react";
import { useAppStore } from "../store";
import { LLM_PROVIDER_META } from "../types";

/** 仅用于展示的多行 SQL 轻格式化（不修改原始执行语句） */
function formatForDisplay(raw: string): string {
  const trimmed = raw.trim();
  if (trimmed.includes("\n") || trimmed.length < 52) return trimmed;
  if (!/^\s*(SELECT|UPDATE|DELETE|INSERT)\b/i.test(trimmed)) return trimmed;
  return trimmed
    .replace(/\s+(FROM|WHERE|LEFT JOIN|RIGHT JOIN|INNER JOIN|JOIN|GROUP BY|ORDER BY|HAVING|LIMIT|SET|VALUES)\b/gi, "\n$1")
    .trim();
}

const QueryCodeBlock: React.FC<{ code: string }> = ({ code }) => {
  const formatted = formatForDisplay(code);
  const lineCount = formatted.split("\n").length;
  const collapsible = lineCount > 4 || formatted.length > 140;
  const [expanded, setExpanded] = useState(false);
  const [copied, setCopied] = useState(false);

  const handleCopy = async () => {
    try {
      await navigator.clipboard.writeText(code);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1400);
    } catch {
      // 忽略剪贴板权限异常
    }
  };

  return (
    <div
      className="rounded-md border overflow-hidden"
      style={{
        backgroundColor: "var(--bg)",
        borderColor: "var(--border)",
      }}
    >
      <div className="relative">
        <pre
          className="m-0 px-2.5 py-2 font-mono text-[11.5px] leading-[1.55] whitespace-pre-wrap break-all overflow-hidden"
          style={{
            color: "var(--fg)",
            maxHeight: collapsible && !expanded ? "74px" : "none",
          }}
        >
          {formatted}
        </pre>
        {collapsible && !expanded && (
          <div
            className="pointer-events-none absolute inset-x-0 bottom-0 h-6"
            style={{
              background: "linear-gradient(to bottom, transparent, var(--bg))",
            }}
          />
        )}
      </div>
      <div
        className="h-6 px-2 border-t flex items-center justify-between text-[10.5px]"
        style={{
          borderColor: "var(--border)",
          backgroundColor: "var(--surface)",
          color: "var(--fg-subtle)",
        }}
      >
        {collapsible ? (
          <button
            type="button"
            onClick={() => setExpanded((v) => !v)}
            className="matte-btn flex items-center gap-0.5 cursor-pointer hover:opacity-85"
            style={{ color: "var(--fg-muted)" }}
          >
            {expanded ? <ChevronUp size={11} /> : <ChevronDown size={11} />}
            <span>{expanded ? "收起" : `展开 (${lineCount} 行)`}</span>
          </button>
        ) : (
          <span className="font-mono">{lineCount} 行</span>
        )}
        <button
          type="button"
          onClick={() => void handleCopy()}
          className="matte-btn flex items-center gap-1 cursor-pointer hover:opacity-85"
          style={{ color: copied ? "var(--ok)" : "var(--fg-muted)" }}
        >
          {copied ? <Check size={10.5} /> : <Copy size={10.5} />}
          <span>{copied ? "已复制" : "复制"}</span>
        </button>
      </div>
    </div>
  );
};

const QUICK_PROMPTS = [
  "看看当前库有哪些表或集合",
  "随机查看前 10 条数据",
  "帮我统计各对象数据量",
  "连上本地 postgres 查表",
];

interface AiCopilotProps {
  width: number;
}

export const AiCopilot: React.FC<AiCopilotProps> = ({ width }) => {
  const {
    settings,
    activeConnectionId,
    schemas,
    chat,
    aiLoading,
    aiFocusNonce,
    sendAiPrompt,
    setQuery,
    addTab,
    executeQuery,
    setSettingsOpen,
  } = useAppStore();

  const [input, setInput] = useState("");
  const endRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLTextAreaElement>(null);
  const schema = activeConnectionId ? schemas[activeConnectionId] : undefined;
  const activeLlm = settings.providers.find((p) => p.provider === settings.activeProvider);
  const llmName = LLM_PROVIDER_META[settings.activeProvider].name.split("（")[0];

  useEffect(() => {
    if (aiFocusNonce > 0) {
      inputRef.current?.focus();
    }
  }, [aiFocusNonce]);

  // 输入内容或侧栏宽度变化时自适应高度（1 行紧凑起，最高 160px）
  useEffect(() => {
    const el = inputRef.current;
    if (!el) return;
    el.style.height = "auto";
    const next = Math.min(160, Math.max(24, el.scrollHeight));
    el.style.height = `${next}px`;
  }, [input, width]);

  useEffect(() => {
    endRef.current?.scrollIntoView({ behavior: "smooth" });
  }, [chat, aiLoading]);

  const handleSend = () => {
    const val = input.trim();
    if (!val) return;
    setInput("");
    void sendAiPrompt(val);
  };

  return (
    <aside
      className="shrink-0 border-l flex flex-col min-h-0"
      style={{
        width,
        backgroundColor: "var(--sidebar)",
        borderColor: "var(--border)",
      }}
    >
      {/* 头部 */}
      <div
        className="h-9 px-3 border-b flex items-center justify-between gap-2 shrink-0"
        style={{ borderColor: "var(--border)" }}
      >
        <span className="text-[12px] font-medium flex items-center gap-1.5" style={{ color: "var(--fg)" }}>
          <Sparkles size={13} style={{ color: "var(--accent)" }} />
          <span>AI 副驾驶</span>
        </span>
        <span className="text-[10.5px] font-mono truncate" style={{ color: "var(--fg-subtle)" }}>
          {schema ? `已注入 ${schema.objects.length} 对象` : "未注入 Schema"}
        </span>
      </div>

      {/* 未配 Key 提示条 */}
      {!activeLlm?.hasApiKey && (
        <button
          type="button"
          onClick={() => setSettingsOpen(true)}
          className="matte-btn mx-2.5 mt-2.5 px-2.5 py-2 rounded-lg border text-left text-[11.5px] flex items-center justify-between gap-2 cursor-pointer"
          style={{
            backgroundColor: "var(--card)",
            borderColor: "var(--accent)",
            color: "var(--fg)",
          }}
        >
          <div className="min-w-0">
            <div className="font-medium">尚未配置 {llmName} API Key</div>
            <div className="text-[10.5px] opacity-75">旧版升级请点此 → 从钥匙串一键迁移</div>
          </div>
          <ArrowUp size={13} className="rotate-45" style={{ color: "var(--accent)" }} />
        </button>
      )}

      {/* 消息流 */}
      <div className="flex-1 min-h-0 overflow-y-auto slim-scroll p-2.5 space-y-2.5">
        {chat.map((m) => {
          if (m.role === "user") {
            return (
              <div key={m.id} className="flex justify-end">
                <div
                  className="max-w-[88%] rounded-lg px-2.5 py-1.5 text-[12px] leading-relaxed"
                  style={{
                    backgroundColor: "var(--accent)",
                    color: "var(--accent-fg)",
                  }}
                >
                  {m.text}
                </div>
              </div>
            );
          }

          const sec = m.security;
          const borderColor = m.isError
            ? "var(--err)"
            : sec && !sec.allowed
            ? "var(--err)"
            : sec?.requiresConfirmation
            ? "var(--warn)"
            : "var(--border)";
          const titleColor = m.isError
            ? "var(--err)"
            : sec && !sec.allowed
            ? "var(--err)"
            : sec?.requiresConfirmation
            ? "var(--warn)"
            : "var(--fg)";

          return (
            <div
              key={m.id}
              className="rounded-lg border p-2.5 space-y-2 text-[12px]"
              style={{
                backgroundColor: "var(--card)",
                borderColor,
              }}
            >
              <div className="flex items-center justify-between gap-2">
                <span className="font-medium" style={{ color: titleColor }}>
                  {m.title ?? "AI 回复"}
                </span>
                {sec ? (
                  <span
                    className="text-[10px] font-mono px-1.5 py-0.5 rounded border"
                    style={{
                      borderColor: borderColor,
                      color: titleColor,
                    }}
                  >
                    {sec.level}
                  </span>
                ) : m.modelLabel ? (
                  <span className="text-[10px] font-mono truncate" style={{ color: "var(--fg-subtle)" }}>
                    {m.modelLabel}
                  </span>
                ) : null}
              </div>

              <p className="m-0 leading-relaxed" style={{ color: "var(--fg-muted)" }}>
                {m.text}
              </p>

              {m.query && (
                <>
                  <QueryCodeBlock code={m.query} />
                  <div className="flex items-center justify-end gap-1.5">
                    <button
                      type="button"
                      onClick={() =>
                        addTab({
                          connectionId: m.targetConnectionId ?? activeConnectionId,
                          query: m.query!,
                        })
                      }
                      title="在新建标签页中打开"
                      className="matte-btn h-6 px-2 rounded border text-[11px] cursor-pointer"
                      style={{
                        backgroundColor: "var(--surface)",
                        borderColor: "var(--border)",
                        color: "var(--fg-muted)",
                      }}
                    >
                      新标签
                    </button>
                    <button
                      type="button"
                      onClick={() => setQuery(m.query!)}
                      className="matte-btn h-6 px-2 rounded border text-[11px] cursor-pointer"
                      style={{
                        backgroundColor: "var(--surface)",
                        borderColor: "var(--border)",
                        color: "var(--fg-muted)",
                      }}
                    >
                      填入
                    </button>
                    {sec?.allowed !== false && (
                      <button
                        type="button"
                        onClick={() => void executeQuery(false, m.query!, "ai")}
                        className="matte-btn h-6 px-2.5 rounded text-[11px] font-medium flex items-center gap-1 cursor-pointer"
                        style={{
                          backgroundColor: "var(--accent)",
                          color: "var(--accent-fg)",
                        }}
                      >
                        <Play size={10} />
                        <span>{sec?.requiresConfirmation ? "预检确认" : "执行"}</span>
                      </button>
                    )}
                  </div>
                </>
              )}
            </div>
          );
        })}

        {aiLoading && (
          <div
            className="rounded-lg border px-2.5 py-2 text-[11.5px] font-mono"
            style={{
              backgroundColor: "var(--card)",
              borderColor: "var(--border)",
              color: "var(--fg-muted)",
            }}
          >
            正在结合脱敏 Schema 推理...
          </div>
        )}
        <div ref={endRef} />
      </div>

      {/* 快捷指令 + 输入区 */}
      <div
        className="border-t p-2.5 space-y-2 shrink-0"
        style={{
          backgroundColor: "var(--surface)",
          borderColor: "var(--border)",
        }}
      >
        <div className="flex flex-wrap gap-1">
          {QUICK_PROMPTS.map((qp) => (
            <button
              key={qp}
              type="button"
              onClick={() => void sendAiPrompt(qp)}
              className="matte-btn text-[10.5px] px-2 py-0.5 rounded-full border cursor-pointer"
              style={{
                backgroundColor: "var(--card)",
                borderColor: "var(--border)",
                color: "var(--fg-muted)",
              }}
            >
              {qp}
            </button>
          ))}
        </div>
        {/* 一体化自适应拉伸输入卡片 */}
        <div
          className="rounded-xl border px-3 pt-2 pb-1.5 space-y-1.5 focus-within:border-[var(--accent)] transition-colors"
          style={{
            backgroundColor: "var(--card)",
            borderColor: "var(--border)",
          }}
        >
          <textarea
            ref={inputRef}
            rows={1}
            value={input}
            onChange={(e) => setInput(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter" && (e.metaKey || e.ctrlKey) && !e.nativeEvent.isComposing) {
                e.preventDefault();
                handleSend();
              }
            }}
            placeholder="自然语言连库、查数或 CRUD..."
            className="block w-full bg-transparent text-[12.5px] leading-[1.5] outline-none resize-none overflow-y-auto slim-scroll p-0"
            style={{
              color: "var(--fg)",
              minHeight: "24px",
              maxHeight: "160px",
            }}
          />
          <div className="flex items-center justify-between gap-2 pt-0.5">
            <button
              type="button"
              onClick={() => setSettingsOpen(true)}
              title="点击切换模型或配置 API Key"
              className="matte-btn text-[11px] font-mono flex items-center gap-1 cursor-pointer truncate hover:opacity-85"
              style={{ color: "var(--fg-muted)" }}
            >
              <Sparkles size={11} style={{ color: "var(--accent)" }} className="shrink-0" />
              <span className="truncate">{activeLlm?.model ?? llmName}</span>
            </button>
            <div className="flex items-center gap-2 shrink-0">
              <span className="text-[10.5px] font-mono" style={{ color: "var(--fg-subtle)" }}>
                ⌘↵ 发送
              </span>
              <button
                type="button"
                disabled={aiLoading || !input.trim()}
                onClick={handleSend}
                title="发送（⌘↵）"
                className="matte-btn h-6 w-6 rounded-full flex items-center justify-center cursor-pointer disabled:opacity-35 shrink-0"
                style={{
                  backgroundColor: "var(--accent)",
                  color: "var(--accent-fg)",
                }}
              >
                <ArrowUp size={13.5} strokeWidth={2.4} />
              </button>
            </div>
          </div>
        </div>
      </div>
    </aside>
  );
};
