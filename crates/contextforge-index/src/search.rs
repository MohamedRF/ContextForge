//! Deterministic cited retrieval from an explicitly captured index snapshot.
use crate::{Error, connection, identity, verify_schema};
use contextforge_core::Repository;
use contextforge_parser::Span;
use rusqlite::{ToSql, params_from_iter};
use serde::Serialize;
use std::collections::{BTreeMap, BTreeSet};

/// Optional post-retrieval filters applied inside the shared Rust search.
/// Defaults (all `None`) preserve the existing unfiltered ranking and contracts.
#[derive(Debug, Clone, Default)]
pub struct Filters {
    /// Case-insensitive path substring (1–256 bytes, no control characters).
    pub path: Option<String>,
    /// Exact source language: rust, python, typescript, javascript or go.
    pub language: Option<String>,
    /// Exact symbol kind (only symbol hits carry a kind).
    pub kind: Option<String>,
}

impl Filters {
    fn validate(&self) -> Result<(), Error> {
        if let Some(path) = &self.path
            && (path.is_empty() || path.len() > 256 || path.chars().any(char::is_control))
        {
            return Err(Error::InvalidQuery);
        }
        if let Some(language) = &self.language
            && !matches!(
                language.as_str(),
                "rust" | "python" | "typescript" | "javascript" | "go"
            )
        {
            return Err(Error::InvalidQuery);
        }
        if let Some(kind) = &self.kind
            && (kind.is_empty() || kind.len() > 64 || kind.chars().any(char::is_control))
        {
            return Err(Error::InvalidQuery);
        }
        Ok(())
    }
}

/// Search hit. Snippets are clipped evidence from the stored source fingerprint.
#[derive(Debug, Serialize)]
pub struct SearchHit {
    pub path: String,
    pub symbol: Option<String>,
    pub kind: Option<String>,
    pub span: Span,
    pub snippet: String,
    pub snippet_truncated: bool,
    pub method: &'static str,
    pub rank_tier: u8,
    pub fingerprint: String,
    pub contains_errors: Option<bool>,
    #[serde(skip)]
    matched_excerpt: Option<String>,
}

#[derive(Debug, Serialize)]
pub struct SearchResults {
    pub query: String,
    pub results: Vec<SearchHit>,
    pub offset: usize,
    pub next_offset: Option<usize>,
    pub truncated: bool,
    pub freshness: &'static str,
    pub symbol_coverage: &'static str,
}

/// Literal exact/prefix symbol, exact path/basename and FTS5 phrase search.
/// Tier order is exact symbol/qualified name, filename, prefix symbol, then BM25.
pub fn search(
    repository: &Repository,
    query: &str,
    limit: usize,
    offset: usize,
) -> Result<SearchResults, Error> {
    search_filtered(repository, query, limit, offset, &Filters::default())
}

/// Search with optional path/language/symbol-kind filters. Defaults preserve the
/// unfiltered ranking; a `kind` filter restricts results to symbol hits.
pub fn search_filtered(
    repository: &Repository,
    query: &str,
    limit: usize,
    offset: usize,
    filters: &Filters,
) -> Result<SearchResults, Error> {
    if query.chars().any(char::is_control) {
        return Err(Error::InvalidQuery);
    }
    let query = query.trim();
    if query.is_empty() || query.len() > 256 || !(1..=100).contains(&limit) || offset > 10_000 {
        return Err(Error::InvalidQuery);
    }
    filters.validate()?;
    let mut connection = connection(repository, false)?.ok_or(Error::MissingIndex)?;
    // One read transaction keeps candidates and evidence on the same captured snapshot.
    let transaction = connection.transaction()?;
    verify_schema(&transaction, &identity(repository))?;
    let version: u32 = transaction.pragma_query_value(None, "user_version", |row| row.get(0))?;
    if version != 2 {
        return Err(Error::MissingIndex);
    }
    search_snapshot(&transaction, query, limit, offset, filters)
}

