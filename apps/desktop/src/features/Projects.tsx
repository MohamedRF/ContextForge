import { useState } from "react";
import {
  Activity,
  ArrowUpRight,
  Box,
  Braces,
  Code2,
  Database,
  FolderGit2,
  GitBranch,
  Plug,
  Search as SearchIcon,
  ShieldCheck,
} from "lucide-react";
import type { IndexFreshness, Progress, Project, Status } from "../lib/types";
import { Empty, Failure } from "../components/common";

type Navigate = (
  view: "Search" | "Context Builder" | "Projects" | "MCP Integrations",
) => void;
type ProjectsQuery = { data?: Project[] };
type StatusQuery = { data?: Status; error?: unknown };
type Mutation = {
  isPending: boolean;
  variables?: number | undefined;
  mutate: (id: number) => void;
};

const freshnessMetric: Record<IndexFreshness, string> = {
  missing: "no index captured",
  validated_at_read: "validated at last check",
  stale: "stale — reindex recommended",
};

export function DashboardOverview({
  id,
  projects,
  status,
  ready,
  totalFiles,
  version,
  freshness,
  setView,
}: {
  id: number | null;
  projects: ProjectsQuery;
  status: StatusQuery;
  ready: number;
  totalFiles: number;
  version?: string;
  freshness?: IndexFreshness;
  setView: Navigate;
}) {
  return (
    <>
      <div className="hero card">
        <div>
          <div className="eyebrow">ONE ENGINE. EVERY WORKFLOW.</div>
          <h2>
            Know your code.
            <br />
            <span>Build with context.</span>
          </h2>
          <p>
            Explore repositories, trace changes, and assemble precise
            <br className="wide-only" /> context for your next task — entirely
            on your machine.
          </p>
          <div className="row">
            <button
              className="primary"
              disabled={id === null}
              onClick={() => setView("Search")}
            >
              <SearchIcon size={15} /> Search code <ArrowUpRight size={15} />
            </button>
            <button
              disabled={id === null}
              onClick={() => setView("Context Builder")}
            >
              Build context
            </button>
          </div>
        </div>
        <div className="hero-art" aria-hidden="true">
          <div className="orbit orbit-one" />
          <div className="orbit orbit-two" />
          <div className="engine-symbol">
            <Braces size={48} />
          </div>
          <div className="satellite one">
            <Code2 size={20} />
          </div>
          <div className="satellite two">
            <GitBranch size={20} />
          </div>
          <div className="satellite three">
            <Database size={20} />
          </div>
        </div>
      </div>
      <div className="metrics">
        <div className="card metric">
          <FolderGit2 size={19} />
          <span>Registered repositories</span>
          <strong>{projects.data?.length ?? "—"}</strong>
          <small>{ready} with captured indexes</small>
        </div>
        <div className="card metric">
          <Code2 size={19} />
          <span>Indexed source files</span>
          <strong>{projects.data ? totalFiles.toLocaleString() : "—"}</strong>
          <small>Across available repositories</small>
        </div>
        <div className="card metric">
          <Database size={19} />
          <span>Selected index</span>
          <strong className="word">{status.data?.index.state ?? "—"}</strong>
          <small>
            Freshness{" "}
            {id === null
              ? "no repository"
              : freshness
                ? freshnessMetric[freshness]
                : "checking…"}
          </small>
        </div>
        <div className="card metric">
          <Box size={19} />
          <span>Application version</span>
          <strong>{version ?? "—"}</strong>
          <small>CLI / Desktop / MCP</small>
        </div>
      </div>
      <div className="row spread section-heading">
        <h2>Your repositories</h2>
        <button
          className="text-button small"
          onClick={() => setView("Projects")}
        >
          View all <ArrowUpRight size={14} />
        </button>
      </div>
    </>
  );
}

