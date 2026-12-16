"use client";

// Session-scoped slash-command dialogs — the web counterparts of the TUI's
// component/dialog-*.tsx. Each mirrors the TUI dialog it replaces: same data
// (same server endpoints), same sections/columns, same primary action. The
// shared catalog (sdk/v2/commands) owns the command set; these own the web
// surface's rendering, exactly as the TUI owns its own.

import * as React from "react";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Checkbox } from "@/components/ui/checkbox";
import { Switch } from "@/components/ui/switch";
import { Tabs, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { toast } from "sonner";
import { cn } from "@/lib/utils";
import { Loader2, ExternalLink } from "lucide-react";

const API = process.env.NEXT_PUBLIC_CS_API ?? "";

export type SessionDialogKind =
  | "hackbrowser"
  | "vulnerabilities"
  | "web"
  | "stats"
  | "methodology"
  | "report"
  | "mcp"
  | "bolt"
  | "status";

type Model = { providerID: string; modelID: string };

// One-shot JSON fetch, (re)run whenever `url` changes while `open`. Returns a
// `reload` so toggle dialogs (mcp/bolt) can refresh after a mutation.
function useJson<T>(url: string | null, open: boolean) {
  const [data, setData] = React.useState<T | null>(null);
  const [loading, setLoading] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);
  const [nonce, setNonce] = React.useState(0);
  React.useEffect(() => {
    if (!open || !url) return;
    setLoading(true);
    setError(null);
    const ac = new AbortController();
    fetch(url, { credentials: "include", signal: ac.signal })
      .then((r) => (r.ok ? r.json() : Promise.reject(new Error(`HTTP ${r.status}`))))
      .then((d) => setData(d as T))
      .catch((e) => {
        if (e.name !== "AbortError") setError(String(e?.message ?? e));
      })
      .finally(() => setLoading(false));
    return () => ac.abort();
  }, [url, open, nonce]);
  return { data, loading, error, reload: () => setNonce((n) => n + 1) };
}

function Shell({
  open,
  onClose,
  title,
  description,
  footer,
  children,
}: {
  open: boolean;
  onClose: () => void;
  title: string;
  description?: string;
  footer?: React.ReactNode;
  children: React.ReactNode;
}) {
  return (
    <Dialog open={open} onOpenChange={(v) => !v && onClose()}>
      <DialogContent className="max-h-[82vh] overflow-hidden sm:max-w-2xl">
        <DialogHeader>
          <DialogTitle>{title}</DialogTitle>
          {description && <DialogDescription>{description}</DialogDescription>}
        </DialogHeader>
        <div className="max-h-[58vh] overflow-y-auto pr-1">{children}</div>
        {footer && <DialogFooter>{footer}</DialogFooter>}
      </DialogContent>
    </Dialog>
  );
}

function State({ loading, error, empty }: { loading: boolean; error: string | null; empty?: boolean }) {
  if (loading)
    return (
      <div className="flex items-center gap-2 py-6 text-sm text-muted-foreground">
        <Loader2 className="size-4 animate-spin" /> Loading…
      </div>
    );
  if (error) return <div className="py-6 text-sm text-destructive">Error: {error}</div>;
  if (empty) return <div className="py-6 text-sm text-muted-foreground">Nothing here yet.</div>;
  return null;
}

const SEV_RANK: Record<string, number> = { critical: 0, high: 1, medium: 2, low: 3, info: 4 };
function sevClass(s: string) {
  if (s === "critical" || s === "high") return "border-destructive/40 bg-destructive/10 text-destructive";
  if (s === "medium") return "border-amber-500/40 bg-amber-500/10 text-amber-600 dark:text-amber-400";
  return "border-border bg-muted text-muted-foreground";
}

function splitCSV(s: string): string[] | undefined {
  const parts = s
    .split(",")
    .map((p) => p.trim())
    .filter(Boolean);
  return parts.length ? parts : undefined;
}

