"use client";

import { ShieldCheck } from "lucide-react";
import { useEffect, useState } from "react";

import { useWorkspace } from "@/components/cyberstrike/workspace";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { desktop } from "@/lib/desktop";

// First-launch welcome, desktop-only. Gated on the preload's onboarding flag so it
// shows once per install and never again; inert on the web (no window.api). The
// projects the new UI shows are name-based (POST /project), so "create a starter
// project" seeds one through the workspace rather than the legacy default directory.
export function DesktopOnboarding() {
  const { add } = useWorkspace();
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    const api = desktop();
    if (!api?.isFirstLaunchOnboardingPending) return;
    let live = true;
    api
      .isFirstLaunchOnboardingPending()
      .then((pending) => {
        if (live && pending) setOpen(true);
      })
      .catch(() => {});
    return () => {
      live = false;
    };
  }, []);

  function finish(createProject: boolean) {
    if (busy) return;
    setBusy(true);
    if (createProject) add({ name: "Default Project" });
    Promise.resolve(desktop()?.finishFirstLaunchOnboarding(false))
      .catch(() => {})
      .finally(() => {
        setOpen(false);
        setBusy(false);
      });
  }

  return (
    <Dialog open={open} onOpenChange={() => {}}>
      <DialogContent
        showCloseButton={false}
        onInteractOutside={(e) => e.preventDefault()}
        onEscapeKeyDown={(e) => e.preventDefault()}
      >
        <DialogHeader>
          <div className="bg-primary/10 text-primary mb-2 flex size-11 items-center justify-center rounded-lg">
            <ShieldCheck className="size-6" />
          </div>
          <DialogTitle>Welcome to CyberStrike</DialogTitle>
          <DialogDescription>
            Your offensive-security workspace. Create a starter project to begin, or set
            one up yourself from the project switcher.
          </DialogDescription>
        </DialogHeader>
        <DialogFooter className="gap-2 sm:gap-2">
          <Button variant="outline" onClick={() => finish(false)} disabled={busy}>
            I&apos;ll set up my own
          </Button>
          <Button onClick={() => finish(true)} disabled={busy}>
            Create a starter project
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
