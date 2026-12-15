import { useEffect, useRef, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { Search as SearchIcon, Copy, ArrowRight } from "lucide-react";
import { api } from "../lib/api";
import type {
  Citation,
  Hit,
  IndexFreshness,
  SearchFilters,
} from "../lib/types";
import {
  Code,
  Empty,
  Evidence,
  Failure,
  Notice,
  Pending,
} from "../components/common";

function hitCitation(hit: Hit): Citation {
  return {
    path: hit.path,
    startLine: hit.span.start_line,
    endLine: hit.span.end_line,
    fingerprint: hit.fingerprint,
    snippet: hit.snippet,
    sourceKind: "search",
  };
}

const RECENT_KEY = "contextforge.recent-searches";

function loadRecents(): string[] {
  try {
    const parsed: unknown = JSON.parse(
      localStorage.getItem(RECENT_KEY) ?? "[]",
    );
    return Array.isArray(parsed)
      ? parsed
          .filter((value): value is string => typeof value === "string")
          .slice(0, 5)
      : [];
  } catch {
    return [];
  }
}

const freshnessMessages: Record<IndexFreshness, string> = {
  missing: "No captured index. Index this repository to search it.",
  validated_at_read:
    "The index matched eligible source files at the last check.",
  stale: "The index is stale. Search results may omit recent changes.",
};

export function Search({
  id,
  onOpen,
  onIndex,
  indexPending,
}: {
  id: number;
  onOpen: (citation: Citation) => void;
  onIndex: () => void;
  indexPending: boolean;
}) {
  const [query, setQuery] = useState("");
  const [debounced, setDebounced] = useState("");
  const [offset, setOffset] = useState(0);
  const [copiedKey, setCopiedKey] = useState<string | null>(null);
  const [checkRequested, setCheckRequested] = useState(true);
  const [pathFilter, setPathFilter] = useState("");
  const [languageFilter, setLanguageFilter] = useState("");
  const [kindFilter, setKindFilter] = useState("");
  const [appliedFilters, setAppliedFilters] = useState<SearchFilters>({});
  const [recents, setRecents] = useState<string[]>(loadRecents);
  const input = useRef<HTMLInputElement>(null);
  useEffect(() => {
    const timer = setTimeout(() => {
      setDebounced(query.trim());
      setOffset(0);
      setAppliedFilters({
        path: pathFilter.trim() || undefined,
        language: languageFilter || undefined,
        kind: kindFilter.trim() || undefined,
      });
    }, 250);
    return () => clearTimeout(timer);
  }, [query, pathFilter, languageFilter, kindFilter]);
  useEffect(() => {
    setCopiedKey(null);
  }, [debounced]);
  useEffect(() => {
    input.current?.focus();
  }, []);
  const result = useQuery({
    queryKey: ["search", id, debounced, offset, appliedFilters],
    queryFn: () => api.search(id, debounced, offset, appliedFilters),
    enabled: debounced.length > 0,
  });
  useEffect(() => {
    if (result.data && debounced) {
      setRecents((previous) => {
        const next = [
          debounced,
          ...previous.filter((value) => value !== debounced),
        ].slice(0, 5);
        try {
          localStorage.setItem(RECENT_KEY, JSON.stringify(next));
        } catch {
          // Storage unavailable (private mode); recents stay in memory.
        }
        return next;
      });
    }
  }, [result.data, debounced]);
  const freshness = useQuery({
    queryKey: ["index-freshness", id],
    queryFn: () => api.checkIndexFreshness(id),
    enabled: checkRequested,
    staleTime: 60_000,
    refetchOnWindowFocus: false,
    refetchOnReconnect: false,
    retry: false,
  });
  const checkedState =
    checkRequested && !freshness.error ? freshness.data : undefined;
  return (
    <section>
      <div className="search-box">
        <SearchIcon size={21} />
        <input
          ref={input}
          aria-label="Search code"
          placeholder="Search a symbol, file, or phrase…"
          maxLength={256}
          value={query}
          onChange={(e) => setQuery(e.target.value)}
        />
        <kbd>Ctrl+K commands</kbd>
      </div>
      <div className="toolbar search-filters">
        <label className="grow">
          Path contains
          <input
            aria-label="Filter by path"
            placeholder="e.g. src/auth"
            maxLength={256}
            value={pathFilter}
            onChange={(e) => setPathFilter(e.target.value)}
          />
        </label>
        <label>
          Language
          <select
            aria-label="Filter by language"
            value={languageFilter}
            onChange={(e) => setLanguageFilter(e.target.value)}
          >
            <option value="">Any language</option>
            <option value="rust">Rust</option>
            <option value="python">Python</option>
            <option value="typescript">TypeScript</option>
            <option value="javascript">JavaScript</option>
            <option value="go">Go</option>
          </select>
        </label>
        <label>
          Symbol kind
          <input
            aria-label="Filter by symbol kind"
            placeholder="e.g. function"
            maxLength={64}
            value={kindFilter}
            onChange={(e) => setKindFilter(e.target.value)}
          />
        </label>
        {(appliedFilters.path ||
          appliedFilters.language ||
          appliedFilters.kind) && <span className="badge">Filters on</span>}
      </div>
      {!debounced && recents.length > 0 && (
        <div className="row">
          <span className="small muted">Recent:</span>
          {recents.map((recent) => (
            <button
              className="small"
              key={recent}
              onClick={() => setQuery(recent)}
            >
              {recent}
            </button>
          ))}
        </div>
      )}
      <Notice>
        Exact symbols → file names → symbol prefixes → full-text relevance. All
        retrieval runs locally.
      </Notice>
      <article className="card">
        <div className="row spread">
          <span className="small" role="status">
            {freshness.isFetching
              ? "Checking index freshness…"
              : checkedState
                ? freshnessMessages[checkedState]
                : "Index freshness unchecked"}
          </span>
          <div className="row">
            <button
              className="small"
              disabled={freshness.isFetching || indexPending}
              onClick={() => {
                if (checkRequested) void freshness.refetch();
                else setCheckRequested(true);
              }}
            >
              {checkRequested ? "Recheck freshness" : "Check freshness"}
            </button>
            {(checkedState === "stale" || checkedState === "missing") && (
              <button
                className="small"
                disabled={freshness.isFetching || indexPending}
                onClick={onIndex}
              >
                {checkedState === "stale" ? "Reindex" : "Index repository"}
              </button>
            )}
          </div>
        </div>
        {checkRequested && freshness.error && (
          <Failure error={freshness.error} />
        )}
      </article>
      {result.isFetching && <Pending />}
      {result.error && (
        <Failure error={result.error} retry={() => void result.refetch()} />
      )}
      {!debounced && (
        <Empty title="Your codebase, within reach">
          Search captured source with file and line citations. Index the
          repository first.
        </Empty>
      )}
      {result.data && (
        <>
          <div className="section-label">
            {result.data.results.length} results · captured snapshot
          </div>
          {result.data.results.length === 0 && (
            <Empty title="No matches">
              Try a symbol name, a filename or a shorter phrase.
            </Empty>
          )}
          <div className="results">
            {result.data.results.map((hit, i) => (
              <article className="card result" key={`${hit.path}-${i}`}>
                <div className="row spread">
                  <Evidence citation={hitCitation(hit)} onOpen={onOpen} />
                  <span className="badge">{hit.method}</span>
                </div>
                <h3>
                  {hit.symbol ?? hit.path.split("/").pop()}{" "}
                  <span className="muted small">{hit.kind}</span>
                </h3>
                <Code text={hit.snippet} start={hit.span.start_line} />
                {hit.snippet_truncated && (
                  <Notice>Snippet clipped by the backend.</Notice>
                )}
                <div className="row">
                  <button
                    className="small"
                    onClick={() => {
                      void navigator.clipboard
                        .writeText(
                          `${hit.path}:${hit.span.start_line}\n\n${hit.snippet}`,
                        )
                        .then(() =>
                          setCopiedKey(
                            `${hit.path}:${hit.span.start_line}:${i}`,
                          ),
                        );
                    }}
                  >
                    <Copy size={13} /> Copy result
                  </button>
                  {copiedKey === `${hit.path}:${hit.span.start_line}:${i}` && (
                    <span role="status">Copied</span>
                  )}
                  <button
                    className="small"
                    onClick={() => onOpen(hitCitation(hit))}
                  >
                    View source <ArrowRight size={13} />
                  </button>
                </div>
              </article>
            ))}
          </div>
          <div className="row">
            <button
              disabled={offset === 0}
              onClick={() => setOffset(Math.max(0, offset - 30))}
            >
              Previous
            </button>
            <button
              disabled={result.data.next_offset === null}
              onClick={() => setOffset(result.data?.next_offset ?? offset)}
            >
              Next results
            </button>
          </div>
        </>
      )}
    </section>
  );
}