export function ProjectCards({
  view,
  languages,
  projects,
  statuses,
  index,
  remove,
  chooseProject,
  setView,
  selectedId,
  freshness,
  progresses,
  onCancelIndex,
}: {
  view: "Dashboard" | "Projects";
  languages: string[];
  projects: ProjectsQuery;
  statuses: StatusQuery[];
  index: Mutation;
  remove: Mutation;
  chooseProject: (id: number) => void;
  setView: Navigate;
  selectedId: number | null;
  freshness?: IndexFreshness;
  progresses: Record<number, Progress>;
  onCancelIndex: (id: number) => void;
}) {
  const [confirmingId, setConfirmingId] = useState<number | null>(null);
  return (
    <>
      {projects.data?.length === 0 && (
        <Empty title="Start with a repository">
          Add a local folder, then capture an index to explore code and build
          context.
        </Empty>
      )}
      <div className="project-grid">
        {projects.data?.map((item, i) => {
          const itemProgress = progresses[item.id];
          const itemIndexing =
            itemProgress !== undefined &&
            !["ready", "failed", "cancelled"].includes(itemProgress.phase);
          return (
            <article className="card project-card" key={item.id}>
              <div className="row spread">
                <FolderGit2 size={24} />
                <span className="badge">
                  {!item.available
                    ? "Unavailable"
                    : item.id === selectedId && freshness === "stale"
                      ? "Stale — reindex"
                      : (statuses[i]?.data?.index.state ?? "Checking")}
                </span>
              </div>
              <button
                className="project-name text-button"
                onClick={() => chooseProject(item.id)}
              >
                {item.name}
              </button>
              <p className="mono path" title={item.path}>
                {item.path}
              </p>
              <div className="row spread">
                <span className="small muted">
                  {statuses[i]?.data?.index.files ?? "—"} indexed files
                </span>
                <span className="small muted">
                  {statuses[i]?.data?.repository.git_detected
                    ? "Git repository"
                    : "Local folder"}
                </span>
              </div>
              {Boolean(statuses[i]?.error) && (
                <Failure error={statuses[i].error} />
              )}
              <div className="project-actions row">
                <button
                  disabled={
                    !item.available ||
                    (index.isPending && index.variables === item.id)
                  }
                  onClick={() => index.mutate(item.id)}
                >
                  <Activity size={14} />{" "}
                  {index.isPending && index.variables === item.id
                    ? "Indexing…"
                    : "Index"}
                </button>
                <button
                  disabled={!item.available}
                  onClick={() => {
                    chooseProject(item.id);
                    setView("Search");
                  }}
                >
                  Search
                </button>
                {view === "Projects" &&
                  (confirmingId === item.id ? (
                    <>
                      <button
                        className="danger small"
                        disabled={remove.isPending}
                        onClick={() => {
                          setConfirmingId(null);
                          remove.mutate(item.id);
                        }}
                      >
                        Confirm unregister
                      </button>
                      <button
                        className="small"
                        disabled={remove.isPending}
                        onClick={() => setConfirmingId(null)}
                      >
                        Cancel
                      </button>
                    </>
                  ) : (
                    <button
                      className="danger small"
                      disabled={remove.isPending}
                      onClick={() => setConfirmingId(item.id)}
                    >
                      Unregister
                    </button>
                  ))}
              </div>
              {itemIndexing && (
                <div className="card-progress">
                  <progress
                    max={itemProgress.total || undefined}
                    value={
                      itemProgress.total > 0
                        ? itemProgress.processed
                        : undefined
                    }
                    aria-label={`Indexing ${item.name}`}
                  />
                  <span className="small muted">
                    {itemProgress.phase} ·{" "}
                    {itemProgress.total > 0
                      ? `${itemProgress.processed} / ${itemProgress.total}`
                      : `${itemProgress.processed} files`}{" "}
                    · {(itemProgress.elapsed_ms / 1000).toFixed(1)}s
                  </span>
                  <button
                    className="small"
                    onClick={() => onCancelIndex(item.id)}
                  >
                    Cancel
                  </button>
                </div>
              )}
            </article>
          );
        })}
      </div>
      {view === "Dashboard" && (
        <div className="two-columns info-panels">
          <div className="card">
            <h3>
              <Plug size={17} /> Intelligence, in your workflow
            </h3>
            <p>
              Use the same local index from CLI, Desktop, Claude Code, Codex,
              Cursor and VS Code.
            </p>
            <button
              className="text-button small"
              onClick={() => setView("MCP Integrations")}
            >
              Set up an MCP client <ArrowUpRight size={13} />
            </button>
          </div>
          <div className="card">
            <h3>
              <ShieldCheck size={17} /> A clear evidence trail
            </h3>
            <p>
              Source citations, bounded results and visible uncertainty. Know
              where each result came from before you act.
            </p>
            <div className="row">
              {languages.map((language) => (
                <span className="badge" key={language}>
                  {language}
                </span>
              ))}
            </div>
          </div>
        </div>
      )}
    </>
  );
}
