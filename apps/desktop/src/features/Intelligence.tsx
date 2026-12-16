import { useEffect, useRef, useState } from "react";
import { useMutation, useQuery } from "@tanstack/react-query";
import { api } from "../lib/api";
import {
  Code,
  Empty,
  Evidence,
  Failure,
  Notice,
  Pending,
} from "../components/common";
import type { Citation, ContextPackage, Graph, Visit } from "../lib/types";

export function Dependencies({
  id,
  onOpen,
}: {
  id: number;
  onOpen: (citation: Citation) => void;
}) {
  const [selector, setSelector] = useState("");
  const [incoming, setIncoming] = useState(false);
  const [depth, setDepth] = useState(2);
  const [selected, setSelected] = useState<string | null>(null);
  const [suggestionOpen, setSuggestionOpen] = useState(false);
  const [debouncedSelector, setDebouncedSelector] = useState("");
  const graph = useMutation({
    mutationFn: (variables: {
      selector: string;
      incoming: boolean;
      depth: number;
    }) =>
      api.graph(id, variables.selector, variables.incoming, variables.depth),
  });
  useEffect(() => {
    const timer = setTimeout(() => setDebouncedSelector(selector.trim()), 250);
    return () => clearTimeout(timer);
  }, [selector]);
  const suggestions = useQuery({
    queryKey: ["graph-suggestions", id, debouncedSelector],
    queryFn: () => api.search(id, debouncedSelector, 0),
    enabled:
      suggestionOpen &&
      debouncedSelector.length >= 2 &&
      debouncedSelector.length <= 256,
    retry: false,
  });
  const suggestionValues = [
    ...new Map(
      (suggestions.data?.results ?? []).map((hit) => [
        hit.symbol ?? hit.path,
        hit,
      ]),
    ).values(),
  ].slice(0, 8);
  function selectSuggestion(value: string) {
    setSelector(value);
    setSuggestionOpen(false);
    graph.mutate({ selector: value, incoming, depth });
  }
  return (
    <section>
      <form
        className="toolbar"
        onSubmit={(e) => {
          e.preventDefault();
          setSuggestionOpen(false);
          graph.mutate({ selector, incoming, depth });
        }}
      >
        <label className="grow selector-wrap">
          Symbol or file
          <input
            required
            maxLength={1024}
            placeholder="e.g. Repository or src/main.rs"
            value={selector}
            onChange={(e) => {
              setSelector(e.target.value);
              setSuggestionOpen(true);
            }}
            onFocus={() => setSuggestionOpen(true)}
            onBlur={() => setSuggestionOpen(false)}
          />
          {suggestionOpen && suggestionValues.length > 0 && (
            <div className="suggestion-list" role="listbox">
              {suggestionValues.map((hit) => (
                <button
                  type="button"
                  role="option"
                  aria-selected="false"
                  key={`${hit.path}:${hit.span.start_byte}`}
                  onMouseDown={(e) => {
                    e.preventDefault();
                    selectSuggestion(hit.symbol ?? hit.path);
                  }}
                >
                  <strong>{hit.symbol ?? hit.path}</strong>{" "}
                  <span className="muted small">
                    {hit.kind ?? "file"} · {hit.path}
                  </span>
                </button>
              ))}
            </div>
          )}
        </label>
        <label>
          Direction
          <select
            value={String(incoming)}
            onChange={(e) => setIncoming(e.target.value === "true")}
          >
            <option value="false">Dependencies</option>
            <option value="true">Dependents</option>
          </select>
        </label>
        <label>
          Depth
          <input
            type="number"
            min={0}
            max={8}
            value={depth}
            onChange={(e) => setDepth(Number(e.target.value))}
          />
        </label>
        <button className="primary" disabled={graph.isPending}>
          Explore graph
        </button>
      </form>
      <Notice>
        Syntax-backed relationships, capped at 100 nodes and 200 edges. Dashed
        edges are heuristic or unresolved; this is not compiler-level
        resolution.
      </Notice>
      {graph.isPending && <Pending />}
      {graph.error && (
        <Failure
          error={graph.error}
          retry={() => graph.variables && graph.mutate(graph.variables)}
        />
      )}
      {!graph.data && !graph.isPending && (
        <Empty title="Follow the relationships">
          Trace local calls, imports and lexical structure from the captured
          index.
        </Empty>
      )}
      {graph.data && (
        <>
          <DependencyCanvas
            graph={graph.data}
            selected={selected}
            onSelect={setSelected}
          />
          {(graph.data.truncated || graph.data.partial_syntax) && (
            <Notice>
              Traversal or syntax is partial. Expand a selected node to
              investigate further.
            </Notice>
          )}
          <div className="node-list">
            {graph.data.nodes
              .filter((visit) => !selected || visit.node.id === selected)
              .map((visit) => (
                <div key={visit.node.id} className="card row spread">
                  <div>
                    <strong>{visit.node.qualified_name}</strong>
                    <p>
                      <Evidence
                        citation={{
                          path: visit.node.path,
                          startLine: visit.node.span?.start_line,
                          sourceKind: "dependency",
                        }}
                        onOpen={onOpen}
                      />
                    </p>
                    <span className="badge">
                      {visit.status} · depth {visit.depth}
                    </span>
                  </div>
                  <button
                    onClick={() => {
                      setSelector(visit.node.id);
                      setSelected(null);
                      graph.mutate({
                        selector: visit.node.id,
                        incoming,
                        depth,
                      });
                    }}
                  >
                    Use as next starting node
                  </button>
                </div>
              ))}
          </div>
          <details>
            <summary>Source evidence ({graph.data.edges.length})</summary>
            {graph.data.edges.map((edge, i) => (
              <div className="card small" key={i}>
                <span className="badge">
                  {edge.status} · {edge.kind}
                </span>{" "}
                <Evidence
                  citation={{
                    path: edge.path,
                    startLine: edge.span?.start_line,
                    snippet: edge.text,
                    sourceKind: "dependency",
                  }}
                  onOpen={onOpen}
                />
                <pre>{edge.text}</pre>
                <span className="muted">{edge.method}</span>
              </div>
            ))}
          </details>
        </>
      )}
    </section>
  );
}

