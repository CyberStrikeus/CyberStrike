"use client";

import * as React from "react";

import { type Workspace, workspaces } from "./findings/data";
import { type Target, inferKind } from "./scope";

// A "project" is the real top-level container (schema: project → session → vulnerability).
// It is tied to a worktree/target and holds its sessions, findings, recon and scope.
export type Project = Workspace;

const API = process.env.NEXT_PUBLIC_CS_API ?? "";

// Backend Project.Info → the switcher's Workspace shape. Projects created from the UI
// carry a name; directory-derived ones (a git repo, the global store) fall back to the
// worktree basename so the switcher always has a human label.
type SrvProject = { id: string; name?: string; worktree?: string };
function toWorkspace(p: SrvProject): Workspace {
  const base = (p.worktree ?? "").split("/").filter(Boolean).pop() ?? p.id.slice(0, 8);
  const name = p.name || base;
  return { id: p.id, name, short: name.slice(0, 16), status: "Active" };
}

type Ctx = {
  id: string;
  setId: (id: string) => void;
  projects: Project[];
  // True until the first backend project list resolves. The shell waits on this so it can
  // tell "no projects yet" (show onboarding) from "haven't loaded yet" (show nothing).
  loading: boolean;
  add: (input: { name: string; target?: string; status?: string }) => string;
  name: (id: string) => string;
  // The project's worktree/directory — the server scopes session create/list by it
  // (`?directory=`). Empty string until the backend project list loads.
  dir: (id: string) => string;
  // Scope / targets live with the project (the create-target you enter seeds it).
  scope: (id: string) => Target[];
  addTarget: (id: string, t: Target) => void;
  toggleTarget: (id: string, value: string) => void;
  removeTarget: (id: string, value: string) => void;
};

const Context = React.createContext<Ctx | null>(null);

const slug = (s: string) =>
  s
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 40) || "project";

// Backend scope entry (GET /scope) → the UI's Target shape. Kind is stored as the UI label
// ("Domain"/"Wildcard"/…); fall back to inferKind if an older row used a lowercase kind.
type SrvScope = { id: string; value: string; kind: string; scope: "in" | "out"; source?: string; time?: { updated?: number } };
const KIND: Record<string, Target["kind"]> = {
  Domain: "Domain", Wildcard: "Wildcard", IP: "IP", CIDR: "CIDR", URL: "URL",
  domain: "Domain", wildcard: "Wildcard", ip: "IP", cidr: "CIDR", url: "URL",
};
const sinceAgo = (ms?: number) => {
  if (!ms) return "—";
  const s = (Date.now() - ms) / 1000;
  if (s < 60) return "just now";
  if (s < 3600) return `${Math.floor(s / 60)}m ago`;
  if (s < 86400) return `${Math.floor(s / 3600)}h ago`;
  return `${Math.floor(s / 86400)}d ago`;
};
const toTarget = (e: SrvScope): Target => ({
  value: e.value,
  kind: KIND[e.kind] ?? inferKind(e.value),
  scope: e.scope === "out" ? "out" : "in",
  source: e.source ?? "manual",
  findings: 0,
  lastSeen: sinceAgo(e.time?.updated),
});

