import { useState } from "react";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { api } from "../lib/api";
import { Failure, Notice } from "../components/common";

export function Diagnostics({ id }: { id: number }) {
  const client = useQueryClient();
  const [confirming, setConfirming] = useState<"clear" | "rebuild" | null>(
    null,
  );
  const invalidate = async () => {
    setConfirming(null);
    await Promise.all([
      client.invalidateQueries({ queryKey: ["status", id] }),
      client.invalidateQueries({ queryKey: ["index-freshness", id] }),
      client.invalidateQueries({ queryKey: ["files", id] }),
    ]);
  };
  const run = useMutation({ mutationFn: () => api.knowledge(id) });
  const clear = useMutation({
    mutationFn: () => api.clearKnowledge(id),
    onSuccess: invalidate,
  });
  const rebuild = useMutation({
    mutationFn: () => api.rebuildKnowledge(id),
    onSuccess: invalidate,
  });
  const busy = run.isPending || clear.isPending || rebuild.isPending;
  const data = run.data;
  const validCount = data?.files.filter((file) => file.valid).length ?? 0;
  const invalidFiles = data?.files.filter((file) => !file.valid) ?? [];

  return (
    <section className="card">
      <h2>Index diagnostics</h2>
      <p className="muted">
        Hash-validates captured fingerprints against current eligible source
        without modifying the index.
      </p>
      <button className="small" disabled={busy} onClick={() => run.mutate()}>
        {run.isPending ? "Running…" : "Run diagnostics"}
      </button>{" "}
      {run.error && <Failure error={run.error} retry={() => run.mutate()} />}
      {data && (
        <>
          <p>
            State <strong>{data.state}</strong> · freshness{" "}
            <strong>{data.freshness}</strong>
            {data.schema_version !== null &&
              ` · schema v${data.schema_version}`}
          </p>
          <p className="small">
            {validCount} of {data.files.length} captured files still match
            current source · {data.added} added · {data.changed_or_removed}{" "}
            changed or removed
          </p>
          {invalidFiles.length > 0 && (
            <p className="mono small">
              {invalidFiles
                .slice(0, 10)
                .map((file) => file.path)
                .join("\n")}
              {invalidFiles.length > 10 &&
                `\n… and ${invalidFiles.length - 10} more`}
            </p>
          )}
          <p className="muted small">{data.provenance}</p>
        </>
      )}
      <hr />
      <h3>Clear or rebuild</h3>
      <p className="muted">
        Clearing removes captured source, outlines and search rows from the
        index cache; repository source is never modified. Rebuilding reparses
        every eligible file into a fresh captured snapshot.
      </p>
      {confirming === "clear" ? (
        <div className="row">
          <button
            className="danger small"
            disabled={busy}
            onClick={() => clear.mutate()}
          >
            Confirm clear captured index
          </button>
          <button
            className="small"
            disabled={busy}
            onClick={() => setConfirming(null)}
          >
            Cancel
          </button>
        </div>
      ) : (
        <button
          className="danger small"
          disabled={busy}
          onClick={() => setConfirming("clear")}
        >
          Clear captured index
        </button>
      )}{" "}
      {confirming === "rebuild" ? (
        <span className="row">
          <button
            className="small"
            disabled={busy}
            onClick={() => rebuild.mutate()}
          >
            Confirm rebuild index
          </button>
          <button
            className="small"
            disabled={busy}
            onClick={() => setConfirming(null)}
          >
            Cancel
          </button>
        </span>
      ) : (
        <button
          className="small"
          disabled={busy}
          onClick={() => setConfirming("rebuild")}
        >
          Rebuild index
        </button>
      )}
      {clear.error && (
        <Failure error={clear.error} retry={() => clear.mutate()} />
      )}
      {rebuild.error && (
        <Failure error={rebuild.error} retry={() => rebuild.mutate()} />
      )}
      {clear.isSuccess && (
        <Notice>
          Cleared {clear.data.cleared} captured file rows. Run Index to
          recapture.
        </Notice>
      )}
      {rebuild.isSuccess && (
        <Notice>
          Rebuilt index: {rebuild.data.total_files ?? 0} files,{" "}
          {rebuild.data.parsed_files ?? 0} parsed.
        </Notice>
      )}
    </section>
  );
}
