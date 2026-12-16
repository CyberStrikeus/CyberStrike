"use client";

import {
  Info,
  Link2,
  Loader2,
  Search,
  ShieldAlert,
  ShieldCheck,
  Sparkles,
} from "lucide-react";
import * as React from "react";

import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Separator } from "@/components/ui/separator";
import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetFooter,
  SheetHeader,
  SheetTitle,
} from "@/components/ui/sheet";
import { cn } from "@/lib/utils";

// Live data from the real backend. In the compiled binary the web UI is served by
// the same :4096 process, so a relative "/skill" is same-origin; NEXT_PUBLIC_CS_API
// overrides the base for cross-origin dev. Shape mirrors GET /skill (skill route):
// list = { name, description, verified, category?, owasp_id?, version?, author?,
// tags?, tech_stack?, cwe_ids?, chains_with? }; detail (/skill/:name) adds content.
const API = process.env.NEXT_PUBLIC_CS_API ?? "";

type SkillRow = {
  name: string;
  description: string;
  verified?: string;
  category?: string;
  owasp_id?: string;
  version?: string;
  author?: string;
  tags?: string[];
  tech_stack?: string[];
  cwe_ids?: string[];
  chains_with?: string[];
};
type SkillDetail = SkillRow & { location?: string; content?: string; signed_by?: string; sha256?: string };

const PAGE = 60;
const isVerified = (v?: string) => v === "verified" || v === "signed";

function Stat({ icon: Icon, value, label }: { icon: React.ElementType; value: string; label: string }) {
  return (
    <div className="flex items-center gap-3 rounded-xl border bg-card p-4">
      <div className="flex size-9 shrink-0 items-center justify-center rounded-lg border bg-muted/40">
        <Icon className="size-4 text-muted-foreground" />
      </div>
      <div>
        <div className="text-lg font-semibold tabular-nums">{value}</div>
        <div className="text-xs text-muted-foreground">{label}</div>
      </div>
    </div>
  );
}

