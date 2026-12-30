use crate::models::{DbKind, RiskLevel, SecurityDecision};
use regex::Regex;
use serde_json::Value;
use sqlparser::ast::{Expr, SetExpr, Statement};
use sqlparser::dialect::{MySqlDialect, PostgreSqlDialect};
use sqlparser::parser::Parser;

/// 代码层 L0–L4 强制安全评估网关（绝不依赖 Prompt 软约束）
pub fn evaluate_query(kind: &DbKind, raw_query: &str, read_only_mode: bool, default_limit: u32) -> SecurityDecision {
    let q = raw_query.trim();
    if q.is_empty() {
        return SecurityDecision {
            level: RiskLevel::L0,
            allowed: false,
            requires_confirmation: false,
            rule: "EMPTY_QUERY".to_string(),
            reason: "查询语句为空".to_string(),
            sanitized_query: String::new(),
            estimated_rows: None,
            override_token: None,
        };
    }

    let mut decision = match kind {
        DbKind::Mysql => evaluate_sql(q, true, default_limit),
        DbKind::Postgres => evaluate_sql(q, false, default_limit),
        DbKind::Redis => evaluate_redis(q),
        DbKind::Mongo => evaluate_mongo(q),
        DbKind::Elasticsearch => evaluate_es(q),
    };

    if read_only_mode && decision.level >= RiskLevel::L3 {
        decision.allowed = false;
        decision.requires_confirmation = false;
        decision.level = RiskLevel::L4;
        decision.rule = "READ_ONLY_MODE_LOCK".to_string();
        decision.reason = "当前处于「仅只读锁定」模式，已阻止所有写/改/删操作；如需执行请先切换到「读写安全模式」。".to_string();
        decision.override_token = None;
    } else if decision.level == RiskLevel::L4 && !decision.allowed {
        decision.override_token = Some(extract_override_token(kind, q));
    }

    decision
}

