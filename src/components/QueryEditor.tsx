import React, { useEffect, useRef } from "react";
import { Compartment, EditorState, type Extension } from "@codemirror/state";
import { EditorView, keymap } from "@codemirror/view";
import { defaultKeymap, history, historyKeymap } from "@codemirror/commands";
import {
  autocompletion,
  completionKeymap,
  type Completion,
  type CompletionContext,
} from "@codemirror/autocomplete";
import { MySQL, PostgreSQL, sql, type SQLNamespace } from "@codemirror/lang-sql";
import { json } from "@codemirror/lang-json";
import { Play, ShieldAlert } from "lucide-react";
import { useAppStore } from "../store";
import { DB_KIND_META, type DbKind, type SchemaSummary } from "../types";

interface QueryEditorProps {
  height: number;
}

const REDIS_COMMANDS = [
  "SCAN", "HSCAN", "SSCAN", "ZSCAN",
  "GET", "MGET", "SET", "DEL", "UNLINK", "EXISTS", "EXPIRE", "TTL", "TYPE",
  "HGET", "HMGET", "HGETALL", "HSET", "HDEL", "HKEYS", "HLEN",
  "LRANGE", "LLEN", "LPUSH", "RPUSH",
  "SMEMBERS", "SCARD", "SADD", "SREM",
  "ZRANGE", "ZREVRANGE", "ZCARD", "ZSCORE", "ZADD",
  "INFO", "PING", "DBSIZE",
];

const ES_KEYWORDS = [
  "FROM", "WHERE", "LIMIT", "SORT", "KEEP", "DROP", "STATS", "BY", "EVAL", "DESC", "ASC",
  "GET /_cat/indices?format=json",
  "GET /_cluster/health",
  "POST /_query",
  "_search", "_mapping", "_count", "_doc",
];

const MONGO_OPS = [
  "find", "count", "aggregate", "distinct", "listCollections",
  "insertOne", "insertMany", "updateOne", "updateMany", "deleteOne", "deleteMany",
  "collection", "filter", "limit", "pipeline", "document", "update", "$set", "$match", "$group", "$sort", "$limit",
];

function buildSqlSchemaNamespace(schema?: SchemaSummary): SQLNamespace {
  if (!schema) return {};
  const ns: Record<string, string[] | Record<string, string[]>> = {};

  // 先挂同实例已知库名，方便输入 `atlas.` / `cloudtune.` 提示
  for (const dbName of schema.availableDatabases) {
    if (!ns[dbName]) ns[dbName] = {};
  }

  for (const obj of schema.objects) {
    const fieldNames = obj.fields.map((f) => f.name);
    // 兼容 schema.table（如 PostgreSQL 的 public.users）与纯表名
    if (obj.name.includes(".")) {
      const [schemaName, tableName] = obj.name.split(".", 2);
      const existing = ns[schemaName];
      const bucket =
        existing && !Array.isArray(existing) ? existing : {};
      bucket[tableName] = fieldNames;
      ns[schemaName] = bucket;
      ns[tableName] = fieldNames;
    } else {
      ns[obj.name] = fieldNames;
      if (schema.database) {
        const existingDb = ns[schema.database];
        const dbBucket =
          existingDb && !Array.isArray(existingDb) ? existingDb : {};
        dbBucket[obj.name] = fieldNames;
        ns[schema.database] = dbBucket;
      }
    }
  }
  return ns;
}