/// Shared retrieval inside a caller-owned read transaction.
pub(crate) fn search_snapshot(
    transaction: &rusqlite::Connection,
    query: &str,
    limit: usize,
    offset: usize,
    filters: &Filters,
) -> Result<SearchResults, Error> {
    let cap = offset + limit + 1;
    let mut hits = symbol_hits(transaction, query, cap, filters)?;
    // A symbol-kind filter excludes file-level hits, which carry no kind.
    if filters.kind.is_none() {
        hits.extend(filename_hits(transaction, query, cap, filters)?);
        hits.extend(fts_hits(transaction, query, cap, filters)?);
    }
    // Stable sort retains BM25 order inside tier 3; other tiers already have path/byte order.
    hits.sort_by_key(|hit| hit.rank_tier);
    let mut seen = BTreeSet::new();
    hits.retain(|hit| seen.insert((hit.path.clone(), hit.symbol.clone(), hit.span.start_byte)));
    let truncated = hits.len() > offset + limit;
    let mut results: Vec<_> = hits.into_iter().skip(offset).take(limit).collect();
    attach_evidence(transaction, &mut results)?;
    Ok(SearchResults {
        query: query.to_owned(),
        results,
        offset,
        next_offset: (truncated && offset + limit <= 10_000).then_some(offset + limit),
        truncated,
        freshness: "snapshot_not_checked",
        symbol_coverage: "bounded_syntax_per_file",
    })
}

/// Build filter clauses using auto-numbered `?` placeholders. Returns the SQL
/// suffix (including a leading ` AND ...` when non-empty) and the filter
/// parameters in the order the `?` placeholders appear.
fn filter_clause(
    filters: &Filters,
    path_column: &str,
    language_column: Option<&str>,
    kind_column: Option<&str>,
) -> (String, Vec<Box<dyn ToSql>>) {
    let mut clauses = Vec::new();
    let mut params: Vec<Box<dyn ToSql>> = Vec::new();
    if let Some(path) = &filters.path {
        clauses.push(format!("{path_column} LIKE '%' || ? || '%'"));
        params.push(Box::new(path.clone()));
    }
    if let Some(language) = &filters.language
        && let Some(column) = language_column
    {
        clauses.push(format!("{column} = ?"));
        params.push(Box::new(language.clone()));
    }
    if let Some(kind) = &filters.kind
        && let Some(column) = kind_column
    {
        clauses.push(format!("{column} = ?"));
        params.push(Box::new(kind.clone()));
    }
    let suffix = if clauses.is_empty() {
        String::new()
    } else {
        format!(" AND {}", clauses.join(" AND "))
    };
    (suffix, params)
}

fn file_hit(path: String, fingerprint: String, method: &'static str, rank_tier: u8) -> SearchHit {
    SearchHit {
        path,
        fingerprint,
        method,
        rank_tier,
        symbol: None,
        kind: None,
        span: Span {
            start_line: 1,
            end_line: 1,
            start_byte: 0,
            end_byte: 0,
        },
        snippet: String::new(),
        snippet_truncated: false,
        contains_errors: None,
        matched_excerpt: None,
    }
}

fn symbol_hits(
    transaction: &rusqlite::Connection,
    query: &str,
    cap: usize,
    filters: &Filters,
) -> Result<Vec<SearchHit>, Error> {
    let (suffix, filter_params) =
        filter_clause(filters, "f.path", Some("f.language"), Some("s.kind"));
    // Query appears twice in the CASE and four times in the WHERE clause. The
    // OR group is parenthesized so an appended filter applies to every hit.
    let sql = format!(
        "SELECT s.path,s.name,s.kind,s.start_line,s.end_line,s.start_byte,s.end_byte,s.contains_errors,f.fingerprint,CASE WHEN s.name = ? OR s.qualified_name = ? THEN 0 ELSE 2 END AS tier FROM symbols s JOIN files f ON f.path=s.path WHERE (s.name = ? OR s.qualified_name = ? OR substr(s.name,1,length(?)) = ?){suffix} ORDER BY tier,s.path,s.start_byte,s.id LIMIT ?"
    );
    let mut params: Vec<Box<dyn ToSql>> = Vec::new();
    for _ in 0..6 {
        params.push(Box::new(query.to_string()));
    }
    params.extend(filter_params);
    params.push(Box::new(cap as i64));
    let mut statement = transaction.prepare(&sql)?;
    let mut hits = Vec::new();
    let rows = statement.query_map(params_from_iter(params), |row| {
        let tier: u8 = row.get(9)?;
        Ok(SearchHit {
            path: row.get(0)?,
            symbol: Some(row.get(1)?),
            kind: Some(row.get(2)?),
            span: Span {
                start_line: row.get::<_, u32>(3)? as usize,
                end_line: row.get::<_, u32>(4)? as usize,
                start_byte: row.get::<_, u32>(5)? as usize,
                end_byte: row.get::<_, u32>(6)? as usize,
            },
            contains_errors: Some(row.get(7)?),
            fingerprint: row.get(8)?,
            snippet: String::new(),
            snippet_truncated: false,
            matched_excerpt: None,
            rank_tier: tier,
            method: if tier == 0 {
                "exact_symbol"
            } else {
                "prefix_symbol"
            },
        })
    })?;
    hits.extend(rows.collect::<Result<Vec<_>, _>>()?);
    Ok(hits)
}