fn evaluate_sql(query: &str, is_mysql: bool, default_limit: u32) -> SecurityDecision {
    let parsed = if is_mysql {
        Parser::parse_sql(&MySqlDialect {}, query)
    } else {
        Parser::parse_sql(&PostgreSqlDialect {}, query)
    };

    let statements = match parsed {
        Ok(stmts) if !stmts.is_empty() => stmts,
        _ => {
            // AST 解析失败时用保守规则兜底：先查高危关键词，其余放给 L3 人工确认
            let upper = query.to_uppercase();
            if contains_word(&upper, &["DROP", "TRUNCATE", "GRANT", "REVOKE"]) {
                return block(
                    "SQL_DANGEROUS_DDL_FALLBACK",
                    "检测到 DROP / TRUNCATE / 权限变更等高危 DDL，代码层硬拦截。",
                    query,
                );
            }
            if contains_word(&upper, &["SHOW", "DESCRIBE", "DESC", "EXPLAIN"])
                && !query.contains(';')
            {
                return allow_read("SQL_METADATA_READ", "元数据/执行计划只读命令", query);
            }
            return confirm(
                "SQL_UNPARSED_REVIEW",
                "该 SQL 未能通过标准 AST 静态解析，按 L3 处理，请人工确认后执行。",
                query,
            );
        }
    };

    let mut highest = RiskLevel::L1;
    let mut reason = "只读查询直行".to_string();
    let mut rule = "SQL_READ_OK".to_string();
    let mut sanitized = query.to_string();

    for stmt in &statements {
        match stmt {
            Statement::Drop { .. }
            | Statement::Truncate { .. }
            | Statement::Grant { .. }
            | Statement::Revoke { .. } => {
                return block(
                    "BLOCK_DESTRUCTIVE_DDL",
                    "检测到 DROP / TRUNCATE / 权限修改等破坏性 DDL，代码层强制拦截，无法绕过。",
                    query,
                );
            }
            Statement::AlterTable { operations, .. } => {
                let op_debug = format!("{:?}", operations).to_uppercase();
                if op_debug.contains("DROPCOLUMN") || op_debug.contains("DROPPARTITION") {
                    return block(
                        "BLOCK_ALTER_DROP",
                        "检测到 ALTER TABLE DROP 操作，可能造成不可逆数据丢失，代码层强制拦截。",
                        query,
                    );
                }
                if highest < RiskLevel::L3 {
                    highest = RiskLevel::L3;
                    rule = "SQL_DDL_ALTER".to_string();
                    reason = "表结构变更操作，需人工确认后执行。".to_string();
                }
            }
            Statement::Delete(del) => {
                let has_where = del
                    .selection
                    .as_ref()
                    .map(|e| !is_tautology(e))
                    .unwrap_or(false);
                if !has_where {
                    return block(
                        "BLOCK_UNBOUNDED_DELETE",
                        "检测到无有效 WHERE 条件的 DELETE（或永真条件），禁止全表清空，请补充精确过滤条件。",
                        query,
                    );
                }
                if highest < RiskLevel::L3 {
                    highest = RiskLevel::L3;
                    rule = "SQL_WRITE_DELETE".to_string();
                    reason = "带 WHERE 条件的 DELETE，需先预检影响行数并人工确认。".to_string();
                }
            }
            Statement::Update { selection, .. } => {
                let has_where = selection.as_ref().map(|e| !is_tautology(e)).unwrap_or(false);
                if !has_where {
                    return block(
                        "BLOCK_UNBOUNDED_UPDATE",
                        "检测到无有效 WHERE 条件的 UPDATE（或永真条件），禁止全表覆盖。",
                        query,
                    );
                }
                if highest < RiskLevel::L3 {
                    highest = RiskLevel::L3;
                    rule = "SQL_WRITE_UPDATE".to_string();
                    reason = "带 WHERE 条件的 UPDATE，需先预检影响行数并人工确认。".to_string();
                }
            }
            Statement::Insert(_) | Statement::CreateTable(_) | Statement::CreateIndex(_) => {
                if highest < RiskLevel::L3 {
                    highest = RiskLevel::L3;
                    rule = "SQL_WRITE_MUTATION".to_string();
                    reason = "写入/建表操作，需人工确认后执行并记录审计日志。".to_string();
                }
            }
            Statement::Query(q) => {
                let is_single_select = statements.len() == 1 && matches!(q.body.as_ref(), SetExpr::Select(_));
                if is_single_select && q.limit.is_none() && default_limit > 0 {
                    // 安全护栏：仅对不含聚合/子句结尾分号冲突的简单 SELECT 自动追加 LIMIT
                    let upper = query.to_uppercase();
                    if !upper.contains("COUNT(") && !upper.contains("LIMIT ") {
                        let base = query.trim_end_matches(';').trim();
                        sanitized = format!("{} LIMIT {};", base, default_limit);
                        if highest < RiskLevel::L2 {
                            highest = RiskLevel::L2;
                            rule = "SQL_AUTO_LIMIT".to_string();
                            reason = format!("未显式指定 LIMIT，已自动护栏限制返回前 {} 行。", default_limit);
                        }
                    }
                }
            }
            Statement::Use(_) => {
                if highest <= RiskLevel::L1 {
                    highest = RiskLevel::L0;
                    rule = "SQL_USE_DB".to_string();
                    reason = "切换当前数据库，直接放行。".to_string();
                }
            }
            Statement::ShowTables { .. }
            | Statement::ShowColumns { .. }
            | Statement::ShowDatabases { .. }
            | Statement::ShowCreate { .. }
            | Statement::ShowVariable { .. }
            | Statement::ShowVariables { .. }
            | Statement::ShowStatus { .. }
            | Statement::Explain { .. }
            | Statement::ExplainTable { .. } => {
                // 只读元数据/诊断命令
            }
            _ => {
                if highest < RiskLevel::L3 {
                    highest = RiskLevel::L3;
                    rule = "SQL_OTHER_REVIEW".to_string();
                    reason = "非常规 SQL 语句，需人工确认后执行。".to_string();
                }
            }
        }
    }

    match highest {
        RiskLevel::L0 | RiskLevel::L1 | RiskLevel::L2 => SecurityDecision {
            level: highest,
            allowed: true,
            requires_confirmation: false,
            rule,
            reason,
            sanitized_query: sanitized,
            estimated_rows: None,
            override_token: None,
        },
        RiskLevel::L3 => confirm(&rule, &reason, &sanitized),
        RiskLevel::L4 => block(&rule, &reason, &sanitized),
    }
}

