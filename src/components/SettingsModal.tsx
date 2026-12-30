import React, { useEffect, useState } from "react";
import { Check, KeyRound, X } from "lucide-react";
import { useAppStore } from "../store";
import { THEMES } from "../themes";
import { LLM_PROVIDER_META, type LlmProviderId } from "../types";

const PROVIDER_ORDER: LlmProviderId[] = ["deepseek", "kimi", "glm", "qwen"];

export const SettingsModal: React.FC = () => {
  const {
    settings,
    settingsOpen,
    audits,
    setSettingsOpen,
    setTheme,
    setSecretBackend,
    migrateKeychainToVault,
    saveLlmProvider,
    testLlmProvider,
    loadAudits,
  } = useAppStore();

  const [tab, setTab] = useState<"llm" | "theme" | "audit">("llm");
  const [selected, setSelected] = useState<LlmProviderId>("deepseek");
  const [baseUrl, setBaseUrl] = useState("");
  const [model, setModel] = useState("");
  const [apiKey, setApiKey] = useState("");
  const [busy, setBusy] = useState(false);
  const [status, setStatus] = useState<string | null>(null);

  useEffect(() => {
    if (!settingsOpen) return;
    setSelected(settings.activeProvider);
    setStatus(null);
    void loadAudits();
  }, [settingsOpen, settings.activeProvider, loadAudits]);

  useEffect(() => {
    const cfg = settings.providers.find((p) => p.provider === selected);
    const meta = LLM_PROVIDER_META[selected];
    setBaseUrl(cfg?.baseUrl ?? meta.defaultUrl);
    setModel(cfg?.model ?? meta.defaultModel);
    setApiKey("");
    setStatus(null);
  }, [selected, settings.providers]);

  if (!settingsOpen) return null;

  const activeCfg = settings.providers.find((p) => p.provider === selected);
  const meta = LLM_PROVIDER_META[selected];

  const handleSave = async (setActive: boolean) => {
    setBusy(true);
    setStatus(null);
    try {
      await saveLlmProvider({
        provider: selected,
        baseUrl,
        model,
        apiKey: apiKey.trim() ? apiKey.trim() : null,
        setActive,
      });
      setApiKey("");
      setStatus("已保存至 macOS 钥匙串" + (setActive ? "并设为当前模型" : ""));
      setSettingsOpen(false);
    } catch (e) {
      setStatus(String(e));
    } finally {
      setBusy(false);
    }
  };

  const handleTest = async () => {
    setBusy(true);
    setStatus(null);
    try {
      const msg = await testLlmProvider({
        provider: selected,
        baseUrl,
        model,
        apiKey: apiKey.trim() ? apiKey.trim() : null,
      });
      setStatus(msg);
    } catch (e) {
      setStatus(String(e));
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 bg-black/45 flex items-center justify-center p-4">
      <div
        className="w-full max-w-[580px] rounded-xl border overflow-hidden"
        style={{
          backgroundColor: "var(--card)",
          borderColor: "var(--border)",
        }}
      >
        {/* 头部 */}
        <div
          className="h-11 px-4 border-b flex items-center justify-between"
          style={{
            backgroundColor: "var(--surface)",
            borderColor: "var(--border)",
          }}
        >
          <span className="text-[12.5px] font-semibold">设置 · 模型 / 主题 / 审计</span>
          <button
            type="button"
            onClick={() => setSettingsOpen(false)}
            className="matte-btn h-6 w-6 rounded flex items-center justify-center cursor-pointer"
            style={{ color: "var(--fg-muted)" }}
          >
            <X size={14} />
          </button>
        </div>

        {/* 标签栏 */}
        <div className="px-4 pt-3 flex items-center gap-1.5 border-b pb-3" style={{ borderColor: "var(--border)" }}>
          {(
            [
              ["llm", "大模型 API Key（4 家）"],
              ["theme", "外观与 4 套主题"],
              ["audit", `安全审计 (${audits.length})`],
            ] as const
          ).map(([id, label]) => {
            const active = tab === id;
            return (
              <button
                key={id}
                type="button"
                onClick={() => setTab(id)}
                className="matte-btn h-7 px-3 rounded-md border text-[11.5px] cursor-pointer"
                style={{
                  backgroundColor: active ? "var(--card-hover)" : "transparent",
                  borderColor: active ? "var(--accent)" : "var(--border)",
                  color: active ? "var(--fg)" : "var(--fg-muted)",
                }}
              >
                {label}
              </button>
            );
          })}
        </div>

        <div className="p-4 text-[12px] max-h-[460px] overflow-y-auto slim-scroll">
          {tab === "llm" && (
            <div className="space-y-3">
              {/* 4 家预设供应商选择网格 */}
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
                {PROVIDER_ORDER.map((pid) => {
                  const pCfg = settings.providers.find((x) => x.provider === pid);
                  const active = selected === pid;
                  const isCurrent = settings.activeProvider === pid;
                  return (
                    <button
                      key={pid}
                      type="button"
                      onClick={() => setSelected(pid)}
                      className="matte-btn p-2 rounded-lg border text-left space-y-1 cursor-pointer"
                      style={{
                        backgroundColor: active ? "var(--card-hover)" : "var(--surface)",
                        borderColor: active ? "var(--accent)" : "var(--border)",
                      }}
                    >
                      <div className="flex items-center justify-between gap-1">
                        <span className="font-medium text-[11.5px] truncate" style={{ color: "var(--fg)" }}>
                          {LLM_PROVIDER_META[pid].name.split("（")[0]}
                        </span>
                        {isCurrent && <Check size={12} style={{ color: "var(--accent)" }} />}
                      </div>
                      <span
                        className="text-[10px] font-mono block"
                        style={{ color: pCfg?.hasApiKey ? "var(--ok)" : "var(--fg-subtle)" }}
                      >
                        {pCfg?.hasApiKey ? "已存 Key" : "未配置"}
                      </span>
                    </button>
                  );
                })}
              </div>

              <div className="space-y-1">
                <label className="text-[11.5px]" style={{ color: "var(--fg-muted)" }}>
                  Base URL（OpenAI 兼容协议）
                </label>
                <input
                  value={baseUrl}
                  onChange={(e) => setBaseUrl(e.target.value)}
                  className="w-full h-8 px-2.5 rounded-lg border text-[12px] font-mono outline-none"
                  style={{
                    backgroundColor: "var(--surface)",
                    borderColor: "var(--border)",
                    color: "var(--fg)",
                  }}
                />
              </div>

              <div className="space-y-1">
                <label className="text-[11.5px]" style={{ color: "var(--fg-muted)" }}>
                  模型名称（点击快捷填入）
                </label>
                <input
                  value={model}
                  onChange={(e) => setModel(e.target.value)}
                  className="w-full h-8 px-2.5 rounded-lg border text-[12px] font-mono outline-none"
                  style={{
                    backgroundColor: "var(--surface)",
                    borderColor: "var(--border)",
                    color: "var(--fg)",
                  }}
                />
                <div className="flex flex-wrap gap-1 pt-0.5">
                  {meta.models.map((m) => (
                    <button
                      key={m}
                      type="button"
                      onClick={() => setModel(m)}
                      className="matte-btn text-[10.5px] font-mono px-2 py-0.5 rounded-full border cursor-pointer"
                      style={{
                        backgroundColor: model === m ? "var(--card-hover)" : "transparent",
                        borderColor: model === m ? "var(--accent)" : "var(--border)",
                        color: model === m ? "var(--fg)" : "var(--fg-muted)",
                      }}
                    >
                      {m}
                    </button>
                  ))}
                </div>
              </div>

              <div className="space-y-1">
                <label className="text-[11.5px] flex items-center gap-1.5" style={{ color: "var(--fg-muted)" }}>
                  <KeyRound size={12} />
                  <span>
                    API Key（{activeCfg?.hasApiKey ? "已在钥匙串中，留空保持不变" : "将加密存入 macOS 钥匙串"}）
                  </span>
                </label>
                <input
                  type="password"
                  value={apiKey}
                  onChange={(e) => setApiKey(e.target.value)}
                  placeholder="sk-••••••••••••••••"
                  className="w-full h-8 px-2.5 rounded-lg border text-[12px] font-mono outline-none"
                  style={{
                    backgroundColor: "var(--surface)",
                    borderColor: "var(--border)",
                    color: "var(--fg)",
                  }}
                />
              </div>

              <div
                className="rounded-lg border px-3 py-2 text-[11px] leading-relaxed"
                style={{
                  backgroundColor: "var(--surface)",
                  borderColor: "var(--border)",
                  color: "var(--fg-muted)",
                }}
              >
                脱敏承诺：NexoGrip 仅向大模型发送蒸馏后的表/字段/索引名摘要；数据库连接密码、主机地址与 API Key 永不进入 Prompt、日志或配置文件。
              </div>

              {/* 凭据存储方式（默认本地加密保险箱，免未签名 macOS 钥匙串反复弹窗） */}
              <div
                className="rounded-lg border p-2.5 space-y-2"
                style={{
                  backgroundColor: "var(--surface)",
                  borderColor: "var(--border)",
                }}
              >
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="text-[11.5px] font-medium" style={{ color: "var(--fg)" }}>
                    凭据存储方式
                  </span>
                  <div className="flex items-center gap-1">
                    {(
                      [
                        ["vault", "本地加密保险箱（免弹窗）"],
                        ["keychain", "macOS 钥匙串"],
                      ] as const
                    ).map(([mode, label]) => {
                      const active = settings.secretBackend === mode;
                      return (
                        <button
                          key={mode}
                          type="button"
                          onClick={() => void setSecretBackend(mode)}
                          className="matte-btn h-6 px-2 rounded border text-[11px] cursor-pointer"
                          style={{
                            backgroundColor: active ? "var(--card-hover)" : "transparent",
                            borderColor: active ? "var(--accent)" : "var(--border)",
                            color: active ? "var(--fg)" : "var(--fg-muted)",
                          }}
                        >
                          {label}
                        </button>
                      );
                    })}
                  </div>
                </div>
                <div className="flex flex-wrap items-center justify-between gap-2 text-[11px]" style={{ color: "var(--fg-subtle)" }}>
                  <span>使用 AES-256-GCM 加密（0600 权限），升级新版不弹登录密码框。</span>
                  <button
                    type="button"
                    disabled={busy}
                    onClick={async () => {
                      setBusy(true);
                      setStatus(null);
                      try {
                        const cnt = await migrateKeychainToVault();
                        setStatus(`已迁移 ${cnt} 条旧钥匙串凭据至本地加密保险箱`);
                      } catch (e) {
                        setStatus(`迁移失败：${String(e)}`);
                      } finally {
                        setBusy(false);
                      }
                    }}
                    className="matte-btn h-6 px-2 rounded border cursor-pointer shrink-0 disabled:opacity-45"
                    style={{
                      backgroundColor: "var(--card)",
                      borderColor: "var(--border)",
                      color: "var(--fg-muted)",
                    }}
                  >
                    从钥匙串一键迁移
                  </button>
                </div>
              </div>

              {status && (
                <div
                  className="rounded-lg border px-2.5 py-1.5 font-mono text-[11.5px] break-all"
                  style={{
                    backgroundColor: "var(--surface)",
                    borderColor: "var(--border)",
                    color: "var(--fg)",
                  }}
                >
                  {status}
                </div>
              )}

              <div className="flex items-center justify-between pt-1">
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => void handleTest()}
                  className="matte-btn h-8 px-3 rounded-lg border cursor-pointer disabled:opacity-45"
                  style={{
                    backgroundColor: "var(--surface)",
                    borderColor: "var(--border)",
                    color: "var(--fg)",
                  }}
                >
                  测试连通
                </button>
                <div className="flex gap-2">
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() => void handleSave(false)}
                    className="matte-btn h-8 px-3 rounded-lg border cursor-pointer disabled:opacity-45"
                    style={{
                      backgroundColor: "var(--surface)",
                      borderColor: "var(--border)",
                      color: "var(--fg)",
                    }}
                  >
                    仅保存
                  </button>
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() => void handleSave(true)}
                    className="matte-btn h-8 px-4 rounded-lg font-medium cursor-pointer disabled:opacity-45"
                    style={{
                      backgroundColor: "var(--accent)",
                      color: "var(--accent-fg)",
                    }}
                  >
                    保存并启用
                  </button>
                </div>
              </div>
            </div>
          )}

          {tab === "theme" && (
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              {THEMES.map((t) => {
                const active = settings.theme === t.id;
                return (
                  <button
                    key={t.id}
                    type="button"
                    onClick={() => void setTheme(t.id)}
                    className="matte-btn p-3 rounded-xl border text-left space-y-2 cursor-pointer"
                    style={{
                      backgroundColor: t.swatchTile,
                      borderColor: active ? t.swatchAccent : "var(--border)",
                      color: t.isDark ? "#e6eaee" : "#1f2328",
                    }}
                  >
                    <div className="flex items-center justify-between">
                      <span className="font-semibold text-[12.5px]">{t.name}</span>
                      <span
                        className="text-[10.5px] px-2 py-0.5 rounded-full font-mono"
                        style={{
                          backgroundColor: active ? t.swatchAccent : "transparent",
                          color: active ? (t.isDark ? "#0f1717" : "#ffffff") : "inherit",
                          border: `1px solid ${active ? t.swatchAccent : "rgba(128,128,128,0.35)"}`,
                        }}
                      >
                        {active ? "当前使用" : t.isDark ? "深色" : "浅色"}
                      </span>
                    </div>
                    <p className="m-0 text-[11px] opacity-75">{t.note}</p>
                    <div className="flex items-center gap-1.5 pt-1">
                      <span className="h-2 w-10 rounded-full" style={{ backgroundColor: t.swatchAccent }} />
                      <span className="h-2 w-6 rounded-full opacity-50" style={{ backgroundColor: "currentColor" }} />
                      <span className="h-2 w-4 rounded-full opacity-25" style={{ backgroundColor: "currentColor" }} />
                    </div>
                  </button>
                );
              })}
            </div>
          )}

          {tab === "audit" && (
            <div className="space-y-2">
              {audits.length === 0 ? (
                <div className="py-6 text-center text-[12px]" style={{ color: "var(--fg-subtle)" }}>
                  暂无审计记录，所有执行与拦截事件会自动写入本地 SQLite。
                </div>
              ) : (
                audits.map((a) => (
                  <div
                    key={a.id}
                    className="rounded-lg border p-2.5 space-y-1 text-[11.5px]"
                    style={{
                      backgroundColor: "var(--surface)",
                      borderColor: "var(--border)",
                    }}
                  >
                    <div className="flex items-center justify-between gap-2 font-mono">
                      <span className="font-medium" style={{ color: "var(--fg)" }}>
                        {a.connectionName} · {a.kind}
                      </span>
                      <span
                        style={{
                          color:
                            a.status === "BLOCKED" || a.status === "ERROR"
                              ? "var(--err)"
                              : a.riskLevel === "L3"
                              ? "var(--warn)"
                              : "var(--ok)",
                        }}
                      >
                        {a.riskLevel} · {a.status}
                      </span>
                    </div>
                    <div className="font-mono text-[11px] truncate" style={{ color: "var(--fg-muted)" }}>
                      {a.queryPreview}
                    </div>
                    <div className="text-[10.5px] font-mono flex items-center justify-between" style={{ color: "var(--fg-subtle)" }}>
                      <span>{a.createdAt.replace("T", " ").slice(0, 19)}</span>
                      <span>
                        {a.affectedRows != null ? `影响 ${a.affectedRows} 行 · ` : ""}
                        {a.elapsedMs != null ? `${a.elapsedMs}ms` : ""}
                      </span>
                    </div>
                  </div>
                ))
              )}
            </div>
          )}
        </div>
      </div>
    </div>
  );
};
