/**
 * State of one mounted PT session panel. It lives outside React so that the rules that protect the count
 * (confirm first, one request at a time, replay instead of repeat, drop late answers) can be tested directly.
 * Memory only: nothing is written to browser storage or logged.
 */
import { newRequestId } from "@/app/coaching/coachingLogic"
import { classifyTrainerError, trainerErrorMessage } from "@/app/trainer/errors"
import { classifyMembershipError, type MembershipErrorKind } from "@/app/trainer/members/membersModel"
import { readRequestAccountId, subscribeAccount } from "@/app/trainer/session"
import ptSessionApi from "./ptSessionApi"
import type { Appointment, LessonOutcome, ReversalReason, SessionEvent, SessionWrite, Summary } from "./ptSessionContract"
import { CHANGED_WHILE_CONFIRMING, doneMessage, isValidQuantity, refusedMessage, reversalBlock, unsettledMessage } from "./ptSessionText"

export type PtRole = "TRAINER" | "MEMBER"

export type Intent =
    | { kind: "GRANT"; quantity: number }
    | { kind: "OUTCOME"; appointment: Appointment; outcome: LessonOutcome }
    | { kind: "REVERSAL"; event: SessionEvent; reason: ReversalReason | null }

/** What the trainer is being asked to confirm, with the version and remainder it was based on. */
export interface Confirmation {
    intent: Intent
    version: number
    remaining: number | null
    error: string | null
}

export interface HistoryState {
    items: SessionEvent[]
    nextPage: number
    hasNext: boolean
    loading: boolean
    error: string | null
    /** Summary version these rows belong to. Every event raises it. */
    version: number
}

export interface PtSessionState {
    status: "loading" | "ready" | "error" | "lost" | "switched"
    summary: Summary | null
    loadError: string | null
    refreshing: boolean
    busy: boolean
    confirm: Confirmation | null
    /** Sent, but the outcome is unknown. Until it is settled, no other write may start. */
    unresolved: SessionWrite | null
    notice: { tone: "info" | "danger"; text: string } | null
    history: HistoryState | null
}

const INITIAL: PtSessionState = {
    status: "loading",
    summary: null,
    loadError: null,
    refreshing: false,
    busy: false,
    confirm: null,
    unresolved: null,
    notice: null,
    history: null,
}

const isVisible = (): boolean => document.visibilityState === "visible"

function toWrite({ intent, version }: Confirmation): SessionWrite | null {
    const common = { version, requestId: newRequestId() }
    if (intent.kind === "GRANT") return { kind: "GRANT", body: { ...common, quantity: intent.quantity } }
    if (intent.kind === "OUTCOME") {
        const { id, version: appointmentVersion } = intent.appointment
        return { kind: "OUTCOME", appointmentId: id, body: { ...common, appointmentVersion, outcome: intent.outcome } }
    }
    return intent.reason && { kind: "REVERSAL", body: { ...common, eventId: intent.event.id, reason: intent.reason } }
}

/** Only what the server's own data on screen allows. The server still decides. */
function isAllowed(intent: Intent, summary: Summary, events: readonly SessionEvent[]): boolean {
    if (intent.kind === "GRANT") return isValidQuantity(intent.quantity)
    if (intent.kind === "OUTCOME") {
        return summary.unprocessed.some(({ id, version }) => id === intent.appointment.id && version === intent.appointment.version)
    }
    return events.some(({ id }) => id === intent.event.id) && reversalBlock(intent.event, events, summary.remaining) === null
}

/** Refused before anything was stored. After a lost answer, 401 and 429 say nothing about the first attempt. */
function isRefused(kind: MembershipErrorKind, replay: boolean): boolean {
    return kind === "conflict" || kind === "badRequest" || (!replay && (kind === "unauthorized" || kind === "rateLimited"))
}

