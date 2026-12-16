"use client";

import {
  BadgeCheck,
  Check,
  Cpu,
  Info,
  Loader2,
  Monitor,
  Moon,
  Palette,
  Server,
  Settings2,
  Sun,
} from "lucide-react";
import { useTheme } from "next-themes";
import * as React from "react";

import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { cn } from "@/lib/utils";

// Wired to the real config/provider routes. GET /config/providers →
// { providers: Provider.Info[], default: Record<pid, mid> } where
// Provider.Info = { id, name, env[], models: Record<mid, {id,name}> }.
// POST /provider/model { providerID, modelID } records the selection so every
// server-side surface (HackBrowser, navigator, compaction, watchdog) resolves it.
const API = process.env.NEXT_PUBLIC_CS_API ?? "";

type Model = { id: string; name: string };
type Provider = { id: string; name: string; env?: string[]; models: Record<string, Model> };
type Providers = { providers: Provider[]; default: Record<string, string> };

function Card({ icon: Icon, title, desc, children }: { icon: React.ElementType; title: string; desc?: string; children: React.ReactNode }) {
  return (
    <section className="rounded-xl border bg-card">
      <div className="flex items-start gap-3 border-b p-5">
        <div className="flex size-9 shrink-0 items-center justify-center rounded-lg border bg-muted/40">
          <Icon className="size-4 text-muted-foreground" />
        </div>
        <div>
          <h2 className="text-sm font-medium">{title}</h2>
          {desc && <p className="text-xs text-muted-foreground">{desc}</p>}
        </div>
      </div>
      <div className="p-5">{children}</div>
    </section>
  );
}

