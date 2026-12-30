import React, { useEffect, useState } from "react";
import { AlertTriangle, Ban, CheckCircle2, Info } from "lucide-react";
import { useAppStore } from "../store";

export const ResultPane: React.FC = () => {
  const {
    query,
    queryResult,
    queryError,
    pendingConfirmQuery,
    viewMode,
    setViewMode,
    executeQuery,
    dismissPendingGuard,
  } = useAppStore();

  const [overrideInput, setOverrideInput] = useState("");
  const sec = queryResult?.security;
  const overrideToken = sec?.overrideToken ?? null;

  useEffect(() => {
    setOverrideInput("");
  }, [queryResult?.security.rule, queryResult?.message]);

  const overrideMatched =
    !!overrideToken &&
    overrideInput.trim().toLowerCase() === overrideToken.toLowerCase();

  return (
    <div className="flex-1 min-h-0 flex flex-col overflow-hidden" style={{ backgroundColor: "var(--bg)" }}>
      {/* 安全拦截 / 人工确认横幅 */}
      {queryError && (
        <div
          className="mx-3 mt-2.5 rounded-lg border px-3 py-2 text-[12px] flex items-start gap-2"
          style={{
            backgroundColor: "var(--surface)",
            borderColor: "var(--err)",
            color: "var(--fg)",
          }}
        >
          <Ban size={14} style={{ color: "var(--err)" }} className="shrink-0 mt-0.5" />
          <span className="font-mono break-all">{queryError}</span>
        </div>
      )}

      {sec && !sec.allowed && (
        <div
          className="mx-3 mt-2.5 rounded-lg border px-3 py-2.5 text-[12px] space-y-1.5"
          style={{
            backgroundColor: "var(--surface)",
            borderColor: "var(--err)",
          }}
        >
          <div className="flex items-center justify-between gap-2">
            <span className="font-semibold flex items-center gap-1.5" style={{ color: "var(--err)" }}>
              <Ban size={13.5} />
              <span>{sec.level} 硬拦截（代码层强制阻止）</span>
            </span>
            <button
              type="button"
              onClick={dismissPendingGuard}
              className="matte-btn text-[11px] px-2 py-0.5 rounded border cursor-pointer"
              style={{
                borderColor: "var(--border)",
                color: "var(--fg-muted)",
              }}
            >
              关闭
            </button>
          </div>
          <p className="m-0" style={{ color: "var(--fg)" }}>{sec.reason}</p>
          <p className="m-0 font-mono text-[11px]" style={{ color: "var(--fg-subtle)" }}>
            规则：{sec.rule}
            {sec.sanitizedQuery && sec.sanitizedQuery !== "" ? ` · 建议：${sec.sanitizedQuery}` : ""}
          </p>
          {overrideToken && (
            <div
              className="pt-2 mt-1 border-t flex flex-wrap items-center gap-2"
              style={{ borderColor: "var(--border)" }}
            >
              <span className="text-[11px]" style={{ color: "var(--fg-muted)" }}>
                手动高危放行：请输入 <code className="font-mono font-semibold" style={{ color: "var(--err)" }}>{overrideToken}</code> 确认
              </span>
              <input
                value={overrideInput}
                onChange={(e) => setOverrideInput(e.target.value)}
                placeholder={overrideToken}
                className="h-7 w-40 px-2 rounded border font-mono text-[11.5px] outline-none"
                style={{
                  backgroundColor: "var(--bg)",
                  borderColor: overrideMatched ? "var(--err)" : "var(--border)",
                  color: "var(--fg)",
                }}
              />
              <button
                type="button"
                disabled={!overrideMatched}
                onClick={() => void executeQuery(true, query, "manual", overrideInput)}
                className="matte-btn h-7 px-3 rounded text-[11.5px] font-medium cursor-pointer disabled:opacity-35"
                style={{
                  backgroundColor: "var(--err)",
                  color: "#ffffff",
                }}
              >
                确认执行并记审计
              </button>
            </div>
          )}
        </div>
      )}

      {queryResult?.needsConfirmation && pendingConfirmQuery && sec && (
        <div
          className="mx-3 mt-2.5 rounded-lg border px-3 py-2.5 text-[12px] space-y-2"
          style={{
            backgroundColor: "var(--surface)",
            borderColor: "var(--warn)",
          }}
        >
          <div className="flex items-center justify-between gap-2">
            <span className="font-semibold flex items-center gap-1.5" style={{ color: "var(--warn)" }}>
              <AlertTriangle size={13.5} />
              <span>L3 写操作预检 · 需人工确认</span>
            </span>
            <span className="font-mono text-[11px]" style={{ color: "var(--fg-muted)" }}>
              {sec.estimatedRows != null ? `预计影响 ${sec.estimatedRows} 行` : "已通过只读锁检查"}
            </span>
          </div>
          <p className="m-0" style={{ color: "var(--fg)" }}>{sec.reason}</p>
          <pre
            className="m-0 p-2 rounded border font-mono text-[11.5px] overflow-x-auto slim-scroll"
            style={{
              backgroundColor: "var(--bg)",
              borderColor: "var(--border)",
              color: "var(--fg)",
            }}
          >
            {pendingConfirmQuery}
          </pre>
          <div className="flex items-center justify-end gap-2">
            <button
              type="button"
              onClick={dismissPendingGuard}
              className="matte-btn h-7 px-2.5 rounded border text-[11.5px] cursor-pointer"
              style={{
                backgroundColor: "var(--card)",
                borderColor: "var(--border)",
                color: "var(--fg-muted)",
              }}
            >
              取消
            </button>
            <button
              type="button"
              onClick={() => void executeQuery(true, pendingConfirmQuery)}
              className="matte-btn h-7 px-3 rounded text-[11.5px] font-medium cursor-pointer"
              style={{
                backgroundColor: "var(--accent)",
                color: "var(--accent-fg)",
              }}
            >
              确认执行并记审计日志
            </button>
          </div>
        </div>
      )}

      {/* 结果栏标题与双视图切换 */}
      <div className="px-3 pt-2.5 pb-1.5 flex items-center justify-between gap-2 shrink-0">
        <div className="flex items-center gap-2 min-w-0">
          <span className="text-[12px] font-medium" style={{ color: "var(--fg)" }}>
            执行结果
          </span>
          {queryResult && (
            <span className="text-[11px] font-mono truncate flex items-center gap-1" style={{ color: "var(--fg-muted)" }}>
              {queryResult.security.level === "L2" ? (
                <Info size={11.5} style={{ color: "var(--accent)" }} />
              ) : queryResult.security.allowed && !queryResult.needsConfirmation ? (
                <CheckCircle2 size={11.5} style={{ color: "var(--ok)" }} />
              ) : null}
              <span>
                {queryResult.message}
                {queryResult.elapsedMs > 0 ? ` · ${queryResult.elapsedMs}ms` : ""}
              </span>
            </span>
          )}
        </div>
        <div className="flex items-center gap-1 shrink-0">
          {(["table", "json"] as const).map((m) => {
            const active = viewMode === m;
            return (
              <button
                key={m}
                type="button"
                onClick={() => setViewMode(m)}
                className="matte-btn h-6 px-2 rounded border text-[11px] cursor-pointer"
                style={{
                  backgroundColor: active ? "var(--card-hover)" : "transparent",
                  borderColor: active ? "var(--accent)" : "var(--border)",
                  color: active ? "var(--fg)" : "var(--fg-muted)",
                }}
              >
                {m === "table" ? "表格" : "JSON"}
              </button>
            );
          })}
        </div>
      </div>

      {/* 结果数据区 */}
      <div
        className="flex-1 min-h-0 mx-3 mb-3 rounded-lg border overflow-auto slim-scroll"
        style={{
          backgroundColor: "var(--surface)",
          borderColor: "var(--border)",
        }}
      >
        {!queryResult || queryResult.rows.length === 0 ? (
          <div className="p-4 text-[12px]" style={{ color: "var(--fg-subtle)" }}>
            {queryResult?.needsConfirmation
              ? "等待你确认上方 L3 写操作..."
              : queryResult && !queryResult.security.allowed
              ? "该语句已被安全网关拦截。"
              : "输入查询语句按 ⌘↵ 执行，或在右侧 AI 副驾驶用自然语言描述你的需求。"}
          </div>
        ) : viewMode === "json" ? (
          <pre
            className="m-0 p-3 font-mono text-[12px] leading-5 whitespace-pre"
            style={{ color: "var(--fg)" }}
          >
            {JSON.stringify(queryResult.rows, null, 2)}
          </pre>
        ) : (
          <table className="w-full border-collapse text-[12px]">
            <thead>
              <tr style={{ backgroundColor: "var(--card)" }}>
                {queryResult.columns.map((col) => (
                  <th
                    key={col}
                    className="sticky top-0 text-left px-3 py-1.5 font-mono font-medium border-b whitespace-nowrap"
                    style={{
                      backgroundColor: "var(--card)",
                      borderColor: "var(--border)",
                      color: "var(--fg-muted)",
                    }}
                  >
                    {col}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {queryResult.rows.map((row, idx) => (
                <tr key={idx} className="hover:opacity-95">
                  {queryResult.columns.map((col) => {
                    const raw = row[col];
                    const text =
                      raw === null || raw === undefined
                        ? "NULL"
                        : typeof raw === "object"
                        ? JSON.stringify(raw)
                        : String(raw);
                    return (
                      <td
                        key={col}
                        className="px-3 py-1.5 font-mono border-b whitespace-nowrap max-w-[360px] truncate"
                        style={{
                          borderColor: "var(--border)",
                          color: raw === null ? "var(--fg-subtle)" : "var(--fg)",
                        }}
                        title={text}
                      >
                        {text}
                      </td>
                    );
                  })}
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </div>
    </div>
  );
};
