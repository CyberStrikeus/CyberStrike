"use client";

import * as React from "react";
import { useRouter } from "next/navigation";

import { Bug, CheckCircle2, ExternalLink, RotateCw, ShieldCheck, Target } from "lucide-react";

import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Separator } from "@/components/ui/separator";
import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetHeader,
  SheetTitle,
} from "@/components/ui/sheet";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { cn } from "@/lib/utils";

import { SevBadge, StatusBadge } from "./badges";
import { type Finding, statusMeta } from "./data";
import { API } from "./live";

function Evidence({ label, body, tone }: { label: string; body: string; tone: "req" | "res" }) {
  return (
    <div className="overflow-hidden rounded-lg border">
      <div className="flex items-center gap-2 border-b bg-muted/40 px-3 py-1.5">
        <span className={cn("size-1.5 rounded-full", tone === "req" ? "bg-sky-500" : "bg-emerald-500")} />
        <span className="text-xs font-medium text-muted-foreground">{label}</span>
      </div>
      <pre className="overflow-x-auto px-3 py-2.5 font-mono text-xs leading-relaxed text-muted-foreground">
        {body}
      </pre>
    </div>
  );
}

export function FindingDetail({
  finding,
  onClose,
  onChanged,
}: {
  finding: Finding | null;
  onClose: () => void;
  onChanged?: () => void;
}) {
  const router = useRouter();
  const [busy, setBusy] = React.useState<"" | "confirm" | "retest">("");
  const [note, setNote] = React.useState<string | null>(null);
  const session = finding?.sessions?.[0];

  const confirm = React.useCallback(async () => {
    if (!finding || !session) return;
    setBusy("confirm");
    setNote(null);
    try {
      const r = await fetch(`${API}/session/${encodeURIComponent(session)}/vulnerability/${encodeURIComponent(finding.id)}/status`, {
        method: "POST",
        credentials: "include",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ status: "triaged" }),
      });
      if (!r.ok) throw new Error(`HTTP ${r.status}`);
      setNote("Marked confirmed");
      onChanged?.();
    } catch (e) {
      setNote(`Could not update: ${e instanceof Error ? e.message : "error"}`);
    } finally {
      setBusy("");
    }
  }, [finding, session, onChanged]);

  const retest = React.useCallback(async () => {
    if (!finding || !session) return;
    setBusy("retest");
    setNote(null);
    try {
      const r = await fetch(`${API}/session/${encodeURIComponent(session)}/vulnerability/${encodeURIComponent(finding.id)}/retest`, {
        method: "POST",
        credentials: "include",
      });
      if (!r.ok) throw new Error(`HTTP ${r.status}`);
      const d = (await r.json()) as { queued?: number };
      setNote(d.queued ? `Queued retest for ${d.queued} endpoint${d.queued === 1 ? "" : "s"}` : "No matching endpoint in this session's traffic");
      onChanged?.();
    } catch (e) {
      setNote(`Could not retest: ${e instanceof Error ? e.message : "error"}`);
    } finally {
      setBusy("");
    }
  }, [finding, session, onChanged]);

  return (
    <Sheet open={!!finding} onOpenChange={(o) => !o && onClose()}>
      <SheetContent className="w-full gap-0 overflow-y-auto p-0 sm:max-w-xl">
        {finding && (
          <>
            <SheetHeader className="space-y-3 border-b p-5">
              <div className="flex flex-wrap items-center gap-2">
                <SevBadge s={finding.sev} />
                <StatusBadge s={finding.status} />
                <span className="font-mono text-xs text-muted-foreground">{finding.id}</span>
                <span className="text-xs text-muted-foreground">· {finding.cwe}</span>
              </div>
              <div className="flex items-start justify-between gap-4">
                <SheetTitle className="text-left text-xl leading-tight">{finding.title}</SheetTitle>
                <div className="shrink-0 text-right">
                  <div className="text-2xl font-semibold tabular-nums">{finding.cvss.toFixed(1)}</div>
                  <div className="text-[10px] uppercase tracking-wide text-muted-foreground">CVSS v3.1</div>
                </div>
              </div>
              <SheetDescription asChild>
                <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-xs">
                  <span className="flex items-center gap-1.5">
                    <Target className="size-3.5" /> {finding.asset}
                  </span>
                  <span className="font-mono">{finding.endpoint}</span>
                  <span className="flex items-center gap-1.5">
                    <Bug className="size-3.5" /> {finding.runner}
                  </span>
                </div>
              </SheetDescription>
              <div className="flex flex-wrap items-center gap-2 pt-1">
                <Button
                  size="sm"
                  className="gap-1.5"
                  onClick={retest}
                  disabled={!session || busy !== ""}
                  title={session ? "Re-queue this finding's endpoint for a specialist re-probe" : "No source session for this finding"}
                >
                  <RotateCw className={cn("size-3.5", busy === "retest" && "animate-spin")} /> Retest
                </Button>
                <Button
                  size="sm"
                  variant="outline"
                  className="gap-1.5"
                  onClick={confirm}
                  disabled={!session || busy !== "" || finding.status === "Confirmed"}
                  title={session ? "Mark this finding as confirmed (triaged)" : "No source session for this finding"}
                >
                  <CheckCircle2 className="size-3.5" /> Mark confirmed
                </Button>
                <Button size="sm" variant="ghost" className="gap-1.5 text-muted-foreground" onClick={() => router.push("/cs/sessions")}>
                  <ExternalLink className="size-3.5" /> Open in session
                </Button>
                {note && <span className="text-xs text-muted-foreground">{note}</span>}
              </div>
            </SheetHeader>

            <div className="p-5">
              <Tabs defaultValue="overview" className="w-full">
                <TabsList>
                  <TabsTrigger value="overview">Overview</TabsTrigger>
                  <TabsTrigger value="evidence">Evidence</TabsTrigger>
                  <TabsTrigger value="retest">
                    Retest{finding.retests.length ? ` · ${finding.retests.length}` : ""}
                  </TabsTrigger>
                  <TabsTrigger value="fix">Remediation</TabsTrigger>
                </TabsList>

                <TabsContent value="overview" className="space-y-4 pt-3">
                  <p className="text-sm leading-relaxed">{finding.summary}</p>
                  <div className="grid grid-cols-2 gap-2">
                    {[
                      { k: "Category", v: finding.category },
                      { k: "Weakness", v: finding.cwe },
                      { k: "Asset", v: finding.asset },
                      { k: "Status", v: statusMeta[finding.status].label },
                    ].map((m) => (
                      <Card key={m.k} className="gap-0 p-3">
                        <div className="text-[11px] uppercase tracking-wide text-muted-foreground">{m.k}</div>
                        <div className="mt-0.5 truncate text-sm font-medium">{m.v}</div>
                      </Card>
                    ))}
                  </div>
                </TabsContent>

                <TabsContent value="evidence" className="space-y-3 pt-3">
                  <p className="text-xs text-muted-foreground">
                    Captured request / response · recorded by {finding.runner}
                  </p>
                  <Evidence label="Request" body={finding.request} tone="req" />
                  <Evidence label="Response" body={finding.response} tone="res" />
                </TabsContent>

                <TabsContent value="retest" className="space-y-3 pt-3">
                  {finding.retests.length === 0 ? (
                    <div className="rounded-lg border border-dashed px-4 py-8 text-center text-sm text-muted-foreground">
                      No retests yet. Run a verification to confirm the current state.
                    </div>
                  ) : (
                    <ul className="space-y-2">
                      {finding.retests.map((r, i) => (
                        <li key={i} className="flex items-center gap-3 rounded-lg border px-3 py-2.5">
                          {r.result === "fixed" ? (
                            <CheckCircle2 className="size-4 text-emerald-500" />
                          ) : (
                            <Bug className="size-4 text-rose-500" />
                          )}
                          <span className="text-sm">
                            {r.result === "fixed" ? "Not reproducible" : "Still vulnerable"}
                          </span>
                          <span className="ml-auto flex items-center gap-3 text-xs text-muted-foreground">
                            <span className="font-mono">{r.by}</span>
                            <span>{r.when}</span>
                          </span>
                        </li>
                      ))}
                    </ul>
                  )}
                </TabsContent>

                <TabsContent value="fix" className="pt-3">
                  <Card className="border-emerald-500/25 bg-emerald-500/5 p-4">
                    <div className="flex items-center gap-2 text-sm font-medium text-emerald-600 dark:text-emerald-400">
                      <ShieldCheck className="size-4" /> Recommended remediation
                    </div>
                    <p className="mt-2 text-sm leading-relaxed">{finding.remediation}</p>
                  </Card>
                </TabsContent>
              </Tabs>
            </div>
          </>
        )}
      </SheetContent>
    </Sheet>
  );
}