fn filename_hits(
    transaction: &rusqlite::Connection,
    query: &str,
    cap: usize,
    filters: &Filters,
) -> Result<Vec<SearchHit>, Error> {
    let (suffix, filter_params) = filter_clause(filters, "path", Some("language"), None);
    // Query appears three times; the OR group is parenthesized for the filter.
    let sql = format!(
        "SELECT path,fingerprint FROM files WHERE (path = ? OR substr(path,-length(?)-1) = '/' || ?){suffix} ORDER BY path LIMIT ?"
    );
    let mut params: Vec<Box<dyn ToSql>> = Vec::new();
    for _ in 0..3 {
        params.push(Box::new(query.to_string()));
    }
    params.extend(filter_params);
    params.push(Box::new(cap as i64));
    let mut statement = transaction.prepare(&sql)?;
    let mut hits = Vec::new();
    let rows = statement.query_map(params_from_iter(params), |row| {
        Ok((row.get::<_, String>(0)?, row.get::<_, String>(1)?))
    })?;
    for row in rows {
        let (path, fingerprint) = row?;
        hits.push(file_hit(path, fingerprint, "exact_filename", 1));
    }
    Ok(hits)
}

fn fts_hits(
    transaction: &rusqlite::Connection,
    query: &str,
    cap: usize,
    filters: &Filters,
) -> Result<Vec<SearchHit>, Error> {
    // Quoted literal phrase: operators, quotes and punctuation cannot become FTS syntax.
    let literal = format!("\"{}\"", query.replace('"', "\"\""));
    let (suffix, filter_params) = filter_clause(filters, "f.path", Some("f.language"), None);
    let sql = format!(
        "SELECT source_fts.path,f.fingerprint,snippet(source_fts,1,'','','',32) FROM source_fts JOIN files f ON f.path=source_fts.path WHERE source_fts MATCH ?{suffix} ORDER BY bm25(source_fts),source_fts.path LIMIT ?"
    );
    let mut params: Vec<Box<dyn ToSql>> = vec![Box::new(literal)];
    params.extend(filter_params);
    params.push(Box::new(cap as i64));
    let mut statement = transaction.prepare(&sql)?;
    let mut hits = Vec::new();
    let rows = statement.query_map(params_from_iter(params), |row| {
        Ok((
            row.get::<_, String>(0)?,
            row.get::<_, String>(1)?,
            row.get::<_, String>(2)?,
        ))
    })?;
    for row in rows {
        let (path, fingerprint, excerpt) = row?;
        let mut hit = file_hit(path, fingerprint, "fts5", 3);
        hit.matched_excerpt = Some(excerpt);
        hits.push(hit);
    }
    Ok(hits)
}

fn attach_evidence(
    transaction: &rusqlite::Connection,
    results: &mut [SearchHit],
) -> Result<(), Error> {
    // Fetch only evidence needed for this page. Source bytes are bounded at index capture.
    let paths: Vec<_> = results.iter().map(|hit| &hit.path).collect();
    let mut source_query = transaction.prepare("SELECT path,content FROM files WHERE path IN (SELECT value FROM json_each(?1)) ORDER BY path")?;
    let sources = source_query
        .query_map([serde_json::to_string(&paths)?], |row| {
            Ok((row.get::<_, String>(0)?, row.get::<_, String>(1)?))
        })?
        .collect::<Result<BTreeMap<_, _>, _>>()?;
    for hit in results {
        let content = sources.get(&hit.path).ok_or(Error::Schema)?;
        let evidence = if hit.symbol.is_some() {
            content
                .get(hit.span.start_byte..hit.span.end_byte)
                .ok_or(Error::Schema)?
        } else {
            let excerpt = hit
                .matched_excerpt
                .as_deref()
                .unwrap_or_else(|| content.split_inclusive('\n').next().unwrap_or(""));
            let byte = content.find(excerpt).ok_or(Error::Schema)?;
            let end_byte = byte + excerpt.len();
            let line_at =
                |position| content[..position].bytes().filter(|b| *b == b'\n').count() + 1;
            hit.span = Span {
                start_line: line_at(byte),
                end_line: if end_byte > byte {
                    line_at(end_byte - 1)
                } else {
                    line_at(byte)
                },
                start_byte: byte,
                end_byte,
            };
            &content[byte..end_byte]
        };
        hit.snippet = evidence.chars().take(512).collect();
        hit.snippet_truncated = hit.snippet.len() < evidence.len();
    }
    Ok(())
}
