// Scope / targets model. A project's scope is the set of in/out-of-scope targets;
// the target entered when a project is created becomes its first in-scope entry.

export type Kind = "Domain" | "Wildcard" | "IP" | "CIDR" | "URL";
export type ScopeState = "in" | "out";

export type Target = {
  value: string;
  kind: Kind;
  scope: ScopeState;
  source: string; // "manual" | "recon0" | "hackbrowser"
  findings: number;
  lastSeen: string;
};

export const kinds: Kind[] = ["Domain", "Wildcard", "IP", "CIDR", "URL"];

export function inferKind(v: string): Kind {
  const s = v.trim();
  if (s.startsWith("http")) return "URL";
  if (s.startsWith("*.")) return "Wildcard";
  if (s.includes("/")) return "CIDR";
  if (/^\d{1,3}(\.\d{1,3}){3}$/.test(s)) return "IP";
  return "Domain";
}

// Seed scope for the built-in projects (keyed by project id).
export const scopeSeed: Record<string, Target[]> = {
  "acme-web": [
    { value: "acme-corp.com", kind: "Domain", scope: "in", source: "manual", findings: 4, lastSeen: "2m ago" },
    { value: "*.acme-corp.com", kind: "Wildcard", scope: "in", source: "manual", findings: 0, lastSeen: "2m ago" },
    { value: "app.acme-corp.com", kind: "Domain", scope: "in", source: "recon0", findings: 31, lastSeen: "9m ago" },
    { value: "api.acme-corp.com", kind: "Domain", scope: "in", source: "recon0", findings: 24, lastSeen: "9m ago" },
    { value: "staging.acme-corp.com", kind: "Domain", scope: "in", source: "recon0", findings: 12, lastSeen: "1h ago" },
    { value: "admin.acme-corp.com", kind: "Domain", scope: "in", source: "hackbrowser", findings: 9, lastSeen: "3h ago" },
    { value: "blog.acme-corp.com", kind: "Domain", scope: "out", source: "recon0", findings: 0, lastSeen: "1d ago" },
    { value: "payments.acme-corp.com", kind: "Domain", scope: "out", source: "manual", findings: 0, lastSeen: "—" },
  ],
  "internal-net": [
    { value: "10.4.0.0/16", kind: "CIDR", scope: "in", source: "manual", findings: 7, lastSeen: "12m ago" },
    { value: "10.4.2.0/24", kind: "CIDR", scope: "in", source: "recon0", findings: 11, lastSeen: "20m ago" },
    { value: "dc01.corp.local", kind: "Domain", scope: "in", source: "recon0", findings: 5, lastSeen: "40m ago" },
    { value: "10.4.2.18", kind: "IP", scope: "in", source: "recon0", findings: 3, lastSeen: "1h ago" },
    { value: "10.9.0.0/16", kind: "CIDR", scope: "out", source: "manual", findings: 0, lastSeen: "—" },
  ],
  darknet: [],
};