// ── /hackbrowser — launch form (mirrors dialog-hackbrowser-launch.tsx) ──────
function HackbrowserDialog({
  sessionID,
  model,
  open,
  onClose,
}: {
  sessionID: string;
  model?: Model;
  open: boolean;
  onClose: () => void;
}) {
  const [target, setTarget] = React.useState("");
  const [roles, setRoles] = React.useState("Anonymous");
  const [scope, setScope] = React.useState("");
  const [exclude, setExclude] = React.useState("");
  const [steps, setSteps] = React.useState("");
  const [headless, setHeadless] = React.useState(true);
  const [sending, setSending] = React.useState(false);

  React.useEffect(() => {
    if (open) {
      setTarget("");
      setRoles("Anonymous");
      setScope("");
      setExclude("");
      setSteps("");
      setHeadless(true);
      setSending(false);
    }
  }, [open]);

  const credentials = splitCSV(roles);
  // Credentials present → manual login → headless forced off (launcher rule).
  const credsPresent = !!credentials && credentials.length >= 1;
  const effectiveHeadless = credsPresent ? false : headless;

  function submit() {
    const t = target.trim();
    if (!t) return toast.error("Target URL is required");
    if (steps.trim()) {
      const n = parseInt(steps, 10);
      if (!Number.isFinite(n) || n < 1 || n > 200) return toast.error("Max pages must be between 1 and 200");
    }
    setSending(true);
    fetch(`${API}/session/${sessionID}/hackbrowser/launch`, {
      method: "POST",
      credentials: "include",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        target: t,
        credentials,
        scope: splitCSV(scope),
        exclude: splitCSV(exclude),
        steps: steps.trim() ? parseInt(steps, 10) : undefined,
        headless: effectiveHeadless,
        ...(model ? { model } : {}),
      }),
    })
      .then((r) => (r.ok ? r.json().catch(() => null) : Promise.reject(new Error(`HTTP ${r.status}`))))
      .then((d) => {
        toast.success(d?.message ?? "Hackbrowser crawl started");
        onClose();
      })
      .catch(() => toast.error("Failed to launch hackbrowser crawl"))
      .finally(() => setSending(false));
  }

  return (
    <Shell
      open={open}
      onClose={onClose}
      title="Launch hackbrowser crawl"
      description="Authenticated crawl + capture. Same fields as the TUI /hackbrowser and the CLI."
      footer={
        <>
          <Button variant="outline" onClick={onClose}>
            Cancel
          </Button>
          <Button onClick={submit} disabled={sending || !target.trim()}>
            {sending && <Loader2 className="size-4 animate-spin" />} Launch
          </Button>
        </>
      }
    >
      <div className="grid gap-4 py-1">
        <div className="grid gap-1.5">
          <Label>
            Target URL <span className="text-destructive">*</span>
          </Label>
          <Input
            autoFocus
            value={target}
            onChange={(e) => setTarget(e.target.value)}
            placeholder="https://target.example.com"
            onKeyDown={(e) => e.key === "Enter" && submit()}
          />
        </div>
        <div className="grid gap-1.5">
          <Label>Roles (comma-separated; Anonymous by default)</Label>
          <Input value={roles} onChange={(e) => setRoles(e.target.value)} placeholder="Anonymous, user, admin" />
          <p className="text-xs text-muted-foreground">
            Anonymous opens first. Each added role opens a browser to log in and start capture, one at a time.
          </p>
        </div>
        <div className="grid gap-1.5">
          <Label>Scope (optional, comma-separated host patterns)</Label>
          <Input value={scope} onChange={(e) => setScope(e.target.value)} placeholder="*.localhost, api.example.com" />
        </div>
        <div className="grid gap-1.5">
          <Label>Exclude (optional, comma-separated UI labels)</Label>
          <Input
            value={exclude}
            onChange={(e) => setExclude(e.target.value)}
            placeholder="Delete Account, Cancel Subscription"
          />
        </div>
        <div className="grid gap-1.5">
          <Label>Max pages (optional, 1–200, default 50)</Label>
          <Input value={steps} onChange={(e) => setSteps(e.target.value)} placeholder="50" inputMode="numeric" />
        </div>
        <label className="flex items-center gap-2 text-sm">
          <Checkbox checked={effectiveHeadless} disabled={credsPresent} onCheckedChange={(v) => setHeadless(!!v)} />
          {credsPresent ? "Headless (forced off — credentials need manual login)" : "Headless"}
        </label>
        {credsPresent && (
          <p className="text-xs text-amber-600 dark:text-amber-400">
            ⚠ Manual login: a browser opens for each role. Close the window manually to abort during the login wait.
          </p>
        )}
      </div>
    </Shell>
  );
}

