import type {
  Message,
  Agent,
  Provider,
  Session,
  Part,
  Config,
  Todo,
  Command,
  PermissionRequest,
  QuestionRequest,
  LspStatus,
  McpStatus,
  McpResource,
  FormatterStatus,
  SessionStatus,
  ProviderListResponse,
  ProviderAuthMethod,
  VcsInfo,
} from "@cyberstrike-io/sdk/v2"
import { createStore, produce, reconcile } from "solid-js/store"
import { useSDK } from "@tui/context/sdk"
import { Binary } from "@cyberstrike-io/util/binary"
import { createSimpleContext } from "./helper"
import type { Snapshot } from "@/snapshot"
import { useExit } from "./exit"
import { useArgs } from "./args"
import { batch, onMount } from "solid-js"
import { Log } from "@/util/log"
import type { Path } from "@cyberstrike-io/sdk"

export const { use: useSync, provider: SyncProvider } = createSimpleContext({
  name: "Sync",
  init: () => {
    const [store, setStore] = createStore<{
      status: "loading" | "partial" | "complete"
      provider: Provider[]
      provider_default: Record<string, string>
      provider_next: ProviderListResponse
      provider_auth: Record<string, ProviderAuthMethod[]>
      agent: Agent[]
      command: Command[]
      permission: {
        [sessionID: string]: PermissionRequest[]
      }
      question: {
        [sessionID: string]: QuestionRequest[]
      }
      config: Config
      session: Session[]
      session_status: {
        [sessionID: string]: SessionStatus
      }
      session_queue_status: {
        [sessionID: string]: { paused: boolean; pending: number }
      }
      // Hackbrowser tool status — populated by SSE event "session.hackbrowser.status".
      // Inline type until SDK regenerator picks up the new BusEvent — keeping it
      // local lets B.3 ship without a build-step bump. Migrate to imported
      // HackbrowserStatus type once @cyberstrike-io/sdk regenerates.
      session_hackbrowser_status: {
        [sessionID: string]: {
          sessionID: string
          phase: "starting" | "crawling" | "completed" | "failed"
          targetUrl: string
          pagesExplored: number
          capturedEndpoints: number
          currentPage?: string
          errors: string[]
          startedAt: number
          finishedAt?: number
          cost?: number
        }
      }
      // Methodology engine digest — populated by SSE event "intel.updated"
      // (each add_intel publishes it) via a refetch of the /methodology routes.
      methodology: {
        [sessionID: string]: {
          currentPhase: string | null
          completedCount: number
          totalCount: number
          totalEntries: number
          coveragePercent: number
          completedChecks: number
          totalChecks: number
          chains: number
          violations: number
        }
      }
      // Cumulative usage across a session's whole tree (main + subagents),
      // keyed by the queried sessionID. Fetched from /session/:id/usage.
      session_usage: {
        [sessionID: string]: {
          totalCost: number
          totalTokens: number
        }
      }
      // Per-endpoint observed values, fetched on-demand when an endpoint is expanded
      // in the sidebar. Keyed by the endpoint's key_hash. Raw facts only.
      request_observation: {
        [keyHash: string]: {
          credentials: (string | null)[]
          params: {
            name: string
            loc: string
            byCredential: { credentialID: string | null; values: string[]; redacted: boolean }[]
          }[]
        }
      }
      session_diff: {
        [sessionID: string]: Snapshot.FileDiff[]
      }
      todo: {
        [sessionID: string]: Todo[]
      }
      vulnerability: {
        [sessionID: string]: Array<{
          id?: string
          severity: string
          title: string
          description: string
          file?: string
          line_start?: number
          line_end?: number
          status?: string
        }>
      }
      request: {
        [sessionID: string]: Array<{
          id: string
          method: string
          host?: string
          port?: number
          normalized_path: string
          status: string
          protocol?: string
          operation?: string
          key_hash?: string
          page_url?: string
        }>
      }
      web_credential: {
        [sessionID: string]: Array<{
          id: string
          label: string
          type: string
        }>
      }
      web_role: {
        [sessionID: string]: Array<{
          id: string
          name: string
          level?: number
        }>
      }
      web_js: {
        [sessionID: string]: Array<{
          id: string
          url: string
          origin?: string
          analyzed?: boolean
        }>
      }
      // The Captures view, sourced from the session's Vortex store (single source of truth) via
      // GET /vortex/captures — the sidebar reads THIS, not the session-web request/web_js copies.
      vortex_captures: {
        [sessionID: string]: {
          requests: Array<{ id: string; method: string; host: string; port?: number; normalized_path: string; page_url?: string; key_hash?: string; status?: number; identity?: string; operation?: string }>
          jsFiles: Array<{ url: string; hit: boolean }>
        }
      }
      // The Vortex Signals view (issue #14), from GET /vortex/signals — what Vortex found on its own,
      // which class owns each, whether it auto-routed, and its endpoint's retest-queue status.
      vortex_signals: {
        [sessionID: string]: {
          signals: Array<{ ruleId: string; category: string; severity: string; title: string; method?: string; endpoint?: string; keyHash?: string; owner?: string; routed: boolean; status?: "pending" | "examined"; triage?: "new" | "reviewed" | "confirmed" | "dismissed" | "escalated" }>
        }
      }
      web_object: {
        [sessionID: string]: Array<{
          id: string
          name: string
        }>
      }
      web_function: {
        [sessionID: string]: Array<{
          id: string
          name: string
          action_type: string
        }>
      }
      web_retest: {
        [sessionID: string]: Array<{
          id: string
          status: string
          priority: string
          key_hash: string
          method?: string
          endpoint?: string
          flags?: { object_value?: string[]; role?: string[]; signal?: string[]; credential?: string[] }
        }>
      }
      inspection_lifecycle: {
        [sessionID: string]: {
          phase: "idle" | "discovering" | "inspecting" | "draining" | "complete"
          sources: Array<{ name: string; active: boolean }>
          counts: { pending: number; examined: number; total: number }
        }
      }
      message: {
        [sessionID: string]: Message[]
      }
      part: {
        [messageID: string]: Part[]
      }
      lsp: LspStatus[]
      mcp: {
        [key: string]: McpStatus
      }
      bolt: {
        [key: string]: McpStatus
      }
      mcp_resource: {
        [key: string]: McpResource
      }
      formatter: FormatterStatus[]
      vcs: VcsInfo | undefined
      path: Path
    }>({
      provider_next: {
        all: [],
        default: {},
        connected: [],
      },
      provider_auth: {},
      config: {},
      status: "loading",
      agent: [],
      permission: {},
      question: {},
      command: [],
      provider: [],
      provider_default: {},
      session: [],
      session_status: {},
      session_queue_status: {},
      session_hackbrowser_status: {},
      methodology: {},
      session_usage: {},
      request_observation: {},
      session_diff: {},
      todo: {},
      vulnerability: {},
      request: {},
      web_credential: {},
      web_role: {},
      web_js: {},
      vortex_captures: {},
      vortex_signals: {},
      web_object: {},
      web_function: {},
      web_retest: {},
      inspection_lifecycle: {},
      message: {},
      part: {},
      lsp: [],
      mcp: {},
      bolt: {},
      mcp_resource: {},
      formatter: [],
      vcs: undefined,
      path: { state: "", config: "", worktree: "", directory: "" },
    })

    const sdk = useSDK()

    // Refetch the methodology digest for a session and merge into the store.
    // Driven by the "intel.updated" SSE event (published on every add_intel).
    async function refreshMethodology(sessionID: string) {
      const [state, coverage, chains] = await Promise.all([
        sdk.client.methodology
          .state({ sessionID })
          .then((r) => r.data)
          .catch(() => undefined),
        sdk.client.methodology
          .coverage({ sessionID })
          .then((r) => r.data)
          .catch(() => undefined),
        sdk.client.methodology
          .chains({ sessionID })
          .then((r) => r.data)
          .catch(() => undefined),
      ])
      if (!state && !coverage) return
      setStore("methodology", sessionID, {
        currentPhase: state?.currentPhase ?? null,
        completedCount: state?.completedCount ?? 0,
        totalCount: state?.totalCount ?? 0,
        violations: state?.violations?.length ?? 0,
        totalEntries: coverage?.totalEntries ?? 0,
        coveragePercent: coverage?.coveragePercent ?? 0,
        completedChecks: coverage?.completedChecks ?? 0,
        totalChecks: coverage?.totalChecks ?? 0,
        chains: Array.isArray(chains) ? chains.length : 0,
      })
    }

    // Fetch cumulative tree usage (main + all subagents) for a session and store
    // it under that sessionID. The server resolves the tree root and sums
    // per-message cost + processed tokens — see Session.usage.
    async function refreshUsage(sessionID: string) {
      try {
        const r = await sdk.fetch(`${sdk.url}/session/${sessionID}/usage`)
        const u = (await r.json()) as { totalCost?: unknown; totalTokens?: unknown }
        if (typeof u?.totalCost === "number" && typeof u?.totalTokens === "number")
          setStore("session_usage", sessionID, { totalCost: u.totalCost, totalTokens: u.totalTokens })
      } catch {
        /* ignore — header/sidebar fall back to per-session figures */
      }
    }

    // Fetch per-endpoint observed values on demand (when the user expands an
    // endpoint in the sidebar). Stored by key_hash. Raw facts; no interpretation.
    async function fetchObservations(sessionID: string, keyHash: string) {
      try {
        const r = await sdk.fetch(`${sdk.url}/session/${sessionID}/observations?keyHash=${encodeURIComponent(keyHash)}`)
        const tree = (await r.json()) as (typeof store)["request_observation"][string]
        if (tree && Array.isArray(tree.params)) setStore("request_observation", keyHash, tree)
      } catch {
        /* ignore — expanded row simply shows nothing */
      }
    }

    // Poll the Vortex-sourced captures for a session — the sidebar's single source of truth
    // (requests + JS files, from GET /vortex/captures). Best-effort: on failure keep the last
    // snapshot rather than blanking the sidebar.
    async function refreshCaptures(sessionID: string) {
      try {
        const r = await sdk.fetch(`${sdk.url}/session/${sessionID}/vortex/captures`)
        const c = (await r.json()) as (typeof store)["vortex_captures"][string]
        if (c && Array.isArray(c.requests) && Array.isArray(c.jsFiles)) setStore("vortex_captures", sessionID, c)
      } catch {
        /* ignore — sidebar keeps the last captures snapshot */
      }
    }

    // Poll the Vortex-sourced signals for a session (issue #14) — what Vortex found on its own +
    // each one's retest-pipeline status. Best-effort: keep the last snapshot on failure.
    async function refreshSignals(sessionID: string) {
      try {
        const r = await sdk.fetch(`${sdk.url}/session/${sessionID}/vortex/signals`)
        const s = (await r.json()) as (typeof store)["vortex_signals"][string]
        if (s && Array.isArray(s.signals)) setStore("vortex_signals", sessionID, s)
      } catch {
        /* ignore — sidebar keeps the last signals snapshot */
      }
    }

    // Refresh the inspection lifecycle snapshot (phase + activity sources + queue counts).
    // Event-driven updates are best-effort; polling this keeps the sidebar phase/counts accurate
    // even when a `session.phase` event is missed or a phase event's payload lacks counts.
    async function refreshLifecycle(sessionID: string) {
      try {
        const http = (sdk.client as any).client as { get: (opts: { url: string }) => Promise<{ data?: any }> }
        const r = await http.get({ url: `/session/${sessionID}/inspection/lifecycle` })
        const lifecycle = r?.data as (typeof store)["inspection_lifecycle"][string] | undefined
        if (lifecycle && typeof lifecycle.phase === "string") setStore("inspection_lifecycle", sessionID, lifecycle)
      } catch {
        /* ignore — sidebar keeps the last lifecycle snapshot */
      }
    }

    sdk.event.listen((e) => {
      const event = e.details
      switch (event.type) {
        case "server.instance.disposed":
          bootstrap()
          break
        case "permission.replied": {
          const requests = store.permission[event.properties.sessionID]
          if (!requests) break
          const match = Binary.search(requests, event.properties.requestID, (r) => r.id)
          if (!match.found) break
          setStore(
            "permission",
            event.properties.sessionID,
            produce((draft) => {
              draft.splice(match.index, 1)
            }),
          )
          break
        }

        case "permission.asked": {
          const request = event.properties
          const requests = store.permission[request.sessionID]
          if (!requests) {
            setStore("permission", request.sessionID, [request])
            break
          }
          const match = Binary.search(requests, request.id, (r) => r.id)
          if (match.found) {
            setStore("permission", request.sessionID, match.index, reconcile(request))
            break
          }
          setStore(
            "permission",
            request.sessionID,
            produce((draft) => {
              draft.splice(match.index, 0, request)
            }),
          )
          break
        }

        case "question.replied":
        case "question.rejected": {
          const requests = store.question[event.properties.sessionID]
          if (!requests) break
          const match = Binary.search(requests, event.properties.requestID, (r) => r.id)
          if (!match.found) break
          setStore(
            "question",
            event.properties.sessionID,
            produce((draft) => {
              draft.splice(match.index, 1)
            }),
          )
          break
        }

        case "question.asked": {
          const request = event.properties
          const requests = store.question[request.sessionID]
          if (!requests) {
            setStore("question", request.sessionID, [request])
            break
          }
          const match = Binary.search(requests, request.id, (r) => r.id)
          if (match.found) {
            setStore("question", request.sessionID, match.index, reconcile(request))
            break
          }
          setStore(
            "question",
            request.sessionID,
            produce((draft) => {
              draft.splice(match.index, 0, request)
            }),
          )
          break
        }

        case "todo.updated":
          setStore("todo", event.properties.sessionID, event.properties.todos)
          break

        case "session.diff":
          setStore("session_diff", event.properties.sessionID, event.properties.diff as any)
          break

        case "session.deleted": {
          const result = Binary.search(store.session, event.properties.info.id, (s) => s.id)
          if (result.found) {
            setStore(
              "session",
              produce((draft) => {
                draft.splice(result.index, 1)
              }),
            )
          }
          break
        }
        case "session.updated": {
          const result = Binary.search(store.session, event.properties.info.id, (s) => s.id)
          if (result.found) {
            setStore("session", result.index, reconcile(event.properties.info))
            break
          }
          setStore(
            "session",
            produce((draft) => {
              draft.splice(result.index, 0, event.properties.info)
            }),
          )
          break
        }

        case "session.status": {
          setStore("session_status", event.properties.sessionID, event.properties.status)
          break
        }


        case "message.updated": {
          const messages = store.message[event.properties.info.sessionID]
          if (!messages) {
            setStore("message", event.properties.info.sessionID, [event.properties.info])
            break
          }
          const result = Binary.search(messages, event.properties.info.id, (m) => m.id)
          if (result.found) {
            setStore("message", event.properties.info.sessionID, result.index, reconcile(event.properties.info))
            break
          }
          setStore(
            "message",
            event.properties.info.sessionID,
            produce((draft) => {
              draft.splice(result.index, 0, event.properties.info)
            }),
          )
          const updated = store.message[event.properties.info.sessionID]
          if (updated.length > 500) {
            const oldest = updated[0]
            batch(() => {
              setStore(
                "message",
                event.properties.info.sessionID,
                produce((draft) => {
                  draft.shift()
                }),
              )
              setStore(
                "part",
                produce((draft) => {
                  delete draft[oldest.id]
                }),
              )
            })
          }
          break
        }
        case "message.removed": {
          const messages = store.message[event.properties.sessionID]
          const result = Binary.search(messages, event.properties.messageID, (m) => m.id)
          if (result.found) {
            setStore(
              "message",
              event.properties.sessionID,
              produce((draft) => {
                draft.splice(result.index, 1)
              }),
            )
          }
          break
        }
        case "message.part.updated": {
          const parts = store.part[event.properties.part.messageID]
          if (!parts) {
            setStore("part", event.properties.part.messageID, [event.properties.part])
            break
          }
          const result = Binary.search(parts, event.properties.part.id, (p) => p.id)
          if (result.found) {
            setStore("part", event.properties.part.messageID, result.index, reconcile(event.properties.part))
            break
          }
          setStore(
            "part",
            event.properties.part.messageID,
            produce((draft) => {
              draft.splice(result.index, 0, event.properties.part)
            }),
          )
          break
        }

        case "message.part.delta": {
          const parts = store.part[event.properties.messageID]
          if (!parts) break
          const result = Binary.search(parts, event.properties.partID, (p) => p.id)
          if (!result.found) break
          setStore(
            "part",
            event.properties.messageID,
            produce((draft) => {
              const part = draft[result.index]
              const field = event.properties.field as keyof typeof part
              const existing = part[field] as string | undefined
              ;(part[field] as string) = (existing ?? "") + event.properties.delta
            }),
          )
          break
        }

        case "message.part.removed": {
          const parts = store.part[event.properties.messageID]
          const result = Binary.search(parts, event.properties.partID, (p) => p.id)
          if (result.found)
            setStore(
              "part",
              event.properties.messageID,
              produce((draft) => {
                draft.splice(result.index, 1)
              }),
            )
          break
        }

        case "lsp.updated": {
          sdk.client.lsp.status().then((x) => setStore("lsp", x.data!))
          break
        }

        case "vcs.branch.updated": {
          setStore("vcs", { branch: event.properties.branch })
          break
        }
      }

      const raw = event as { type: string; properties: Record<string, any> }
      switch (raw.type) {
        case "session.queue.status":
          setStore("session_queue_status", raw.properties.sessionID, raw.properties.status)
          break
        case "session.hackbrowser.status":
          setStore("session_hackbrowser_status", raw.properties.sessionID, raw.properties.status as never)
          break
        case "intel.updated":
          void refreshMethodology(raw.properties.sessionID)
          break
        case "vulnerability.updated":
          setStore("vulnerability", raw.properties.sessionID, raw.properties.vulnerabilities)
          break
        case "request.updated":
          setStore("request", raw.properties.sessionID, raw.properties.requests)
          break
        case "web_credential.updated":
          setStore("web_credential", raw.properties.sessionID, raw.properties.credentials)
          break
        case "web_role.updated":
          setStore("web_role", raw.properties.sessionID, raw.properties.roles)
          break
        case "web_js.updated":
          setStore("web_js", raw.properties.sessionID, raw.properties.js)
          break
        case "web_object.updated":
          setStore("web_object", raw.properties.sessionID, raw.properties.objects)
          break
        case "web_function.updated":
          setStore("web_function", raw.properties.sessionID, raw.properties.functions)
          break
        case "inspection.updated":
          // The inspection queue (#19) replaced the old WebRetest queue. Map its Target+Evidence items
          // to the sidebar's row shape (key_hash/method/endpoint/flags) so the queue updates live.
          setStore(
            "web_retest",
            raw.properties.sessionID,
            (raw.properties.queue as Array<Record<string, any>>).map((it) => ({
              id: it.id,
              status: it.status,
              priority: it.priority,
              key_hash: it.target_key,
              method: it.target_meta?.method,
              endpoint: it.target_label,
              flags: it.evidence,
            })),
          )
          void refreshLifecycle(raw.properties.sessionID)
          break
        case "session.phase": {
          const sessionID = raw.properties.sessionID as string
          if (store.inspection_lifecycle?.[sessionID]) {
            setStore("inspection_lifecycle", sessionID, "phase", raw.properties.phase)
          } else {
            setStore("inspection_lifecycle", sessionID, {
              phase: raw.properties.phase,
              sources: [],
              counts: { pending: 0, examined: 0, total: 0 },
            })
          }
          void refreshLifecycle(sessionID)
          break
        }
      }
    })

    const exit = useExit()
    const args = useArgs()

    async function bootstrap() {
      console.log("bootstrapping")
      const start = Date.now() - 30 * 24 * 60 * 60 * 1000
      const sessionListPromise = sdk.client.session
        .list({ start: start, roots: true })
        .then((x) => (x.data ?? []).toSorted((a, b) => a.id.localeCompare(b.id)))

      // blocking - include session.list when continuing a session
      const providersPromise = sdk.client.config.providers({}, { throwOnError: true })
      const providerListPromise = sdk.client.provider.list({}, { throwOnError: true })
      const agentsPromise = sdk.client.app.agents({}, { throwOnError: true })
      const configPromise = sdk.client.config.get({}, { throwOnError: true })
      const blockingRequests: Promise<unknown>[] = [
        providersPromise,
        providerListPromise,
        agentsPromise,
        configPromise,
        ...(args.continue ? [sessionListPromise] : []),
      ]

      await Promise.all(blockingRequests)
        .then(() => {
          const providersResponse = providersPromise.then((x) => x.data!)
          const providerListResponse = providerListPromise.then((x) => x.data!)
          const agentsResponse = agentsPromise.then((x) => x.data ?? [])
          const configResponse = configPromise.then((x) => x.data!)
          const sessionListResponse = args.continue ? sessionListPromise : undefined

          return Promise.all([
            providersResponse,
            providerListResponse,
            agentsResponse,
            configResponse,
            ...(sessionListResponse ? [sessionListResponse] : []),
          ]).then((responses) => {
            const providers = responses[0]
            const providerList = responses[1]
            const agents = responses[2]
            const config = responses[3]
            const sessions = responses[4]

            batch(() => {
              setStore("provider", reconcile(providers.providers))
              setStore("provider_default", reconcile(providers.default))
              setStore("provider_next", reconcile(providerList))
              setStore("agent", reconcile(agents))
              setStore("config", reconcile(config))
              if (sessions !== undefined) setStore("session", reconcile(sessions))
            })
          })
        })
        .then(() => {
          if (store.status !== "complete") setStore("status", "partial")
          // non-blocking
          Promise.all([
            ...(args.continue ? [] : [sessionListPromise.then((sessions) => setStore("session", reconcile(sessions)))]),
            sdk.client.command.list().then((x) => setStore("command", reconcile(x.data ?? []))),
            sdk.client.lsp.status().then((x) => setStore("lsp", reconcile(x.data!))),
            sdk.client.mcp.status().then((x) => setStore("mcp", reconcile(x.data!))),
            sdk
              .fetch(`${sdk.url}/bolt`)
              .then((r) => r.json())
              .then((x) => setStore("bolt", reconcile(x as any)))
              .catch(() => {}),
            sdk.client.experimental.resource.list().then((x) => setStore("mcp_resource", reconcile(x.data ?? {}))),
            sdk.client.formatter.status().then((x) => setStore("formatter", reconcile(x.data!))),
            sdk.client.session.status().then((x) => {
              setStore("session_status", reconcile(x.data!))
            }),
            sdk.client.session.queueStatus().then((x) => {
              setStore("session_queue_status", reconcile(x.data ?? {}))
            }),
            sdk.client.provider.auth().then((x) => setStore("provider_auth", reconcile(x.data ?? {}))),
            sdk.client.vcs.get().then((x) => setStore("vcs", reconcile(x.data))),
            sdk.client.path.get().then((x) => setStore("path", reconcile(x.data!))),
          ]).then(() => {
            setStore("status", "complete")
          })
        })
        .catch(async (e) => {
          Log.Default.error("tui bootstrap failed", {
            error: e instanceof Error ? e.message : String(e),
            name: e instanceof Error ? e.name : undefined,
            stack: e instanceof Error ? e.stack : undefined,
          })
          await exit(e)
        })
    }

    onMount(() => {
      bootstrap()
    })

    const fullSyncedSessions = new Set<string>()
    const result = {
      data: store,
      set: setStore,
      // Load the methodology digest for a session on demand (e.g. when a session
      // is opened) — the SSE "intel.updated" path only fires on new activity, so
      // re-entering a session with existing intel needs this to populate.
      refreshMethodology,
      // Refresh cumulative tree usage (main + subagents) for a session.
      refreshUsage,
      // Fetch per-endpoint observed values on demand (sidebar expand).
      fetchObservations,
      // Poll the Vortex-sourced captures for a session (sidebar Captures single source).
      refreshCaptures,
      // Poll the Vortex-sourced signals for a session (sidebar Vortex Signals view, issue #14).
      refreshSignals,
      // Refresh the inspection lifecycle snapshot (phase/sources/counts).
      refreshLifecycle,
      get status() {
        return store.status
      },
      get ready() {
        return store.status !== "loading"
      },
      session: {
        get(sessionID: string) {
          const match = Binary.search(store.session, sessionID, (s) => s.id)
          if (match.found) return store.session[match.index]
          return undefined
        },
        status(sessionID: string) {
          const session = result.session.get(sessionID)
          if (!session) return "idle"
          if (session.time.compacting) return "compacting"
          const messages = store.message[sessionID] ?? []
          const last = messages.at(-1)
          if (!last) return "idle"
          if (last.role === "user") return "working"
          return last.time.completed ? "idle" : "working"
        },
        async sync(sessionID: string) {
          if (fullSyncedSessions.has(sessionID)) return
          const http = (sdk.client as any).client as { get: (opts: { url: string }) => Promise<{ data?: any }> }
          const [session, messages, todo, diff, vuln, req, wCred, wRole, wObj, wFunc, wRetest, wJs, iLifecycle] = await Promise.all([
            sdk.client.session.get({ sessionID }, { throwOnError: true }),
            sdk.client.session.messages({ sessionID }),
            sdk.client.session.todo({ sessionID }),
            sdk.client.session.diff({ sessionID }),
            sdk.client.session.vulnerability({ sessionID }).catch(() => ({ data: [] })),
            sdk.client.session.request({ sessionID }).catch(() => ({ data: [] })),
            http.get({ url: `/session/${sessionID}/web/credentials` }).catch(() => ({ data: [] })),
            http.get({ url: `/session/${sessionID}/web/roles` }).catch(() => ({ data: [] })),
            http.get({ url: `/session/${sessionID}/web/objects` }).catch(() => ({ data: [] })),
            http.get({ url: `/session/${sessionID}/web/functions` }).catch(() => ({ data: [] })),
            http.get({ url: `/session/${sessionID}/inspection/queue` }).catch(() => ({ data: { pending: [] } })),
            http.get({ url: `/session/${sessionID}/web/js` }).catch(() => ({ data: [] })),
            http.get({ url: `/session/${sessionID}/inspection/lifecycle` }).catch(() => ({ data: { phase: "idle", sources: [], counts: { pending: 0, examined: 0, total: 0 } } })),
          ])
          setStore(
            produce((draft) => {
              const match = Binary.search(draft.session, sessionID, (s) => s.id)
              if (match.found) draft.session[match.index] = session.data!
              if (!match.found) draft.session.splice(match.index, 0, session.data!)
              draft.todo[sessionID] = todo.data ?? []
              draft.vulnerability[sessionID] = (vuln?.data ?? []) as any
              draft.request[sessionID] = (req?.data ?? []) as any
              draft.web_credential[sessionID] = wCred?.data ?? []
              draft.web_role[sessionID] = wRole?.data ?? []
              draft.web_object[sessionID] = wObj?.data ?? []
              draft.web_function[sessionID] = wFunc?.data ?? []
              draft.web_retest[sessionID] = wRetest?.data?.pending ?? []
              draft.web_js[sessionID] = wJs?.data ?? []
              draft.inspection_lifecycle[sessionID] = iLifecycle?.data ?? { phase: "idle", sources: [], counts: { pending: 0, examined: 0, total: 0 } }
              draft.message[sessionID] = messages.data!.map((x) => x.info)
              for (const message of messages.data!) {
                draft.part[message.info.id] = message.parts
              }
              draft.session_diff[sessionID] = (diff.data ?? []) as any
            }),
          )
          fullSyncedSessions.add(sessionID)
        },
      },
      bootstrap,
    }
    return result
  },
})
