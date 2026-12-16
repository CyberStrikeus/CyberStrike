// Auto-updater state shared between the Electron main process and the renderer.
// (The Solid-era `UpdaterPlatform` accessor interface lived in the retired web
// renderer and is intentionally dropped here — the main/preload side only needs
// the state union.)
export type UpdaterState =
  | { status: "disabled" }
  | { status: "idle" }
  | { status: "checking" }
  | { status: "downloading"; version: string; percent?: number }
  | { status: "ready"; version: string }
  | { status: "up-to-date" }
  | { status: "installing"; version: string }
  | { status: "error"; message: string }
