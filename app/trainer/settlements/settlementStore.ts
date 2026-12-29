/**
 * State of the settlement screen for one account and role. It lives outside React so that the rules that protect a result
 * which cannot be corrected (confirm first, one request at a time, replay instead of repeat, drop late answers) can be
 * tested directly. Memory only: nothing is written to browser storage or logged.
 */
import { newRequestId } from "@/app/coaching/coachingLogic"
import type { PtRole } from "@/app/pt-calendar/contract"
import { classifyPtError, isOutcomeUnknown, type PtErrorKind } from "@/app/pt-calendar/errors"
import settlementApi, { type OutcomeWrite } from "./settlementApi"
import type { Appointment, LessonOutcome, Page, Partner, PastLesson, Settlement } from "./settlementContract"
import {
    BUSY_RESULT,
    cannotComplete,
    CHANGED_WHILE_CONFIRMING,
    CLOSED_LINK,
    closedMessage,
    doneMessage,
    foundMessage,
    LIST_UNAVAILABLE,
    LOST_WITH_LINK,
    readErrorMessage,
    refusedMessage,
    unsettledMessage,
} from "./settlementText"

export interface Paged<T> {
    items: T[]
    /** 0 until the first page is there. */
    nextPage: number
    hasNext: boolean
    loading: boolean
    error: string | null
}

/** The link that is open. `settlement` is null while it loads, after a failure and once it can no longer be read. */
export interface Detail {
    linkId: string
    settlement: Settlement | null
    loading: boolean
    error: string | null
    closed: keyof typeof CLOSED_LINK | null
}

/** What the trainer is asked to confirm: the link and lesson exactly as they were on screen. */
export interface Confirmation {
    settlement: Settlement
    lesson: Appointment
    outcome: LessonOutcome
}

/** Sent, but not settled. Until it is, no other result may be sent. */
export interface Unresolved {
    write: OutcomeWrite
    /** The server said that it saved nothing. Only then may the trainer give it up. */
    unsaved: boolean
}

export interface SettlementNotice {
    tone: "info" | "danger"
    text: string
    /** The link it is about, which may not be the one that is open. */
    about: Pick<Settlement, "linkId" | "applicationId"> | null
}

export interface SettlementState {
    /** Access as a whole is gone and nothing of it is kept. */
    closed: { reason: "switched" | "denied" | "unavailable"; text: string } | null
    links: Paged<Settlement>
    /** Null until the names are known. The screen works without them. */
    partners: ReadonlyMap<string, Partner> | null
    namesFailed: boolean
    detail: Detail | null
    lessons: Paged<PastLesson>
    confirm: Confirmation | null
    busy: boolean
    unresolved: Unresolved | null
    notice: SettlementNotice | null
}

const NO_PAGES = { items: [], nextPage: 0, hasNext: true, loading: false, error: null }

const INITIAL: SettlementState = {
    closed: null,
    links: NO_PAGES,
    partners: null,
    namesFailed: false,
    detail: null,
    lessons: NO_PAGES,
    confirm: null,
    busy: false,
    unresolved: null,
    notice: null,
}

const opened = (linkId: string, settlement: Settlement | null): Detail => ({ linkId, settlement, loading: false, error: null, closed: null })

const isVisible = (): boolean => document.visibilityState === "visible"

const codeOf = (cause: unknown): unknown => (cause as { response?: { data?: { code?: unknown } | null } } | null)?.response?.data?.code

/** Pages move when a row is added or leaves, so the next one can repeat rows. */
function join<T>(before: readonly T[], next: readonly T[], idOf: (item: T) => string): T[] {
    const rows = new Map(before.map((item) => [idOf(item), item]))
    for (const item of next) if (!rows.has(idOf(item))) rows.set(idOf(item), item)
    return [...rows.values()]
}

/** Two reads can arrive in either order. A result raises the version, so the higher one is the later one. */
const isOlder = (one: Settlement, other: Settlement | null | undefined): boolean => !!other && one.version < other.version

/** These say nothing about the data, so there is nothing new to read. */
const isQuiet = (kind: PtErrorKind): boolean => kind === "unauthorized" || kind === "rateLimited"