// ── /vulnerabilities + /poster (mirrors dialog-vulnerability.tsx) ───────────
type Vuln = {
  id?: string;
  ref?: string;
  severity: string;
  title: string;
  description?: string;
  cwe_id?: string;
  status?: string;
  endpoint?: string;
  file?: string;
  line_start?: number;
  cvss?: string;
  recommendation?: string;
  steps_to_reproduce?: string;
  poc?: string;
  references?: string[];
};

function VulnerabilitiesDialog({
  sessionID,
  open,
  onClose,
}: {
  sessionID: string;
  open: boolean;
  onClose: () => void;
}) {
  const { data, loading, error } = useJson<Vuln[]>(`${API}/session/${sessionID}/vulnerability`, open);
  const [sel, setSel] = React.useState<Vuln | null>(null);
  React.useEffect(() => {
    if (open) setSel(null);
  }, [open]);

  const list = (data ?? []).slice().sort((a, b) => (SEV_RANK[a.severity] ?? 9) - (SEV_RANK[b.severity] ?? 9));
  const loc = (v: Vuln) => v.endpoint || (v.file ? `${v.file}${v.line_start ? `:${v.line_start}` : ""}` : "");

  return (
    <Shell
      open={open}
      onClose={onClose}
      title={sel ? sel.title : "Vulnerabilities"}
      description={sel ? undefined : `${list.length} finding${list.length === 1 ? "" : "s"} in this session`}
      footer={
        sel ? (
          <Button variant="outline" onClick={() => setSel(null)}>
            Back to list
          </Button>
        ) : undefined
      }
    >
      <State loading={loading} error={error} empty={!loading && !error && list.length === 0} />
      {!sel && list.length > 0 && (
        <div className="grid gap-1">
          {list.map((v) => (
            <div
              key={v.id ?? v.ref ?? v.title}
              className="flex items-center gap-2 rounded-md border px-2 py-1.5 text-sm hover:bg-muted/50"
            >
              <button className="flex min-w-0 flex-1 items-center gap-2 text-left" onClick={() => setSel(v)}>
                <Badge variant="outline" className={cn("shrink-0 uppercase", sevClass(v.severity))}>
                  {v.severity}
                </Badge>
                {v.ref && <span className="shrink-0 font-mono text-xs text-muted-foreground">{v.ref}</span>}
                <span className="min-w-0 flex-1 truncate">{v.title}</span>
                {v.cwe_id && <span className="shrink-0 text-xs text-muted-foreground">{v.cwe_id}</span>}
                {v.status && v.status !== "draft" && (
                  <span className="shrink-0 text-xs text-muted-foreground">{v.status}</span>
                )}
              </button>
              {v.ref && (
                <a
                  href={`${API}/session/${sessionID}/vulnerability/${v.ref}/poster`}
                  target="_blank"
                  rel="noreferrer"
                  title="Open poster PNG"
                  className="shrink-0 text-muted-foreground hover:text-foreground"
                >
                  <ExternalLink className="size-3.5" />
                </a>
              )}
            </div>
          ))}
        </div>
      )}
      {sel && (
        <div className="grid gap-3 py-1 text-sm">
          <div className="flex flex-wrap items-center gap-2">
            <Badge variant="outline" className={cn("uppercase", sevClass(sel.severity))}>
              {sel.severity}
            </Badge>
            {sel.cwe_id && <span className="text-xs text-muted-foreground">{sel.cwe_id}</span>}
            {sel.cvss && <span className="text-xs text-muted-foreground">CVSS {sel.cvss}</span>}
            {loc(sel) && <span className="font-mono text-xs text-muted-foreground">{loc(sel)}</span>}
          </div>
          {sel.description && <Field label="Description">{sel.description}</Field>}
          {sel.steps_to_reproduce && <Field label="Steps to reproduce">{sel.steps_to_reproduce}</Field>}
          {sel.poc && <Field label="Proof of concept">{sel.poc}</Field>}
          {sel.recommendation && <Field label="Recommendation">{sel.recommendation}</Field>}
          {sel.ref && (
            <a
              href={`${API}/session/${sessionID}/vulnerability/${sel.ref}/poster`}
              target="_blank"
              rel="noreferrer"
              className="inline-flex items-center gap-1.5 text-sm text-primary hover:underline"
            >
              <ExternalLink className="size-3.5" /> Open shareable poster
            </a>
          )}
        </div>
      )}
    </Shell>
  );
}

