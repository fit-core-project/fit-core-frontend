/**
 * Everything the help screen knows, for one account and in memory only. It is outside React so that the rules
 * for dropping data (revoked link, hidden tab, other account, late answer) can be tested without a browser.
 *
 * Member data lives here only while it is confirmed: leaving the tab, a failed check, a new name or an ended link
 * removes it together with the choice of the member. Only the trainer can choose again, also if the same link returns.
 */
import type { TrainerLink } from "../contract"
import { classifyTrainerError, type TrainerErrorKind } from "../errors"
import { readRequestAccountId, subscribeAccount } from "../session"
import helpApi from "./helpApi"
import { type Guide, type GuideList, type Insight, type InsightTopic, sameGuide } from "./helpContract"
import { type OfferReason, readQuestion } from "./helpQuestion"
import { availableTopics } from "./helpRoutes"

export const POLL_MS = 30_000
export const MAX_QUESTION_LENGTH = 200
const MAX_TURNS = 30

/** A link that ended and started again is another link, also if the server reused its id. */
type LinkKey = Pick<TrainerLink, "linkId" | "createdAt">

export type Reply =
    | { kind: "offer"; reason: OfferReason; topics: InsightTopic[]; guideIds: string[] }
    /** Ids only: the text is always taken from the current guide list, so a quote cannot differ from its source. */
    | { kind: "guide"; guideId: string; relatedIds: string[]; status: "loading" | "ready" | "missing"; error: TrainerErrorKind | null }
    /** About the selected member. Neither an insight nor an error: still asking. */
    | { kind: "insight"; topic: InsightTopic; insight: Insight | null; error: TrainerErrorKind | null }

export interface Turn {
    id: number
    /** What was typed, or null when a button was pressed. */
    question: string | null
    reply: Reply
}

export interface HelpState {
    /** "ready" only after the server confirmed an approved, active trainer. */
    access: "checking" | "ready" | "denied" | "failed"
    /** Why access failed, or while "ready" why the member list is missing. */
    accessError: TrainerErrorKind | null
    /** null: not confirmed right now. */
    links: TrainerLink[] | null
    guides: Guide[] | null
    withheld: number
    guidesError: TrainerErrorKind | null
    member: LinkKey | null
    turns: Turn[]
    /** The selected member's link ended while the screen was open. */
    ended: boolean
}

const EMPTY: HelpState = {
    access: "checking",
    accessError: null,
    links: null,
    guides: null,
    withheld: 0,
    guidesError: null,
    member: null,
    turns: [],
    ended: false,
}

export interface HelpSession {
    /** Whose session this is. Only compared on this device, never sent. */
    readonly accountId: string
    getState: () => HelpState
    subscribe: (listener: () => void) => () => void
    /** Starts checking and polling. The returned function stops both and forgets everything. */
    start: () => () => void
    recheck: () => void
    ask: (text: string) => void
    askGuide: (guideId: string) => void
    pickMember: (linkId: string) => void
    /** `offerId`: the turn this answers. It is replaced, together with the words typed in it. */
    askMember: (topic: InsightTopic, linkId: string, offerId?: number) => void
    clear: () => void
}

const isSameLink = (a: LinkKey, b: LinkKey | null): boolean => a.linkId === b?.linkId && a.createdAt === b.createdAt

/** Typed words can name any member, so they stay only as long as the names they were typed next to. */
const withoutWords = (turns: Turn[]): Turn[] => turns.map((turn) => ({ ...turn, question: null }))

/** What may stay when the selected member changes: guide answers. */
const withoutMember = (turns: Turn[]): Turn[] => withoutWords(turns.filter((turn) => turn.reply.kind === "guide"))

/** What may stay when nobody is selected any more: also open questions, which ask who is meant. */
const withoutAnswers = (turns: Turn[]): Turn[] => turns.filter((turn) => turn.reply.kind !== "insight")

const withoutInsights = (turns: Turn[]): Turn[] =>
    turns.map((turn) => (turn.reply.kind === "insight" && turn.reply.insight ? { ...turn, reply: { ...turn.reply, insight: null } } : turn))

