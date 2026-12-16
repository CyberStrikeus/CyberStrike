// Findings data model + faceted-filter option sets.
// Finding rows come from the backend (loadEngagementFindings); this module
// holds only the type, the facet option sets, and the status/severity metadata.

export type Sev = "Critical" | "High" | "Medium" | "Low" | "Info";
export type Status = "Open" | "Triaging" | "Confirmed" | "Fixed" | "Retesting";
export type Surface = "Web" | "Network" | "Cloud";
export type Category =
  | "Access Control"
  | "Authentication"
  | "Injection"
  | "Info Disclosure"
  | "Misconfiguration"
  | "Validation"
  | "Credential"
  | "Network Service";

export type Retest = { when: string; by: string; result: "open" | "fixed" };

export type Finding = {
  id: string;
  title: string;
  sev: Sev;
  cvss: number;
  cwe: string;
  surface: Surface;
  category: Category;
  status: Status;
  asset: string;
  endpoint: string;
  runner: string;
  age: string;
  mins: number; // for chronological sort
  summary: string;
  request: string;
  response: string;
  remediation: string;
  retests: Retest[];
  workspace?: string; // workspace id (set during enrichment)
  sessions?: string[]; // sessions that surfaced this finding (dedup sightings)
};

// ─── Faceted filter option sets ───────────────────────────────────────────────

export const severities: { value: Sev; label: string; order: number; dot: string }[] = [
  { value: "Critical", label: "Critical", order: 0, dot: "bg-rose-500" },
  { value: "High", label: "High", order: 1, dot: "bg-orange-500" },
  { value: "Medium", label: "Medium", order: 2, dot: "bg-amber-500" },
  { value: "Low", label: "Low", order: 3, dot: "bg-sky-500" },
  { value: "Info", label: "Info", order: 4, dot: "bg-muted-foreground" },
];

export const sevMeta: Record<Sev, { badge: string; dot: string; bar: string; order: number }> = {
  Critical: { badge: "bg-rose-500/15 text-rose-500", dot: "bg-rose-500", bar: "bg-rose-500", order: 0 },
  High: { badge: "bg-orange-500/15 text-orange-500", dot: "bg-orange-500", bar: "bg-orange-500", order: 1 },
  Medium: { badge: "bg-amber-500/15 text-amber-600 dark:text-amber-400", dot: "bg-amber-500", bar: "bg-amber-500", order: 2 },
  Low: { badge: "bg-sky-500/15 text-sky-500", dot: "bg-sky-500", bar: "bg-sky-500", order: 3 },
  Info: { badge: "bg-muted text-muted-foreground", dot: "bg-muted-foreground", bar: "bg-muted-foreground", order: 4 },
};

export const statusMeta: Record<Status, { label: string; cls: string }> = {
  Open: { label: "Open", cls: "border-border text-muted-foreground" },
  Triaging: { label: "Triaging", cls: "border-amber-500/40 text-amber-600 dark:text-amber-400" },
  Confirmed: { label: "Confirmed", cls: "border-rose-500/40 text-rose-500" },
  Fixed: { label: "Fixed", cls: "border-emerald-500/40 text-emerald-500" },
  Retesting: { label: "Retesting", cls: "border-sky-500/40 text-sky-500" },
};

export const statuses = (Object.keys(statusMeta) as Status[]).map((s) => ({ value: s, label: statusMeta[s].label }));

export const categories: { value: Category; label: string }[] = [
  { value: "Access Control", label: "Access Control" },
  { value: "Authentication", label: "Authentication" },
  { value: "Injection", label: "Injection" },
  { value: "Info Disclosure", label: "Info Disclosure" },
  { value: "Misconfiguration", label: "Misconfiguration" },
  { value: "Validation", label: "Validation" },
  { value: "Credential", label: "Credential" },
  { value: "Network Service", label: "Network Service" },
];

// Top-level attack surface (maps to CyberStrike runner domains:
// Web=hackbrowser, Network=Winhook/AD, Cloud=cloud MCP).
export const surfaceMeta: Record<Surface, { label: string; dot: string }> = {
  Web: { label: "Web", dot: "bg-cyan-500" },
  Network: { label: "Network", dot: "bg-violet-500" },
  Cloud: { label: "Cloud", dot: "bg-amber-500" },
};
export const surfaces = (Object.keys(surfaceMeta) as Surface[]).map((s) => ({ value: s, label: s }));

const WEB_ASSETS = [
  "api.acme-corp.com",
  "app.acme-corp.com",
  "staging.acme-corp.com",
  "admin.acme-corp.com",
  "auth.acme-corp.com",
  "cdn.acme-corp.com",
];
const NET_ASSETS = ["dc01.corp.acme", "10.4.2.18", "10.4.2.40", "vpn.acme-corp.com", "fileserver.corp.acme"];
const CLOUD_ASSETS = ["s3://acme-prod-assets", "acme-prod (AWS)", "iam::acme-prod", "rds-orders.acme", "eks-prod.acme"];
const ASSETS = [...WEB_ASSETS, ...NET_ASSETS, ...CLOUD_ASSETS];
export const assets = ASSETS.map((a) => ({ value: a, label: a }));

export type Workspace = { id: string; name: string; short: string; status: string };
// Project-first: NO built-in demo projects. Real projects come from the backend via
// WorkspaceProvider; an empty list means the user hasn't created an engagement yet.
export const workspaces: Workspace[] = [];
export const workspaceName = (id?: string) => workspaces.find((w) => w.id === id)?.name ?? "—";

// Sessions available per workspace.
export const sessionPool: Record<string, string[]> = {
  "acme-web": ["S-241", "S-238", "S-236", "S-233", "S-229"],
  "internal-net": ["S-184", "S-181", "S-177"],
  darknet: [],
};
