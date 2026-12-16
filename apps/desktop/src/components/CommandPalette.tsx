import { useEffect, useRef, useState, type KeyboardEvent } from "react";

export interface PaletteItem {
  id: string;
  label: string;
  hint?: string;
  run: () => void;
}

export function CommandPalette({
  open,
  items,
  onClose,
}: {
  open: boolean;
  items: PaletteItem[];
  onClose: () => void;
}) {
  const [text, setText] = useState("");
  const [active, setActive] = useState(0);
  const input = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (!open) return;
    // aria-modal promises the background is inert: keep Tab cycling inside
    // the palette and restore focus to the trigger on close/unmount.
    const trigger = document.activeElement;
    setText("");
    setActive(0);
    input.current?.focus();
    return () => {
      if (trigger instanceof HTMLElement && trigger.isConnected) {
        trigger.focus();
      }
    };
  }, [open]);

  if (!open) return null;

  const query = text.trim().toLowerCase();
  const filtered = items
    .filter(
      (item) =>
        !query ||
        `${item.label} ${item.hint ?? ""}`.toLowerCase().includes(query),
    )
    .slice(0, 25);
  const clamped = Math.min(active, Math.max(0, filtered.length - 1));

  function run(item: PaletteItem | undefined) {
    if (!item) return;
    onClose();
    item.run();
  }

  function onPaletteKeyDown(e: KeyboardEvent<HTMLDivElement>) {
    if (e.key === "Escape") {
      onClose();
      return;
    }
    if (e.key !== "Tab") return;
    const focusable = Array.from(
      e.currentTarget.querySelectorAll<HTMLElement>("input, button"),
    );
    const first = focusable[0];
    const last = focusable[focusable.length - 1];
    if (!first || !last) return;
    if (e.shiftKey && document.activeElement === first) {
      e.preventDefault();
      last.focus();
    } else if (!e.shiftKey && document.activeElement === last) {
      e.preventDefault();
      first.focus();
    }
  }

  return (
    <div
      className="palette-backdrop"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div
        className="palette"
        role="dialog"
        aria-modal="true"
        aria-label="Command palette"
        onKeyDown={onPaletteKeyDown}
      >
        <input
          ref={input}
          aria-label="Command palette"
          placeholder="Type a command, project, or file…"
          value={text}
          onChange={(e) => {
            setText(e.target.value);
            setActive(0);
          }}
          onKeyDown={(e) => {
            if (e.key === "ArrowDown") {
              e.preventDefault();
              setActive((value) =>
                Math.min(value + 1, Math.max(0, filtered.length - 1)),
              );
            } else if (e.key === "ArrowUp") {
              e.preventDefault();
              setActive((value) => Math.max(0, value - 1));
            } else if (e.key === "Enter") {
              e.preventDefault();
              run(filtered[clamped]);
            } else if (e.key === "Escape") {
              onClose();
            }
          }}
        />
        <div className="palette-list" role="listbox" aria-label="Commands">
          {filtered.map((item, i) => (
            <button
              key={item.id}
              role="option"
              aria-selected={i === clamped}
              className={i === clamped ? "palette-item active" : "palette-item"}
              onMouseEnter={() => setActive(i)}
              onClick={() => run(item)}
            >
              <span>{item.label}</span>
              {item.hint && <span className="muted small">{item.hint}</span>}
            </button>
          ))}
          {filtered.length === 0 && (
            <p className="muted small palette-empty">
              No matching commands or files.
            </p>
          )}
        </div>
        <p className="muted small palette-hint">
          ↑↓ navigate · Enter select · Esc close
        </p>
      </div>
    </div>
  );
}