export function WorkspaceProvider({ children }: { children: React.ReactNode }) {
  // Project-first: start with NO projects. The backend is the source of truth; an empty
  // list means the user hasn't created an engagement yet (the shell shows onboarding),
  // not that we should invent a placeholder project.
  const [projects, setProjects] = React.useState<Project[]>([]);
  const [id, setId] = React.useState("");
  const [loading, setLoading] = React.useState(true);
  // Engagement scope per project, loaded from the backend (GET /scope) — not seeded.
  const [scopes, setScopes] = React.useState<Record<string, Target[]>>({});
  const [dirs, setDirs] = React.useState<Record<string, string>>({});

  const loadScope = React.useCallback((pid: string) => {
    if (!pid) return;
    fetch(`${API}/scope?projectID=${encodeURIComponent(pid)}`, { credentials: "include" })
      .then((r) => (r.ok ? r.json() : []))
      .then((rows: SrvScope[]) => setScopes((s) => ({ ...s, [pid]: (rows ?? []).map(toTarget) })))
      .catch(() => {});
  }, []);

  // Load the real projects from the backend. An empty result stays empty (honest) so the
  // shell can prompt the user to create their first engagement.
  const refresh = React.useCallback(
    () =>
      fetch(`${API}/project`, { credentials: "include" })
        .then((r) => (r.ok ? r.json() : null))
        .then((rows: SrvProject[] | null) => {
          const mapped = (rows ?? []).map(toWorkspace);
          setProjects(mapped);
          setDirs(Object.fromEntries((rows ?? []).map((p) => [p.id, p.worktree ?? ""])));
          setId((cur) => (mapped.some((p) => p.id === cur) ? cur : (mapped[0]?.id ?? "")));
        })
        .catch(() => {})
        .finally(() => setLoading(false)),
    [],
  );

  React.useEffect(() => {
    refresh();
  }, [refresh]);

  // The global command palette lives above this provider; it asks to switch project via an event.
  React.useEffect(() => {
    const h = (e: Event) => {
      const id = (e as CustomEvent<string>).detail;
      if (id) setId(id);
    };
    window.addEventListener("cs:set-project", h);
    return () => window.removeEventListener("cs:set-project", h);
  }, []);

  // Load the active project's scope from the backend whenever it changes.
  React.useEffect(() => {
    if (id) loadScope(id);
  }, [id, loadScope]);

  const add: Ctx["add"] = (input) => {
    // Optimistic local entry so the switcher updates instantly; the server assigns the
    // real id (hash of the name), which we reconcile via refresh() once the POST lands.
    const existing = new Set(projects.map((p) => p.id));
    const base = slug(input.name);
    let next = base;
    let i = 2;
    while (existing.has(next)) next = `${base}-${i++}`;
    const target = input.target?.trim();
    const project: Project = {
      id: next,
      name: input.name.trim() || "New project",
      short: target || input.name.trim().slice(0, 16) || "New",
      status: input.status ?? "Active",
    };
    setProjects((p) => [...p, project]);
    setId(next);
    fetch(`${API}/project`, {
      method: "POST",
      credentials: "include",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ name: input.name.trim() }),
    })
      .then((r) => (r.ok ? r.json() : null))
      .then(async (p: SrvProject | null) => {
        if (!p) return;
        // Persist the target entered at creation as the project's first in-scope entry.
        if (target) {
          await fetch(`${API}/scope`, {
            method: "POST",
            credentials: "include",
            headers: { "content-type": "application/json" },
            body: JSON.stringify({ projectID: p.id, value: target, kind: inferKind(target), scope: "in", source: "manual" }),
          }).catch(() => {});
        }
        await refresh();
        setId(p.id);
        loadScope(p.id);
      })
      .catch(() => {});
    return next;
  };

  const name: Ctx["name"] = (pid) => projects.find((p) => p.id === pid)?.name ?? "—";
  const dir: Ctx["dir"] = (pid) => dirs[pid] ?? "";
  const scope: Ctx["scope"] = (pid) => scopes[pid] ?? [];
  // Each mutator updates local state optimistically, persists to the backend (POST/DELETE
  // /scope), then reloads that project's scope so the UI reflects the stored truth.
  const addTarget: Ctx["addTarget"] = (pid, t) => {
    setScopes((s) => ({ ...s, [pid]: [t, ...(s[pid] ?? []).filter((x) => x.value !== t.value)] }));
    fetch(`${API}/scope`, {
      method: "POST",
      credentials: "include",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ projectID: pid, value: t.value, kind: t.kind, scope: t.scope, source: t.source }),
    })
      .then(() => loadScope(pid))
      .catch(() => {});
  };
  const toggleTarget: Ctx["toggleTarget"] = (pid, value) => {
    setScopes((s) => ({
      ...s,
      [pid]: (s[pid] ?? []).map((t) =>
        t.value === value ? { ...t, scope: t.scope === "in" ? "out" : "in" } : t,
      ),
    }));
    fetch(`${API}/scope/toggle`, {
      method: "POST",
      credentials: "include",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ projectID: pid, value }),
    })
      .then(() => loadScope(pid))
      .catch(() => {});
  };
  const removeTarget: Ctx["removeTarget"] = (pid, value) => {
    setScopes((s) => ({ ...s, [pid]: (s[pid] ?? []).filter((t) => t.value !== value) }));
    fetch(`${API}/scope?projectID=${encodeURIComponent(pid)}&value=${encodeURIComponent(value)}`, {
      method: "DELETE",
      credentials: "include",
    })
      .then(() => loadScope(pid))
      .catch(() => {});
  };

  return (
    <Context.Provider
      value={{ id, setId, projects, loading, add, name, dir, scope, addTarget, toggleTarget, removeTarget }}
    >
      {children}
    </Context.Provider>
  );
}

export function useWorkspace(): Ctx {
  return (
    React.useContext(Context) ?? {
      id: "",
      setId: () => {},
      projects: workspaces,
      loading: false,
      add: () => "",
      name: (pid) => workspaces.find((p) => p.id === pid)?.name ?? "—",
      dir: () => "",
      scope: () => [],
      addTarget: () => {},
      toggleTarget: () => {},
      removeTarget: () => {},
    }
  );
}