fn is_tautology(expr: &Expr) -> bool {
    let s = expr.to_string().replace(' ', "").to_lowercase();
    matches!(s.as_str(), "true" | "1=1" | "1" | "'1'='1'" | "0=0")
}

fn evaluate_redis(query: &str) -> SecurityDecision {
    let first = query
        .split_whitespace()
        .next()
        .unwrap_or("")
        .to_uppercase();

    match first.as_str() {
        "FLUSHALL" | "FLUSHDB" | "CONFIG" | "SHUTDOWN" | "SCRIPT" | "EVAL" | "EVALSHA" | "DEBUG" | "MODULE" => {
            block(
                "REDIS_BLOCK_DANGEROUS",
                &format!("Redis 高危命令 {} 已由代码层硬拦截。", first),
                query,
            )
        }
        "KEYS" => {
            let pattern = query.split_whitespace().nth(1).unwrap_or("*");
            let suggestion = format!("SCAN 0 MATCH {} COUNT 50", pattern);
            block(
                "REDIS_BLOCK_KEYS",
                &format!("禁止使用阻塞式 KEYS 命令，请改用：{}", suggestion),
                &suggestion,
            )
        }
        "GET" | "MGET" | "HGET" | "HMGET" | "HGETALL" | "HKEYS" | "HLEN" | "LRANGE" | "LLEN"
        | "SMEMBERS" | "SCARD" | "ZRANGE" | "ZREVRANGE" | "ZCARD" | "ZSCORE" | "SCAN" | "HSCAN"
        | "SSCAN" | "ZSCAN" | "TTL" | "PTTL" | "TYPE" | "EXISTS" | "INFO" | "PING" | "DBSIZE"
        | "STRLEN" => allow_read("REDIS_READ_OK", "Redis 只读命令直行", query),
        _ => confirm(
            "REDIS_WRITE_CONFIRM",
            &format!("Redis 写入/变更命令（{}）需人工确认后执行。", first),
            query,
        ),
    }
}

fn evaluate_mongo(query: &str) -> SecurityDecision {
    let lower = query.to_lowercase();
    if lower.contains("dropdatabase") || lower.contains(".drop(") {
        return block("MONGO_BLOCK_DROP", "检测到 MongoDB 删库/删集合操作，代码层强制拦截。", query);
    }

    // 支持结构化 JSON 命令
    if let Ok(val) = serde_json::from_str::<Value>(query) {
        let op = val
            .get("op")
            .and_then(|v| v.as_str())
            .unwrap_or("find")
            .to_lowercase();
        return match op.as_str() {
            "drop" | "dropdatabase" => {
                block("MONGO_BLOCK_DROP", "禁止删除 MongoDB 集合或数据库。", query)
            }
            "deletemany" => {
                let empty_filter = val
                    .get("filter")
                    .and_then(|f| f.as_object())
                    .map(|m| m.is_empty())
                    .unwrap_or(true);
                if empty_filter {
                    return block(
                        "MONGO_BLOCK_UNBOUNDED_DELETE",
                        "禁止执行空过滤条件的 deleteMany({})，请补充明确过滤字段。",
                        query,
                    );
                }
                confirm("MONGO_WRITE_DELETE_MANY", "批量删除文档需人工确认后执行。", query)
            }
            "find" | "aggregate" | "count" | "listcollections" | "distinct" => {
                allow_read("MONGO_READ_OK", "MongoDB 只读查询直行", query)
            }
            "insertone" | "insertmany" | "updateone" | "updatemany" | "deleteone" => {
                confirm("MONGO_WRITE_CONFIRM", &format!("MongoDB 写操作（{}）需人工确认后执行。", op), query)
            }
            _ => confirm("MONGO_OTHER_CONFIRM", "未知 MongoDB 操作，需人工确认后执行。", query),
        };
    }

    // 兼容简单提示错误
    confirm(
        "MONGO_JSON_FORMAT_REVIEW",
        "建议使用标准 JSON 格式，如 {\"op\":\"find\",\"collection\":\"...\",\"filter\":{},\"limit\":20}。",
        query,
    )
}

