import React, { useEffect, useState } from "react";
import { Download, X } from "lucide-react";
import { useAppStore } from "../store";
import { DB_KIND_META, type DbKind } from "../types";

const KINDS: DbKind[] = ["mysql", "postgres", "redis", "mongo", "elasticsearch"];

export const ConnectionModal: React.FC = () => {
  const {
    connectionModalOpen,
    editingConnection,
    closeConnectionModal,
    saveConnection,
    testConnectionById,
    importEnv,
    setToast,
  } = useAppStore();

  const [tab, setTab] = useState<"manual" | "import">("manual");
  const [name, setName] = useState("");
  const [kind, setKind] = useState<DbKind>("mysql");
  const [host, setHost] = useState("127.0.0.1");
  const [port, setPort] = useState("3306");
  const [username, setUsername] = useState("app");
  const [database, setDatabase] = useState("app");
  const [extra, setExtra] = useState("");
  const [password, setPassword] = useState("");
  const [envPath, setEnvPath] = useState("");
  const [busy, setBusy] = useState(false);
  const [statusMsg, setStatusMsg] = useState<string | null>(null);

  useEffect(() => {
    if (!connectionModalOpen) return;
    setStatusMsg(null);
    setTab("manual");
    if (editingConnection) {
      setName(editingConnection.name);
      setKind(editingConnection.kind);
      setHost(editingConnection.host);
      setPort(String(editingConnection.port));
      setUsername(editingConnection.username);
      setDatabase(editingConnection.database);
      setExtra(editingConnection.extra ?? "");
      setPassword("");
    } else {
      setName("mysql-local");
      setKind("mysql");
      setHost("127.0.0.1");
      setPort("3306");
      setUsername("app");
      setDatabase("app");
      setExtra("");
      setPassword("");
    }
  }, [connectionModalOpen, editingConnection]);

  if (!connectionModalOpen) return null;

  const switchKind = (k: DbKind) => {
    setKind(k);
    if (!editingConnection) {
      const meta = DB_KIND_META[k];
      setPort(String(meta.defaultPort));
      setDatabase(meta.defaultDb);
      setName(`${k}-local`);
      if (k === "redis" || k === "elasticsearch") {
        setUsername("");
      } else if (k === "mongo") {
        setUsername("root");
      } else {
        setUsername("app");
      }
    }
  };

  const handleSave = async () => {
    if (!name.trim() || !host.trim()) {
      setStatusMsg("请填写连接名称与主机地址");
      return;
    }
    setBusy(true);
    setStatusMsg(null);
    try {
      const saved = await saveConnection({
        id: editingConnection?.id ?? null,
        name,
        kind,
        host,
        port: Number(port) || DB_KIND_META[kind].defaultPort,
        username,
        database,
        extra: extra || null,
        password: editingConnection ? (password ? password : null) : password,
      });
      setStatusMsg(`已保存：${saved.name}`);
    } catch (e) {
      setStatusMsg(String(e));
    } finally {
      setBusy(false);
    }
  };

  const handleTest = async () => {
    if (!editingConnection) {
      setStatusMsg("请先保存连接后再点击测试连通");
      return;
    }
    setBusy(true);
    setStatusMsg(null);
    try {
      const msg = await testConnectionById(editingConnection.id);
      setStatusMsg(msg);
      setToast(msg);
    } catch (e) {
      setStatusMsg(String(e));
    } finally {
      setBusy(false);
    }
  };

  const handleImportEnv = async () => {
    if (!envPath.trim()) {
      setStatusMsg("请输入 .env 或 env.sh 文件的绝对路径");
      return;
    }
    setBusy(true);
    setStatusMsg(null);
    try {
      const res = await importEnv(envPath.trim());
      setStatusMsg(`导入成功：新增 ${res.imported.length} 个，更新/跳过 ${res.skipped.length} 个`);
      if (res.imported.length > 0) {
        closeConnectionModal();
      }
    } catch (e) {
      setStatusMsg(String(e));
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 bg-black/45 flex items-center justify-center p-4">
      <div
        className="w-full max-w-[460px] rounded-xl border overflow-hidden"
        style={{
          backgroundColor: "var(--card)",
          borderColor: "var(--border)",
        }}
      >
        <div
          className="h-11 px-4 border-b flex items-center justify-between"
          style={{
            backgroundColor: "var(--surface)",
            borderColor: "var(--border)",
          }}
        >
          <span className="text-[12.5px] font-semibold">
            {editingConnection ? "编辑数据库连接" : "新增 / 导入数据库连接"}
          </span>
          <button
            type="button"
            onClick={closeConnectionModal}
            className="matte-btn h-6 w-6 rounded flex items-center justify-center cursor-pointer"
            style={{ color: "var(--fg-muted)" }}
          >
            <X size={14} />
          </button>
        </div>

        {/* 自定义哑光标签切换 */}
        {!editingConnection && (
          <div className="px-4 pt-3 flex gap-1.5">
            {(["manual", "import"] as const).map((t) => {
              const active = tab === t;
              return (
                <button
                  key={t}
                  type="button"
                  onClick={() => {
                    setTab(t);
                    setStatusMsg(null);
                  }}
                  className="matte-btn h-7 px-3 rounded-md border text-[11.5px] cursor-pointer"
                  style={{
                    backgroundColor: active ? "var(--card-hover)" : "transparent",
                    borderColor: active ? "var(--accent)" : "var(--border)",
                    color: active ? "var(--fg)" : "var(--fg-muted)",
                  }}
                >
                  {t === "manual" ? "手动配置" : "导入 .env / env.sh"}
                </button>
              );
            })}
          </div>
        )}

        <div className="p-4 space-y-3 text-[12px]">
          {tab === "manual" ? (
            <>
              <div className="space-y-1">
                <label style={{ color: "var(--fg-muted)" }}>数据库类型</label>
                <div className="grid grid-cols-5 gap-1">
                  {KINDS.map((k) => {
                    const active = kind === k;
                    return (
                      <button
                        key={k}
                        type="button"
                        onClick={() => switchKind(k)}
                        className="matte-btn h-7 rounded border text-[11px] font-medium cursor-pointer"
                        style={{
                          backgroundColor: active ? "var(--accent)" : "var(--surface)",
                          borderColor: active ? "var(--accent)" : "var(--border)",
                          color: active ? "var(--accent-fg)" : "var(--fg-muted)",
                        }}
                      >
                        {k === "elasticsearch" ? "ES" : DB_KIND_META[k].label.replace("PostgreSQL", "PG").replace("MongoDB", "Mongo")}
                      </button>
                    );
                  })}
                </div>
              </div>

              <div className="grid grid-cols-2 gap-2.5">
                <Field label="连接名称" value={name} onChange={setName} placeholder="如 db-mysql" />
                <Field label="数据库 / DB 索引" value={database} onChange={setDatabase} placeholder={DB_KIND_META[kind].defaultDb} />
              </div>

              <div className="grid grid-cols-3 gap-2.5">
                <div className="col-span-2">
                  <Field label="主机地址" value={host} onChange={setHost} placeholder="127.0.0.1" mono />
                </div>
                <Field label="端口" value={port} onChange={setPort} placeholder="3306" mono />
              </div>

              <div className="grid grid-cols-2 gap-2.5">
                <Field label="用户名" value={username} onChange={setUsername} placeholder="可选" mono />
                <Field
                  label={editingConnection?.hasPassword ? "密码（留空保持不变）" : "密码（存钥匙串）"}
                  value={password}
                  onChange={setPassword}
                  placeholder="••••••••"
                  type="password"
                  mono
                />
              </div>

              <Field
                label="附加参数（可选）"
                value={extra}
                onChange={setExtra}
                placeholder={kind === "mongo" ? "authSource=admin" : kind === "elasticsearch" ? "https" : ""}
                mono
              />

              {statusMsg && (
                <div
                  className="px-2.5 py-1.5 rounded border text-[11.5px] font-mono break-all"
                  style={{
                    backgroundColor: "var(--surface)",
                    borderColor: "var(--border)",
                    color: "var(--fg)",
                  }}
                >
                  {statusMsg}
                </div>
              )}

              <div className="flex items-center justify-between pt-1">
                <button
                  type="button"
                  disabled={busy || !editingConnection}
                  onClick={() => void handleTest()}
                  className="matte-btn h-8 px-3 rounded-lg border text-[12px] cursor-pointer disabled:opacity-40"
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
                    onClick={closeConnectionModal}
                    className="matte-btn h-8 px-3 rounded-lg border text-[12px] cursor-pointer"
                    style={{
                      backgroundColor: "transparent",
                      borderColor: "var(--border)",
                      color: "var(--fg-muted)",
                    }}
                  >
                    取消
                  </button>
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() => void handleSave()}
                    className="matte-btn h-8 px-4 rounded-lg text-[12px] font-medium cursor-pointer disabled:opacity-45"
                    style={{
                      backgroundColor: "var(--accent)",
                      color: "var(--accent-fg)",
                    }}
                  >
                    保存连接
                  </button>
                </div>
              </div>
            </>
          ) : (
            <div className="space-y-3">
              <p className="m-0 leading-relaxed" style={{ color: "var(--fg-muted)" }}>
                自动解析文件中的 <code className="font-mono">MYSQL_URL</code>、<code className="font-mono">POSTGRES_URL</code>、<code className="font-mono">REDIS_URL</code>、<code className="font-mono">MONGO_URL</code>、<code className="font-mono">ELASTICSEARCH_URL</code> 等变量。密码仅写入本机 <strong>macOS 钥匙串</strong>，绝不落盘明文或发送给大模型。
              </p>
              <Field
                label="本地 .env / env.sh 绝对路径"
                value={envPath}
                onChange={setEnvPath}
                placeholder="/path/to/dbstack/env.sh"
                mono
              />
              {statusMsg && (
                <div
                  className="px-2.5 py-1.5 rounded border text-[11.5px] font-mono break-all"
                  style={{
                    backgroundColor: "var(--surface)",
                    borderColor: "var(--border)",
                    color: "var(--fg)",
                  }}
                >
                  {statusMsg}
                </div>
              )}
              <div className="flex justify-end gap-2 pt-1">
                <button
                  type="button"
                  onClick={closeConnectionModal}
                  className="matte-btn h-8 px-3 rounded-lg border text-[12px] cursor-pointer"
                  style={{
                    borderColor: "var(--border)",
                    color: "var(--fg-muted)",
                  }}
                >
                  取消
                </button>
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => void handleImportEnv()}
                  className="matte-btn h-8 px-4 rounded-lg flex items-center gap-1.5 text-[12px] font-medium cursor-pointer disabled:opacity-45"
                  style={{
                    backgroundColor: "var(--accent)",
                    color: "var(--accent-fg)",
                  }}
                >
                  <Download size={13} />
                  <span>脱敏导入</span>
                </button>
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
};

interface FieldProps {
  label: string;
  value: string;
  onChange: (v: string) => void;
  placeholder?: string;
  type?: string;
  mono?: boolean;
}

const Field: React.FC<FieldProps> = ({ label, value, onChange, placeholder, type = "text", mono }) => (
  <div className="space-y-1">
    <label className="block text-[11.5px]" style={{ color: "var(--fg-muted)" }}>
      {label}
    </label>
    <input
      type={type}
      value={value}
      onChange={(e) => onChange(e.target.value)}
      placeholder={placeholder}
      className={`w-full h-8 px-2.5 rounded-lg border text-[12px] outline-none ${mono ? "font-mono" : ""}`}
      style={{
        backgroundColor: "var(--surface)",
        borderColor: "var(--border)",
        color: "var(--fg)",
      }}
    />
  </div>
);