function Field({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div className="grid gap-1">
      <span className="text-xs font-medium uppercase tracking-wide text-muted-foreground">{label}</span>
      <p className="whitespace-pre-wrap break-words text-sm">{children}</p>
    </div>
  );
}

// ── /stats (mirrors dialog-stats.tsx) ───────────────────────────────────────
function StatsDialog({ sessionID, open, onClose }: { sessionID: string; open: boolean; onClose: () => void }) {
  const usage = useJson<{ totalTokens: number; totalCost: number; sessionCount: number }>(
    `${API}/session/${sessionID}/usage`,
    open,
  );
  const msgs = useJson<{ info: { role: string } }[]>(`${API}/session/${sessionID}/message?limit=1000`, open);
  const [tab, setTab] = React.useState("overview");
  React.useEffect(() => {
    if (open) setTab("overview");
  }, [open]);

  const rows = msgs.data ?? [];
  const user = rows.filter((m) => m.info?.role === "user").length;
  const assistant = rows.filter((m) => m.info?.role === "assistant").length;

  return (
    <Shell open={open} onClose={onClose} title="Statistics">
      <Tabs value={tab} onValueChange={setTab}>
        <TabsList>
          <TabsTrigger value="overview">Overview</TabsTrigger>
          <TabsTrigger value="diagnostics">Diagnostics</TabsTrigger>
        </TabsList>
        <State loading={usage.loading || msgs.loading} error={usage.error} />
        {tab === "overview" && (
          <div className="grid grid-cols-2 gap-3 py-3 sm:grid-cols-4">
            <Stat label="Tokens" value={(usage.data?.totalTokens ?? 0).toLocaleString()} />
            <Stat label="Cost" value={`$${(usage.data?.totalCost ?? 0).toFixed(2)}`} />
            <Stat label="Sessions" value={String(usage.data?.sessionCount ?? 1)} />
            <Stat label="Messages" value={String(rows.length)} />
          </div>
        )}
        {tab === "diagnostics" && (
          <div className="grid gap-2 py-3 text-sm">
            <Row k="User messages" v={String(user)} />
            <Row k="Assistant messages" v={String(assistant)} />
            <Row k="Total tokens" v={(usage.data?.totalTokens ?? 0).toLocaleString()} />
            <Row k="Total cost" v={`$${(usage.data?.totalCost ?? 0).toFixed(4)}`} />
            <Row k="Sessions in tree" v={String(usage.data?.sessionCount ?? 1)} />
          </div>
        )}
      </Tabs>
    </Shell>
  );
}

