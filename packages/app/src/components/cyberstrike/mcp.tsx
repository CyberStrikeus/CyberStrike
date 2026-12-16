"use client";

import {
  Loader2,
  Plug,
  PlugZap,
  Plus,
  KeyRound,
  Trash2,
  TriangleAlert,
  Wifi,
  WifiOff,
} from "lucide-react";
import * as React from "react";

import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetFooter,
  SheetHeader,
  SheetTitle,
} from "@/components/ui/sheet";
import { Switch } from "@/components/ui/switch";
import { cn } from "@/lib/utils";

// MCP (Model Context Protocol) servers extend the agent's tools. Mirrors the TUI's
// DialogMcp: GET /mcp → { name: MCP.Status } (status: connected / disabled / failed /
// needs_auth / needs_client_registration); POST /mcp {name,config} adds; DELETE /mcp/:name
// removes; POST /mcp/:name/connect|disconnect toggles. Config is local (command[]) or
// remote (url).
const API = process.env.NEXT_PUBLIC_CS_API ?? "";

type Status = { status: string; error?: string };
type Servers = Record<string, Status>;
type McpCfg = Record<string, { type?: string; url?: string; command?: string[]; enabled?: boolean }>;

const statusMeta: Record<string, { label: string; tint: string; icon: React.ElementType }> = {
  connected: { label: "connected", tint: "border-emerald-500/30 text-emerald-500", icon: Wifi },
  disabled: { label: "disabled", tint: "text-muted-foreground", icon: WifiOff },
  failed: { label: "failed", tint: "border-red-500/30 text-red-500", icon: TriangleAlert },
  needs_auth: { label: "needs auth", tint: "border-amber-500/30 text-amber-600 dark:text-amber-400", icon: KeyRound },
  needs_client_registration: {
    label: "needs registration",
    tint: "border-amber-500/30 text-amber-600 dark:text-amber-400",
    icon: KeyRound,
  },
};
const meta = (s: string) => statusMeta[s] ?? { label: s, tint: "text-muted-foreground", icon: WifiOff };

