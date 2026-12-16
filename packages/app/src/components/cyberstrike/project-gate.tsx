"use client";

import { Target } from "lucide-react";
import * as React from "react";

import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";

import { useWorkspace } from "./workspace";

// Project-first shell gate. A project (engagement) is the top-level container for every
// session, finding and scope entry, so nothing in the app is meaningful until one exists.
// While the backend project list is loading we render nothing; once it resolves empty we
// prompt the user to create their first engagement instead of showing a placeholder.
export function ProjectGate({ children }: { children: React.ReactNode }) {
  const ws = useWorkspace();
  if (ws.loading) return null;
  if (ws.projects.length === 0) return <Onboarding />;
  return <>{children}</>;
}

function Onboarding() {
  const { add } = useWorkspace();
  const [name, setName] = React.useState("");
  const [scope, setScope] = React.useState("");

  function create() {
    if (!name.trim()) return;
    add({ name: name.trim(), target: scope.trim() || undefined });
  }

  return (
    <div className="flex min-h-svh w-full items-center justify-center p-6">
      <div className="w-full max-w-md rounded-xl border bg-card p-6 sm:p-8">
        <div className="flex size-11 items-center justify-center rounded-lg border bg-muted/40">
          <Target className="size-5 text-muted-foreground" aria-hidden="true" />
        </div>
        <h1 className="mt-4 text-xl font-semibold tracking-tight">Create your first engagement</h1>
        <p className="mt-1.5 text-sm text-muted-foreground">
          An engagement is the project that holds your sessions, findings, recon and scope. Name it for
          the target you&apos;re assessing — a domain, asset or label.
        </p>

        <form
          className="mt-6 flex flex-col gap-4"
          onSubmit={(e) => {
            e.preventDefault();
            create();
          }}
        >
          <div className="flex flex-col gap-1.5">
            <Label htmlFor="eng-name">Engagement name</Label>
            <Input
              id="eng-name"
              autoFocus
              placeholder="example.com"
              value={name}
              onChange={(e) => setName(e.target.value)}
            />
          </div>
          <div className="flex flex-col gap-1.5">
            <Label htmlFor="eng-scope">
              First in-scope target <span className="text-muted-foreground">(optional)</span>
            </Label>
            <Input
              id="eng-scope"
              placeholder="app.example.com"
              value={scope}
              onChange={(e) => setScope(e.target.value)}
            />
          </div>
          <Button type="submit" disabled={!name.trim()} className="mt-1 w-full">
            Create engagement
          </Button>
        </form>
      </div>
    </div>
  );
}
