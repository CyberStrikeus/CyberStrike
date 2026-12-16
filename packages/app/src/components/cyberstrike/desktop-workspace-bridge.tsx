"use client";

import { useEffect } from "react";

import { useWorkspace } from "@/components/cyberstrike/workspace";
import { desktop } from "@/lib/desktop";

// Native menu commands that need the active workspace. Mounted inside
// WorkspaceProvider because the root DesktopBridge sits above it and cannot read
// the workspace context. Inert on the web (no window.api).
export function DesktopWorkspaceBridge() {
  const { id, setId, projects } = useWorkspace();

  useEffect(() => {
    const api = desktop();
    if (!api?.onMenuCommand) return;
    return api.onMenuCommand((command) => {
      if (projects.length < 2) return;
      const index = Math.max(
        0,
        projects.findIndex((p) => p.id === id),
      );
      if (command === "project.next") {
        setId(projects[(index + 1) % projects.length].id);
      }
      if (command === "project.previous") {
        setId(projects[(index - 1 + projects.length) % projects.length].id);
      }
    });
  }, [id, projects, setId]);

  return null;
}
