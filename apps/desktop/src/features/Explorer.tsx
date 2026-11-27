import { useEffect, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { FileCode2 } from "lucide-react";
import { api } from "../lib/api";
import { Code, Empty, Failure, Notice, Pending } from "../components/common";
import type { Citation } from "../lib/types";

type CitationState = "file" | "match" | "edited" | "deleted";

const stateLabels: Record<CitationState, string> = {
  file: "Current source · read only",
  match: "Current source · matches citation",
  edited: "Current source · differs from citation",
  deleted: "Source unavailable · captured evidence",
};

export function Explorer({
  id,
  citation,
  onOpen,
}: {
  id: number;
  citation: Citation | null;
  onOpen: (citation: Citation) => void;
}) {
  // Local active citation so a file-list click can drop the captured context.
  const [active, setActive] = useState<Citation | null>(citation);
  const [offset, setOffset] = useState(0);
  useEffect(() => {
    setActive(citation);
    setOffset(citation?.startLine ? Math.max(0, citation.startLine - 1) : 0);
  }, [citation]);
  const path = active?.path ?? "";
  const [filter, setFilter] = useState("");
  const files = useQuery({
    queryKey: ["files", id],
    queryFn: () => api.files(id),
  });
  const source = useQuery({
    queryKey: ["preview", id, path, offset],
    queryFn: () => api.preview(id, path, offset),
    enabled: path.length > 0,
    retry: false,
  });

  // Decide whether current source still matches the captured citation.
  const captured = active?.fingerprint ? active : undefined;
  let state: CitationState = "file";
  if (captured) {
    if (source.isError) state = "deleted";
    else if (source.data && source.data.fingerprint === captured.fingerprint)
      state = "match";
    else if (source.data) state = "edited";
  }
  const highlight =
    state === "match" && captured?.startLine
      ? {
          start: captured.startLine,
          end: captured.endLine ?? captured.startLine,
        }
      : undefined;

  function openFile(next: string) {
    setActive({ path: next, sourceKind: "file" });
    setOffset(0);
    onOpen({ path: next, sourceKind: "file" });
  }

  return (
    <div className="explorer">
      <aside className="file-panel">
        <label className="section-label" htmlFor="file-filter">
          REPOSITORY FILES
        </label>
        <input
          id="file-filter"
          placeholder="Filter paths…"
          value={filter}
          onChange={(e) => setFilter(e.target.value)}
        />
        {files.isPending && <Pending />}
        {files.error && <Failure error={files.error} />}
        {files.data?.truncated && (
          <Notice>
            File map limited at{" "}
            {files.data.truncation_reason ?? "a discovery limit"}. Scope
            indexing with ignore patterns.
          </Notice>
        )}
        <div className="file-list">
          {files.data?.files
            .filter((file) =>
              file.path.toLowerCase().includes(filter.toLowerCase()),
            )
            .map((file) => (
              <button
                key={file.path}
                className={path === file.path ? "file active" : "file"}
                title={file.path}
                onClick={() => openFile(file.path)}
              >
                <FileCode2 size={14} />
                {file.path}
              </button>
            ))}
        </div>
      </aside>
      <section className="source-panel">
        {!path && (
          <Empty title="Explore source evidence">
            Choose a file to inspect its current source and syntax outline.
          </Empty>
        )}
        {path && (
          <div className="row spread">
            <h3 className="mono">{path}</h3>
            <span className="badge">{stateLabels[state]}</span>
          </div>
        )}
        {captured && state !== "match" && (
          <Notice>
            {state === "deleted"
              ? "This file is no longer available in the repository, so only the captured evidence below can be shown."
              : "The current file has changed since this evidence was captured. The captured snapshot is shown below; open the current source to review the difference."}
          </Notice>
        )}
        {captured && state !== "match" && captured.snippet && (
          <div className="card">
            <div className="section-label">
              Captured evidence · {captured.sourceKind}
              {captured.fingerprint
                ? ` · ${captured.fingerprint.slice(0, 12)}`
                : ""}
            </div>
            <Code text={captured.snippet} start={captured.startLine ?? 1} />
          </div>
        )}
        {source.isFetching && <Pending />}
        {source.isError && state !== "deleted" && (
          <Failure error={source.error} retry={() => void source.refetch()} />
        )}
        {source.data && (
          <>
            <div className="symbol-outline">
              {source.data.outline.symbols.map((symbol) => (
                <button
                  className="small"
                  key={symbol.id}
                  onClick={() =>
                    setOffset(Math.max(0, symbol.span.start_line - 1))
                  }
                >
                  {symbol.kind} <strong>{symbol.name}</strong>{" "}
                  <span className="muted">:{symbol.span.start_line}</span>
                </button>
              ))}
            </div>
            {(source.data.outline.has_errors ||
              source.data.outline.truncated) && (
              <Notice>
                Syntax is partial or capped. Relationships may be incomplete.
              </Notice>
            )}
            <Code
              text={source.data.text}
              start={offset + 1}
              highlight={highlight}
            />
            <div className="row">
              <button
                disabled={offset === 0}
                onClick={() => setOffset(Math.max(0, offset - 200))}
              >
                Previous lines
              </button>
              <span className="muted small">
                Lines {offset + 1}–{offset + source.data.lines}
              </span>
              <button
                disabled={!source.data.has_more || source.data.lines === 0}
                onClick={() => setOffset(offset + (source.data?.lines ?? 0))}
              >
                Next lines
              </button>
            </div>
            <details>
              <summary>
                Imports, exports and syntax occurrences (
                {source.data.outline.occurrences.length})
              </summary>
              {source.data.outline.occurrences.map((item, i) => (
                <p className="mono small" key={i}>
                  {item.kind} · {item.text} · line {item.span.start_line}
                </p>
              ))}
            </details>
          </>
        )}
      </section>
    </div>
  );
}