function DependencyCanvas({
  graph,
  selected,
  onSelect,
}: {
  graph: Graph;
  selected: string | null;
  onSelect: (id: string | null) => void;
}) {
  const [zoom, setZoom] = useState(1);
  const drag = useRef<{
    x: number;
    y: number;
    left: number;
    top: number;
  } | null>(null);
  const byDepth = new Map<number, Visit[]>();
  for (const visit of graph.nodes) {
    const level = byDepth.get(visit.depth) ?? [];
    level.push(visit);
    byDepth.set(visit.depth, level);
  }
  const maxDepth = Math.max(1, ...[...byDepth.keys()]);
  const points = new Map<string, { x: number; y: number }>();
  for (const [levelDepth, level] of byDepth) {
    level.forEach((visit, i) => {
      points.set(visit.node.id, {
        x: 90 + (levelDepth / maxDepth) * 720,
        y: level.length === 1 ? 220 : 36 + (i / (level.length - 1)) * 368,
      });
    });
  }
  const neighbors = selected ? new Set<string>([selected]) : null;
  if (selected && neighbors) {
    for (const edge of graph.edges) {
      if (edge.from === selected && edge.to) neighbors.add(edge.to);
      if (edge.to === selected) neighbors.add(edge.from);
    }
  }
  return (
    <div className="graph-shell">
      <div className="row graph-controls">
        <button
          aria-label="Zoom out"
          onClick={() => setZoom(Math.max(0.5, zoom - 0.25))}
        >
          −
        </button>
        <button
          aria-label="Zoom in"
          onClick={() => setZoom(Math.min(3, zoom + 0.25))}
        >
          +
        </button>
        <button
          onClick={() => {
            setZoom(1);
            onSelect(null);
          }}
        >
          Reset
        </button>
        <span className="small muted">
          <span className="legend-line resolved-line" /> resolved ·{" "}
          <span className="legend-line heuristic-line" /> heuristic/unresolved ·
          drag to pan · select a node
        </span>
      </div>
      <div
        className="graph-scroll grab-scroll"
        onPointerDown={(e) => {
          drag.current = {
            x: e.clientX,
            y: e.clientY,
            left: e.currentTarget.scrollLeft,
            top: e.currentTarget.scrollTop,
          };
          e.currentTarget.setPointerCapture(e.pointerId);
        }}
        onPointerMove={(e) => {
          if (drag.current) {
            e.currentTarget.scrollLeft =
              drag.current.left - (e.clientX - drag.current.x);
            e.currentTarget.scrollTop =
              drag.current.top - (e.clientY - drag.current.y);
          }
        }}
        onPointerUp={() => {
          drag.current = null;
        }}
        onPointerCancel={() => {
          drag.current = null;
        }}
      >
        <svg
          width={900 * zoom}
          height={440 * zoom}
          viewBox="0 0 900 440"
          role="img"
          aria-label="Dependency graph"
        >
          {graph.edges.map((edge, i) => {
            const from = points.get(edge.from),
              to = edge.to ? points.get(edge.to) : null;
            return from && to ? (
              <line
                key={i}
                x1={from.x}
                y1={from.y}
                x2={to.x}
                y2={to.y}
                className={[
                  edge.status === "resolved" ? "edge" : "edge heuristic",
                  selected && edge.from !== selected && edge.to !== selected
                    ? "dim"
                    : "",
                ]
                  .filter(Boolean)
                  .join(" ")}
              />
            ) : null;
          })}
          {graph.nodes.map((visit, i) => {
            const point = points.get(visit.node.id)!;
            return (
              <g
                key={visit.node.id}
                tabIndex={
                  selected
                    ? visit.node.id === selected
                      ? 0
                      : -1
                    : i === 0
                      ? 0
                      : -1
                }
                role="button"
                style={{
                  opacity:
                    neighbors && !neighbors.has(visit.node.id) ? 0.35 : 1,
                }}
                aria-label={visit.node.qualified_name}
                className={`graph-node ${selected === visit.node.id ? "selected" : ""}`}
                onClick={() => onSelect(visit.node.id)}
                onKeyDown={(e) => {
                  if (e.key === "Enter" || e.key === " ") {
                    e.preventDefault();
                    onSelect(visit.node.id);
                  } else if (
                    e.key === "ArrowRight" ||
                    e.key === "ArrowDown" ||
                    e.key === "ArrowLeft" ||
                    e.key === "ArrowUp"
                  ) {
                    const nodes = Array.from(
                      e.currentTarget.ownerSVGElement?.querySelectorAll<SVGGElement>(
                        ".graph-node",
                      ) ?? [],
                    );
                    const index = nodes.indexOf(e.currentTarget);
                    if (index < 0) return;
                    const delta =
                      e.key === "ArrowRight" || e.key === "ArrowDown" ? 1 : -1;
                    e.preventDefault();
                    nodes[index + delta]?.focus();
                  }
                }}
              >
                <title>
                  {visit.node.qualified_name} · {visit.node.path}
                </title>
                <circle
                  cx={point.x}
                  cy={point.y}
                  r={selected === visit.node.id ? 10 : 7}
                />
                <text x={point.x + 13} y={point.y + 4}>
                  {visit.node.qualified_name.slice(0, 28)}
                </text>
              </g>
            );
          })}
        </svg>
      </div>
    </div>
  );
}