fn evaluate_es(query: &str) -> SecurityDecision {
    let trimmed = query.trim();
    let upper = trimmed.to_uppercase();

    // ES|QL 仅只读
    if upper.starts_with("FROM ") || upper.starts_with("ROW ") || upper.starts_with("SHOW ") {
        return allow_read("ES_ESQL_READ", "ES|QL 只读查询直行", query);
    }

    let first_line = trimmed.lines().next().unwrap_or("").trim();
    let parts: Vec<&str> = first_line.split_whitespace().collect();
    if parts.len() >= 2 {
        let method = parts[0].to_uppercase();
        let path = parts[1];
        if method == "DELETE" && (path == "/*" || path == "/_all" || path == "/" || path == "*") {
            return block("ES_BLOCK_DELETE_ALL", "禁止删除全部 Elasticsearch 索引。", query);
        }
        if method == "POST" && path.contains("_delete_by_query") && !trimmed.contains("\"query\"") {
            return block("ES_BLOCK_UNBOUNDED_DELETE", "禁止无 query 条件的 _delete_by_query。", query);
        }
        if method == "GET"
            || (method == "POST" && (path.ends_with("_search") || path.ends_with("_count") || path.ends_with("_analyze")))
        {
            return allow_read("ES_READ_OK", "Elasticsearch 只读请求直行", query);
        }
        if matches!(method.as_str(), "PUT" | "POST" | "DELETE") {
            return confirm(
                "ES_WRITE_CONFIRM",
                &format!("Elasticsearch 变更请求（{} {}）需人工确认后执行。", method, path),
                query,
            );
        }
    }

    if trimmed.starts_with('{') {
        return allow_read("ES_DSL_READ", "Elasticsearch JSON DSL 只读查询", query);
    }

    confirm(
        "ES_REVIEW",
        "支持 ES|QL（如 FROM index | LIMIT 20）或 REST（如 GET /_cat/indices?format=json）。",
        query,
    )
}

fn contains_word(haystack_upper: &str, words: &[&str]) -> bool {
    words.iter().any(|w| {
        let pattern = format!(r"\b{}\b", regex::escape(w));
        Regex::new(&pattern).map(|re| re.is_match(haystack_upper)).unwrap_or(false)
    })
}

fn allow_read(rule: &str, reason: &str, query: &str) -> SecurityDecision {
    SecurityDecision {
        level: RiskLevel::L1,
        allowed: true,
        requires_confirmation: false,
        rule: rule.to_string(),
        reason: reason.to_string(),
        sanitized_query: query.to_string(),
        estimated_rows: None,
        override_token: None,
    }
}

fn confirm(rule: &str, reason: &str, query: &str) -> SecurityDecision {
    SecurityDecision {
        level: RiskLevel::L3,
        allowed: true,
        requires_confirmation: true,
        rule: rule.to_string(),
        reason: reason.to_string(),
        sanitized_query: query.to_string(),
        estimated_rows: None,
        override_token: None,
    }
}

fn block(rule: &str, reason: &str, query: &str) -> SecurityDecision {
    SecurityDecision {
        level: RiskLevel::L4,
        allowed: false,
        requires_confirmation: false,
        rule: rule.to_string(),
        reason: reason.to_string(),
        sanitized_query: query.to_string(),
        estimated_rows: None,
        override_token: None,
    }
}