export function createPtSessionStore(linkId: string, role: PtRole) {
    let state = INITIAL
    let account: string | null = null
    /** Raised whenever answers still on their way must be ignored. */
    let run = 0
    /** A read was asked for while a write ran. It follows the write, whose own answer may be older than the question. */
    let readAfterWrite = false
    let summaryRead: AbortController | null = null
    let historyRead: AbortController | null = null
    let onAccessLost = () => {}
    const listeners = new Set<() => void>()

    const set = (patch: Partial<PtSessionState>) => {
        state = { ...state, ...patch }
        listeners.forEach((listener) => listener())
    }

    const dropAnswers = () => {
        run += 1
        summaryRead?.abort()
        historyRead?.abort()
    }

    const close = (status: "lost" | "switched") => {
        dropAnswers()
        set({ ...INITIAL, status })
        if (status === "lost") onAccessLost()
    }

    /** True when the failure ended access, in which case everything on screen is already gone. */
    const closedBy = (kind: MembershipErrorKind): boolean => {
        if (kind === "session") close("switched")
        else if (kind === "forbidden" || kind === "notFound") close("lost")
        else return false
        return true
    }

    const moreHistory = () => {
        const { history } = state
        if (!history || history.loading || !history.hasNext || state.busy || account === null) return
        const controller = new AbortController()
        historyRead = controller
        set({ history: { ...history, loading: true, error: null } })
        ptSessionApi.history(account, linkId, history.nextPage, controller.signal).then(
            (page) => {
                if (controller.signal.aborted) return
                // Pages move down when an event is added, so the next page can repeat rows.
                const known = new Set(history.items.map((item) => item.id))
                const items = [...history.items, ...page.items.filter((item) => !known.has(item.id))]
                set({ history: { ...history, items, nextPage: history.nextPage + 1, hasNext: page.hasNext, loading: false, error: null } })
            },
            (cause: unknown) => {
                if (controller.signal.aborted) return
                const kind = classifyTrainerError(cause)
                if (!closedBy(kind)) set({ history: { ...history, loading: false, error: trainerErrorMessage("load", kind) } })
            },
        )
    }

    const openHistory = () => {
        if (!state.summary || state.busy) return
        historyRead?.abort()
        set({ history: { items: [], nextPage: 0, hasNext: true, loading: false, error: null, version: state.summary.version } })
        moreHistory()
    }

    const show = (summary: Summary) => {
        set({ status: "ready", summary, loadError: null, refreshing: false })
        if (state.confirm && state.confirm.version !== summary.version) {
            set({ confirm: null, notice: { tone: "danger", text: CHANGED_WHILE_CONFIRMING } })
        }
        if (state.history && state.history.version !== summary.version) openHistory()
    }

    const reload = () => {
        if (account === null || state.status === "switched" || !isVisible()) return
        if (state.busy) {
            readAfterWrite = true
            return
        }
        summaryRead?.abort()
        const controller = new AbortController()
        summaryRead = controller
        set({ status: state.summary ? "ready" : "loading", loadError: null, refreshing: true })
        ptSessionApi.summary(account, linkId, controller.signal).then(
            (summary) => {
                if (!controller.signal.aborted) show(summary)
            },
            (cause: unknown) => {
                if (controller.signal.aborted) return
                const kind = classifyTrainerError(cause)
                if (closedBy(kind)) return
                historyRead?.abort()
                // `unresolved` stays: a lost connection usually fails the write and this reload alike.
                set({ status: "error", summary: null, history: null, confirm: null, refreshing: false, loadError: trainerErrorMessage("load", kind) })
            },
        )
    }

    /** Lost access is asked about again only when the user does so. */
    const revalidate = () => {
        if (state.status !== "lost") reload()
    }

    /**
     * A hidden tab keeps no figures. What is known about a write stays: if it were forgotten, the trainer could
     * send the same lessons a second time under a new request id.
     */
    const hide = () => {
        if (state.status === "lost" || state.status === "switched") return
        summaryRead?.abort()
        historyRead?.abort()
        set({ ...INITIAL, busy: state.busy, unresolved: state.unresolved, notice: state.notice })
    }

    const send = async (write: SessionWrite) => {
        if (role !== "TRAINER" || state.busy || account === null) return
        const replay = state.unresolved !== null
        const interrupted = state.refreshing
        // Reads that started before this write would bring back the numbers from before it.
        dropAnswers()
        const started = run
        readAfterWrite = false
        set({ busy: true, notice: null, refreshing: false, history: state.history && { ...state.history, loading: false } })
        try {
            const summary = await ptSessionApi.send(account, linkId, write)
            if (run !== started) return
            set({ busy: false, confirm: null, unresolved: null, notice: { tone: "info", text: doneMessage(write) } })
            if (isVisible()) show(summary)
            if (readAfterWrite) reload()
        } catch (cause) {
            if (run !== started) return
            const kind = classifyMembershipError(cause)
            if (closedBy(kind)) return
            const refused = isRefused(kind, replay)
            set({
                busy: false,
                confirm: null,
                unresolved: refused ? null : write,
                notice: { tone: "danger", text: refused ? refusedMessage(kind, replay) : unsettledMessage(kind) },
            })
            // Reads only, never the write. A read this write cancelled has to run again, or its place stays empty or old.
            if (interrupted || readAfterWrite || (kind !== "unauthorized" && kind !== "rateLimited")) reload()
        }
    }

    const start = (whenLost: () => void) => {
        onAccessLost = whenLost
        account = readRequestAccountId()
        set(INITIAL)
        const onAccount = () => {
            if (state.status !== "switched" && readRequestAccountId() !== account) close("switched")
        }
        const onVisibility = () => (isVisible() ? revalidate() : hide())
        const unsubscribe = subscribeAccount(onAccount)
        document.addEventListener("visibilitychange", onVisibility)
        if (account === null) close("switched")
        else reload()
        return () => {
            dropAnswers()
            unsubscribe()
            document.removeEventListener("visibilitychange", onVisibility)
        }
    }

    return {
        getState: () => state,
        subscribe: (listener: () => void) => {
            listeners.add(listener)
            return () => void listeners.delete(listener)
        },
        start,
        reload,
        revalidate,
        openHistory,
        moreHistory,
        ask: (intent: Intent) => {
            const { summary, history } = state
            if (role !== "TRAINER" || !summary || state.busy || state.unresolved) return
            if (!isAllowed(intent, summary, history?.items ?? [])) return
            set({ notice: null, confirm: { intent, version: summary.version, remaining: summary.remaining, error: null } })
        },
        chooseReason: (reason: ReversalReason) => {
            const { confirm } = state
            const intent = confirm?.intent
            if (state.busy || !confirm || intent?.kind !== "REVERSAL") return
            set({ confirm: { ...confirm, intent: { ...intent, reason }, error: null } })
        },
        cancel: () => {
            if (!state.busy) set({ confirm: null })
        },
        confirm: async () => {
            if (!state.confirm || state.busy || state.unresolved) return
            const write = toWrite(state.confirm)
            if (write) await send(write)
            else set({ confirm: { ...state.confirm, error: "정정 사유를 골라 주세요." } })
        },
        /** Sends the unanswered request again, byte for byte, because the trainer asked to. */
        resolve: async () => {
            if (state.unresolved) await send(state.unresolved)
        },
    }
}

export type PtSessionStore = ReturnType<typeof createPtSessionStore>