function buildCustomCompletion(kind: DbKind, schema?: SchemaSummary) {
  return (context: CompletionContext) => {
    const word = context.matchBefore(/[\w.$/*:_-]+/);
    if (!word || (word.from === word.to && !context.explicit)) return null;

    const options: Completion[] = [];
    if (kind === "redis") {
      for (const cmd of REDIS_COMMANDS) {
        options.push({ label: cmd, type: "keyword", detail: "Redis" });
      }
      for (const obj of schema?.objects ?? []) {
        options.push({ label: obj.name, type: "variable", detail: obj.meta });
      }
    } else if (kind === "elasticsearch") {
      for (const kw of ES_KEYWORDS) {
        options.push({ label: kw, type: "keyword", detail: "ES" });
      }
      for (const obj of schema?.objects ?? []) {
        options.push({ label: obj.name, type: "class", detail: obj.meta });
        for (const f of obj.fields) {
          options.push({ label: f.name, type: "property", detail: f.fieldType });
        }
      }
    } else if (kind === "mongo") {
      for (const op of MONGO_OPS) {
        options.push({ label: op, type: "keyword", detail: "MQL" });
      }
      for (const obj of schema?.objects ?? []) {
        options.push({ label: obj.name, type: "class", detail: obj.meta });
        for (const f of obj.fields) {
          options.push({ label: f.name, type: "property", detail: f.fieldType });
        }
      }
    }

    return {
      from: word.from,
      options,
      validFor: /^[\w.$/*:_-]*$/,
    };
  };
}

function buildLanguageExtension(kind: DbKind | undefined, schema?: SchemaSummary): Extension {
  if (kind === "postgres") {
    return [
      sql({
        dialect: PostgreSQL,
        schema: buildSqlSchemaNamespace(schema),
        defaultSchema: "public",
        upperCaseKeywords: true,
      }),
    ];
  }
  if (kind === "mysql" || !kind) {
    return [
      sql({
        dialect: MySQL,
        schema: buildSqlSchemaNamespace(schema),
        defaultSchema: schema?.database || undefined,
        upperCaseKeywords: true,
      }),
    ];
  }
  if (kind === "mongo") {
    return [
      json(),
      autocompletion({
        override: [buildCustomCompletion("mongo", schema)],
        activateOnTyping: true,
      }),
    ];
  }
  return [
    autocompletion({
      override: [buildCustomCompletion(kind, schema)],
      activateOnTyping: true,
    }),
  ];
}

export const QueryEditor: React.FC<QueryEditorProps> = ({ height }) => {
  const {
    connections,
    activeConnectionId,
    schemas,
    query,
    executing,
    setQuery,
    executeQuery,
    inspectQuery,
  } = useAppStore();

  const activeConn = connections.find((c) => c.id === activeConnectionId);
  const activeSchema = activeConnectionId ? schemas[activeConnectionId] : undefined;
  const editorHostRef = useRef<HTMLDivElement>(null);
  const viewRef = useRef<EditorView | null>(null);
  const langCompartmentRef = useRef(new Compartment());

  // 仅初始化一次 CodeMirror 6，保留光标与撤销历史
  useEffect(() => {
    if (!editorHostRef.current) return;

    const state = EditorState.create({
      doc: query,
      extensions: [
        history(),
        autocompletion({ activateOnTyping: true }),
        keymap.of([
          ...completionKeymap,
          {
            key: "Mod-Enter",
            run: () => {
              void useAppStore.getState().executeQuery(false);
              return true;
            },
          },
          ...defaultKeymap,
          ...historyKeymap,
        ]),
        langCompartmentRef.current.of(buildLanguageExtension(activeConn?.kind, activeSchema)),
        EditorView.lineWrapping,
        EditorView.updateListener.of((update) => {
          if (update.docChanged) {
            const val = update.state.doc.toString();
            if (val !== useAppStore.getState().query) {
              setQuery(val);
            }
          }
        }),
      ],
    });

    viewRef.current = new EditorView({
      state,
      parent: editorHostRef.current,
    });

    return () => {
      viewRef.current?.destroy();
      viewRef.current = null;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // 切换连接、切换库或 Schema 刷新时热重配语言与补全字典
  useEffect(() => {
    const view = viewRef.current;
    if (!view) return;
    view.dispatch({
      effects: langCompartmentRef.current.reconfigure(
        buildLanguageExtension(activeConn?.kind, activeSchema)
      ),
    });
  }, [activeConn?.kind, activeSchema]);

  // 外部（AI / Schema 树）更新 query 时同步进编辑器
  useEffect(() => {
    const view = viewRef.current;
    if (!view) return;
    const current = view.state.doc.toString();
    if (current !== query) {
      view.dispatch({
        changes: { from: 0, to: current.length, insert: query },
      });
    }
  }, [query]);

  return (
    <div className="flex flex-col shrink-0 border-b" style={{ borderColor: "var(--border)" }}>
      {/* 编辑器工具栏 */}
      <div
        className="h-9 px-3 border-b flex items-center justify-between gap-2 shrink-0"
        style={{
          backgroundColor: "var(--surface)",
          borderColor: "var(--border)",
        }}
      >
        <div className="flex items-center gap-2 min-w-0">
          <span
            className="text-[11px] font-mono px-2 py-0.5 rounded border shrink-0"
            style={{
              backgroundColor: "var(--card)",
              borderColor: "var(--border)",
              color: "var(--fg)",
            }}
          >
            {activeConn ? DB_KIND_META[activeConn.kind].dialect : "未连接"}
          </span>
          <span className="text-[11px] truncate" style={{ color: "var(--fg-subtle)" }}>
            L0–L4 AST 安全网关 · 输入自动提示（Ctrl+Space 唤起）
          </span>
        </div>

        <div className="flex items-center gap-1.5 shrink-0">
          <button
            type="button"
            disabled={!activeConnectionId || !query.trim()}
            onClick={() => void inspectQuery()}
            className="matte-btn h-6 px-2 rounded border flex items-center gap-1 text-[11.5px] cursor-pointer disabled:opacity-40"
            style={{
              backgroundColor: "var(--card)",
              borderColor: "var(--border)",
              color: "var(--fg-muted)",
            }}
          >
            <ShieldAlert size={12} />
            <span>预检</span>
          </button>
          <button
            type="button"
            disabled={!activeConnectionId || executing || !query.trim()}
            onClick={() => void executeQuery(false)}
            className="matte-btn h-6 px-2.5 rounded flex items-center gap-1 text-[11.5px] font-medium cursor-pointer disabled:opacity-40"
            style={{
              backgroundColor: "var(--accent)",
              color: "var(--accent-fg)",
            }}
          >
            <Play size={11} />
            <span>{executing ? "执行中" : "执行 ⌘↵"}</span>
          </button>
        </div>
      </div>

      {/* CodeMirror 容器 */}
      <div
        ref={editorHostRef}
        className="overflow-auto slim-scroll px-2 py-2"
        style={{ height, backgroundColor: "var(--bg)" }}
      />
    </div>
  );
};