function Stat({ label, value }: { label: string; value: string }) {
  return (
    <div className="rounded-lg border p-3">
      <div className="text-xs text-muted-foreground">{label}</div>
      <div className="mt-1 font-mono text-lg tabular-nums">{value}</div>
    </div>
  );
}
function Row({ k, v }: { k: string; v: string }) {
  return (
    <div className="flex items-center justify-between border-b py-1.5 last:border-0">
      <span className="text-muted-foreground">{k}</span>
      <span className="font-mono tabular-nums">{v}</span>
    </div>
  );
}

// ── /report (mirrors dialog-report.tsx) ─────────────────────────────────────
function ReportDialog({
  sessionID,
  open,
  onClose,
  onGenerate,
}: {
  sessionID: string;
  open: boolean;
  onClose: () => void;
  onGenerate: () => void;
}) {
  const { data, loading, error } = useJson<any>(`${API}/methodology/session/${sessionID}/report/compile`, open);
  const r = data ?? {};
  const findings: { severity: string }[] = r.findings ?? [];
  const count = (s: string) => findings.filter((f) => f.severity === s).length;

  return (
    <Shell
      open={open}
      onClose={onClose}
      title="Report summary"
      description={r.session?.title}
      footer={
        <>
          <Button variant="outline" onClick={onClose}>
            Close
          </Button>
          <Button
            onClick={() => {
              onGenerate();
              onClose();
            }}
          >
            Generate report via agent
          </Button>
        </>
      }
    >
      <State loading={loading} error={error} />
      {!loading && !error && (
        <div className="grid gap-3 py-1 text-sm">
          <div>
            <div className="font-medium">Findings: {findings.length} total</div>
            <div className="mt-1 flex flex-wrap gap-1.5">
              {(["critical", "high", "medium", "low", "info"] as const).map(
                (s) =>
                  count(s) > 0 && (
                    <Badge key={s} variant="outline" className={cn("uppercase", sevClass(s))}>
                      {count(s)} {s}
                    </Badge>
                  ),
              )}
            </div>
          </div>
          <Row
            k="Coverage"
            v={`${r.coverage?.coveragePercent ?? 0}% (${r.coverage?.completedChecks ?? 0}/${r.coverage?.totalChecks ?? 0} VRT)`}
          />
          <Row
            k="Methodology"
            v={`${r.methodology?.completionPercent ?? 0}% (${r.methodology?.completedCount ?? 0}/${r.methodology?.totalCount ?? 0} phases)`}
          />
          <Row k="Chains" v={`${(r.chains ?? []).filter((c: any) => c.status !== "disproven").length} active`} />
          <Row
            k="Validation"
            v={`${r.validation?.passed ? "PASSED" : "FAILED"} (${r.validation?.blockingCount ?? 0} blocking, ${r.validation?.warningCount ?? 0} warnings)`}
          />
          <Row k="Requests" v={`${r.requests?.total ?? 0} total`} />
        </div>
      )}
    </Shell>
  );
}

// ── /web (mirrors dialog-web-context.tsx) ───────────────────────────────────
const WEB_TABS = [
  { id: "endpoints", label: "Endpoints", path: "request" },
  { id: "roles", label: "Roles", path: "web/roles" },
  { id: "credentials", label: "Credentials", path: "web/credentials" },
  { id: "objects", label: "Objects", path: "web/objects" },
  { id: "functions", label: "Functions", path: "web/functions" },
  { id: "signals", label: "Signals", path: "web/observations" },
] as const;