export function CyberStrikeSkills() {
  const [all, setAll] = React.useState<SkillRow[] | null>(null);
  const [err, setErr] = React.useState<string | null>(null);
  const [q, setQ] = React.useState("");
  const [category, setCategory] = React.useState("all");
  const [status, setStatus] = React.useState("all");
  const [limit, setLimit] = React.useState(PAGE);
  const [sel, setSel] = React.useState<SkillRow | null>(null);
  const [detail, setDetail] = React.useState<SkillDetail | null>(null);
  const [detailLoading, setDetailLoading] = React.useState(false);

  React.useEffect(() => {
    let live = true;
    fetch(`${API}/skill`, { credentials: "include" })
      .then((r) => (r.ok ? r.json() : Promise.reject(new Error(`HTTP ${r.status}`))))
      .then((d: SkillRow[]) => live && setAll(d))
      .catch((e) => live && setErr(String(e.message ?? e)));
    return () => {
      live = false;
    };
  }, []);

  const categories = React.useMemo(() => {
    if (!all) return [];
    return Array.from(new Set(all.map((s) => s.category).filter((c): c is string => !!c))).sort();
  }, [all]);

  const rows = React.useMemo(() => {
    if (!all) return [];
    const needle = q.trim().toLowerCase();
    return all.filter((s) => {
      if (category !== "all" && s.category !== category) return false;
      if (status === "verified" && !isVerified(s.verified)) return false;
      if (status === "unverified" && isVerified(s.verified)) return false;
      if (needle && ![s.name, s.description, s.category, ...(s.tags ?? [])].join(" ").toLowerCase().includes(needle)) return false;
      return true;
    });
  }, [all, q, category, status]);

  React.useEffect(() => setLimit(PAGE), [q, category, status]);

  function open(s: SkillRow) {
    setSel(s);
    setDetail(null);
    setDetailLoading(true);
    fetch(`${API}/skill/${encodeURIComponent(s.name)}`, { credentials: "include" })
      .then((r) => (r.ok ? r.json() : Promise.reject(new Error(`HTTP ${r.status}`))))
      .then((d: SkillDetail) => setDetail(d))
      .catch(() => setDetail(s))
      .finally(() => setDetailLoading(false));
  }

  const fmt = (n: number) => n.toLocaleString("en-US");
  const verifiedCount = all?.filter((s) => isVerified(s.verified)).length ?? 0;

  return (
    <div className="flex flex-col gap-4 p-4 md:p-6">
      <div className="flex flex-col gap-1">
        <div className="flex items-center gap-2 text-sm text-muted-foreground">
          <Sparkles className="size-3.5" /> Platform · skill corpus
        </div>
        <h1 className="text-2xl font-semibold tracking-tight">Skills</h1>
        <p className="max-w-3xl text-sm text-muted-foreground">
          Markdown playbooks loaded at runtime and granted to agents. The corpus is CyberStrike&apos;s shared skill set;
          you can add your own in the project or global <span className="font-mono text-xs">.claude/skills</span>{" "}
          directories — they load the same way. Live from <span className="font-mono text-xs">{API || ""}/skill</span>.
        </p>
      </div>

      <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
        <Stat icon={Sparkles} value={all ? fmt(all.length) : "…"} label="Skills loaded" />
        <Stat icon={ShieldCheck} value={all ? fmt(verifiedCount) : "…"} label="Verified" />
        <Stat icon={ShieldAlert} value={all ? fmt(all.length - verifiedCount) : "…"} label="Unverified" />
        <Stat icon={Info} value={all ? fmt(categories.length) : "…"} label="Categories" />
      </div>

      <div className="flex flex-wrap items-center gap-2">
        <div className="relative">
          <Search className="absolute left-3 top-1/2 size-4 -translate-y-1/2 text-muted-foreground" />
          <Input value={q} onChange={(e) => setQ(e.target.value)} placeholder={all ? `Search ${fmt(all.length)} skills…` : "Search skills…"} className="h-9 w-full rounded-lg pl-9 sm:w-[280px]" />
        </div>
        <Select value={category} onValueChange={setCategory}>
          <SelectTrigger className="h-9 w-[170px] rounded-lg"><SelectValue placeholder="Category" /></SelectTrigger>
          <SelectContent className="max-h-[320px]">
            <SelectItem value="all">All categories</SelectItem>
            {categories.map((c) => <SelectItem key={c} value={c}>{c}</SelectItem>)}
          </SelectContent>
        </Select>
        <Select value={status} onValueChange={setStatus}>
          <SelectTrigger className="h-9 w-[150px] rounded-lg"><SelectValue placeholder="Status" /></SelectTrigger>
          <SelectContent>
            <SelectItem value="all">Any status</SelectItem>
            <SelectItem value="verified">Verified</SelectItem>
            <SelectItem value="unverified">Unverified</SelectItem>
          </SelectContent>
        </Select>
        <span className="ml-auto text-xs tabular-nums text-muted-foreground">
          {all ? `${fmt(Math.min(limit, rows.length))} of ${fmt(rows.length)}` : ""}
        </span>
      </div>

      {err ? (
        <div className="flex flex-col items-center justify-center gap-2 rounded-xl border border-dashed p-12 text-center">
          <ShieldAlert className="size-6 text-muted-foreground" />
          <p className="text-sm font-medium">Couldn&apos;t reach the skill service</p>
          <p className="max-w-sm text-xs text-muted-foreground">{API || "/"}/skill — {err}. Is the CyberStrike server running?</p>
        </div>
      ) : !all ? (
        <div className="flex items-center justify-center gap-2 rounded-xl border p-12 text-sm text-muted-foreground">
          <Loader2 className="size-4 animate-spin" /> Loading skill corpus…
        </div>
      ) : (
        <>
          <div className="overflow-hidden rounded-xl border">
            <div className="max-h-[calc(100vh-21rem)] overflow-auto">
              <table className="w-full border-collapse text-sm">
                <thead className="sticky top-0 z-10 bg-muted/60 backdrop-blur">
                  <tr className="text-left text-xs text-muted-foreground [&>th]:px-3 [&>th]:py-2 [&>th]:font-medium">
                    <th className="w-[24%]">Skill</th>
                    <th className="w-[40%]">Description</th>
                    <th>Category</th>
                    <th>OWASP</th>
                    <th className="text-right">Status</th>
                  </tr>
                </thead>
                <tbody className="[&>tr]:border-t [&>tr]:border-border">
                  {rows.slice(0, limit).map((s) => (
                    <tr key={s.name} onClick={() => open(s)} className="cursor-pointer transition-colors hover:bg-muted/40 [&>td]:px-3 [&>td]:py-2 [&>td]:align-middle">
                      <td>
                        <div className="flex items-center gap-1.5">
                          <span className="font-mono font-medium">{s.name}</span>
                          {isVerified(s.verified) && <ShieldCheck className="size-3.5 shrink-0 text-emerald-500" />}
                          {(s.chains_with?.length ?? 0) > 0 && (
                            <span className="flex items-center gap-0.5 text-[11px] text-muted-foreground"><Link2 className="size-3" />{s.chains_with!.length}</span>
                          )}
                        </div>
                      </td>
                      <td className="max-w-0"><p className="truncate text-muted-foreground">{s.description}</p></td>
                      <td className="text-muted-foreground">{s.category ?? <span className="opacity-40">—</span>}</td>
                      <td className="text-muted-foreground">{s.owasp_id ?? <span className="opacity-40">—</span>}</td>
                      <td className="text-right">
                        <Badge variant="outline" className={cn("font-normal", isVerified(s.verified) ? "border-emerald-500/30 text-emerald-500" : "text-muted-foreground")}>
                          {isVerified(s.verified) ? "verified" : "unverified"}
                        </Badge>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
          {limit < rows.length && (
            <div className="flex justify-center">
              <Button variant="outline" size="sm" onClick={() => setLimit((l) => l + PAGE * 4)}>
                Load more — {fmt(rows.length - limit)} remaining
              </Button>
            </div>
          )}
        </>
      )}

      <Sheet open={!!sel} onOpenChange={(o) => !o && setSel(null)}>
        <SheetContent className="flex w-full flex-col gap-0 p-0 sm:max-w-md">
          {sel && (
            <>
              <SheetHeader className="border-b p-5">
                <SheetTitle className="flex items-center gap-2 font-mono">
                  <Sparkles className="size-4 text-muted-foreground" />{sel.name}
                  {isVerified((detail ?? sel).verified) && <ShieldCheck className="size-4 text-emerald-500" />}
                </SheetTitle>
                <SheetDescription>{sel.description}</SheetDescription>
                <div className="flex flex-wrap items-center gap-2 pt-1">
                  {sel.category && <Badge variant="secondary" className="font-normal">{sel.category}</Badge>}
                  {sel.owasp_id && <Badge variant="outline" className="font-normal">{sel.owasp_id}</Badge>}
                  <Badge variant="outline" className={cn("font-normal", isVerified((detail ?? sel).verified) ? "border-emerald-500/30 text-emerald-500" : "text-muted-foreground")}>
                    {isVerified((detail ?? sel).verified) ? "verified" : "unverified"}
                  </Badge>
                </div>
              </SheetHeader>

              <div className="flex-1 space-y-4 overflow-y-auto p-5 text-sm">
                {detailLoading && (
                  <div className="flex items-center gap-2 text-xs text-muted-foreground"><Loader2 className="size-3.5 animate-spin" /> Loading playbook…</div>
                )}
                {(() => {
                  const d: SkillDetail = detail ?? sel;
                  return (
                    <>
                      <div className="grid gap-2">
                        {d.location && <Row label="Location" value={d.location} mono />}
                        {d.version && <Row label="Version" value={d.version} />}
                        {d.author && <Row label="Author" value={d.author} />}
                        {d.signed_by && <Row label="Signed by" value={d.signed_by} />}
                        {d.sha256 && <Row label="sha256" value={d.sha256} mono />}
                      </div>
                      {(d.tech_stack?.length || d.cwe_ids?.length || d.tags?.length) ? <Separator /> : null}
                      {d.tech_stack?.length ? <Chips label="Tech stack" items={d.tech_stack} /> : null}
                      {d.cwe_ids?.length ? <Chips label="CWE" items={d.cwe_ids} /> : null}
                      {d.tags?.length ? <Chips label="Tags" items={d.tags} /> : null}
                      {d.chains_with?.length ? (
                        <>
                          <Separator />
                          <div>
                            <div className="mb-1 flex items-center gap-1 text-xs font-medium text-muted-foreground"><Link2 className="size-3" /> Chains with</div>
                            <div className="flex flex-wrap gap-1.5">{d.chains_with.map((c) => <Badge key={c} variant="outline" className="font-mono text-[11px] font-normal">{c}</Badge>)}</div>
                          </div>
                        </>
                      ) : null}
                      {d.content ? (
                        <>
                          <Separator />
                          <div>
                            <div className="mb-1 text-xs font-medium text-muted-foreground">Playbook</div>
                            <pre className="max-h-80 overflow-auto whitespace-pre-wrap rounded-lg border bg-muted/30 p-3 text-[12px] leading-relaxed">{d.content.slice(0, 4000)}</pre>
                          </div>
                        </>
                      ) : null}
                    </>
                  );
                })()}
                <div className="flex items-start gap-2 rounded-lg border bg-muted/30 p-3 text-xs text-muted-foreground">
                  <Info className="mt-0.5 size-3.5 shrink-0" />
                  Skills load at runtime from the corpus — no rebuild. Verified skills pass an integrity check against
                  their signature before loading.
                </div>
              </div>

              <SheetFooter className="flex-row justify-end gap-2 border-t p-4">
                <Button variant="outline" onClick={() => setSel(null)}>Close</Button>
              </SheetFooter>
            </>
          )}
        </SheetContent>
      </Sheet>
    </div>
  );
}

function Row({ label, value, mono }: { label: string; value: string; mono?: boolean }) {
  return (
    <div className="flex items-center justify-between gap-3">
      <span className="shrink-0 text-xs text-muted-foreground">{label}</span>
      <span className={cn("truncate text-right text-xs", mono && "font-mono")}>{value}</span>
    </div>
  );
}

function Chips({ label, items }: { label: string; items: string[] }) {
  return (
    <div>
      <div className="mb-1 text-xs font-medium text-muted-foreground">{label}</div>
      <div className="flex flex-wrap gap-1.5">{items.map((i) => <Badge key={i} variant="secondary" className="font-normal">{i}</Badge>)}</div>
    </div>
  );
}
