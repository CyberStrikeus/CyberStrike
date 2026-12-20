// Spawn ONE Chrome profile with the hackbrowser extension loaded, tagged with a
// credential/role and attached to a CyberStrike session. The exact Chrome invocation
// lives here ONCE and is shared by two callers:
//   - the CLI launcher (v2/launcher.ts) — N profiles up front
//   - the CyberStrike "add role" route — one profile per panel click
// Each profile is a separate --user-data-dir (its own cookie jar = its own identity,
// §3.1). Session + credential ride in as a URL hash the content script reads/strips.

import { existsSync, readdirSync, statSync, cpSync, readFileSync, writeFileSync } from "node:fs"
import { dirname, join } from "node:path"
import { tmpdir, homedir } from "node:os"

// CyberStrike-OWNED browser cache. We install Chrome for Testing here (NOT the shared
// ~/.cache/puppeteer) so `cyberstrike uninstall` removes it without touching a browser some other
// tool (a puppeteer project) downloaded. Lives under the xdg CACHE dir (Global.Path.cache), not
// data: it is re-downloadable, and uninstall always clears cache (no --keep-cache flag), so CfT is
// removed even on `uninstall --keep-data`. Computed here without importing Global so this package
// stays dependency-light. @puppeteer/browsers lays the binary out as
// <cacheDir>/chrome/<platform>-<buildId>/chrome-<platform>/… so the search root is the "chrome"
// subdir, same shape as the puppeteer/playwright roots below.
export function csBrowsersDir(): string {
  const xdg = process.env.XDG_CACHE_HOME || join(homedir(), ".cache")
  return join(xdg, "cyberstrike", ".browsers")
}
const CS_CHROME_ROOT = join(csBrowsersDir(), "chrome")

// Branded Google Chrome 137+ REMOVED the --load-extension switch (Chrome 142 removed the
// --disable-features workaround too), so it can no longer load our unpacked extension
// from the command line. We therefore spawn an EXTENSION-CAPABLE build instead — the
// removal doesn't affect Chrome for Testing, unbranded Chromium, or Brave.
const APP_BROWSERS: Record<string, string[]> = {
  darwin: [
    "/Applications/Google Chrome for Testing.app/Contents/MacOS/Google Chrome for Testing",
    "/Applications/Chromium.app/Contents/MacOS/Chromium",
    "/Applications/Brave Browser.app/Contents/MacOS/Brave Browser",
  ],
  win32: [
    join(homedir(), "AppData", "Local", "Google", "Chrome for Testing", "Application", "chrome.exe"),
    "C:\\Program Files\\Google\\Chrome for Testing\\Application\\chrome.exe",
    "C:\\Program Files\\Chromium\\Application\\chrome.exe",
    join(homedir(), "AppData", "Local", "Chromium", "Application", "chrome.exe"),
    "C:\\Program Files\\BraveSoftware\\Brave-Browser\\Application\\brave.exe",
    join(homedir(), "AppData", "Local", "BraveSoftware", "Brave-Browser", "Application", "brave.exe"),
  ],
  linux: [
    "/usr/bin/chromium-browser",
    "/usr/bin/chromium",
    "/snap/bin/chromium",
    "/usr/bin/brave-browser",
  ],
}

function cachedBrowsers(): string[] {
  const out: string[] = []
  if (process.platform === "darwin") {
    const roots = [CS_CHROME_ROOT, join(homedir(), ".cache", "puppeteer", "chrome"), join(homedir(), "Library", "Caches", "ms-playwright")]
    const leaves = ["chrome-mac-arm64", "chrome-mac"]
    const apps = [
      "Google Chrome for Testing.app/Contents/MacOS/Google Chrome for Testing",
      "Chromium.app/Contents/MacOS/Chromium",
    ]
    for (const root of roots) {
      let entries: string[]
      try { entries = readdirSync(root).sort().reverse() } catch { continue }
      for (const e of entries)
        for (const leaf of leaves)
          for (const app of apps) {
            const p = join(root, e, leaf, app)
            if (existsSync(p)) out.push(p)
          }
    }
  } else if (process.platform === "win32") {
    const roots = [CS_CHROME_ROOT, join(homedir(), ".cache", "puppeteer", "chrome"), join(homedir(), "AppData", "Local", "ms-playwright")]
    const leaves = ["chrome-win64", "chrome-win32"]
    const exes = ["chrome.exe"]
    for (const root of roots) {
      let entries: string[]
      try { entries = readdirSync(root).sort().reverse() } catch { continue }
      for (const e of entries)
        for (const leaf of leaves)
          for (const exe of exes) {
            const p = join(root, e, leaf, exe)
            if (existsSync(p)) out.push(p)
          }
    }
  } else {
    const roots = [CS_CHROME_ROOT, join(homedir(), ".cache", "puppeteer", "chrome"), join(homedir(), ".cache", "ms-playwright")]
    const leaves = ["chrome-linux64"]
    const exes = ["chrome"]
    for (const root of roots) {
      let entries: string[]
      try { entries = readdirSync(root).sort().reverse() } catch { continue }
      for (const e of entries)
        for (const leaf of leaves)
          for (const exe of exes) {
            const p = join(root, e, leaf, exe)
            if (existsSync(p)) out.push(p)
          }
    }
  }
  return out
}