function WebContextDialog({ sessionID, open, onClose }: { sessionID: string; open: boolean; onClose: () => void }) {
  const [tab, setTab] = React.useState<(typeof WEB_TABS)[number]["id"]>("endpoints");
  React.useEffect(() => {
    if (open) setTab("endpoints");
  }, [open]);
  const path = WEB_TABS.find((t) => t.id === tab)!.path;
  const { data, loading, error } = useJson<any[]>(`${API}/session/${sessionID}/${path}`, open);
  const list = data ?? [];

  return (
    <Shell open={open} onClose={onClose} title="Web context">
      <Tabs value={tab} onValueChange={(v) => setTab(v as typeof tab)}>
        <TabsList className="flex-wrap">
          {WEB_TABS.map((t) => (
            <TabsTrigger key={t.id} value={t.id}>
              {t.label}
            </TabsTrigger>
          ))}
        </TabsList>
      </Tabs>
      <div className="py-2">
        <State loading={loading} error={error} empty={!loading && !error && list.length === 0} />
        <div className="grid gap-1 text-sm">
          {list.map((it, i) => (
            <div key={it.id ?? i} className="flex items-center gap-2 rounded-md border px-2 py-1.5">
              {tab === "endpoints" && (
                <>
                  <Badge variant="outline" className="shrink-0 font-mono text-[10px] uppercase">
                    {it.method}
                  </Badge>
                  <span className="min-w-0 flex-1 truncate font-mono text-xs">
                    {it.normalized_path ?? it.canonical_path ?? it.page_url}
                  </span>
                  {(it.response_status ?? it.status) && (
                    <span className="shrink-0 text-xs text-muted-foreground">{it.response_status ?? it.status}</span>
                  )}
                </>
              )}
              {tab === "roles" && (
                <>
                  <span className="min-w-0 flex-1 truncate">{it.name}</span>
                  {it.level != null && <span className="shrink-0 text-xs text-muted-foreground">L{it.level}</span>}
                </>
              )}
              {tab === "credentials" && (
                <>
                  <span className="min-w-0 flex-1 truncate">{it.label}</span>
                  {it.role_id && <span className="shrink-0 text-xs text-muted-foreground">{it.role_id}</span>}
                </>
              )}
              {tab === "objects" && (
                <>
                  <span className="min-w-0 flex-1 truncate">{it.name}</span>
                  {Array.isArray(it.fields) && (
                    <span className="shrink-0 text-xs text-muted-foreground">{it.fields.length} fields</span>
                  )}
                  {Array.isArray(it.sensitive_fields) && it.sensitive_fields.length > 0 && (
                    <Badge variant="outline" className="shrink-0 border-amber-500/40 text-amber-600 dark:text-amber-400">
                      {it.sensitive_fields.length} sensitive
                    </Badge>
                  )}
                </>
              )}
              {tab === "functions" && (
                <>
                  <Badge variant="outline" className="shrink-0 uppercase">
                    {it.action_type}
                  </Badge>
                  <span className="min-w-0 flex-1 truncate">{it.name}</span>
                </>
              )}
              {tab === "signals" && (
                <>
                  <Badge variant="outline" className="shrink-0">
                    {it.role}
                  </Badge>
                  <span className="min-w-0 flex-1 truncate">{it.label}</span>
                  <span className="shrink-0 truncate text-xs text-muted-foreground">{it.normalized_page}</span>
                </>
              )}
            </div>
          ))}
        </div>
      </div>
    </Shell>
  );
}

// ── /methodology (mirrors dialog-methodology.tsx) ───────────────────────────
const METH_TABS = [
  { id: "notes", label: "Notes", path: "coverage-notes" },
  { id: "intel", label: "Intel", path: "intel" },
  { id: "coverage", label: "Coverage", path: "intel/coverage" },
  { id: "chains", label: "Chains", path: "chains" },
  { id: "phases", label: "Phases", path: "state" },
  { id: "violations", label: "Violations", path: "state" },
] as const;

