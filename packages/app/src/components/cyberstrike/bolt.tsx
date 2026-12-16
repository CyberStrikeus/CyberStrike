"use client";

import {
  Info,
  KeyRound,
  Loader2,
  Plug,
  PlugZap,
  Plus,
  Server,
  Zap,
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

// A Bolt server is a dockerized, self-contained server (its own repo)
// that bundles recon/exec and is driven by the orchestrator over an Ed25519
// signed channel. GET /bolt → { name: MCP.Status } (bolt.ts). Status is one of
// connected / disabled / failed / needs_auth / needs_client_registration.
const API = process.env.NEXT_PUBLIC_CS_API ?? "";

type Status = { status: string; error?: string };
type Bolts = Record<string, Status>;
type BoltCfg = Record<string, { url: string; enabled?: boolean; timeout?: number }>;

const statusMeta: Record<string, { label: string; tint: string; icon: React.ElementType }> = {
  connected: { label: "connected", tint: "border-emerald-500/30 text-emerald-500", icon: Wifi },
  disabled: { label: "disabled", tint: "text-muted-foreground", icon: WifiOff },
  failed: { label: "failed", tint: "border-red-500/30 text-red-500", icon: TriangleAlert },
  needs_auth: { label: "needs auth", tint: "border-amber-500/30 text-amber-600 dark:text-amber-400", icon: KeyRound },
  needs_client_registration: { label: "needs pairing", tint: "border-amber-500/30 text-amber-600 dark:text-amber-400", icon: KeyRound },
};
const meta = (s: string) => statusMeta[s] ?? { label: s, tint: "text-muted-foreground", icon: WifiOff };

export function CyberStrikeBolt() {
  const [data, setData] = React.useState<Bolts | null>(null);
  const [cfg, setCfg] = React.useState<BoltCfg>({});
  const [err, setErr] = React.useState<string | null>(null);
  const [mode, setMode] = React.useState<null | "add" | { pair: string }>(null);
  const [add, setAdd] = React.useState({ name: "", url: "", enabled: true, timeout: "" });
  const [pairForm, setPairForm] = React.useState({ url: "", adminToken: "" });
  const [busy, setBusy] = React.useState(false);
  const [msg, setMsg] = React.useState<string | null>(null);

  const load = React.useCallback(() => {
    setErr(null);
    Promise.all([
      fetch(`${API}/bolt`, { credentials: "include" }).then((r) => (r.ok ? r.json() : Promise.reject(new Error(`HTTP ${r.status}`)))),
      fetch(`${API}/config`, { credentials: "include" }).then((r) => (r.ok ? r.json() : {})).catch(() => ({})),
    ])
      .then(([b, c]: [Bolts, { bolt?: BoltCfg }]) => {
        setData(b ?? {});
        setCfg(c?.bolt ?? {});
      })
      .catch((e) => setErr(String(e.message ?? e)));
  }, []);
  React.useEffect(load, [load]);

  function addBolt() {
    if (!add.name.trim() || !add.url.trim()) return;
    setBusy(true);
    setMsg(null);
    const config: Record<string, unknown> = { url: add.url.trim(), enabled: add.enabled };
    if (add.timeout.trim()) config.timeout = Number(add.timeout);
    fetch(`${API}/bolt`, {
      method: "POST",
      credentials: "include",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ name: add.name.trim(), config }),
    })
      .then(async (r) => {
        const body = await r.json().catch(() => ({}));
        if (!r.ok) throw new Error(body.error ?? `HTTP ${r.status}`);
        setMode(null);
        setAdd({ name: "", url: "", enabled: true, timeout: "" });
        load();
      })
      .catch((e) => setMsg(String(e.message ?? e)))
      .finally(() => setBusy(false));
  }

  function pair(name: string) {
    if (!pairForm.url.trim() || !pairForm.adminToken.trim()) return;
    setBusy(true);
    setMsg(null);
    fetch(`${API}/bolt/${encodeURIComponent(name)}/pair`, {
      method: "POST",
      credentials: "include",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ url: pairForm.url.trim(), adminToken: pairForm.adminToken.trim() }),
    })
      .then(async (r) => {
        const body = await r.json().catch(() => ({}));
        if (!r.ok) throw new Error(body.error ?? `HTTP ${r.status}`);
        setMode(null);
        setPairForm({ url: "", adminToken: "" });
        load();
      })
      .catch((e) => setMsg(String(e.message ?? e)))
      .finally(() => setBusy(false));
  }

  const act = (name: string, verb: "connect" | "disconnect") =>
    fetch(`${API}/bolt/${encodeURIComponent(name)}/${verb}`, { method: "POST", credentials: "include" }).then(load).catch((e) => setErr(String(e.message ?? e)));
  const remove = (name: string) =>
    fetch(`${API}/bolt/${encodeURIComponent(name)}`, { method: "DELETE", credentials: "include" }).then(load).catch((e) => setErr(String(e.message ?? e)));

  const names = data ? Array.from(new Set([...Object.keys(data), ...Object.keys(cfg)])) : [];
  const connected = data ? names.filter((n) => data[n]?.status === "connected").length : 0;

  return (
    <div className="flex flex-col gap-4 p-4 md:p-6">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div className="flex flex-col gap-1">
          <div className="flex items-center gap-2 text-sm text-muted-foreground">
            <Zap className="size-3.5" /> Platform · Bolt
          </div>
          <h1 className="text-2xl font-semibold tracking-tight">Bolt</h1>
        </div>
        <Button size="sm" className="gap-1.5" onClick={() => { setMsg(null); setMode("add"); }}>
          <Plus className="size-4" /> Add Bolt server
        </Button>
      </div>

      <p className="max-w-3xl text-sm text-muted-foreground">
        A <span className="font-medium text-foreground">Bolt server</span> is a self-contained, dockerized
        server (shipped from its own repo) that bundles recon and execution. The orchestrator pairs with it over an
        Ed25519 signed channel and drives it; results are read from its store. Run one per VPS, region or network you
        need reach into.
      </p>

      <div className="flex items-center justify-between pt-1">
        <h2 className="text-sm font-medium">
          Bolt servers {data && <span className="text-muted-foreground">· {connected}/{names.length} connected</span>}
        </h2>
        <span className="font-mono text-[11px] text-muted-foreground">GET {API || ""}/bolt</span>
      </div>

      {err ? (
        <div className="flex flex-col items-center gap-2 rounded-xl border border-dashed p-10 text-center">
          <WifiOff className="size-6 text-muted-foreground" />
          <p className="text-sm font-medium">Couldn&apos;t reach the Bolt service</p>
          <p className="max-w-sm text-xs text-muted-foreground">{API || "/"}/bolt — {err}. Is the CyberStrike server running?</p>
          <Button variant="outline" size="sm" onClick={load}>Retry</Button>
        </div>
      ) : !data ? (
        <div className="flex items-center justify-center gap-2 rounded-xl border p-10 text-sm text-muted-foreground">
          <Loader2 className="size-4 animate-spin" /> Loading Bolt servers…
        </div>
      ) : names.length === 0 ? (
        <div className="flex flex-col items-center gap-2 rounded-xl border border-dashed p-12 text-center">
          <Server className="size-6 text-muted-foreground" />
          <p className="text-sm font-medium">No Bolt servers configured</p>
          <p className="max-w-md text-xs text-muted-foreground">
            Spin up a Bolt server (its own repo ships a Docker image), then add it here by URL and pair it with its
            admin token. The orchestrator will drive it for recon and execution.
          </p>
          <Button size="sm" className="mt-1 gap-1.5" onClick={() => setMode("add")}><Plus className="size-4" /> Add Bolt server</Button>
        </div>
      ) : (
        <div className="overflow-hidden rounded-xl border">
          <table className="w-full border-collapse text-sm">
            <thead className="bg-muted/50">
              <tr className="text-left text-xs text-muted-foreground [&>th]:px-3 [&>th]:py-2 [&>th]:font-medium">
                <th>Server</th>
                <th>URL</th>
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
                    <td className="font-mono text-xs text-muted-foreground">{cfg[name]?.url ?? <span className="opacity-40">—</span>}</td>
                    <td>
                      <Badge variant="outline" className={cn("gap-1 font-normal", m.tint)}>
                        <m.icon className="size-3" />{m.label}
                      </Badge>
                    </td>
                    <td className="max-w-0"><p className="truncate text-xs text-muted-foreground">{st.error ?? ""}</p></td>
                    <td>
                      <div className="flex items-center justify-end gap-1">
                        {isUp ? (
                          <Button variant="ghost" size="sm" className="h-7 gap-1 px-2 text-xs" onClick={() => act(name, "disconnect")}><Plug className="size-3.5" /> Disconnect</Button>
                        ) : (
                          <Button variant="ghost" size="sm" className="h-7 gap-1 px-2 text-xs" onClick={() => act(name, "connect")}><PlugZap className="size-3.5" /> Connect</Button>
                        )}
                        <Button variant="ghost" size="sm" className="h-7 gap-1 px-2 text-xs" onClick={() => { setMsg(null); setPairForm({ url: "", adminToken: "" }); setMode({ pair: name }); }}><KeyRound className="size-3.5" /> Pair</Button>
                        <Button variant="ghost" size="sm" className="h-7 gap-1 px-2 text-xs text-muted-foreground hover:text-destructive" onClick={() => remove(name)}><Trash2 className="size-3.5" /></Button>
                      </div>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}

      {/* Add Bolt server */}
      <Sheet open={mode === "add"} onOpenChange={(o) => !o && setMode(null)}>
        <SheetContent className="flex w-full flex-col gap-0 p-0 sm:max-w-md">
          <SheetHeader className="border-b p-5">
            <SheetTitle className="flex items-center gap-2"><Server className="size-4 text-muted-foreground" /> Add Bolt server</SheetTitle>
            <SheetDescription>Register a Bolt server by URL. Pair it afterwards to establish the signed channel.</SheetDescription>
          </SheetHeader>
          <div className="flex-1 space-y-4 overflow-y-auto p-5">
            <div className="grid gap-1.5">
              <Label htmlFor="b-name">Name</Label>
              <Input id="b-name" value={add.name} onChange={(e) => setAdd({ ...add, name: e.target.value })} placeholder="e.g. vps-eu-1" />
            </div>
            <div className="grid gap-1.5">
              <Label htmlFor="b-url">Server URL</Label>
              <Input id="b-url" value={add.url} onChange={(e) => setAdd({ ...add, url: e.target.value })} placeholder="http://myserver:3001" />
            </div>
            <div className="flex items-center justify-between rounded-lg border px-3 py-2">
              <div><div className="text-sm">Enabled on startup</div><p className="text-xs text-muted-foreground">Connect this Bolt server when CyberStrike starts.</p></div>
              <Switch checked={add.enabled} onCheckedChange={(v) => setAdd({ ...add, enabled: v })} />
            </div>
            <div className="grid gap-1.5">
              <Label htmlFor="b-timeout">Request timeout (ms) <span className="text-muted-foreground">(optional)</span></Label>
              <Input id="b-timeout" type="number" value={add.timeout} onChange={(e) => setAdd({ ...add, timeout: e.target.value })} placeholder="30000" className="w-40" />
            </div>
            {msg && <p className="rounded-lg border border-destructive/30 bg-destructive/10 p-2 text-xs text-destructive">{msg}</p>}
          </div>
          <SheetFooter className="flex-row justify-end gap-2 border-t p-4">
            <Button variant="outline" onClick={() => setMode(null)}>Cancel</Button>
            <Button onClick={addBolt} disabled={busy || !add.name.trim() || !add.url.trim()}>{busy ? <><Loader2 className="mr-1.5 size-4 animate-spin" /> Adding…</> : "Add"}</Button>
          </SheetFooter>
        </SheetContent>
      </Sheet>

      {/* Pair Bolt server */}
      <Sheet open={typeof mode === "object" && mode !== null} onOpenChange={(o) => !o && setMode(null)}>
        <SheetContent className="flex w-full flex-col gap-0 p-0 sm:max-w-md">
          {typeof mode === "object" && mode !== null && (
            <>
              <SheetHeader className="border-b p-5">
                <SheetTitle className="flex items-center gap-2 font-mono"><KeyRound className="size-4 text-muted-foreground" /> Pair {mode.pair}</SheetTitle>
                <SheetDescription>Ed25519 key exchange with the Bolt server using its admin token.</SheetDescription>
              </SheetHeader>
              <div className="flex-1 space-y-4 overflow-y-auto p-5">
                <div className="grid gap-1.5">
                  <Label htmlFor="p-url">Server URL</Label>
                  <Input id="p-url" value={pairForm.url} onChange={(e) => setPairForm({ ...pairForm, url: e.target.value })} placeholder="http://myserver:3001" />
                </div>
                <div className="grid gap-1.5">
                  <Label htmlFor="p-token">Admin token</Label>
                  <Input id="p-token" type="password" value={pairForm.adminToken} onChange={(e) => setPairForm({ ...pairForm, adminToken: e.target.value })} placeholder="admin token" />
                </div>
                {msg && <p className="rounded-lg border border-destructive/30 bg-destructive/10 p-2 text-xs text-destructive">{msg}</p>}
                <div className="flex items-start gap-2 rounded-lg border bg-muted/30 p-3 text-xs text-muted-foreground">
                  <Info className="mt-0.5 size-3.5 shrink-0" />
                  Pairing exchanges Ed25519 keys and stores the client credentials, so every later request to this
                  Bolt server is signed. Required before the orchestrator can drive it.
                </div>
              </div>
              <SheetFooter className="flex-row justify-end gap-2 border-t p-4">
                <Button variant="outline" onClick={() => setMode(null)}>Cancel</Button>
                <Button onClick={() => pair(mode.pair)} disabled={busy || !pairForm.url.trim() || !pairForm.adminToken.trim()}>{busy ? <><Loader2 className="mr-1.5 size-4 animate-spin" /> Pairing…</> : "Pair"}</Button>
              </SheetFooter>
            </>
          )}
        </SheetContent>
      </Sheet>
    </div>
  );
}