function Visits({
  title,
  visits,
  onOpen,
}: {
  title: string;
  visits: Visit[];
  onOpen: (citation: Citation) => void;
}) {
  return (
    <section className="card">
      <h3>
        {title} <span className="badge">{visits.length}</span>
      </h3>
      {visits.length === 0 ? (
        <p className="muted small">None detected within the analysis limits.</p>
      ) : (
        visits.map((visit, i) => (
          <p key={i}>
            <Evidence
              citation={{
                path: visit.node.path,
                startLine: visit.node.span?.start_line,
                sourceKind: "impact",
              }}
              onOpen={onOpen}
            />{" "}
            <span className="small">{visit.node.qualified_name}</span>
          </p>
        ))
      )}
    </section>
  );
}

export function GitImpact({
  id,
  onOpen,
}: {
  id: number;
  onOpen: (citation: Citation) => void;
}) {
  const [mode, setMode] = useState("unstaged");
  const [base, setBase] = useState("main");
  const impact = useMutation({
    mutationFn: (variables: { mode: string; base: string }) =>
      api.impact(id, variables.mode, variables.base),
  });
  const impactMutate = impact.mutate;
  useEffect(() => {
    impactMutate({ mode: "unstaged", base: "main" });
  }, [id, impactMutate]);
  return (
    <section>
      <form
        className="toolbar"
        onSubmit={(e) => {
          e.preventDefault();
          impact.mutate({ mode, base });
        }}
      >
        <label>
          Compare
          <select
            value={mode}
            onChange={(e) => {
              setMode(e.target.value);
              impact.mutate({ mode: e.target.value, base });
            }}
          >
            <option value="unstaged">Working tree → index</option>
            <option value="staged">Index → HEAD</option>
            <option value="base">Branch merge base → HEAD</option>
          </select>
        </label>
        {mode === "base" && (
          <label>
            Base ref
            <input
              required
              maxLength={256}
              list="base-refs"
              placeholder="main"
              value={base}
              onChange={(e) => setBase(e.target.value)}
            />
            <datalist id="base-refs">
              <option value="main" />
              <option value="master" />
              <option value="HEAD" />
            </datalist>
          </label>
        )}
        <button className="primary" disabled={impact.isPending}>
          Analyze changes
        </button>
      </form>
      <Notice>
        Evidence-qualified impact, not a safety verdict. Missing dependencies do
        not prove a change is safe.
      </Notice>
      {impact.isPending && <Pending />}
      {impact.error && (
        <Failure
          error={impact.error}
          retry={() => impact.variables && impact.mutate(impact.variables)}
        />
      )}
      {!impact.data && !impact.isPending && (
        <Empty title="Understand the reach of a change">
          Compare Git snapshots without modifying source, staging or history.
        </Empty>
      )}
      {impact.data && (
        <>
          <div className="section-label">
            {impact.data.direct_changes.length} changed files
            {impact.data.truncated ? " · analysis truncated" : ""}
          </div>
          {impact.data.direct_changes.map((change, i) => (
            <article key={i} className="card">
              <div className="row spread">
                <Evidence
                  citation={{
                    path: change.new_path ?? change.old_path ?? "",
                    startLine: change.hunks[0]?.new_start,
                    sourceKind: change.new_path ? "impact" : "history",
                  }}
                  onOpen={onOpen}
                />
                <span className="badge">{change.kind}</span>
              </div>
              <p className="small">
                {change.current_symbols
                  .map((symbol) => symbol.qualified_name)
                  .join(", ") || "No current symbols captured"}
              </p>
              {change.hunks.map((hunk, j) => (
                <div key={j} className="diff-range mono">
                  − {hunk.old_start},{hunk.old_lines}{" "}
                  <span>
                    + {hunk.new_start},{hunk.new_lines}
                  </span>
                </div>
              ))}
            </article>
          ))}
          <div className="two-columns">
            <Visits
              title="Confirmed structural dependents"
              visits={impact.data.resolved_dependents}
              onOpen={onOpen}
            />
            <Visits
              title="Possible dependents"
              visits={impact.data.heuristic_dependents}
              onOpen={onOpen}
            />
          </div>
          <Visits
            title="Potentially relevant tests"
            visits={impact.data.potentially_affected_tests}
            onOpen={onOpen}
          />
          <Notice>{impact.data.uncertainty}</Notice>
          <details>
            <summary>Why these relationships were included</summary>
            {impact.data.dependency_evidence.map((edge, i) => (
              <div key={i} className="card small">
                <span className="badge">
                  {edge.kind} · {edge.status}
                </span>{" "}
                <Evidence
                  citation={{
                    path: edge.path,
                    startLine: edge.span?.start_line,
                    snippet: edge.text,
                    sourceKind: "impact",
                  }}
                  onOpen={onOpen}
                />
                <pre>{edge.text}</pre>
              </div>
            ))}
          </details>
        </>
      )}
    </section>
  );
}