function MethodologyDialog({ sessionID, open, onClose }: { sessionID: string; open: boolean; onClose: () => void }) {
  const [tab, setTab] = React.useState<(typeof METH_TABS)[number]["id"]>("notes");
  React.useEffect(() => {
    if (open) setTab("notes");
  }, [open]);
  const path = METH_TABS.find((t) => t.id === tab)!.path;
  const { data, loading, error } = useJson<any>(`${API}/methodology/session/${sessionID}/${path}`, open);
  // /state returns { phases, violations }; the list endpoints return arrays.
  const list: any[] = Array.isArray(data) ? data : tab === "phases" ? (data?.phases ?? []) : (data?.violations ?? []);

  return (
    <Shell open={open} onClose={onClose} title="Methodology">
      <Tabs value={tab} onValueChange={(v) => setTab(v as typeof tab)}>
        <TabsList className="flex-wrap">
          {METH_TABS.map((t) => (
            <TabsTrigger key={t.id} value={t.id}>
              {t.label}
            </TabsTrigger>
          ))}
        </TabsList>
      </Tabs>
      <div className="py-2">
        <State loading={loading} error={error} empty={!loading && !error && list.length === 0} />
        <div className="grid gap-1 text-sm">
          {list.map((it, i) => (
            <div key={it.id ?? i} className="rounded-md border px-2 py-1.5">
              <div className="flex items-center gap-2">
                {(it.status || it.phase) && (
                  <Badge variant="outline" className="shrink-0 uppercase">
                    {it.status ?? it.phase}
                  </Badge>
                )}
                <span className="min-w-0 flex-1 truncate font-medium">
                  {it.title ?? it.name ?? it.label ?? it.rule ?? it.summary ?? it.note ?? `#${i + 1}`}
                </span>
                {it.severity && (
                  <Badge variant="outline" className={cn("shrink-0 uppercase", sevClass(it.severity))}>
                    {it.severity}
                  </Badge>
                )}
              </div>
              {(it.description || it.detail || it.body) && (
                <p className="mt-1 whitespace-pre-wrap break-words text-xs text-muted-foreground">
                  {it.description ?? it.detail ?? it.body}
                </p>
              )}
            </div>
          ))}
        </div>
      </div>
    </Shell>
  );
}

// ── /mcp + /bolt — toggle lists (mirror dialog-mcp.tsx) ──────────────────────
function ToggleListDialog({
  open,
  onClose,
  title,
  description,
  statusUrl,
  actionBase,
}: {
  open: boolean;
  onClose: () => void;
  title: string;
  description: string;
  statusUrl: string;
  actionBase: string; // e.g. `${API}/mcp` → POST `${base}/:name/connect|disconnect`
}) {
  const { data, loading, error, reload } = useJson<Record<string, { status: string; error?: string }>>(
    statusUrl,
    open,
  );
  const [busy, setBusy] = React.useState<string | null>(null);
  const entries = Object.entries(data ?? {});

  function toggle(name: string, connected: boolean) {
    setBusy(name);
    fetch(`${actionBase}/${encodeURIComponent(name)}/${connected ? "disconnect" : "connect"}`, {
      method: "POST",
      credentials: "include",
    })
      .then((r) => (r.ok ? null : Promise.reject(new Error(`HTTP ${r.status}`))))
      .then(() => reload())
      .catch(() => toast.error(`Failed to ${connected ? "disconnect" : "connect"} ${name}`))
      .finally(() => setBusy(null));
  }

  return (
    <Shell open={open} onClose={onClose} title={title} description={description}>
      <State loading={loading} error={error} empty={!loading && !error && entries.length === 0} />
      <div className="grid gap-1 py-1">
        {entries.map(([name, s]) => {
          const connected = s.status === "connected";
          return (
            <div key={name} className="flex items-center gap-3 rounded-md border px-2 py-1.5 text-sm">
              <span className="min-w-0 flex-1 truncate font-medium">{name}</span>
              <span
                className={cn(
                  "shrink-0 text-xs",
                  connected ? "text-emerald-600 dark:text-emerald-400" : "text-muted-foreground",
                )}
              >
                {s.status}
                {s.error ? ` — ${s.error}` : ""}
              </span>
              <Switch
                checked={connected}
                disabled={busy === name}
                onCheckedChange={() => toggle(name, connected)}
              />
            </div>
          );
        })}
      </div>
    </Shell>
  );
}

