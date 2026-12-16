"use client";

import { useRouter } from "next/navigation";
import * as React from "react";

import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";

import { useWorkspace } from "./workspace";

// Shared create-project dialog — used by the sidebar switcher and the Projects screen.
export function NewProjectDialog({
  open,
  onOpenChange,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
}) {
  const { add } = useWorkspace();
  const router = useRouter();
  const [name, setName] = React.useState("");
  const [scope, setScope] = React.useState("");

  function create() {
    if (!name.trim()) return;
    add({ name, target: scope || undefined });
    setName("");
    setScope("");
    onOpenChange(false);
    // Land on the new project's home, where the get-started guides scope → session.
    router.push("/cs/dashboard");
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>New project</DialogTitle>
          <DialogDescription>
            A project is the target you&apos;re engaging — a domain or asset. It holds the
            sessions, findings and recon run against it.
          </DialogDescription>
        </DialogHeader>
        <div className="grid gap-4 py-2">
          <div className="grid gap-1.5">
            <Label htmlFor="proj-name">Project name</Label>
            <Input
              id="proj-name"
              value={name}
              onChange={(e) => setName(e.target.value)}
              placeholder="acme-corp.com  ·  Acme — Web App  ·  10.0.0.0/24"
              autoFocus
              onKeyDown={(e) => {
                if (e.key === "Enter") create();
              }}
            />
            <p className="text-xs text-muted-foreground">
              A domain, asset or label. Stored hashed — the raw name is never used as a key,
              so the same name always reopens the same project.
            </p>
          </div>
          <div className="grid gap-1.5">
            <Label htmlFor="proj-scope">
              First target <span className="text-muted-foreground">(optional)</span>
            </Label>
            <Input
              id="proj-scope"
              value={scope}
              onChange={(e) => setScope(e.target.value)}
              placeholder="acme-corp.com  ·  or  /path/to/worktree"
            />
            <p className="text-xs text-muted-foreground">
              Seeds the project&apos;s scope. You can add more targets later.
            </p>
          </div>
        </div>
        <DialogFooter>
          <Button variant="outline" onClick={() => onOpenChange(false)}>
            Cancel
          </Button>
          <Button onClick={create} disabled={!name.trim()}>
            Create project
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