// Returns an extension-capable browser, or null. Branded Chrome is intentionally NOT
// returned — it opens but silently ignores --load-extension on 137+, which is exactly
// the "browser spawns but no panel" failure.
export function findBrowser(): string | null {
  for (const p of APP_BROWSERS[process.platform] ?? []) if (existsSync(p)) return p
  const cached = cachedBrowsers()
  return cached.length ? cached[0] : null
}

// The static extension directory. In dev/source mode resolves relative to THIS file.
// In a compiled binary ($bunfs / ~BUN), the extension is NOT embedded — Chrome needs
// it on the real filesystem for --load-extension — so resolve from the binary's location.
export function defaultExtensionPath(): string {
  const fromSource = join(import.meta.dir, "..", "..", "extension")
  if (!fromSource.includes("$bunfs") && !fromSource.includes("~BUN")) return fromSource
  // Compiled binary: check beside the exe first (flat archive layout),
  // then one level up (npm package layout with bin/ subdirectory).
  const beside = join(dirname(process.execPath), "extension")
  if (existsSync(join(beside, "manifest.json"))) return beside
  return join(dirname(process.execPath), "..", "extension")
}

export interface ProfileSpec {
  url: string
  // Role/credential label. Empty/undefined = anonymous (no tagging).
  cred?: string
  // CyberStrike session id — shared across profiles so their captures compare.
  session?: string
  // CyberStrike server base URL the extension must call back to. Passed so the extension
  // talks to THIS server even when it bound a non-default port (4096 was taken → random).
  csUrl?: string
  extPath?: string
  browser?: string
  headless?: boolean
  // Override the profile dir; default is tmpdir/hb2-profile-<cred|default>.
  profileDir?: string
}

export interface BuiltProfile {
  browser: string
  args: string[]
  profileDir: string
}

export function buildProfileArgs(spec: ProfileSpec): BuiltProfile {
  const browser = spec.browser ?? findBrowser()
  if (!browser)
    throw new Error(
      "no extension-capable browser found (Chrome for Testing / Chromium / Brave). Branded " +
        "Chrome 137+ can't load extensions via the command line. Install one with: " +
        "npx @puppeteer/browsers install chrome@stable",
    )
  const extPath = spec.extPath ?? defaultExtensionPath()
  if (!existsSync(join(extPath, "manifest.json"))) throw new Error(`extension not found at ${extPath} (no manifest.json)`)

  // Scope the profile dir to the SESSION so every /hackbrowser run gets a FRESH profile. This
  // is the reliable fix for stale MV3 service workers: --load-extension refreshes content
  // scripts and even bumps the version, but Chrome keeps serving the SW cached in a persistent
  // profile — so background.js edits (ingest, control WS, driver) silently don't run. A fresh
  // profile has no cached SW → Chrome registers it from disk. Role browsers already start at a
  // login screen each run, and the orchestrator is anonymous, so nothing relies on cross-run
  // profile state. Within a run the dir is stable (same session), so a role's login persists.
  const sane = (s: string) => (s || "").replace(/[^a-zA-Z0-9._-]/g, "_").slice(0, 48)
  const profileId = sane(spec.cred || "default")
  const scope = spec.session ? `${sane(spec.session)}-` : ""
  const profileDir = spec.profileDir ?? join(tmpdir(), `hb2-profile-${scope}${profileId}`)

  const base = spec.url.split("#")[0]
  const hashParts: string[] = []
  if (spec.cred) hashParts.push(`__cs_cred=${encodeURIComponent(spec.cred)}`)
  if (spec.session) hashParts.push(`__cs_sess=${encodeURIComponent(spec.session)}`)
  if (spec.csUrl) hashParts.push(`__cs_url=${encodeURIComponent(spec.csUrl)}`)
  const target = hashParts.length ? `${base}#${hashParts.join("&")}` : spec.url

  const args = [
    `--user-data-dir=${profileDir}`,
    `--load-extension=${extPath}`,
    // Suppress the "…started debugging this browser" bar (managed mode only).
    "--silent-debugger-extension-api",
    "--no-first-run",
    "--no-default-browser-check",
    // Chrome 137+/142+ blocks requests to localhost from public (HTTPS) pages via
    // Private / Local Network Access, which stops the extension from reaching CyberStrike
    // at http://127.0.0.1. Disable those checks for this managed testing browser. Chrome
    // ignores unknown feature names, so listing several covers version drift.
    "--disable-features=LocalNetworkAccessChecks,PrivateNetworkAccessSendPreflights,PrivateNetworkAccessRespectPreflightResults,BlockInsecurePrivateNetworkRequests",
    "--new-window",
  ]
  if (spec.headless) args.push("--headless=new")
  args.push(target)
  return { browser, args, profileDir }
}

