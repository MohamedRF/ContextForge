import { memo, type ReactNode } from "react";
import { AlertTriangle, LoaderCircle, SearchX } from "lucide-react";
import { errorMessage } from "../lib/api";
import type { Citation } from "../lib/types";

export function Empty({
  title,
  children,
}: {
  title: string;
  children?: ReactNode;
}) {
  return (
    <div className="empty">
      <SearchX size={30} />
      <h2>{title}</h2>
      <p>{children}</p>
    </div>
  );
}
export function Pending() {
  return (
    <div role="status" className="loading">
      <LoaderCircle className="spin" size={18} /> Reading local evidence…
      <div className="skeleton" />
    </div>
  );
}
export function Failure({
  error,
  retry,
}: {
  error: unknown;
  retry?: () => void;
}) {
  return (
    <div role="alert" className="error">
      <AlertTriangle size={18} />
      <span>{errorMessage(error)}</span>
      {retry && <button onClick={retry}>Retry</button>}
    </div>
  );
}
export function Notice({ children }: { children: ReactNode }) {
  return <p className="notice">{children}</p>;
}
export const Code = memo(function Code({
  text,
  start = 1,
  highlight,
}: {
  text: string;
  start?: number;
  highlight?: { start: number; end: number };
}) {
  return (
    <pre className="code">
      {text.split("\n").map((line, i) => {
        const number = start + i;
        const active =
          highlight != null &&
          number >= highlight.start &&
          number <= highlight.end;
        return (
          <div key={i} className={active ? "code-line cited" : "code-line"}>
            <span className="line-number">{number}</span>
            <code>{highlightLine(line || " ")}</code>
          </div>
        );
      })}
    </pre>
  );
});

// Lexical presentation only. React escapes all source tokens; no source HTML is injected.
function highlightLine(line: string): ReactNode[] {
  const tokens = line.split(
    /("(?:\\.|[^"\\])*"|'(?:\\.|[^'\\])*'|\/\/.*|#.*|\b(?:pub|fn|let|mut|impl|struct|enum|use|mod|return|if|else|match|async|await|const|function|class|import|export|from|def|self|for|while|true|false|None|null|type|interface)\b|\b\d+\b)/g,
  );
  return tokens.map((token, index) => {
    const kind = /^(\/\/|#)/.test(token)
      ? "comment"
      : /^["']/.test(token)
        ? "string"
        : /^\d+$/.test(token)
          ? "number"
          : index % 2 === 1
            ? "keyword"
            : "plain";
    return (
      <span className={`token-${kind}`} key={index}>
        {token}
      </span>
    );
  });
}
export function Evidence({
  citation,
  onOpen,
}: {
  citation: Citation;
  onOpen: (citation: Citation) => void;
}) {
  return (
    <button
      className="text-button mono"
      onClick={() => onOpen(citation)}
      title={
        citation.fingerprint
          ? `Captured fingerprint ${citation.fingerprint.slice(0, 12)}`
          : undefined
      }
    >
      {citation.path}
      {citation.startLine ? `:${citation.startLine}` : ""}
    </button>
  );
}
