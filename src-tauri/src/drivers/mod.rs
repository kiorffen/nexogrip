pub mod es_driver;
pub mod mongo_driver;
pub mod redis_driver;
pub mod sql_driver;

use crate::models::{ConnectionProfile, DbKind, SchemaSummary};
use serde_json::Value;

pub struct RawExecOutput {
    pub columns: Vec<String>,
    pub rows: Vec<Value>,
    pub affected_rows: Option<u64>,
    pub message: String,
}

pub async fn test_connection(profile: &ConnectionProfile, password: Option<String>) -> Result<String, String> {
    match profile.kind {
        DbKind::Mysql => sql_driver::test_mysql(profile, password).await,
        DbKind::Postgres => sql_driver::test_postgres(profile, password).await,
        DbKind::Redis => redis_driver::test_redis(profile, password).await,
        DbKind::Mongo => mongo_driver::test_mongo(profile, password).await,
        DbKind::Elasticsearch => es_driver::test_es(profile, password).await,
    }
}

pub async fn fetch_schema(profile: &ConnectionProfile, password: Option<String>) -> Result<SchemaSummary, String> {
    match profile.kind {
        DbKind::Mysql => sql_driver::schema_mysql(profile, password).await,
        DbKind::Postgres => sql_driver::schema_postgres(profile, password).await,
        DbKind::Redis => redis_driver::schema_redis(profile, password).await,
        DbKind::Mongo => mongo_driver::schema_mongo(profile, password).await,
        DbKind::Elasticsearch => es_driver::schema_es(profile, password).await,
    }
}

pub async fn execute_raw(
    profile: &ConnectionProfile,
    password: Option<String>,
    query: &str,
) -> Result<RawExecOutput, String> {
    match profile.kind {
        DbKind::Mysql => sql_driver::exec_mysql(profile, password, query).await,
        DbKind::Postgres => sql_driver::exec_postgres(profile, password, query).await,
        DbKind::Redis => redis_driver::exec_redis(profile, password, query).await,
        DbKind::Mongo => mongo_driver::exec_mongo(profile, password, query).await,
        DbKind::Elasticsearch => es_driver::exec_es(profile, password, query).await,
    }
}

pub async fn estimate_rows(
    profile: &ConnectionProfile,
    password: Option<String>,
    query: &str,
) -> Option<i64> {
    match profile.kind {
        DbKind::Mysql => sql_driver::estimate_mysql(profile, password, query).await,
        DbKind::Postgres => sql_driver::estimate_postgres(profile, password, query).await,
        _ => None,
    }
}