export function createHelpSession(accountId: string): HelpSession {
    let state = EMPTY
    let lastTurn = 0
    let timer: ReturnType<typeof setTimeout> | undefined
    const listeners = new Set<() => void>()
    /** The newest request per subject: "access", "guides", "search:<guide>", "insight:<topic>". */
    const inFlight = new Map<string, AbortController>()

    const set = (patch: Partial<HelpState>) => {
        state = { ...state, ...patch }
        listeners.forEach((listener) => listener())
    }

    const cut = (prefix: string) => {
        for (const [key, request] of inFlight) {
            if (!key.startsWith(prefix)) continue
            request.abort()
            inFlight.delete(key)
        }
    }

    /** An aborted request changes nothing when it ends, whether or not the network honoured the abort. */
    const run = <T>(key: string, load: (signal: AbortSignal) => Promise<T>, done: (value: T) => void, failed: (error: TrainerErrorKind) => void) => {
        inFlight.get(key)?.abort()
        const request = new AbortController()
        inFlight.set(key, request)
        const settle = (apply: () => void) => {
            if (request.signal.aborted) return
            inFlight.delete(key)
            apply()
        }
        load(request.signal).then(
            (value) => settle(() => done(value)),
            (cause: unknown) => settle(() => failed(classifyTrainerError(cause))),
        )
    }

    const wipe = (access: HelpState["access"], accessError: TrainerErrorKind | null = null) => {
        clearTimeout(timer)
        cut("")
        set({ ...EMPTY, access, accessError })
    }

    /** True when the whole screen had to close: the login ended, or belongs to someone else. */
    const closedBy = (error: TrainerErrorKind): boolean => {
        if (error !== "session" && error !== "unauthorized") return false
        wipe("failed", error)
        return true
    }

    /** Takes the list off the screen until the next successful check, and the selected member for good. */
    const hideMembers = (accessError: TrainerErrorKind | null = null) => {
        clearTimeout(timer)
        cut("access")
        cut("insight:")
        // Before "ready" there is no member data, and the reason on screen has to stay.
        // An emptied answer says that the link has to be checked. It leaves with the next successful check.
        if (state.access === "ready") set({ links: null, accessError, member: null, turns: withoutWords(withoutInsights(state.turns)) })
    }

    /**
     * Something was refused, so the link, a consent or the feature may have ended. The other answers leave the screen
     * first and are asked for again once the link is confirmed. This cannot loop: refresh skips answers with an error.
     */
    const reconfirm = () => {
        cut("insight:")
        set({ turns: withoutInsights(state.turns) })
        refresh()
    }

    const setInsight = (topic: InsightTopic, result: { insight: Insight | null; error: TrainerErrorKind | null }) =>
        set({
            turns: state.turns.map((turn) =>
                turn.reply.kind === "insight" && turn.reply.topic === topic ? { ...turn, reply: { ...turn.reply, ...result } } : turn,
            ),
        })

    const loadInsight = (topic: InsightTopic, { linkId }: LinkKey) =>
        run(
            `insight:${topic}`,
            (signal) => helpApi.insight(accountId, linkId, topic, signal),
            (insight) => setInsight(topic, { insight, error: null }),
            (error) => {
                if (closedBy(error)) return
                setInsight(topic, { insight: null, error })
                if (error === "forbidden" || error === "notFound") reconfirm()
            },
        )

    const loadGuides = () =>
        run<GuideList>(
            "guides",
            (signal) => helpApi.guides(accountId, signal),
            ({ guides, withheld }) => set({ guides, withheld, guidesError: null }),
            (error) => {
                if (closedBy(error)) return
                if (error === "forbidden") wipe("denied")
                // Guides hold no member data, so a short connection drop may leave them on screen.
                else if (error === "unavailable" || error === "rateLimited") set({ guidesError: error })
                else set({ guides: null, withheld: 0, guidesError: error })
            },
        )

    /** Role, then links, then every answer on screen. The next round starts only after this one succeeded. */
    function refresh() {
        clearTimeout(timer)
        run(
            "access",
            async (signal) => {
                const me = await helpApi.me(accountId, signal)
                return me.role === "TRAINER" && me.applicationStatus === "APPROVED" ? helpApi.links(accountId, signal) : null
            },
            (links) => {
                if (links === null) return wipe("denied")
                const { member, turns, links: shown } = state
                const nameIn = (list: TrainerLink[] | null) => list?.find((link) => isSameLink(link, member))?.partnerAlias
                const ended = member !== null && nameIn(links) === undefined
                // The trainer picked a name. Under another one the same link has to be picked again.
                const kept = nameIn(links) === nameIn(shown) ? member : null
                if (!kept) cut("insight:")
                const left = ended ? withoutMember(turns) : kept ? turns : withoutAnswers(turns)
                // Someone left or was renamed, so a typed name can mean another member now. Without a list there is nothing to compare.
                const namesMoved = !shown?.every((link) => links.some((next) => isSameLink(next, link) && next.partnerAlias === link.partnerAlias))
                set({
                    access: "ready",
                    accessError: null,
                    links,
                    member: kept,
                    ended: ended || state.ended,
                    turns: namesMoved ? withoutWords(left) : left,
                })
                if (state.guides === null && state.guidesError === null && !inFlight.has("guides")) loadGuides()
                for (const { reply } of state.turns) {
                    if (reply.kind === "insight" && reply.error === null && state.member) loadInsight(reply.topic, state.member)
                }
                timer = setTimeout(refresh, POLL_MS)
            },
            (error) => {
                if (closedBy(error)) return
                if (error === "forbidden") wipe("denied")
                else if (state.access === "ready") hideMembers(error)
                else wipe("failed", error)
            },
        )
    }

    /** The tab came back, the window got focus, or the stored login changed. */
    const onReturn = () => {
        if (readRequestAccountId() !== accountId) return wipe("failed", "session")
        if (document.visibilityState !== "visible") return
        // One return fires several events. A check that started with nothing on screen is new enough for all of them.
        if (inFlight.has("access") && state.links === null) return
        refresh()
        if (state.access === "ready") loadGuides()
    }

    const start = () => {
        const onVisibility = () => (document.visibilityState === "visible" ? onReturn() : hideMembers())
        // The back/forward cache would bring the conversation back as it was.
        const onPageHide = () => wipe("checking")
        const unsubscribe = subscribeAccount(onReturn)
        document.addEventListener("visibilitychange", onVisibility)
        window.addEventListener("pagehide", onPageHide)
        onReturn()
        return () => {
            unsubscribe()
            document.removeEventListener("visibilitychange", onVisibility)
            window.removeEventListener("pagehide", onPageHide)
            wipe("checking")
        }
    }

    const addTurn = (turns: Turn[], question: string | null, reply: Reply): Turn[] =>
        [...turns, { id: ++lastTurn, question, reply }].slice(-MAX_TURNS)

    const showGuide = (guideId: string, question: string | null) => {
        const guide = state.guides?.find((item) => item.id === guideId)
        if (!guide) return
        const others = state.turns.filter((turn) => turn.reply.kind !== "guide" || turn.reply.guideId !== guideId)
        set({ turns: addTurn(others, question, { kind: "guide", guideId, relatedIds: [], status: "loading", error: null }) })
        const update = (result: Partial<Extract<Reply, { kind: "guide" }>>) =>
            set({
                turns: state.turns.map((turn) =>
                    turn.reply.kind === "guide" && turn.reply.guideId === guideId ? { ...turn, reply: { ...turn.reply, ...result } } : turn,
                ),
            })
        run(
            `search:${guideId}`,
            (signal) => helpApi.search(accountId, guide, signal),
            (results) => {
                const confirmed = results.some((item) => item.id === guideId)
                update({ status: confirmed ? "ready" : "missing", relatedIds: confirmed ? results.map((item) => item.id).filter((id) => id !== guideId) : [] })
                // The server cited something this page does not show word for word, so the list is out of date.
                if (!results.every((item) => state.guides?.some((known) => sameGuide(known, item)))) {
                    set({ guides: null })
                    loadGuides()
                }
            },
            (error) => {
                if (closedBy(error)) return
                if (error === "forbidden") wipe("denied")
                else update({ error })
            },
        )
    }

    /** Selects a member. Another member's answers and requests go first. */
    const select = (linkId: string): LinkKey | null => {
        const link = state.links?.find((item) => item.linkId === linkId)
        if (!link) return null
        if (isSameLink(link, state.member)) return state.member
        cut("insight:")
        const member = { linkId: link.linkId, createdAt: link.createdAt }
        set({ member, ended: false, turns: state.member ? withoutMember(state.turns) : state.turns })
        return member
    }

    return {
        accountId,
        getState: () => state,
        subscribe: (listener) => {
            listeners.add(listener)
            return () => listeners.delete(listener)
        },
        start,
        recheck: () => {
            if (state.access !== "ready") set({ access: "checking", accessError: null })
            // Also what the PT summary card calls when it was refused.
            reconfirm()
            if (state.access === "ready") loadGuides()
        },
        ask: (text) => {
            const question = text.trim().slice(0, MAX_QUESTION_LENGTH)
            if (!question || !state.guides) return
            const reading = readQuestion(question, state.guides, availableTopics())
            if (reading.type === "guide") showGuide(reading.guide.id, question)
            else {
                const { reason, topics, guides } = reading
                set({ turns: addTurn(state.turns, question, { kind: "offer", reason, topics, guideIds: guides.map((guide) => guide.id) }) })
            }
        },
        askGuide: (guideId) => showGuide(guideId, null),
        pickMember: (linkId) => void select(linkId),
        askMember: (topic, linkId, offerId) => {
            if (!availableTopics().includes(topic)) return
            const member = select(linkId)
            if (!member) return
            const others = state.turns.filter((turn) => turn.id !== offerId && !(turn.reply.kind === "insight" && turn.reply.topic === topic))
            set({ turns: addTurn(others, null, { kind: "insight", topic, insight: null, error: null }) })
            loadInsight(topic, member)
        },
        clear: () => {
            cut("search:")
            cut("insight:")
            set({ turns: [], member: null, ended: false })
        },
    }
}
