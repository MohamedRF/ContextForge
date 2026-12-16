import {
  fireEvent,
  render,
  screen,
  waitFor,
  cleanup,
} from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { App } from "./App";
import { api } from "../lib/api";

vi.mock("@tauri-apps/api/event", () => ({
  listen: vi.fn().mockResolvedValue(vi.fn()),
}));
vi.mock("../lib/api", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../lib/api")>();
  return {
    ...actual,
    api: {
      applicationStatus: vi.fn().mockResolvedValue({
        version: "0.1.0",
        supported_languages: ["rust", "python", "typescript", "javascript"],
        offline: true,
      }),
      projects: vi.fn(),
      theme: vi.fn(),
      status: vi.fn(),
      checkIndexFreshness: vi.fn(),
      search: vi.fn(),
      add: vi.fn(),
      index: vi.fn(),
      remove: vi.fn(),
      setTheme: vi.fn(),
      selectedProject: vi.fn().mockResolvedValue(null),
      selectProject: vi.fn().mockResolvedValue(undefined),
    },
  };
});
function mount() {
  return render(
    <QueryClientProvider
      client={
        new QueryClient({
          defaultOptions: {
            queries: { retry: false, staleTime: 3000 },
            mutations: { retry: false },
          },
        })
      }
    >
      <App />
    </QueryClientProvider>,
  );
}
beforeEach(() => {
  localStorage.clear();
  vi.clearAllMocks();
  vi.mocked(api.theme).mockResolvedValue("dark");
  vi.mocked(api.projects).mockResolvedValue([]);
  vi.mocked(api.status).mockResolvedValue({
    repository: {
      initialized: true,
      git_detected: true,
      max_file_bytes: 1024,
    },
    index: {
      state: "ready",
      files: 1,
      freshness: "not_checked",
      schema_version: 2,
    },
    version: "0.1.0",
  });
});
afterEach(cleanup);
describe("Desktop navigation and native operations", () => {
  it("refreshes shared state after changes from another interface", async () => {
    mount();
    await screen.findByText("Start with a repository");
    expect(screen.getByText("0.1.0")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Refresh local data" }));
    await waitFor(() => expect(api.projects).toHaveBeenCalledTimes(2));
  });
  it("shows real empty state and prevents search without a selected repository", async () => {
    mount();
    expect(
      await screen.findByText("Start with a repository"),
    ).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Search" }));
    expect(
      await screen.findByText("Select a repository first"),
    ).toBeInTheDocument();
    expect(api.search).not.toHaveBeenCalled();
  });
  it("reports registry errors and offers retry", async () => {
    vi.mocked(api.projects).mockRejectedValue("Registry unavailable");
    mount();
    expect(await screen.findByRole("alert")).toHaveTextContent(
      "Registry unavailable",
    );
    fireEvent.click(screen.getByRole("button", { name: "Retry" }));
    await waitFor(() => expect(api.projects).toHaveBeenCalledTimes(2));
  });
  it("opens the command palette from the keyboard and debounces search queries", async () => {
    vi.mocked(api.projects).mockResolvedValue([
      { id: 7, name: "fixture", path: "/fixture", available: true },
    ]);
    vi.mocked(api.search).mockResolvedValue({
      results: [],
      truncated: false,
      next_offset: null,
      freshness: "snapshot_not_checked",
    });
    mount();
    await screen.findByText("fixture", { selector: "button.project-name" });
    fireEvent.keyDown(window, { key: "k", ctrlKey: true });
    const paletteInput = await screen.findByRole("textbox", {
      name: "Command palette",
    });
    fireEvent.change(paletteInput, { target: { value: "Go to Search" } });
    fireEvent.keyDown(paletteInput, { key: "Enter" });
    fireEvent.change(
      await screen.findByRole("textbox", { name: "Search code" }),
      { target: { value: "authenticate" } },
    );
    expect(api.search).not.toHaveBeenCalled();
    await waitFor(() =>
      expect(api.search).toHaveBeenCalledWith(7, "authenticate", 0, {}),
    );
    expect(await screen.findByText("No matches")).toBeInTheDocument();
  });
  it("confirms before unregistering a repository", async () => {
    vi.mocked(api.projects).mockResolvedValue([
      { id: 7, name: "fixture", path: "/fixture", available: true },
    ]);
    vi.mocked(api.remove).mockResolvedValue(undefined);
    vi.mocked(api.checkIndexFreshness).mockResolvedValue("validated_at_read");
    mount();
    await screen.findByText("fixture", { selector: "button.project-name" });
    fireEvent.click(screen.getByRole("button", { name: "Projects" }));
    fireEvent.click(screen.getByRole("button", { name: "Unregister" }));
    expect(api.remove).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole("button", { name: "Confirm unregister" }));
    await waitFor(() => expect(api.remove).toHaveBeenCalledTimes(1));
    expect(vi.mocked(api.remove).mock.calls[0]?.[0]).toBe(7);
  });
  it("restores focus to the trigger when the command palette closes", async () => {
    mount();
    await screen.findByText("Start with a repository");
    const trigger = screen.getByRole("button", {
      name: "Open command palette",
    }) as HTMLElement;
    trigger.focus();
    fireEvent.keyDown(window, { key: "k", ctrlKey: true });
    const paletteInput = await screen.findByRole("textbox", {
      name: "Command palette",
    });
    expect(document.activeElement).toBe(paletteInput);
    fireEvent.keyDown(paletteInput, { key: "Escape" });
    await waitFor(() => expect(document.activeElement).toBe(trigger));
  });
  it("checks freshness automatically, reindexes stale results, and rechecks", async () => {
    vi.mocked(api.projects).mockResolvedValue([
      { id: 7, name: "fixture", path: "/fixture", available: true },
    ]);
    vi.mocked(api.checkIndexFreshness)
      .mockResolvedValueOnce("validated_at_read")
      .mockResolvedValueOnce("stale")
      .mockResolvedValueOnce("validated_at_read");
    vi.mocked(api.index).mockResolvedValue({});
    mount();
    fireEvent.click(screen.getByRole("button", { name: "Search" }));
    const matched =
      "The index matched eligible source files at the last check.";
    expect(await screen.findByText(matched)).toBeInTheDocument();
    await waitFor(() =>
      expect(api.checkIndexFreshness).toHaveBeenCalledTimes(1),
    );
    const check = screen.getByRole("button", { name: "Recheck freshness" });

    fireEvent.click(check);
    expect(
      await screen.findByText(
        "The index is stale. Search results may omit recent changes.",
      ),
    ).toBeInTheDocument();
    expect(api.index).not.toHaveBeenCalled();

    fireEvent.click(screen.getByRole("button", { name: "Reindex" }));
    expect(await screen.findByText(matched)).toBeInTheDocument();
    expect(
      screen.queryByRole("button", { name: "Reindex" }),
    ).not.toBeInTheDocument();
    expect(api.index).toHaveBeenCalledExactlyOnceWith(7);
    expect(vi.mocked(api.checkIndexFreshness).mock.calls).toEqual([
      [7],
      [7],
      [7],
    ]);

    fireEvent.click(screen.getByRole("button", { name: "Dashboard" }));
    fireEvent.click(
      screen.getByRole("button", { name: "Open command palette" }),
    );
    const paletteInput = await screen.findByRole("textbox", {
      name: "Command palette",
    });
    fireEvent.change(paletteInput, { target: { value: "Go to Search" } });
    fireEvent.keyDown(paletteInput, { key: "Enter" });
    expect(await screen.findByText(matched)).toBeInTheDocument();
    expect(api.checkIndexFreshness).toHaveBeenCalledTimes(3);
    vi.mocked(api.checkIndexFreshness).mockResolvedValueOnce("missing");
    fireEvent.click(screen.getByRole("button", { name: "Recheck freshness" }));
    expect(
      await screen.findByRole("button", { name: "Index repository" }),
    ).toBeEnabled();
    expect(api.checkIndexFreshness).toHaveBeenCalledTimes(4);
  });
});