export function createSettlementStore(accountId: string, role: PtRole) {
    let state = INITIAL
    /** Raised when the screen goes away. A write that is still running then has nothing left to report to. */
    let run = 0
    /** A read was cancelled by a write or asked for during one. It follows the write. */
    let readAfterWrite = false
    const reads: Partial<Record<"links" | "names" | "detail" | "lessons", AbortController>> = {}
    const listeners = new Set<() => void>()

    const set = (patch: Partial<SettlementState>) => {
        state = { ...state, ...patch }
        listeners.forEach((listener) => listener())
    }

    const begin = (name: keyof typeof reads): AbortSignal => {
        reads[name]?.abort()
        const controller = new AbortController()
        reads[name] = controller
        return controller.signal
    }

    const stopReads = () => Object.values(reads).forEach((controller) => controller.abort())

    const close = (reason: "switched" | "denied" | "unavailable", text: string) => {
        run += 1
        stopReads()
        set({ ...INITIAL, closed: { reason, text } })
    }

    /** True when the failure ended access as a whole, in which case everything on screen is already gone. */
    const closedBy = (kind: PtErrorKind, cause: unknown): boolean => {
        if (kind !== "session" && kind !== "forbidden") return false
        close(kind === "session" ? "switched" : "denied", closedMessage(kind, codeOf(cause)))
        return true
    }

    /** Shows figures of one link in the list and, if it is the open one, in the detail. */
    const put = (next: Settlement) => {
        const { links, detail, confirm } = state
        const items = links.items.map((item) => (item.linkId === next.linkId && !isOlder(next, item) ? next : item))
        const isOpen = detail?.linkId === next.linkId && !isOlder(next, detail.settlement)
        set({ links: { ...links, items }, detail: isOpen ? opened(next.linkId, next) : detail })
        if (confirm?.settlement.linkId === next.linkId && confirm.settlement.version !== next.version) {
            set({ confirm: null, notice: { tone: "danger", text: CHANGED_WHILE_CONFIRMING, about: next } })
        }
    }

    /** One link can no longer be read. The others can, and are read again because their pages have moved. */
    const drop = (linkId: string, closed: keyof typeof CLOSED_LINK) => {
        const { links, detail, confirm, unresolved } = state
        const isLost = unresolved?.write.linkId === linkId
        if (detail?.linkId === linkId) {
            reads.detail?.abort()
            reads.lessons?.abort()
            set({ detail: { ...opened(linkId, null), closed }, lessons: NO_PAGES })
        }
        set({
            links: { ...links, items: links.items.filter((item) => item.linkId !== linkId) },
            confirm: confirm?.settlement.linkId === linkId ? null : confirm,
            unresolved: isLost ? null : unresolved,
            notice: isLost && !unresolved.unsaved ? { tone: "danger", text: LOST_WITH_LINK, about: unresolved.write } : state.notice,
        })
        void loadLinks(0)
    }

    /** After a lost answer, a result in the list of past lessons settles the question: a lesson can have only one. */
    const settleFrom = (lessons: readonly PastLesson[]) => {
        if (!state.unresolved || state.busy) return
        const { write } = state.unresolved
        const found = lessons.find(({ lesson }) => lesson.id === write.lesson.id && lesson.linkId === write.linkId)?.outcome
        if (!found) return
        const isSame = found === write.body.outcome
        set({ unresolved: null, notice: { tone: isSame ? "info" : "danger", text: foundMessage(write.lesson, write.body.outcome, found), about: write } })
        // The figures were read beside the lessons and may be from just before the result.
        void loadDetail()
    }

    async function loadLinks(page: number): Promise<void> {
        const signal = begin("links")
        set({ links: { ...state.links, loading: true, error: null } })
        let next: Page<Settlement>
        try {
            next = await settlementApi.list(accountId, page, signal)
        } catch (cause) {
            if (signal.aborted) return
            const kind = classifyPtError(cause)
            if (closedBy(kind, cause)) return
            if (kind === "notFound") return close("unavailable", LIST_UNAVAILABLE)
            // Rows of an earlier answer are not shown as if they were current. A failed further page takes none away.
            set({ links: { ...(page === 0 ? NO_PAGES : state.links), loading: false, error: readErrorMessage(kind) } })
            return
        }
        if (signal.aborted) return
        const items = join(page === 0 ? [] : state.links.items, next.items, ({ linkId }) => linkId)
        set({ links: { items, nextPage: page + 1, hasNext: next.hasNext, loading: false, error: null } })
        if (state.detail?.settlement) put(state.detail.settlement)
    }

    async function loadNames(): Promise<void> {
        const signal = begin("names")
        try {
            const partners = await settlementApi.partners(accountId, role, signal)
            if (!signal.aborted) set({ partners, namesFailed: false })
        } catch (cause) {
            if (signal.aborted) return
            // Only a changed account matters here. Whether settlement itself may be read is not for this list to say.
            const kind = classifyPtError(cause)
            if (kind === "session") closedBy(kind, cause)
            else set({ partners: null, namesFailed: true })
        }
    }

    async function loadDetail(): Promise<void> {
        const { detail } = state
        if (!detail) return
        const { linkId } = detail
        const signal = begin("detail")
        set({ detail: { ...detail, loading: true, error: null, closed: null } })
        try {
            const next = await settlementApi.one(accountId, linkId, signal)
            if (signal.aborted) return
            put(next)
            // An answer that is older than what is on screen changes nothing, but the wait is over.
            if (state.detail?.loading) set({ detail: { ...state.detail, loading: false } })
        } catch (cause) {
            if (signal.aborted) return
            const kind = classifyPtError(cause)
            if (closedBy(kind, cause)) return
            if (kind === "notFound") return drop(linkId, "gone")
            if (kind === "conflict") return drop(linkId, "changed")
            const confirm = state.confirm?.settlement.linkId === linkId ? null : state.confirm
            set({ detail: { ...opened(linkId, null), error: readErrorMessage(kind) }, confirm })
        }
    }

    async function loadLessons(page: number): Promise<void> {
        const { detail } = state
        if (!detail) return
        const { linkId } = detail
        const signal = begin("lessons")
        set({ lessons: { ...state.lessons, loading: true, error: null } })
        try {
            const next = await settlementApi.lessons(accountId, linkId, page, signal)
            if (signal.aborted) return
            const items = join(page === 0 ? [] : state.lessons.items, next.items, ({ lesson }) => lesson.id)
            set({ lessons: { items, nextPage: page + 1, hasNext: next.hasNext, loading: false, error: null } })
            settleFrom(next.items)
        } catch (cause) {
            if (signal.aborted) return
            const kind = classifyPtError(cause)
            if (closedBy(kind, cause)) return
            if (kind === "notFound") return drop(linkId, "gone")
            if (kind === "conflict") return drop(linkId, "changed")
            set({ lessons: { ...(page === 0 ? NO_PAGES : state.lessons), loading: false, error: readErrorMessage(kind) } })
        }
    }

    const readDetail = () => {
        void loadDetail()
        void loadLessons(0)
    }

    const reload = () => {
        if (state.closed || !isVisible()) return
        if (state.busy) {
            readAfterWrite = true
            return
        }
        void loadLinks(0)
        void loadNames()
        readDetail()
    }

    /**
     * A hidden tab keeps no figures and no names. What is known about a write stays: if it were forgotten, the trainer
     * could send the same lesson again under a new request id.
     */
    const hide = () => {
        if (state.closed) return
        stopReads()
        const { busy, unresolved, notice, detail } = state
        set({ ...INITIAL, busy, unresolved, notice, detail: detail && { ...opened(detail.linkId, null), closed: detail.closed } })
    }

    const send = async (write: OutcomeWrite) => {
        if (role !== "TRAINER" || state.busy || state.closed) return
        const earlier = state.unresolved
        const started = run
        // Reads that started before this write would bring back the figures from before it.
        readAfterWrite = state.links.loading || state.detail?.loading === true || state.lessons.loading
        stopReads()
        if (!state.partners) void loadNames()
        set({
            busy: true,
            notice: null,
            links: { ...state.links, loading: false },
            detail: state.detail && { ...state.detail, loading: false },
            lessons: { ...state.lessons, loading: false },
        })
        const finish = (patch: Pick<SettlementState, "unresolved" | "notice">) => set({ busy: false, confirm: null, ...patch })
        try {
            const next = await settlementApi.record(accountId, write)
            if (run !== started) return
            finish({ unresolved: null, notice: { tone: "info", text: doneMessage(write.lesson, write.body.outcome, next), about: write } })
            if (!isVisible()) return
            put(next)
            const isOpen = state.detail?.linkId === write.linkId
            // The rows from before still say that there is no result.
            if (isOpen) set({ lessons: NO_PAGES })
            if (readAfterWrite) reload()
            else if (isOpen) void loadLessons(0)
        } catch (cause) {
            if (run !== started) return
            const kind = classifyPtError(cause)
            if (closedBy(kind, cause)) return
            if (kind === "notFound") {
                const isUnknown = earlier !== null && !earlier.unsaved
                finish({ unresolved: isUnknown ? earlier : null, notice: { tone: "danger", text: CLOSED_LINK.gone.title, about: write } })
                return drop(write.linkId, "gone")
            }
            // After a lost answer, "busy", 401 and 429 say nothing about the first attempt, which may be what the server is busy with.
            const isReplay = earlier !== null && !earlier.unsaved
            const keep = isOutcomeUnknown(kind) || kind === "busy" || (isReplay && isQuiet(kind))
            const text = !keep ? refusedMessage(kind, isReplay) : kind === "busy" && !isReplay ? BUSY_RESULT : unsettledMessage(kind)
            finish({ unresolved: keep ? { write, unsaved: kind === "busy" && !isReplay } : null, notice: { tone: "danger", text, about: write } })
            // Reads only, never the write.
            if (readAfterWrite || !isQuiet(kind)) reload()
        }
    }

    const start = () => {
        state = INITIAL
        const onVisibility = () => (isVisible() ? reload() : hide())
        document.addEventListener("visibilitychange", onVisibility)
        reload()
        return () => {
            run += 1
            stopReads()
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
        /** Shows one link, or none. The id comes from the address, so it may be anything; the server decides about it. */
        open: (linkId: string | null) => {
            if (state.closed || (state.detail?.linkId ?? null) === linkId) return
            reads.detail?.abort()
            reads.lessons?.abort()
            const known = state.links.items.find((item) => item.linkId === linkId) ?? null
            set({ detail: linkId === null ? null : opened(linkId, known), lessons: NO_PAGES, confirm: state.busy ? state.confirm : null })
            if (linkId === null || !isVisible()) return
            if (state.busy) readAfterWrite = true
            else readDetail()
        },
        moreLinks: () => {
            if (!state.busy && !state.links.loading && state.links.hasNext) void loadLinks(state.links.nextPage)
        },
        moreLessons: () => {
            if (!state.busy && !state.lessons.loading && state.lessons.hasNext) void loadLessons(state.lessons.nextPage)
        },
        /** Only a lesson that the server lists as waiting for a result can be asked about, and only by the trainer. */
        ask: (lessonId: string, outcome: LessonOutcome) => {
            const settlement = state.detail?.settlement
            const lesson = settlement?.unprocessed.find(({ id }) => id === lessonId)
            if (role !== "TRAINER" || !settlement || !lesson || state.busy || state.unresolved) return
            if (outcome === "COMPLETED" && cannotComplete(settlement)) return
            set({ notice: null, confirm: { settlement, lesson, outcome } })
        },
        cancel: () => {
            if (!state.busy) set({ confirm: null })
        },
        confirm: async () => {
            if (!state.confirm || state.busy || state.unresolved) return
            const { settlement, lesson, outcome } = state.confirm
            const { linkId, applicationId, version } = settlement
            await send({ linkId, applicationId, lesson, body: { version, requestId: newRequestId(), appointmentVersion: lesson.version, outcome } })
        },
        /** Sends the open request again, byte for byte, because the trainer asked to. */
        resolve: async () => {
            if (state.unresolved) await send(state.unresolved.write)
        },
        /** Possible only while the server has said that nothing was saved. */
        giveUp: () => {
            if (!state.busy && state.unresolved?.unsaved) set({ unresolved: null, notice: null })
        },
    }
}

export type SettlementStore = ReturnType<typeof createSettlementStore>
