"use client";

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
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";

import { useWorkspace } from "./workspace";
import { type Kind, type ScopeState, inferKind, kinds } from "./scope";

// Shared add-target dialog — used by the Targets/Scope screen and the Sessions workspace.
export function AddTargetDialog({
  open,
  onOpenChange,
  project,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  project: string;
}) {
  const { addTarget, name } = useWorkspace();
  const [val, setVal] = React.useState("");
  const [kind, setKind] = React.useState<Kind>("Domain");
  const [sc, setSc] = React.useState<ScopeState>("in");

  function add() {
    const value = val.trim();
    if (!value) return;
    addTarget(project, { value, kind, scope: sc, source: "manual", findings: 0, lastSeen: "just now" });
    setVal("");
    setKind("Domain");
    setSc("in");
    onOpenChange(false);
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>Add target</DialogTitle>
          <DialogDescription>Define a target in {name(project)}&apos;s scope.</DialogDescription>
        </DialogHeader>
        <div className="grid gap-4 py-2">
          <div className="grid gap-1.5">
            <Label htmlFor="tgt">Target</Label>
            <Input
              id="tgt"
              value={val}
              onChange={(e) => {
                setVal(e.target.value);
                setKind(inferKind(e.target.value));
              }}
              placeholder="acme-corp.com · *.acme-corp.com · 10.4.0.0/16"
              autoFocus
              onKeyDown={(e) => {
                if (e.key === "Enter") add();
              }}
            />
          </div>
          <div className="grid grid-cols-2 gap-3">
            <div className="grid gap-1.5">
              <Label>Type</Label>
              <Select value={kind} onValueChange={(v) => setKind(v as Kind)}>
                <SelectTrigger>
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {kinds.map((k) => (
                    <SelectItem key={k} value={k}>{k}</SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
            <div className="grid gap-1.5">
              <Label>Scope</Label>
              <Select value={sc} onValueChange={(v) => setSc(v as ScopeState)}>
                <SelectTrigger>
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="in">In scope</SelectItem>
                  <SelectItem value="out">Out of scope</SelectItem>
                </SelectContent>
              </Select>
            </div>
          </div>
        </div>
        <DialogFooter>
          <Button variant="outline" onClick={() => onOpenChange(false)}>Cancel</Button>
          <Button onClick={add} disabled={!val.trim()}>Add target</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