/// 提取 L4 手动二次确认口令：SQL/Mongo 尽量提取目标表/集合名，其余统一为 CONFIRM
pub fn extract_override_token(kind: &DbKind, query: &str) -> String {
    match kind {
        DbKind::Mysql | DbKind::Postgres => {
            let patterns = [
                r#"(?is)\bdrop\s+(?:table|view|database|schema|index)\s+(?:if\s+exists\s+)?([`"\w.$-]+)"#,
                r#"(?is)\btruncate\s+(?:table\s+)?([`"\w.$-]+)"#,
                r#"(?is)\bdelete\s+from\s+([`"\w.$-]+)"#,
                r#"(?is)\bupdate\s+([`"\w.$-]+)"#,
                r#"(?is)\balter\s+table\s+([`"\w.$-]+)"#,
            ];
            for pat in patterns {
                if let Ok(re) = Regex::new(pat) {
                    if let Some(cap) = re.captures(query) {
                        let raw = cap[1].trim();
                        let target = raw
                            .rsplit('.')
                            .next()
                            .unwrap_or(raw)
                            .trim_matches(|c| c == '`' || c == '"' || c == '\'');
                        if !target.is_empty() {
                            return target.to_string();
                        }
                    }
                }
            }
            "CONFIRM".to_string()
        }
        DbKind::Mongo => serde_json::from_str::<Value>(query)
            .ok()
            .and_then(|v| v.get("collection").and_then(|c| c.as_str()).map(|s| s.to_string()))
            .filter(|s| !s.is_empty())
            .unwrap_or_else(|| "CONFIRM".to_string()),
        _ => "CONFIRM".to_string(),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn sql_blocks_drop_and_unbounded_delete() {
        let d1 = evaluate_query(&DbKind::Mysql, "DROP TABLE users;", false, 50);
        assert_eq!(d1.level, RiskLevel::L4);
        assert!(!d1.allowed);

        let d2 = evaluate_query(&DbKind::Postgres, "DELETE FROM orders;", false, 50);
        assert_eq!(d2.level, RiskLevel::L4);
        assert!(!d2.allowed);

        let d3 = evaluate_query(&DbKind::Mysql, "UPDATE orders SET status='paid' WHERE 1=1", false, 50);
        assert_eq!(d3.level, RiskLevel::L4);
        assert!(!d3.allowed);
    }

    #[test]
    fn sql_confirms_bounded_update_and_auto_limits_select() {
        let u = evaluate_query(&DbKind::Mysql, "UPDATE orders SET status='paid' WHERE id=1081;", false, 50);
        assert_eq!(u.level, RiskLevel::L3);
        assert!(u.requires_confirmation);

        let s = evaluate_query(&DbKind::Mysql, "SELECT * FROM orders", false, 50);
        assert_eq!(s.level, RiskLevel::L2);
        assert!(s.sanitized_query.contains("LIMIT 50"));

        let ro = evaluate_query(&DbKind::Mysql, "UPDATE orders SET status='paid' WHERE id=1081;", true, 50);
        assert_eq!(ro.level, RiskLevel::L4);
        assert!(!ro.allowed);
    }

    #[test]
    fn sql_allows_use_and_show_as_read_only() {
        let u = evaluate_query(&DbKind::Mysql, "use app;", false, 50);
        assert_eq!(u.level, RiskLevel::L0);
        assert!(u.allowed);
        assert!(!u.requires_confirmation);

        let st = evaluate_query(&DbKind::Mysql, "SHOW TABLES;", false, 50);
        assert_eq!(st.level, RiskLevel::L1);
        assert!(st.allowed);
        assert!(!st.requires_confirmation);

        let sd = evaluate_query(&DbKind::Mysql, "SHOW DATABASES;", true, 50);
        assert_eq!(sd.level, RiskLevel::L1);
        assert!(sd.allowed);
    }

    #[test]
    fn extracts_l4_override_tokens_safely() {
        assert_eq!(extract_override_token(&DbKind::Mysql, "DROP TABLE `atlas`.`temp_logs`;"), "temp_logs");
        assert_eq!(extract_override_token(&DbKind::Postgres, "TRUNCATE TABLE public.sessions;"), "sessions");
        assert_eq!(extract_override_token(&DbKind::Redis, "FLUSHALL"), "CONFIRM");
        assert_eq!(
            extract_override_token(&DbKind::Mongo, r#"{"op":"deleteMany","collection":"logs","filter":{}}"#),
            "logs"
        );
        // 只读锁定模式永远不返回 override_token
        let ro = evaluate_query(&DbKind::Mysql, "DROP TABLE temp_logs;", true, 50);
        assert!(ro.override_token.is_none());
    }

    #[test]
    fn redis_and_es_guards_work() {
        assert_eq!(evaluate_query(&DbKind::Redis, "FLUSHALL", false, 50).level, RiskLevel::L4);
        assert_eq!(evaluate_query(&DbKind::Redis, "KEYS *", false, 50).level, RiskLevel::L4);
        assert_eq!(evaluate_query(&DbKind::Redis, "SCAN 0 MATCH user:* COUNT 20", false, 50).level, RiskLevel::L1);
        assert_eq!(evaluate_query(&DbKind::Es_or_mongo(), "DELETE /*", false, 50).level, RiskLevel::L4);
    }
}

#[cfg(test)]
impl DbKind {
    #[allow(non_snake_case)]
    fn Es_or_mongo() -> Self {
        DbKind::Elasticsearch
    }
}
