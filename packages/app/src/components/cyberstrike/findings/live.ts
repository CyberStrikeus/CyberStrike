// Live findings from the backend: GET /session (sessions) + GET /session/:id/vulnerability
// (Vulnerability.Info[]). Shared by the session Findings screen and the Library "All
// findings" aggregate, so the vuln→Finding mapping lives here once.
import { type Category, type Finding, type Sev, type Status } from "./data";

export const API = process.env.NEXT_PUBLIC_CS_API ?? "";

export type Sess = { id: string; title?: string; parentID?: string | null };
export type Vuln = {
  id?: string;
  ref?: string;
  severity?: string;
  title: string;
  description?: string;
  cwe_id?: string;
  endpoint?: string;
  cvss?: string;
  status?: string;
  source_agent?: string;
  recommendation?: string;
  poc?: string;
  steps_to_reproduce?: string;
  affected_endpoints?: string[];
  time?: { created?: number; updated?: number };
};

const SEV: Record<string, Sev> = { critical: "Critical", high: "High", medium: "Medium", low: "Low", info: "Info" };
const sev = (s?: string): Sev => SEV[(s ?? "").toLowerCase()] ?? "Info";
const surfaceOf = (agent?: string): Finding["surface"] =>
  agent === "cloud-security" ? "Cloud" : agent === "internal-network" ? "Network" : "Web";

// Real backend statuses (vulnerability-status.ts): draft · triaged · pending_fix · fixed
// (rejected/duplicate are excluded upstream). triaged & pending_fix are the verified findings, so
// both read as "Confirmed". NB: a substring match wrongly sent pending_fix → "Fixed" before.
const STATUS: Record<string, Status> = {
  draft: "Open",
  triaged: "Confirmed",
  pending_fix: "Confirmed",
  fixed: "Fixed",
  rejected: "Open",
  duplicate: "Open",
};
function statusOf(s?: string): Status {
  return STATUS[(s ?? "").toLowerCase().trim()] ?? "Open";
}

function categoryOf(v: Vuln): Category {
  const s = `${v.title} ${v.endpoint ?? ""} ${v.cwe_id ?? ""}`.toLowerCase();
  if (/idor|bola|access.?control|authz|privileg|forced.brows/.test(s)) return "Access Control";
  if (/auth|jwt|login|signup|session|password|credential|2fa|mfa/.test(s)) return "Authentication";
  if (/sqli|xss|ssti|inject|command|rce|traversal|lfi|rfi/.test(s)) return "Injection";
  if (/disclos|exposed|leak|actuator|\.git|debug|verbose|sensitive/.test(s)) return "Info Disclosure";
  if (/ssrf|misconfig|cors|header|csp|clickjack|tls|ssl/.test(s)) return "Misconfiguration";
  if (/cred|token|secret|key/.test(s)) return "Credential";
  return "Validation";
}

function hostOf(ep?: string): string {
  if (!ep) return "—";
  const m = ep.match(/https?:\/\/([^/\s]+)/i);
  if (m) return m[1];
  const m2 = ep.match(/\b([a-z0-9-]+(?:\.[a-z0-9-]+)+\.[a-z]{2,})\b/i);
  return m2 ? m2[1] : "—";
}

function ago(ms?: number): { age: string; mins: number } {
  if (!ms) return { age: "—", mins: 0 };
  const mins = Math.max(0, Math.floor((Date.now() - ms) / 60000));
  const h = Math.floor(mins / 60);
  const age = mins < 60 ? `${mins}m` : h < 24 ? `${h}h` : `${Math.floor(h / 24)}d`;
  return { age, mins };
}

export function toFinding(v: Vuln, session: string): Finding {
  const t = ago(v.time?.created);
  return {
    id: v.ref ?? v.id ?? Math.random().toString(36).slice(2),
    title: v.title,
    sev: sev(v.severity),
    cvss: v.cvss ? Number.parseFloat(v.cvss) || 0 : 0,
    cwe: v.cwe_id ?? "",
    surface: surfaceOf(v.source_agent),
    category: categoryOf(v),
    status: statusOf(v.status),
    asset: hostOf(v.endpoint ?? v.affected_endpoints?.[0]),
    endpoint: v.endpoint ?? v.affected_endpoints?.[0] ?? "—",
    runner: v.source_agent ?? "wstg-agent",
    age: t.age,
    mins: t.mins,
    summary: v.description ?? v.title,
    request: v.poc ?? v.steps_to_reproduce ?? "",
    response: "",
    remediation: v.recommendation ?? "",
    retests: [],
    sessions: [session],
  };
}

export async function loadSessions(dir?: string): Promise<Sess[]> {
  const q = dir ? `?directory=${encodeURIComponent(dir)}` : "";
  const r = await fetch(`${API}/session${q}`, { credentials: "include" });
  if (!r.ok) throw new Error(`HTTP ${r.status}`);
  return (await r.json()) ?? [];
}

// Engagement-wide findings for a project directory in ONE call (backend joins directory→sessions→
// vulns). Unlike loadSessions+per-session vulns, this is NOT capped by the recent-100 session window,
// so older pentest sessions' findings surface. Returns sessions that actually carry findings.
export type FindingGroup = { id: string; title?: string; parentID?: string; rootID: string; findings: Finding[] };
export async function loadEngagementFindings(dir?: string): Promise<FindingGroup[]> {
  // Explicit empty dir = a scoped caller whose project hasn't loaded yet → nothing (not all projects).
  // undefined = Library "all projects".
  if (dir === "") return [];
  const q = dir ? `?directory=${encodeURIComponent(dir)}` : "";
  const r = await fetch(`${API}/session/findings${q}`, { credentials: "include" }).catch(() => null);
  if (!r || !r.ok) return [];
  const raw: { id: string; title?: string; parentID?: string; rootID: string; findings: Vuln[] }[] = (await r.json()) ?? [];
  return raw.map((g) => ({
    id: g.id, title: g.title, parentID: g.parentID, rootID: g.rootID,
    findings: (g.findings ?? []).map((v) => toFinding(v, g.title || g.id)),
  }));
}

export async function loadFindings(sessions: Sess[]): Promise<Finding[]> {
  const parts = await Promise.all(
    sessions.map((s) =>
      fetch(`${API}/session/${encodeURIComponent(s.id)}/vulnerability`, { credentials: "include" })
        .then((r) => (r.ok ? r.json() : []))
        .catch(() => [])
        .then((list: Vuln[]) => (list ?? []).map((v) => toFinding(v, s.title || s.id))),
    ),
  );
  return parts.flat();
}
