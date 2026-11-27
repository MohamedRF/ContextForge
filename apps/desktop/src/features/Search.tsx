import { useEffect, useRef, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { Search as SearchIcon, Copy, ArrowRight } from "lucide-react";
import { api } from "../lib/api";
import type { Citation, Hit, IndexFreshness } from "../lib/types";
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
  const [copied, setCopied] = useState(false);
  const [checkRequested, setCheckRequested] = useState(false);
  const input = useRef<HTMLInputElement>(null);
  useEffect(() => {
    const timer = setTimeout(() => {
      setDebounced(query.trim());
      setOffset(0);
    }, 250);
    return () => clearTimeout(timer);
  }, [query]);
  useEffect(() => {
    input.current?.focus();
  }, []);
  const result = useQuery({
    queryKey: ["search", id, debounced, offset],
    queryFn: () => api.search(id, debounced, offset),
    enabled: debounced.length > 0,
  });
  const freshness = useQuery({
    queryKey: ["index-freshness", id],
    queryFn: () => api.checkIndexFreshness(id),
    enabled: checkRequested,
    staleTime: 0,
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
        <kbd>⌘ / Ctrl K</kbd>
      </div>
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
              Check freshness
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
                        .then(() => setCopied(true));
                    }}
                  >
                    <Copy size={13} /> Copy result
                  </button>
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
            {copied && <span role="status">Copied</span>}
          </div>
        </>
      )}
    </section>
  );
}
