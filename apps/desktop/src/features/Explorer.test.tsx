import { render, screen, cleanup, waitFor } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { Explorer } from "./Explorer";
import { api } from "../lib/api";
import type { Citation } from "../lib/types";

vi.mock("../lib/api", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../lib/api")>();
  return { ...actual, api: { files: vi.fn(), preview: vi.fn() } };
});

function mount(citation: Citation | null) {
  return render(
    <QueryClientProvider
      client={
        new QueryClient({
          defaultOptions: { queries: { retry: false } },
        })
      }
    >
      <Explorer id={1} citation={citation} onOpen={() => {}} />
    </QueryClientProvider>,
  );
}

const base = {
  path: "src/lib.rs",
  text: "fn a() {}\nfn b() {}\n",
  offset: 0,
  lines: 2,
  has_more: false,
  outline: {
    symbols: [],
    occurrences: [],
    has_errors: false,
    truncated: false,
  },
};

beforeEach(() => {
  vi.clearAllMocks();
  vi.mocked(api.files).mockResolvedValue({
    files: [{ path: "src/lib.rs", language: "rust", bytes: 20 }],
    truncated: false,
  });
});
afterEach(cleanup);

describe("Explorer citation verification", () => {
  it("opens at the cited line and highlights the range when source matches", async () => {
    vi.mocked(api.preview).mockResolvedValue({
      ...base,
      fingerprint: "abc123abc123",
    });
    const citation: Citation = {
      path: "src/lib.rs",
      startLine: 2,
      endLine: 2,
      fingerprint: "abc123abc123",
      snippet: "fn b() {}",
      sourceKind: "search",
    };
    const { container } = mount(citation);
    expect(
      await screen.findByText("Current source · matches citation"),
    ).toBeInTheDocument();
    await waitFor(() => expect(api.preview).toHaveBeenCalled());
    expect(container.querySelector(".code-line.cited")).not.toBeNull();
  });

  it("shows captured evidence and explains when the file has changed", async () => {
    vi.mocked(api.preview).mockResolvedValue({
      ...base,
      fingerprint: "different999",
    });
    const citation: Citation = {
      path: "src/lib.rs",
      startLine: 1,
      endLine: 1,
      fingerprint: "abc123abc123",
      snippet: "fn original() {}",
      sourceKind: "search",
    };
    const { container } = mount(citation);
    expect(
      await screen.findByText("Current source · differs from citation"),
    ).toBeInTheDocument();
    expect(
      await screen.findByText(/current file has changed since/i),
    ).toBeInTheDocument();
    expect(container.textContent).toContain("fn original() {}");
  });

  it("shows captured evidence and a limitation when the file is gone", async () => {
    vi.mocked(api.preview).mockRejectedValue("ineligible source path");
    const citation: Citation = {
      path: "src/deleted.rs",
      startLine: 3,
      endLine: 3,
      fingerprint: "deadbeefdead",
      snippet: "fn removed() {}",
      sourceKind: "history",
    };
    const { container } = mount(citation);
    expect(
      await screen.findByText("Source unavailable · captured evidence"),
    ).toBeInTheDocument();
    expect(
      await screen.findByText(/no longer available in the repository/i),
    ).toBeInTheDocument();
    expect(container.textContent).toContain("fn removed() {}");
  });
});
