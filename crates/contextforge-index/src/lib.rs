//! Transactional, repository-isolated source snapshots. No project code is executed.
use contextforge_core::{Repository, reject_link};
use rusqlite::{Connection, OpenFlags, TransactionBehavior, params};
use serde::Serialize;
use sha2::{Digest, Sha256};
use std::{
    collections::BTreeMap,
    fs,
    path::{Path, PathBuf},
    time::{Duration, Instant},
};
use thiserror::Error;

mod derived;
pub mod memory;
pub mod search;
#[cfg(test)]
mod security_tests;
pub mod snapshot;

#[derive(Debug, Error)]
pub enum Error {
    #[error("indexing cancelled; committed snapshot was preserved")]
    Cancelled,
    #[error("another process is indexing this repository; retry after it finishes")]
    IndexingBusy,
    #[error("source parsing failed; index was not changed")]
    Parse(#[from] contextforge_parser::Error),
    #[error("unable to serialize syntax evidence")]
    Serialization(#[from] serde_json::Error),
    #[error("index changed concurrently; retry indexing")]
    Concurrent,
    #[error("search requires a current index; run contextforge index first")]
    MissingIndex,
    #[error("query must contain 1–256 non-control bytes, limit 1–100, offset 0–10000")]
    InvalidQuery,
    #[error("repository discovery or source validation failed")]
    Repository(#[from] contextforge_core::Error),
    #[error("index filesystem operation failed")]
    Filesystem(#[from] std::io::Error),
    #[error("index database operation failed; preserve metadata and check access or corruption")]
    Database(#[from] rusqlite::Error),
    #[error("index requires initialization; run contextforge init first")]
    NotInitialized,
    #[error(
        "inventory is truncated (1000 files / 10000 entries / depth 64); scope indexing with .contextforgeignore or config ignore_patterns, or raise limits deliberately; index was not changed"
    )]
    Truncated,
    #[error(
        "source snapshot exceeds the 64 MiB total input limit; scope indexing with ignore patterns or reduce per-file size; index was not changed"
    )]
    SnapshotTooLarge,
    #[error("unsupported or invalid index schema; index was not changed")]
    Schema,
    #[error("index belongs to a different repository")]
    Identity,
    #[error("index database or query exceeds resource limits")]
    ResourceLimit,
}

#[derive(Debug, Serialize)]
pub struct IndexReport {
    pub schema_version: u32,
    pub added: usize,
    pub modified: usize,
    pub unchanged: usize,
    pub deleted: usize,
    pub total_files: usize,
    /// Actual parser invocations, including speculative work before concurrent writers finish.
    pub parsed_files: usize,
    /// Files whose stored syntax contains errors or reaches an extraction limit.
    pub partial_files: u32,
    /// UTC ISO-8601 time this snapshot was committed (additive field).
    pub indexed_at: String,
}

#[derive(Debug, Serialize)]
pub struct IndexStatus {
    pub state: &'static str,
    pub schema_version: Option<u32>,
    pub files: u32,
    pub freshness: &'static str,
    /// UTC ISO-8601 commit time of the stored snapshot; `None` for indexes
    /// captured before metadata existed or after an explicit clear.
    pub indexed_at: Option<String>,
}

fn digest(bytes: &[u8]) -> String {
    format!("{:x}", Sha256::digest(bytes))
}

/// SHA-256 fingerprint of source bytes, identical to the value stored at index
/// capture. Desktop navigation uses it to decide whether current source still
/// matches a citation's captured snapshot.
pub fn fingerprint(bytes: &[u8]) -> String {
    digest(bytes)
}

fn identity(repository: &Repository) -> String {
    // Encoded native bytes preserve non-UTF-8 root identity without lossy conversion.
    digest(repository.root().as_os_str().as_encoded_bytes())
}

fn cache_directory(repository: &Repository) -> PathBuf {
    let configured = &repository.config.index_root;
    let base = if configured.is_absolute() {
        configured.clone()
    } else {
        repository.root().join(".contextforge").join(configured)
    };
    base.join(identity(repository))
}

fn validate_directory(path: &Path, create: bool) -> Result<bool, Error> {
    let mut current = PathBuf::new();
    for component in path.components() {
        current.push(component.as_os_str());
        // Prefixes such as C: are resolved by the following root component.
        if matches!(component, std::path::Component::Prefix(_)) {
            continue;
        }
        if !reject_link(&current, true)? {
            if !create {
                return Ok(false);
            }
            let builder = fs::DirBuilder::new();
            #[cfg(unix)]
            let builder = {
                use std::os::unix::fs::DirBuilderExt;
                let mut builder = builder;
                builder.mode(0o700);
                builder
            };
            match builder.create(&current) {
                Ok(()) => {}
                Err(error) if error.kind() == std::io::ErrorKind::AlreadyExists => {
                    reject_link(&current, true)?;
                }
                Err(error) => return Err(Error::Filesystem(error)),
            }
        }
    }
    Ok(true)
}

fn connection(repository: &Repository, write: bool) -> Result<Option<Connection>, Error> {
    let directory = cache_directory(repository);
    if !validate_directory(&directory, write)? {
        return Ok(None);
    }
    let path = directory.join("index.sqlite");
    let exists = reject_link(&path, false)?;
    if exists && fs::metadata(&path)?.len() > 512 * 1024 * 1024 {
        return Err(Error::ResourceLimit);
    }
    #[cfg(unix)]
    if exists {
        use std::os::unix::fs::MetadataExt;
        if fs::metadata(&path)?.nlink() != 1 {
            return Err(contextforge_core::Error::UnsafeMetadata.into());
        }
    }
    // SQLite rollback/journal sidecars must not redirect writes outside managed metadata.
    for name in [
        "index.sqlite-journal",
        "index.sqlite-wal",
        "index.sqlite-shm",
    ] {
        let sidecar = directory.join(name);
        if reject_link(&sidecar, false)? {
            let metadata = fs::metadata(&sidecar)?;
            if metadata.len() > 512 * 1024 * 1024 {
                return Err(Error::ResourceLimit);
            }
            #[cfg(unix)]
            {
                use std::os::unix::fs::MetadataExt;
                if metadata.nlink() != 1 {
                    return Err(contextforge_core::Error::UnsafeMetadata.into());
                }
            }
        }
    }
    if !exists && !write {
        return Ok(None);
    }
    let flags = if write {
        OpenFlags::SQLITE_OPEN_READ_WRITE | OpenFlags::SQLITE_OPEN_CREATE
    } else {
        OpenFlags::SQLITE_OPEN_READ_ONLY
    };
    let mut connection =
        Connection::open_with_flags(path, flags | OpenFlags::SQLITE_OPEN_NO_MUTEX)?;
    connection.busy_timeout(Duration::from_secs(2))?;
    // Bound SQL VM work in read-only requests. The budget belongs to the whole
    // connection, so issuing many individually cheap queries cannot reset it.
    if !write {
        let started = Instant::now();
        let mut callbacks = 0usize;
        connection.progress_handler(
            10_000,
            Some(move || {
                callbacks += 1;
                callbacks >= 10_000 || started.elapsed() >= Duration::from_secs(5)
            }),
        )?;
    }
    use rusqlite::limits::Limit;
    connection.set_limit(Limit::SQLITE_LIMIT_LENGTH, 32 * 1024 * 1024)?;
    connection.set_limit(Limit::SQLITE_LIMIT_SQL_LENGTH, 64 * 1024)?;
    connection.set_limit(Limit::SQLITE_LIMIT_ATTACHED, 0)?;
    connection.pragma_update(None, "trusted_schema", false)?;
    if write {
        let page_size: i64 = connection.pragma_query_value(None, "page_size", |row| row.get(0))?;
        if page_size <= 0 {
            return Err(Error::Schema);
        }
        connection.pragma_update(None, "max_page_count", 512 * 1024 * 1024 / page_size)?;
    }
    Ok(Some(connection))
}

/// Format Unix seconds as UTC ISO-8601 (`YYYY-MM-DDTHH:MM:SSZ`).
fn format_iso8601_utc(secs: u64) -> String {
    let days = (secs / 86_400) as i64;
    let day_secs = secs % 86_400;
    // Civil-from-days algorithm (Howard Hinnant), valid for proleptic Gregorian dates.
    let z = days + 719_468;
    let era = if z >= 0 { z } else { z - 146_096 } / 146_097;
    let doe = z - era * 146_097;
    let yoe = (doe - doe / 1_460 + doe / 36_524 - doe / 146_096) / 365;
    let mut year = yoe + era * 400;
    let doy = doe - (365 * yoe + yoe / 4 - yoe / 100);
    let mp = (5 * doy + 2) / 153;
    let day = doy - (153 * mp + 2) / 5 + 1;
    let month = if mp < 10 { mp + 3 } else { mp - 9 };
    if month <= 2 {
        year += 1;
    }
    format!(
        "{year:04}-{month:02}-{day:02}T{:02}:{:02}:{:02}Z",
        day_secs / 3_600,
        day_secs % 3_600 / 60,
        day_secs % 60
    )
}

fn now_iso8601_utc() -> String {
    let secs = std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map_or(0, |d| d.as_secs());
    format_iso8601_utc(secs)
}

pub(crate) fn meta_table_exists(connection: &Connection) -> Result<bool, Error> {
    let count: i64 = connection.query_row(
        "SELECT count(name) FROM sqlite_schema WHERE type = 'table' AND name = 'index_meta'",
        [],
        |row| row.get(0),
    )?;
    Ok(count > 0)
}

/// Stored snapshot commit time, when the optional metadata table exists.
pub(crate) fn read_indexed_at(connection: &Connection) -> Result<Option<String>, Error> {
    if !meta_table_exists(connection)? {
        return Ok(None);
    }
    let value: Option<String> = connection
        .query_row(
            "SELECT value FROM index_meta WHERE key = 'indexed_at'",
            [],
            |row| row.get(0),
        )
        .ok();
    Ok(value)
}

fn verify_schema(connection: &Connection, expected_identity: &str) -> Result<(), Error> {
    let version: u32 = connection.pragma_query_value(None, "user_version", |row| row.get(0))?;
    if !matches!(version, 1 | 2) {
        return Err(Error::Schema);
    }
    let stored: String = connection.query_row(
        "SELECT identity FROM repository WHERE singleton = 1",
        [],
        |row| row.get(0),
    )?;
    if stored != expected_identity {
        return Err(Error::Identity);
    }
    Ok(())
}

/// Read index metadata without creating directories, databases, or claiming source freshness.
pub fn status(repository: &Repository) -> Result<IndexStatus, Error> {
    let Some(connection) = connection(repository, false)? else {
        return Ok(IndexStatus {
            state: "missing",
            schema_version: None,
            files: 0,
            freshness: "not_checked",
            indexed_at: None,
        });
    };
    verify_schema(&connection, &identity(repository))?;
    let files = connection.query_row("SELECT count(path) FROM files", [], |row| row.get(0))?;
    Ok(IndexStatus {
        state: "ready",
        schema_version: Some(
            connection.pragma_query_value(None, "user_version", |row| row.get(0))?,
        ),
        files,
        freshness: "not_checked",
        indexed_at: read_indexed_at(&connection)?,
    })
}

/// Capture eligible source bytes, then atomically upsert changed files and remove obsolete ones.
/// All files are read/hashed to detect same-size and same-timestamp edits; only changes are written.
pub fn index(repository: &Repository) -> Result<IndexReport, Error> {
    index_with_rebuild(repository, false)
}

fn index_with_rebuild(repository: &Repository, rebuild: bool) -> Result<IndexReport, Error> {
    index_controlled(repository, rebuild, &mut |_, _, _| true)
}

/// Cooperative progress/cancellation; returning false rolls back any pending transaction.
/// An OS file lock coordinates writers across CLI, MCP and desktop processes.
pub fn index_controlled(
    repository: &Repository,
    rebuild: bool,
    progress: &mut impl FnMut(&'static str, usize, usize) -> bool,
) -> Result<IndexReport, Error> {
    if !repository.initialized {
        return Err(Error::NotInitialized);
    }
    let directory = cache_directory(repository);
    validate_directory(&directory, true)?;
    let lock_path = directory.join("index.lock");
    reject_link(&lock_path, false)?;
    let lock = fs::OpenOptions::new()
        .read(true)
        .write(true)
        .create(true)
        .truncate(false)
        .open(lock_path)?;
    let wait_started = Instant::now();
    loop {
        match lock.try_lock() {
            Ok(()) => break,
            Err(std::fs::TryLockError::WouldBlock) => {
                if !progress("waiting", 0, 0) {
                    return Err(Error::Cancelled);
                }
                if wait_started.elapsed() >= Duration::from_secs(5) {
                    return Err(Error::IndexingBusy);
                }
                std::thread::sleep(Duration::from_millis(20));
            }
            Err(std::fs::TryLockError::Error(error)) => return Err(Error::Filesystem(error)),
        }
    }
    if !progress("discovering", 0, 0) {
        return Err(Error::Cancelled);
    }
    // One read-once scan retains validated contents; the byte cap aborts the
    // scan itself so an oversized snapshot is never fully materialized.
    let mut snapshot_too_large = false;
    let scan = match repository.scan_sources(1000, &mut |collected, bytes| {
        if bytes > 64 * 1024 * 1024 {
            snapshot_too_large = true;
            return false;
        }
        progress("reading", collected, 0)
    }) {
        Ok(scan) => scan,
        Err(contextforge_core::Error::Cancelled) if snapshot_too_large => {
            return Err(Error::SnapshotTooLarge);
        }
        Err(contextforge_core::Error::Cancelled) => return Err(Error::Cancelled),
        Err(error) => return Err(error.into()),
    };
    if scan.truncated {
        return Err(Error::Truncated);
    }
    let total = scan.sources.len();
    let documents: Vec<Document> = scan
        .sources
        .into_iter()
        .map(|source| {
            let fingerprint = digest(source.content.as_bytes());
            (source.path, source.language, fingerprint, source.content)
        })
        .collect();
    let repository_identity = identity(repository);
    // Prepare syntax before taking the write lock. Unchanged schema-2 files are not reparsed.
    // A write-capable connection is necessary for SQLite hot-journal recovery after
    // an interrupted writer. This remains an explicitly requested index operation.
    let (anticipated, old_version) = if let Some(connection) = connection(repository, true)? {
        let version =
            connection.pragma_query_value(None, "user_version", |row| row.get::<_, u32>(0))?;
        if version == 0 {
            (BTreeMap::new(), 0)
        } else {
            verify_schema(&connection, &repository_identity)?;
            (fingerprints(&connection)?, version)
        }
    } else {
        (BTreeMap::new(), 0)
    };
    let mut prepared = BTreeMap::new();
    let needs_parse = |path: &str, fingerprint: &str| {
        rebuild
            || old_version != 2
            || anticipated.get(path).map(String::as_str) != Some(fingerprint)
    };
    // Parse in chunks between progress checks; large chunks fan out to worker
    // threads while outlines still land in the map keyed by path.
    const PARSE_CHUNK: usize = 64;
    let mut chunk_start = 0usize;
    while chunk_start < documents.len() {
        if !progress("parsing", chunk_start, total) {
            return Err(Error::Cancelled);
        }
        let chunk_end = (chunk_start + PARSE_CHUNK).min(documents.len());
        let targets: Vec<usize> = (chunk_start..chunk_end)
            .filter(|&index| {
                let (path, _, fingerprint, _) = &documents[index];
                needs_parse(path, fingerprint)
            })
            .collect();
        for (index, outline) in parse_targets(&documents, &targets, &repository_identity)? {
            prepared.insert(documents[index].0.clone(), outline);
        }
        chunk_start = chunk_end;
    }
    let mut connection = connection(repository, true)?.ok_or(Error::NotInitialized)?;
    let transaction = connection.transaction_with_behavior(TransactionBehavior::Immediate)?;
    let version: u32 = transaction.pragma_query_value(None, "user_version", |row| row.get(0))?;
    if version == 0 {
        let tables: i64 = transaction.query_row("SELECT count(name) FROM sqlite_schema WHERE type = 'table' AND name NOT LIKE 'sqlite_%'", [], |row| row.get(0))?;
        if tables != 0 {
            return Err(Error::Schema);
        }
        transaction.execute_batch("CREATE TABLE repository (singleton INTEGER PRIMARY KEY CHECK (singleton = 1), identity TEXT NOT NULL); CREATE TABLE files (path TEXT PRIMARY KEY, language TEXT NOT NULL, fingerprint TEXT NOT NULL, content TEXT NOT NULL, bytes INTEGER NOT NULL CHECK (bytes >= 0)); CREATE TABLE index_meta (key TEXT PRIMARY KEY, value TEXT NOT NULL); PRAGMA user_version = 1;")?;
        transaction.execute(
            "INSERT INTO repository (singleton, identity) VALUES (1, ?1)",
            [&repository_identity],
        )?;
    }
    verify_schema(&transaction, &repository_identity)?;
    let needs_migration: bool = transaction.pragma_query_value(None, "user_version", |row| {
        row.get::<_, u32>(0).map(|v| v == 1)
    })?;
    if needs_migration {
        derived::migrate(&transaction)?;
    }
    // Additive metadata for indexes captured before it existed; schema version unchanged.
    transaction.execute_batch(
        "CREATE TABLE IF NOT EXISTS index_meta (key TEXT PRIMARY KEY, value TEXT NOT NULL);",
    )?;
    let mut previous = fingerprints(&transaction)?;
    let mut report = IndexReport {
        schema_version: 2,
        added: 0,
        modified: 0,
        unchanged: 0,
        deleted: 0,
        total_files: documents.len(),
        parsed_files: prepared.len(),
        partial_files: 0,
        indexed_at: String::new(),
    };
    {
        // Rebuilds replace every derived row; clearing once here lets each file
        // insert fresh rows instead of deleting (including costly unindexed
        // FTS5 lookups by path) before inserting. A schema migration creates
        // empty derived tables, which is equivalent.
        let derived_cleared = needs_migration || rebuild;
        if rebuild && !needs_migration {
            transaction.execute_batch(
                "DELETE FROM symbols; DELETE FROM outlines; DELETE FROM source_fts;",
            )?;
        }
        let mut upsert = transaction.prepare("INSERT INTO files (path, language, fingerprint, content, bytes) VALUES (?1, ?2, ?3, ?4, ?5) ON CONFLICT(path) DO UPDATE SET language = excluded.language, fingerprint = excluded.fingerprint, content = excluded.content, bytes = excluded.bytes")?;
        for (position, (path, language, fingerprint, content)) in documents.into_iter().enumerate()
        {
            if !progress("writing", position, total) {
                return Err(Error::Cancelled);
            }
            let existed = previous.contains_key(&path);
            match previous.remove(&path) {
                Some(old) if old == fingerprint => {
                    report.unchanged += 1;
                    if needs_migration || rebuild {
                        let outline = prepared.remove(&path).ok_or(Error::Concurrent)?;
                        derived::replace(&transaction, &path, &content, &outline, false)?;
                    }
                    continue;
                }
                Some(_) => report.modified += 1,
                None => report.added += 1,
            }
            // Source reads are capped at 16 MiB, safely below SQLite's signed integer range.
            upsert.execute(params![
                path,
                language,
                fingerprint,
                content,
                content.len() as i64
            ])?;
            let outline = prepared.remove(&path).ok_or(Error::Concurrent)?;
            // Brand-new paths have no derived rows to delete; skipping the
            // deletes avoids an unindexed FTS5 scan per added file.
            derived::replace(
                &transaction,
                &path,
                &content,
                &outline,
                existed && !derived_cleared,
            )?;
        }
        let mut delete = transaction.prepare("DELETE FROM files WHERE path = ?1")?;
        for path in previous.keys() {
            derived::delete(&transaction, path)?;
            delete.execute([path])?;
            report.deleted += 1;
        }
    }
    report.partial_files = transaction.query_row(
        "SELECT count(path) FROM outlines WHERE partial = 1",
        [],
        |row| row.get(0),
    )?;
    if !progress("committing", total, total) {
        return Err(Error::Cancelled);
    }
    report.indexed_at = now_iso8601_utc();
    transaction.execute(
        "INSERT INTO index_meta (key, value) VALUES ('indexed_at', ?1) ON CONFLICT(key) DO UPDATE SET value = excluded.value",
        [&report.indexed_at],
    )?;
    transaction.execute(
        "INSERT INTO index_meta (key, value) VALUES ('indexed_files', ?1) ON CONFLICT(key) DO UPDATE SET value = excluded.value",
        [report.total_files.to_string()],
    )?;
    transaction.commit()?;
    Ok(report)
}

fn fingerprints(connection: &Connection) -> Result<BTreeMap<String, String>, Error> {
    let mut statement = connection.prepare("SELECT path, fingerprint FROM files ORDER BY path")?;
    let records = statement.query_map([], |row| Ok((row.get(0)?, row.get(1)?)))?;
    Ok(records.collect::<Result<BTreeMap<_, _>, _>>()?)
}

/// One captured source document: path, language, fingerprint, content.
type Document = (String, &'static str, String, String);

/// Parse the documents at `targets` indices, in target order. Small batches
/// parse inline; larger batches split across worker threads, each owning its
/// Tree-sitter parsers, for identical outlines at higher throughput.
fn parse_targets(
    documents: &[Document],
    targets: &[usize],
    repository_identity: &str,
) -> Result<Vec<(usize, contextforge_parser::Outline)>, Error> {
    let parse_one = |index: usize| {
        let (path, _, fingerprint, content) = &documents[index];
        (
            index,
            contextforge_parser::parse_source_with_fingerprint(
                repository_identity,
                path,
                content,
                1000,
                fingerprint,
            ),
        )
    };
    let workers = if targets.len() >= 32 {
        std::thread::available_parallelism()
            .map(|count| count.get().min(8))
            .unwrap_or(1)
    } else {
        1
    };
    if workers <= 1 {
        return targets
            .iter()
            .map(|&index| {
                parse_one(index)
                    .1
                    .map(|outline| (index, outline))
                    .map_err(Error::Parse)
            })
            .collect();
    }
    let group_size = targets.len().div_ceil(workers);
    let groups: Vec<&[usize]> = targets.chunks(group_size).collect();
    let grouped = std::thread::scope(|scope| {
        let mut handles = Vec::with_capacity(groups.len());
        for group in groups {
            handles.push(scope.spawn(move || {
                group
                    .iter()
                    .map(|&index| parse_one(index))
                    .collect::<Vec<_>>()
            }));
        }
        handles
            .into_iter()
            .map(|handle| handle.join())
            .collect::<Vec<_>>()
    });
    let mut parsed = Vec::with_capacity(targets.len());
    for group in grouped {
        let group = group.map_err(|_| Error::Parse(contextforge_parser::Error::Grammar))?;
        for (index, result) in group {
            parsed.push((index, result?));
        }
    }
    Ok(parsed)
}

#[cfg(test)]
mod tests {
    use super::format_iso8601_utc;

    #[test]
    fn iso8601_utc_formats_known_timestamps() {
        assert_eq!(format_iso8601_utc(0), "1970-01-01T00:00:00Z");
        assert_eq!(format_iso8601_utc(1_700_000_000), "2023-11-14T22:13:20Z");
        // Leap day.
        assert_eq!(format_iso8601_utc(1_709_164_800), "2024-02-29T00:00:00Z");
    }
}