// Chrome caches the MV3 service worker (background.js) by manifest `version` in the persistent
// --user-data-dir profile — so a static version leaves a STALE service worker across launches
// even though --load-extension re-reads content scripts. That silently strands every
// background.js change (control WS, driver POST, diagnostics), which is the classic "panel
// shows but AI never drives / no logs".
//
// Fix: stage the extension into a stable temp dir with the version derived from the source
// files' latest mtime — MONOTONIC, so Chrome sees an update and refreshes the SW whenever the
// code changes, and no change means no needless churn. The source manifest is never touched
// (no git noise). Falls back to the source dir if staging fails (still launchable, just with
// the SW-cache caveat).
export function stageExtension(srcDir: string, outDir: string = join(tmpdir(), "hb2-ext")): string {
  try {
    let maxMtime = 0
    for (const f of readdirSync(srcDir)) {
      const m = statSync(join(srcDir, f)).mtimeMs
      if (m > maxMtime) maxMtime = m
    }
    const secs = Math.floor(maxMtime / 1000)
    // manifest version = 4 dotted ints, each 0..65535; encode mtime into the last two parts.
    const hi = Math.floor(secs / 65535) % 65536
    const lo = secs % 65535
    cpSync(srcDir, outDir, { recursive: true }) // small dir; fresh copy so edits always propagate
    const manifestPath = join(outDir, "manifest.json")
    const manifest = JSON.parse(readFileSync(manifestPath, "utf8"))
    manifest.version = `0.1.${hi}.${lo}`
    writeFileSync(manifestPath, JSON.stringify(manifest, null, 2))
    return outDir
  } catch {
    return srcDir
  }
}

// First-run provisioning: if no extension-capable browser is present, download Chrome for Testing
// into the CyberStrike-owned cache (csBrowsersDir), so `/hackbrowser` works out of the box without
// the user running `npx @puppeteer/browsers install` by hand. No-op when a usable browser already
// exists (system install, puppeteer/playwright cache, or a prior ensureChrome). @puppeteer/browsers
// is ONLY a downloader here — CyberStrike still spawns the binary itself and injects the extension
// via --load-extension; nothing drives the browser through puppeteer. Mirrors the skill-corpus
// first-run fetch: branded progress on stderr, soft-fail (returns null) when offline.
// Bound the one-time CfT download so a blocked/slow network fails fast with an actionable message
// instead of hanging the first /hackbrowser launch. Metadata (resolveBuildId) is small; install is a
// ~150MB download, so its window is generous — the point is to cap an infinite stall, not slow links.
const RESOLVE_TIMEOUT = 30_000
const INSTALL_TIMEOUT = 300_000
function withTimeout<T>(p: Promise<T>, ms: number, what: string): Promise<T> {
  let timer: ReturnType<typeof setTimeout>
  return Promise.race([
    p.then((v) => {
      clearTimeout(timer)
      return v
    }),
    new Promise<never>((_, reject) => {
      timer = setTimeout(() => reject(new Error(`timed out after ${ms}ms: ${what}`)), ms)
    }),
  ])
}

export async function ensureChrome(): Promise<string | null> {
  const existing = findBrowser()
  if (existing) return existing
  const { install, resolveBuildId, detectBrowserPlatform, Browser } = await import("@puppeteer/browsers")
  const platform = detectBrowserPlatform()
  if (!platform) return null
  process.stderr.write("\n  \x1b[36m◆ CyberStrike\x1b[0m — first run: downloading Chrome for Testing…\n")
  try {
    const buildId = await withTimeout(resolveBuildId(Browser.CHROME, platform, "stable"), RESOLVE_TIMEOUT, "resolve Chrome build id")
    await withTimeout(install({ browser: Browser.CHROME, buildId, cacheDir: csBrowsersDir(), platform }), INSTALL_TIMEOUT, "download Chrome for Testing")
    process.stderr.write("  \x1b[32m✓\x1b[0m browser ready\n\n")
  } catch (e) {
    const timedOut = e instanceof Error && /timed out/i.test(e.message)
    process.stderr.write(
      `  \x1b[33m⚠\x1b[0m couldn't download Chrome for Testing (${timedOut ? "timed out — offline or blocked by a proxy" : "offline?"}) — ` +
        `/hackbrowser needs it. Install Chrome for Testing (or a Chromium / Brave build), then retry.\n\n`,
    )
    return null
  }
  return findBrowser()
}

export function spawnProfile(spec: ProfileSpec): { profileDir: string; pid: number; proc: ReturnType<typeof Bun.spawn> } {
  // Stage the extension (fresh SW version) unless the caller pinned an explicit extPath (tests).
  const extPath = spec.extPath ?? stageExtension(defaultExtensionPath())
  const built = buildProfileArgs({ ...spec, extPath })
  const proc = Bun.spawn([built.browser, ...built.args], { stdout: "ignore", stderr: "ignore" })
  // proc is returned so the caller (CyberStrike) can track and later close the browser.
  return { profileDir: built.profileDir, pid: proc.pid, proc }
}
