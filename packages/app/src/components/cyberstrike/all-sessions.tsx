"use client";

import { FolderKanban, MessagesSquare, Search } from "lucide-react";
import { useRouter } from "next/navigation";
import * as React from "react";

import { Input } from "@/components/ui/input";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";

import { useWorkspace } from "./workspace";

const API = process.env.NEXT_PUBLIC_CS_API ?? "";

// Real sessions come from the backend (GET /session). A session is an agent run under a
// project; it carries no demo "running/done/queued" status, so we show when it was last
// updated instead of a fabricated state.
type Session = {
  id: string;
  projectID: string;
  directory: string;
  title: string;
  time?: { created?: number; updated?: number };
};

function ago(ms?: number) {
  if (!ms) return "—";
  const s = (Date.now() - ms) / 1000;
  if (s < 60) return "just now";
  if (s < 3600) return `${Math.floor(s / 60)}m ago`;
  if (s < 86400) return `${Math.floor(s / 3600)}h ago`;
  return `${Math.floor(s / 86400)}d ago`;
}

export function CyberStrikeAllSessions() {
  const { setId, projects, name } = useWorkspace();
  const router = useRouter();
  const [q, setQ] = React.useState("");
  const [project, setProject] = React.useState("all");
  const [sessions, setSessions] = React.useState<Session[] | null>(null);

  React.useEffect(() => {
    let live = true;
    fetch(`${API}/session?all=true`, { credentials: "include" })
      .then((r) => (r.ok ? r.json() : []))
      .then((rows: Session[]) => {
        if (live) setSessions(Array.isArray(rows) ? rows : []);
      })
      .catch(() => live && setSessions([]));
    return () => {
      live = false;
    };
  }, []);

  const rows = React.useMemo(() => {
    const needle = q.trim().toLowerCase();
    return (sessions ?? [])
      .filter((s) => {
        if (project !== "all" && s.projectID !== project) return false;
        if (needle && ![s.id, s.title, name(s.projectID)].join(" ").toLowerCase().includes(needle))
          return false;
        return true;
      })
      .sort((a, b) => (b.time?.updated ?? 0) - (a.time?.updated ?? 0));
  }, [q, project, sessions, name]);

  function open(p: string) {
    setId(p);
    router.push("/cs/sessions");
  }

  return (
    <div className="flex flex-col gap-4 p-4 md:p-6">
      <div className="flex flex-col gap-1">
        <div className="flex items-center gap-2 text-sm text-muted-foreground">
          <MessagesSquare className="size-3.5" /> Library · across all projects
        </div>
        <h1 className="text-2xl font-semibold tracking-tight">All sessions</h1>
      </div>

      <div className="flex flex-wrap items-center gap-2">
        <div className="relative">
          <Search className="absolute left-3 top-1/2 size-4 -translate-y-1/2 text-muted-foreground" />
          <Input
            value={q}
            onChange={(e) => setQ(e.target.value)}
            placeholder="Search all sessions…"
            className="h-9 w-full rounded-lg pl-9 sm:w-[260px]"
          />
        </div>
        <Select value={project} onValueChange={setProject}>
          <SelectTrigger className="h-9 w-[200px] rounded-lg">
            <FolderKanban className="size-4 shrink-0 text-muted-foreground" />
            <SelectValue placeholder="Project" />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value="all">All projects</SelectItem>
            {projects.map((w) => (
              <SelectItem key={w.id} value={w.id}>
                {w.name}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
        <span className="text-xs tabular-nums text-muted-foreground">{rows.length} sessions</span>
      </div>

      <div className="overflow-x-auto rounded-xl border bg-card">
        <Table>
          <TableHeader>
            <TableRow className="bg-muted/40 hover:bg-muted/40">
              <TableHead>Session</TableHead>
              <TableHead>Project</TableHead>
              <TableHead className="hidden md:table-cell">Updated</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {rows.length === 0 ? (
              <TableRow>
                <TableCell colSpan={3} className="h-24 text-center text-sm text-muted-foreground">
                  {sessions === null
                    ? "Loading…"
                    : "No sessions yet. Open a project and start a session to see it here."}
                </TableCell>
              </TableRow>
            ) : (
              rows.map((s) => (
                <TableRow key={s.id} className="cursor-pointer" onClick={() => open(s.projectID)}>
                  <TableCell>
                    <div className="min-w-0">
                      <p className="truncate text-sm font-medium">{s.title || s.id}</p>
                      <p className="truncate text-xs text-muted-foreground">{s.id}</p>
                    </div>
                  </TableCell>
                  <TableCell>
                    <span className="flex items-center gap-1.5 text-sm text-muted-foreground">
                      <FolderKanban className="size-3.5" /> {name(s.projectID)}
                    </span>
                  </TableCell>
                  <TableCell className="hidden text-xs tabular-nums text-muted-foreground md:table-cell">
                    {ago(s.time?.updated)}
                  </TableCell>
                </TableRow>
              ))
            )}
          </TableBody>
        </Table>
      </div>
    </div>
  );
}
