// Typed accessor for the Electron preload bridge (exposed as `window.api` by
// packages/desktop/src/preload). The same web bundle runs in a normal browser
// (CF Pages) where there is no bridge, so `isDesktop()` is false and every
// integration must no-op. Only the slice of the bridge the UI actually consumes
// is typed here; extend it as more native integrations are wired.

export type DesktopTitlebarTheme = {
  mode?: "light" | "dark";
  scheme?: "light" | "dark" | "system";
};

export type DesktopUpdaterState =
  | { status: "disabled" }
  | { status: "idle" }
  | { status: "checking" }
  | { status: "downloading"; version: string; percent?: number }
  | { status: "ready"; version: string }
  | { status: "up-to-date" }
  | { status: "installing"; version: string }
  | { status: "error"; message: string };

export interface DesktopApi {
  setTitlebar: (theme: DesktopTitlebarTheme) => Promise<void> | void;
  setBackgroundColor: (color: string) => Promise<void> | void;
  getWindowFullscreen: () => Promise<boolean>;
  onWindowFullscreenChanged: (cb: (fullscreen: boolean) => void) => () => void;
  onMenuCommand: (cb: (id: string) => void) => () => void;
  runDesktopMenuAction: (action: string) => Promise<void> | void;
  exportDebugLogs: () => Promise<void> | void;
  openExternal: (url: string) => void;
  updater: {
    subscribe: (cb: (state: DesktopUpdaterState) => void) => Promise<() => void>;
    check: () => Promise<DesktopUpdaterState> | void;
    install: () => Promise<void> | void;
  };
  isFirstLaunchOnboardingPending: () => Promise<boolean>;
  finishFirstLaunchOnboarding: (createDefaultProject: boolean) => Promise<string | null>;
  openFilePicker: (opts?: {
    multiple?: boolean;
    title?: string;
    defaultPath?: string;
    extensions?: string[];
  }) => Promise<{ token: string; files: { path: string; name: string; size: number }[] } | null>;
  readPickedFile: (token: string, path: string) => Promise<ArrayBuffer>;
  releasePickedFiles: (token: string) => Promise<void>;
}

export function desktop(): DesktopApi | undefined {
  if (typeof window === "undefined") return undefined;
  return (window as unknown as { api?: DesktopApi }).api;
}

export function isDesktop(): boolean {
  return desktop() !== undefined;
}