export function CyberStrikeMcp() {
  const [data, setData] = React.useState<Servers | null>(null);
  const [cfg, setCfg] = React.useState<McpCfg>({});
  const [err, setErr] = React.useState<string | null>(null);
  const [adding, setAdding] = React.useState(false);
  const [add, setAdd] = React.useState({ name: "", type: "local" as "local" | "remote", command: "", env: "", url: "", enabled: true });
  const [busy, setBusy] = React.useState(false);
  const [busyRow, setBusyRow] = React.useState<string | null>(null);
  const [msg, setMsg] = React.useState<string | null>(null);

  const load = React.useCallback(() => {
    setErr(null);
    Promise.all([
      fetch(`${API}/mcp`, { credentials: "include" }).then((r) => (r.ok ? r.json() : Promise.reject(new Error(`HTTP ${r.status}`)))),
      fetch(`${API}/config`, { credentials: "include" }).then((r) => (r.ok ? r.json() : {})).catch(() => ({})),
    ])
      .then(([m, c]: [Servers, { mcp?: McpCfg }]) => {
        setData(m ?? {});
        setCfg(c?.mcp ?? {});
      })
      .catch((e) => setErr(String(e.message ?? e)));
  }, []);
  React.useEffect(load, [load]);

  function submit() {
    if (!add.name.trim()) return;
    if (add.type === "local" ? !add.command.trim() : !add.url.trim()) return;
    setBusy(true);
    setMsg(null);
    // env as the TUI takes it: "KEY=VALUE, KEY2=VALUE2"
    const environment = Object.fromEntries(
      add.env
        .split(",")
        .map((s) => s.trim())
        .filter(Boolean)
        .map((s) => {
          const i = s.indexOf("=");
          return i === -1 ? [s, ""] : [s.slice(0, i).trim(), s.slice(i + 1).trim()];
        }),
    );
    const config =
      add.type === "local"
        ? { type: "local", command: add.command.trim().split(/\s+/), enabled: add.enabled, ...(Object.keys(environment).length ? { environment } : {}) }
        : { type: "remote", url: add.url.trim(), enabled: add.enabled };
    fetch(`${API}/mcp`, {
      method: "POST",
      credentials: "include",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ name: add.name.trim(), config }),
    })
      .then(async (r) => {
        const body = await r.json().catch(() => ({}));
        if (!r.ok) throw new Error(body.error ?? `HTTP ${r.status}`);
        setAdding(false);
        setAdd({ name: "", type: "local", command: "", env: "", url: "", enabled: true });
        load();
      })
      .catch((e) => setMsg(String(e.message ?? e)))
      .finally(() => setBusy(false));
  }

  // connect spawns the server (a local one runs `npx …`, which can download the package on
  // first use), so this is slow — hold a per-row busy state and show a spinner, otherwise the
  // click looks like it did nothing.
  const act = (name: string, verb: "connect" | "disconnect") => {
    setErr(null);
    setBusyRow(name);
    return fetch(`${API}/mcp/${encodeURIComponent(name)}/${verb}`, { method: "POST", credentials: "include" })
      .then((r) => (r.ok ? null : Promise.reject(new Error(`HTTP ${r.status}`))))
      .then(load)
      .catch((e) => setErr(`${verb} ${name}: ${String(e.message ?? e)}`))
      .finally(() => setBusyRow(null));
  };
  const remove = (name: string) => {
    setBusyRow(name);
    return fetch(`${API}/mcp/${encodeURIComponent(name)}`, { method: "DELETE", credentials: "include" })
      .then(load)
      .catch((e) => setErr(String(e.message ?? e)))
      .finally(() => setBusyRow(null));
  };

  const names = data ? Array.from(new Set([...Object.keys(data), ...Object.keys(cfg)])) : [];
  const connected = data ? names.filter((n) => data[n]?.status === "connected").length : 0;
  const endpoint = (name: string) => {
    const c = cfg[name];
    if (!c) return "";
    return c.url ?? (c.command ? c.command.join(" ") : "");
  };

  return (
    <div className="flex flex-col gap-4 p-4 md:p-6">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div className="flex flex-col gap-1">
          <div className="flex items-center gap-2 text-sm text-muted-foreground">
            <Plug className="size-3.5" /> Platform · MCP
          </div>
          <h1 className="text-2xl font-semibold tracking-tight">MCP</h1>
        </div>
        <Button size="sm" className="gap-1.5" onClick={() => { setMsg(null); setAdding(true); }}>
          <Plus className="size-4" /> Add MCP server
        </Button>
      </div>

      <p className="max-w-3xl text-sm text-muted-foreground">
        Model Context Protocol servers give the agent extra tools. A{" "}
        <span className="font-medium text-foreground">local</span> server runs from a command on this machine; a{" "}
        <span className="font-medium text-foreground">remote</span> one is reached over a URL. Enable or disable each,
        and the agent picks up its tools on connect.
      </p>

      <div className="flex items-center justify-between pt-1">
        <h2 className="text-sm font-medium">
          MCP servers {data && <span className="text-muted-foreground">· {connected}/{names.length} connected</span>}
        </h2>
        <span className="font-mono text-[11px] text-muted-foreground">GET {API || ""}/mcp</span>
      </div>

      {err ? (
        <div className="flex flex-col items-center gap-2 rounded-xl border border-dashed p-10 text-center">
          <WifiOff className="size-6 text-muted-foreground" />
          <p className="text-sm font-medium">Couldn&apos;t reach the MCP service</p>
          <p className="max-w-sm text-xs text-muted-foreground">{API || "/"}/mcp — {err}. Is the CyberStrike server running?</p>
          <Button variant="outline" size="sm" onClick={load}>Retry</Button>
        </div>
      ) : !data ? (
        <div className="flex items-center justify-center gap-2 rounded-xl border p-10 text-sm text-muted-foreground">
          <Loader2 className="size-4 animate-spin" /> Loading MCP servers…
        </div>
      ) : names.length === 0 ? (
        <div className="flex flex-col items-center gap-2 rounded-xl border border-dashed p-12 text-center">
          <Plug className="size-6 text-muted-foreground" />
          <p className="text-sm font-medium">No MCP servers configured</p>
          <p className="max-w-md text-xs text-muted-foreground">
            Add a local command or a remote URL. The agent connects on enable and gains that server&apos;s tools.
          </p>
          <Button size="sm" className="mt-1 gap-1.5" onClick={() => setAdding(true)}><Plus className="size-4" /> Add MCP server</Button>
        </div>
      ) : (
        <div className="overflow-hidden rounded-xl border">
          <table className="w-full border-collapse text-sm">
            <thead className="bg-muted/50">
              <tr className="text-left text-xs text-muted-foreground [&>th]:px-3 [&>th]:py-2 [&>th]:font-medium">
                <th>Server</th>
                <th>Type</th>
                <th>Endpoint</th>
                <th>Status</th>
                <th>Detail</th>
                <th className="text-right">Actions</th>
              </tr>
            </thead>
            <tbody className="[&>tr]:border-t [&>tr]:border-border">
              {names.map((name) => {
                const st = data[name] ?? { status: "disabled" };
                const m = meta(st.status);
                const isUp = st.status === "connected";
                return (
                  <tr key={name} className="[&>td]:px-3 [&>td]:py-2 [&>td]:align-middle">
                    <td className="font-mono font-medium">{name}</td>
                    <td className="text-xs text-muted-foreground">{cfg[name]?.type ?? "—"}</td>
                    <td className="max-w-0"><p className="truncate font-mono text-xs text-muted-foreground">{endpoint(name) || <span className="opacity-40">—</span>}</p></td>
                    <td>
                      <Badge variant="outline" className={cn("gap-1 font-normal", m.tint)}>
                        <m.icon className="size-3" />{m.label}
                      </Badge>
                    </td>
                    <td className="max-w-0"><p className="truncate text-xs text-muted-foreground">{st.error ?? ""}</p></td>
                    <td>
                      <div className="flex items-center justify-end gap-1">
                        {busyRow === name ? (
                          <Button variant="ghost" size="sm" disabled className="h-7 gap-1 px-2 text-xs">
                            <Loader2 className="size-3.5 animate-spin" /> {isUp ? "Disconnecting…" : "Connecting…"}
                          </Button>
                        ) : isUp ? (
                          <Button variant="ghost" size="sm" className="h-7 gap-1 px-2 text-xs" onClick={() => act(name, "disconnect")}><Plug className="size-3.5" /> Disconnect</Button>
                        ) : (
                          <Button variant="ghost" size="sm" className="h-7 gap-1 px-2 text-xs" onClick={() => act(name, "connect")}><PlugZap className="size-3.5" /> Connect</Button>
                        )}
                        <Button variant="ghost" size="sm" disabled={busyRow === name} className="h-7 gap-1 px-2 text-xs text-muted-foreground hover:text-destructive" onClick={() => remove(name)}><Trash2 className="size-3.5" /></Button>
                      </div>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}

      {/* Add MCP server */}
      <Sheet open={adding} onOpenChange={(o) => !o && setAdding(false)}>
        <SheetContent className="flex w-full flex-col gap-0 p-0 sm:max-w-md">
          <SheetHeader className="border-b p-5">
            <SheetTitle className="flex items-center gap-2"><Plug className="size-4 text-muted-foreground" /> Add MCP server</SheetTitle>
            <SheetDescription>Register a local command or a remote URL. Enable it to connect and load its tools.</SheetDescription>
          </SheetHeader>
          <div className="flex-1 space-y-4 overflow-y-auto p-5">
            <div className="grid gap-1.5">
              <Label htmlFor="m-name">Server name</Label>
              <Input id="m-name" value={add.name} onChange={(e) => setAdd({ ...add, name: e.target.value })} placeholder="e.g. github-security" />
            </div>
            <div className="grid gap-1.5">
              <Label>Type</Label>
              <div className="flex gap-2">
                <Button type="button" size="sm" variant={add.type === "local" ? "default" : "outline"} onClick={() => setAdd({ ...add, type: "local" })}>Local</Button>
                <Button type="button" size="sm" variant={add.type === "remote" ? "default" : "outline"} onClick={() => setAdd({ ...add, type: "remote" })}>Remote</Button>
              </div>
            </div>
            {add.type === "local" ? (
              <>
                <div className="grid gap-1.5">
                  <Label htmlFor="m-command">Command</Label>
                  <Input id="m-command" value={add.command} onChange={(e) => setAdd({ ...add, command: e.target.value })} placeholder="npx -y @modelcontextprotocol/server-github" />
                  <p className="text-xs text-muted-foreground">Full command to start the server, space-separated (npx, bunx, a binary, or a script).</p>
                </div>
                <div className="grid gap-1.5">
                  <Label htmlFor="m-env">Environment variables <span className="text-muted-foreground">(optional)</span></Label>
                  <Input id="m-env" value={add.env} onChange={(e) => setAdd({ ...add, env: e.target.value })} placeholder="KEY=VALUE, KEY2=VALUE2" />
                  <p className="text-xs text-muted-foreground">Passed to the server process, e.g. an API key it reads.</p>
                </div>
              </>
            ) : (
              <div className="grid gap-1.5">
                <Label htmlFor="m-url">Server URL</Label>
                <Input id="m-url" value={add.url} onChange={(e) => setAdd({ ...add, url: e.target.value })} placeholder="https://mcp.example.com/sse" />
              </div>
            )}
            <div className="flex items-center justify-between rounded-lg border px-3 py-2">
              <div><div className="text-sm">Enabled on startup</div><p className="text-xs text-muted-foreground">Connect this server when the agent starts.</p></div>
              <Switch checked={add.enabled} onCheckedChange={(v) => setAdd({ ...add, enabled: v })} />
            </div>
            {msg && <p className="rounded-lg border border-destructive/30 bg-destructive/10 p-2 text-xs text-destructive">{msg}</p>}
          </div>
          <SheetFooter className="flex-row justify-end gap-2 border-t p-4">
            <Button variant="outline" onClick={() => setAdding(false)}>Cancel</Button>
            <Button onClick={submit} disabled={busy || !add.name.trim() || (add.type === "local" ? !add.command.trim() : !add.url.trim())}>
              {busy ? <><Loader2 className="mr-1.5 size-4 animate-spin" /> Adding…</> : "Add"}
            </Button>
          </SheetFooter>
        </SheetContent>
      </Sheet>
    </div>
  );
}