export function CyberStrikeSettings() {
  const [data, setData] = React.useState<Providers | null>(null);
  const [err, setErr] = React.useState<string | null>(null);
  const [pid, setPid] = React.useState("");
  const [mid, setMid] = React.useState("");
  const [saved, setSaved] = React.useState(false);
  const [saving, setSaving] = React.useState(false);
  const { theme, setTheme } = useTheme();
  const [mounted, setMounted] = React.useState(false);
  React.useEffect(() => setMounted(true), []);

  React.useEffect(() => {
    fetch(`${API}/config/providers`, { credentials: "include" })
      .then((r) => (r.ok ? r.json() : Promise.reject(new Error(`HTTP ${r.status}`))))
      .then((d: Providers) => {
        setData(d);
        const first = d.providers[0];
        if (first) {
          setPid(first.id);
          setMid(d.default[first.id] ?? Object.keys(first.models)[0] ?? "");
        }
      })
      .catch((e) => setErr(String(e.message ?? e)));
  }, []);

  const provider = data?.providers.find((p) => p.id === pid);

  function save(nextPid: string, nextMid: string) {
    setSaving(true);
    setSaved(false);
    fetch(`${API}/provider/model`, {
      method: "POST",
      credentials: "include",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ providerID: nextPid, modelID: nextMid }),
    })
      .then((r) => (r.ok ? r.json() : Promise.reject(new Error(`HTTP ${r.status}`))))
      .then(() => { setSaved(true); setTimeout(() => setSaved(false), 2000); })
      .catch((e) => setErr(String(e.message ?? e)))
      .finally(() => setSaving(false));
  }

  function onProvider(v: string) {
    setPid(v);
    const p = data?.providers.find((x) => x.id === v);
    const m = data?.default[v] ?? (p ? Object.keys(p.models)[0] : "") ?? "";
    setMid(m);
    if (m) save(v, m);
  }
  function onModel(v: string) {
    setMid(v);
    save(pid, v);
  }

  const themes = [
    { key: "light", label: "Light", icon: Sun },
    { key: "dark", label: "Dark", icon: Moon },
    { key: "system", label: "System", icon: Monitor },
  ];

  return (
    <div className="flex flex-col gap-4 p-4 md:p-6">
      <div className="flex flex-col gap-1">
        <div className="flex items-center gap-2 text-sm text-muted-foreground">
          <Settings2 className="size-3.5" /> System · settings
        </div>
        <h1 className="text-2xl font-semibold tracking-tight">Settings</h1>
      </div>

      <div className="grid max-w-3xl gap-4">
        <Card icon={Cpu} title="Model" desc="The model agents use. Recorded server-side so every surface resolves the same one (BYO key).">
          {err ? (
            <p className="text-sm text-muted-foreground">Couldn&apos;t load providers from {API || "/"}/config/providers — {err}</p>
          ) : !data ? (
            <div className="flex items-center gap-2 text-sm text-muted-foreground"><Loader2 className="size-4 animate-spin" /> Loading providers…</div>
          ) : data.providers.length === 0 ? (
            <p className="text-sm text-muted-foreground">No providers configured. Add one with its API key to select a model.</p>
          ) : (
            <div className="flex flex-col gap-4">
              <div className="grid gap-3 sm:grid-cols-2">
                <div className="grid gap-1.5">
                  <label className="text-xs font-medium text-muted-foreground">Provider</label>
                  <Select value={pid} onValueChange={onProvider}>
                    <SelectTrigger><SelectValue /></SelectTrigger>
                    <SelectContent>
                      {data.providers.map((p) => <SelectItem key={p.id} value={p.id}>{p.name}</SelectItem>)}
                    </SelectContent>
                  </Select>
                </div>
                <div className="grid gap-1.5">
                  <label className="text-xs font-medium text-muted-foreground">Model</label>
                  <Select value={mid} onValueChange={onModel} disabled={!provider}>
                    <SelectTrigger><SelectValue placeholder="Select a model" /></SelectTrigger>
                    <SelectContent className="max-h-[320px]">
                      {provider && Object.values(provider.models).map((m) => <SelectItem key={m.id} value={m.id}>{m.name}</SelectItem>)}
                    </SelectContent>
                  </Select>
                </div>
              </div>
              <div className="flex items-center gap-2 text-xs text-muted-foreground">
                {saving ? <><Loader2 className="size-3.5 animate-spin" /> Saving…</> : saved ? <><Check className="size-3.5 text-emerald-500" /> Saved — <span className="font-mono">{mid}</span> is now active</> : <><Info className="size-3.5" /> Changing this updates HackBrowser, the navigator, compaction and the watchdog.</>}
              </div>
            </div>
          )}
        </Card>

        {data && data.providers.length > 0 && (
          <Card icon={BadgeCheck} title="Providers" desc="Configured AI providers and the keys they need.">
            <div className="flex flex-col divide-y">
              {data.providers.map((p) => (
                <div key={p.id} className="flex items-center justify-between gap-3 py-2.5 first:pt-0 last:pb-0">
                  <div className="min-w-0">
                    <div className="flex items-center gap-2">
                      <span className="text-sm font-medium">{p.name}</span>
                      <span className="font-mono text-[11px] text-muted-foreground">{p.id}</span>
                    </div>
                    <div className="mt-0.5 flex flex-wrap items-center gap-1.5">
                      <span className="text-xs text-muted-foreground">{Object.keys(p.models).length} models</span>
                      {(p.env ?? []).map((e) => <Badge key={e} variant="outline" className="font-mono text-[10px] font-normal text-muted-foreground">{e}</Badge>)}
                    </div>
                  </div>
                  {p.id === pid && <Badge variant="outline" className="shrink-0 gap-1 border-emerald-500/30 font-normal text-emerald-500"><Check className="size-3" /> active</Badge>}
                </div>
              ))}
            </div>
          </Card>
        )}

        <Card icon={Palette} title="Appearance" desc="Theme for this device.">
          <div className="flex flex-wrap gap-2">
            {themes.map((t) => {
              const active = mounted && theme === t.key;
              return (
                <button key={t.key} type="button" onClick={() => setTheme(t.key)} className={cn("flex items-center gap-2 rounded-lg border px-3 py-2 text-sm transition-colors", active ? "border-primary/40 bg-primary/10 text-foreground" : "text-muted-foreground hover:text-foreground")}>
                  <t.icon className="size-4" /> {t.label}
                  {active && <Check className="size-3.5 text-primary" />}
                </button>
              );
            })}
          </div>
        </Card>

        <Card icon={Server} title="About" desc="This CyberStrike instance.">
          <div className="grid gap-2 text-sm">
            <div className="flex items-center justify-between gap-3">
              <span className="text-xs text-muted-foreground">API endpoint</span>
              <span className="truncate font-mono text-xs">{API || "same-origin (served by the binary on :4096)"}</span>
            </div>
            <div className="flex items-center justify-between gap-3">
              <span className="text-xs text-muted-foreground">Edition</span>
              <span className="font-mono text-xs">{process.env.NEXT_PUBLIC_CS_TIER === "saas" ? "SaaS" : "Community"}</span>
            </div>
            <div className="flex items-center justify-between gap-3">
              <span className="text-xs text-muted-foreground">Config</span>
              <span className="font-mono text-xs">loaded from the server at runtime</span>
            </div>
          </div>
        </Card>
      </div>
    </div>
  );
}
