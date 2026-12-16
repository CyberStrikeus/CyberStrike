"use client";

import { useTheme } from "next-themes";
import { useRouter } from "next/navigation";
import { useEffect } from "react";
import { toast } from "sonner";

import { desktop, isDesktop } from "@/lib/desktop";

// Wires the new web UI to the Electron host when it runs inside the desktop app
// (window.api present). Renders nothing; on the web it is inert. Native
// integrations are added here incrementally (see Forgejo #46 phase 3).
export function DesktopBridge() {
  const { resolvedTheme } = useTheme();
  const router = useRouter();

  // Route native menu commands the main process forwards to the renderer. (The
  // `action:*` menu items — copy/paste/reload/zoom/fullscreen/window — are handled
  // natively in the main process and never reach here.) project.next/previous are
  // handled by DesktopWorkspaceBridge; session.* are relayed as window events the
  // sessions screen consumes. terminal.toggle / fileTree.toggle have no new-UI
  // surface yet and are left unhandled.
  useEffect(() => {
    const api = desktop();
    if (!api?.onMenuCommand) return;
    return api.onMenuCommand((id) => {
      switch (id) {
        case "common.goBack":
          window.history.back();
          return;
        case "common.goForward":
          window.history.forward();
          return;
        case "settings.open":
          router.push("/cs/settings");
          return;
        case "project.open":
          router.push("/cs/projects");
          return;
        case "sidebar.toggle":
          // The sidebar listens for ⌘/Ctrl-B on window; replay it so the menu item
          // and the shortcut share one code path.
          window.dispatchEvent(
            new KeyboardEvent("keydown", { key: "b", metaKey: true, ctrlKey: true }),
          );
          return;
        case "logs.export":
          void api.exportDebugLogs();
          return;
        case "session.new":
        case "session.next":
        case "session.previous": {
          // The sessions screen owns session state; make sure it is mounted, then relay
          // the intent. The short delay lets client navigation mount the listener when
          // the command fires from another screen (no-op delay when already there).
          router.push("/cs/sessions");
          const relay = () =>
            window.dispatchEvent(
              id === "session.new"
                ? new CustomEvent("cs:new-session")
                : new CustomEvent("cs:session-cycle", {
                    detail: id === "session.previous" ? "previous" : "next",
                  }),
            );
          window.setTimeout(relay, 200);
          return;
        }
      }
    });
  }, [router]);

  // Mark the document so CSS/layout can adapt to the desktop host, and record the
  // platform so macOS-only chrome (the traffic-light inset) can scope to it.
  useEffect(() => {
    if (!isDesktop()) return;
    document.documentElement.dataset.desktop = "true";
    const ua = navigator.userAgent;
    document.documentElement.dataset.os = ua.includes("Mac")
      ? "mac"
      : ua.includes("Win")
        ? "win"
        : "linux";
    return () => {
      delete document.documentElement.dataset.desktop;
      delete document.documentElement.dataset.os;
    };
  }, []);

  // Keep the native window chrome in step with the UI theme: the frame/overlay
  // (macOS NSWindow appearance + Windows title-bar overlay symbols) and the
  // background painted behind the web contents during load and resize.
  useEffect(() => {
    const api = desktop();
    if (!api || !resolvedTheme) return;
    const dark = resolvedTheme === "dark";
    void api.setBackgroundColor(dark ? "#0a0a0a" : "#ffffff");
    void api.setTitlebar({ mode: dark ? "dark" : "light", scheme: dark ? "dark" : "light" });
  }, [resolvedTheme]);

  // Reflect native fullscreen as a class so the layout can drop the macOS
  // traffic-light inset when the window is fullscreen.
  useEffect(() => {
    const api = desktop();
    if (!api) return;
    const apply = (fullscreen: boolean) =>
      document.documentElement.classList.toggle("is-fullscreen", fullscreen);
    void api.getWindowFullscreen().then(apply).catch(() => {});
    return api.onWindowFullscreenChanged(apply);
  }, []);

  // Surface auto-updates: when the main process has a build downloaded and ready,
  // offer a non-blocking toast to restart and install.
  useEffect(() => {
    const api = desktop();
    if (!api?.updater) return;
    let dispose: (() => void) | undefined;
    let shown = false;
    void api.updater
      .subscribe((state) => {
        if (state.status !== "ready" || shown) return;
        shown = true;
        toast("Update ready", {
          description: `Version ${state.version} is ready to install.`,
          duration: Infinity,
          action: {
            label: "Restart & install",
            onClick: () => void api.updater.install(),
          },
        });
      })
      .then((unsubscribe) => {
        dispose = unsubscribe;
      });
    return () => dispose?.();
  }, []);

  return null;
}