function markdown(pkg: ContextPackage): string {
  return (
    `# Context: ${pkg.query}\n\n` +
    pkg.results
      .map(
        (item) =>
          `## ${item.path}:${item.span.start_line}-${item.span.end_line}\n${item.reason}\n\n\`\`\`\n${item.snippet}\n\`\`\`\n`,
      )
      .join("\n")
  );
}

export function ContextBuilder({
  id,
  onOpen,
}: {
  id: number;
  onOpen: (citation: Citation) => void;
}) {
  const [query, setQuery] = useState("");
  const [budget, setBudget] = useState(4000);
  const [git, setGit] = useState(false);
  const [copyStatus, setCopyStatus] = useState("");
  const [excluded, setExcluded] = useState<ReadonlySet<string>>(new Set());
  const pack = useMutation({
    mutationFn: (variables: { query: string; budget: number; git: boolean }) =>
      api.context(id, variables.query, variables.budget, variables.git),
  });
  // Reset exclusions during render when a new pack arrives, so one render
  // never filters fresh results through the previous pack's exclusion keys.
  const [previousPackData, setPreviousPackData] = useState(pack.data);
  if (pack.data !== previousPackData) {
    setPreviousPackData(pack.data);
    setExcluded(new Set());
  }
  const snippetKey = (item: ContextPackage["results"][number]) =>
    `${item.path}:${item.span.start_byte}:${item.span.end_byte}`;
  const visibleResults = pack.data
    ? pack.data.results.filter((item) => !excluded.has(snippetKey(item)))
    : [];
  function toggleExcluded(item: ContextPackage["results"][number]) {
    const key = snippetKey(item);
    setExcluded((previous) => {
      const next = new Set(previous);
      if (next.has(key)) next.delete(key);
      else next.add(key);
      return next;
    });
  }
  function copy(text: string) {
    void navigator.clipboard
      .writeText(text)
      .then(() => setCopyStatus("Copied"))
      .catch(() => setCopyStatus("Clipboard unavailable"));
  }
  return (
    <section>
      <form
        onSubmit={(e) => {
          e.preventDefault();
          pack.mutate({ query, budget, git });
        }}
      >
        <label className="section-label" htmlFor="context-task">
          WHAT ARE YOU WORKING ON?
        </label>
        <textarea
          id="context-task"
          required
          maxLength={256}
          rows={3}
          placeholder="Find the authentication logic and affected modules…"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
        />
        <div className="toolbar">
          <label>
            Estimated token budget
            <input
              type="number"
              min={256}
              max={32000}
              value={budget}
              onChange={(e) => setBudget(Number(e.target.value))}
            />
          </label>
          <div className="row budget-presets" aria-label="Budget presets">
            {[4000, 8000, 16000, 32000].map((preset) => (
              <button
                type="button"
                className="small"
                key={preset}
                disabled={budget === preset}
                onClick={() => setBudget(preset)}
              >
                {preset.toLocaleString()}
              </button>
            ))}
          </div>
          <label className="checkbox">
            <input
              type="checkbox"
              checked={git}
              onChange={(e) => setGit(e.target.checked)}
            />{" "}
            Include Git proximity
          </label>
          <button className="primary" disabled={pack.isPending}>
            Build context
          </button>
        </div>
      </form>
      <Notice>
        Ranked and budgeted by the same Rust algorithm as CLI/MCP. Estimates use
        UTF-8 bytes ÷ 4, not a model tokenizer.
      </Notice>
      {pack.isPending && <Pending />}
      {pack.error && (
        <Failure
          error={pack.error}
          retry={() => pack.variables && pack.mutate(pack.variables)}
        />
      )}
      {pack.data && (
        <>
          <div className="card row spread">
            <div>
              <strong>
                {pack.data.estimated_tokens.toLocaleString()} /{" "}
                {pack.data.budget_tokens.toLocaleString()}
              </strong>
              <p className="small muted">
                estimated tokens · {pack.data.results.length} snippets
                {pack.data.truncated ? " · truncated" : ""}
                {excluded.size > 0
                  ? ` · ${visibleResults.length} included`
                  : ""}
              </p>
              <div
                className="token-bar"
                role="img"
                aria-label={`Estimated token usage ${pack.data.estimated_tokens} of ${pack.data.budget_tokens}`}
              >
                <span
                  style={{
                    width: `${Math.min(100, (pack.data.estimated_tokens / pack.data.budget_tokens) * 100)}%`,
                  }}
                />
              </div>
            </div>
            <div className="row">
              <button
                onClick={() =>
                  copy(markdown({ ...pack.data!, results: visibleResults }))
                }
              >
                Copy Markdown
              </button>
              <button
                onClick={() =>
                  copy(
                    JSON.stringify(
                      { ...pack.data, results: visibleResults },
                      null,
                      2,
                    ),
                  )
                }
              >
                Copy JSON
              </button>
              <span role="status">{copyStatus}</span>
            </div>
          </div>
          {pack.data.results.length === 0 && (
            <Empty title="No context found">
              Try a more specific task or refresh the index.
            </Empty>
          )}
          {pack.data.results.length > 0 && visibleResults.length === 0 && (
            <Notice>
              All snippets are excluded; a copied package would be empty.
              Include at least one snippet to copy context.
            </Notice>
          )}
          {pack.data.results.map((item, i) => (
            <article
              className={
                excluded.has(snippetKey(item))
                  ? "card result excluded"
                  : "card result"
              }
              key={`${snippetKey(item)}-${i}`}
            >
              <div className="row spread">
                <Evidence
                  citation={{
                    path: item.path,
                    startLine: item.span.start_line,
                    endLine: item.span.end_line,
                    fingerprint: item.fingerprint,
                    snippet: item.snippet,
                    sourceKind: "context",
                  }}
                  onOpen={onOpen}
                />
                <span className="badge">{item.confidence}</span>
                <button
                  className="small"
                  aria-pressed={excluded.has(snippetKey(item))}
                  onClick={() => toggleExcluded(item)}
                >
                  {excluded.has(snippetKey(item)) ? "Include" : "Exclude"}
                </button>
              </div>
              <h3>{item.symbol ?? "Source evidence"}</h3>
              <p className="muted small">{item.reason}</p>
              <Code text={item.snippet} start={item.span.start_line} />
            </article>
          ))}
        </>
      )}
    </section>
  );
}