// ── /status (mirrors dialog-status.tsx) ─────────────────────────────────────
function StatusDialog({ open, onClose }: { open: boolean; onClose: () => void }) {
  const mcp = useJson<Record<string, { status: string; error?: string }>>(`${API}/mcp`, open);
  const provider = useJson<{ connected?: string[] }>(`${API}/provider`, open);
  const mcps = Object.entries(mcp.data ?? {});
  const connected = provider.data?.connected ?? [];

  return (
    <Shell open={open} onClose={onClose} title="Status" description="Providers and MCP server connections">
      <State loading={mcp.loading || provider.loading} error={mcp.error} />
      <div className="grid gap-4 py-1 text-sm">
        <div className="grid gap-1">
          <span className="text-xs font-medium uppercase tracking-wide text-muted-foreground">Providers</span>
          {connected.length === 0 ? (
            <span className="text-muted-foreground">None connected</span>
          ) : (
            connected.map((p) => (
              <div key={p} className="flex items-center justify-between border-b py-1 last:border-0">
                <span>{p}</span>
                <span className="text-xs text-emerald-600 dark:text-emerald-400">connected</span>
              </div>
            ))
          )}
        </div>
        <div className="grid gap-1">
          <span className="text-xs font-medium uppercase tracking-wide text-muted-foreground">MCP servers</span>
          {mcps.length === 0 ? (
            <span className="text-muted-foreground">None configured</span>
          ) : (
            mcps.map(([name, s]) => (
              <div key={name} className="flex items-center justify-between gap-2 border-b py-1 last:border-0">
                <span className="min-w-0 truncate">{name}</span>
                <span
                  className={cn(
                    "shrink-0 text-xs",
                    s.status === "connected" ? "text-emerald-600 dark:text-emerald-400" : "text-muted-foreground",
                  )}
                >
                  {s.status}
                  {s.error ? ` — ${s.error}` : ""}
                </span>
              </div>
            ))
          )}
        </div>
      </div>
    </Shell>
  );
}

// ── dispatcher ──────────────────────────────────────────────────────────────
export function SessionDialogs({
  sessionID,
  model,
  open,
  onClose,
  onReport,
}: {
  sessionID: string;
  model?: Model;
  open: SessionDialogKind | null;
  onClose: () => void;
  onReport: () => void;
}) {
  return (
    <>
      <HackbrowserDialog sessionID={sessionID} model={model} open={open === "hackbrowser"} onClose={onClose} />
      <VulnerabilitiesDialog sessionID={sessionID} open={open === "vulnerabilities"} onClose={onClose} />
      <WebContextDialog sessionID={sessionID} open={open === "web"} onClose={onClose} />
      <StatsDialog sessionID={sessionID} open={open === "stats"} onClose={onClose} />
      <MethodologyDialog sessionID={sessionID} open={open === "methodology"} onClose={onClose} />
      <ReportDialog sessionID={sessionID} open={open === "report"} onClose={onClose} onGenerate={onReport} />
      <ToggleListDialog
        open={open === "mcp"}
        onClose={onClose}
        title="MCP servers"
        description="Enable or disable Model Context Protocol servers for this agent."
        statusUrl={`${API}/mcp`}
        actionBase={`${API}/mcp`}
      />
      <ToggleListDialog
        open={open === "bolt"}
        onClose={onClose}
        title="Bolt servers"
        description="Connect or disconnect Bolt servers."
        statusUrl={`${API}/bolt`}
        actionBase={`${API}/bolt`}
      />
      <StatusDialog open={open === "status"} onClose={onClose} />
    </>
  );
}
