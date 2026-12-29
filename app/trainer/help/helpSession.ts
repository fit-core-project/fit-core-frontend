/**
 * Everything the help screen knows, for one account and in memory only. It is outside React so that the rules
 * for dropping data (revoked link, hidden tab, other account, late answer) can be tested without a browser.
 *
 * Member data lives here only while it is confirmed: leaving the tab, a failed check, a new name or an ended link
 * removes it together with the choice of the member. Only the trainer can choose again, also if the same link returns.
 * The page may be opened for one member. That is a choice of the trainer too, and it counts once: for the first confirmed
 * list, and only if the link is in it.
 *
 * What the assistant answered is free text, which can repeat a name or a figure, so it goes in all of these cases. It is
 * never asked for again by itself: a question is sent once per press.
 */
import { hasPrivateIdentifier } from "./helpPrivacy"
import { isTimeoutError } from "@/lib/axios/requestPolicy"
import { kstClock } from "@/app/pt-calendar/calendar"
import type { TrainerLink } from "../contract"
import { classifyTrainerError, type TrainerErrorKind } from "../errors"
import { readRequestAccountId, subscribeAccount } from "../session"
import helpApi from "./helpApi"
import {
    type CoachAnswer,
    type CoachContext,
    contextOf,
    type Guide,
    type GuideList,
    type Insight,
    type InsightTopic,
    isCompound,
    MAX_HISTORY,
    MAX_QUESTION_LENGTH,
    sameGuide,
} from "./helpContract"
import { readNames } from "./helpNames"
import { isRewrite, type OfferReason, readQuestion } from "./helpQuestion"
import { availableTopics } from "./helpRoutes"

export const POLL_MS = 30_000
/** How long a check may take before what it confirmed last leaves the screen. A request alone may wait for 30 seconds. */
export const CHECK_MS = 10_000
const VALID_MS = POLL_MS + CHECK_MS
const MAX_TURNS = 30

/** A link that ended and started again is another link, also if the server reused its id. */
type LinkKey = Pick<TrainerLink, "linkId" | "createdAt">

/** An answer that the next question can go on with: only its topic and period, and only while it is on the screen. */
interface FollowUp {
    history?: CoachContext[]
    turnId: number
    context: CoachContext
}

export type Reply =
    /**
     * The typed question has a name in it that is not certainly the selected member's. It is not sent until the trainer
     * says who is meant. Who may be meant is read from the words and the current list each time it is shown.
     * `held`: what it would have followed up on. It counts again only once it is clear that the member is still the same.
     */
    | { kind: "who"; held?: FollowUp }
    | { kind: "private" }
    | { kind: "asking"; scoped: boolean }
    /** Given up while the link was being confirmed again, or by the trainer. */
    | { kind: "stopped"; byTrainer?: boolean }
    /** `scoped`: asked about the selected member. `at`: when it was answered, in Korea. */
    | { kind: "coach"; scoped: boolean; answer: CoachAnswer; at: string }
    /** No answer from the assistant. What this device can offer instead. "unsent": there was no confirmed list to check names against. */
    | { kind: "offer"; error: TrainerErrorKind | "unsent"; reason: OfferReason | "guide"; topics: InsightTopic[]; guideIds: string[] }
    /** Ids only: the text is always taken from the current guide list, so a quote cannot differ from its source. */
    | { kind: "guide"; guideId: string; relatedIds: string[]; status: "loading" | "ready" | "missing"; error: TrainerErrorKind | null }
    /** About the selected member. Neither an insight nor an error: still asking. */
    | { kind: "insight"; topic: InsightTopic; insight: Insight | null; error: TrainerErrorKind | null }

export interface Turn {
    id: number
    /** What was typed, or null when a button was pressed. */
    question: string | null
    /** What was sent for it, without names, and about whom. It leaves together with the question. */
    sent: { text: string; linkId: string | null } | null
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
    /** Assistant answers were removed for another reason, and nobody has asked since. */
    cleared: boolean
    /** The page was opened for a member who is not in the confirmed list, so nobody was selected. */
    unlisted: boolean
    /** What the next question follows up on. It leaves with its answer, and with the member it was about. */
    followUp: FollowUp | null
    /** Goes up whenever typed words had to go. The words in the input box have to go with them. */
    wordsEpoch: number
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
    cleared: false,
    unlisted: false,
    followUp: null,
    wordsEpoch: 0,
}

export interface HelpSession {
    /** Whose session this is. Only compared on this device, never sent. */
    readonly accountId: string
    getState: () => HelpState
    subscribe: (listener: () => void) => () => void
    /** Starts checking and polling. The returned function stops both and forgets everything. */
    start: () => () => void
    recheck: () => void
    /** Sends a question to the assistant, unless one is still open. */
    ask: (text: string) => void
    /** The same question once more, about whoever is selected now. */
    retry: (turnId: number) => void
    /** Selects a member and sends the question of that turn about them. */
    askAbout: (linkId: string, turnId: number) => void
    /** The trainer says that the question is not about one member: selects nobody and sends it, still without the names. */
    askAboutNobody: (turnId: number) => void
    /** The trainer says that what looked like a name is none: sends the question as it was typed, about whoever is selected. */
    askAsTyped: (turnId: number) => void
    /** Stops waiting for the open question. It can be asked again with one press. */
    stopAsking: () => void
    /** The next question starts over instead of following up on the last answer, which stays on the screen. */
    dropFollowUp: () => void
    askGuide: (guideId: string) => void
    /** Only the guides. Checking the links again would take the answers about members away. */
    reloadGuides: () => void
    pickMember: (linkId: string) => void
    /** Selects nobody, for questions about all members or the trainer's own day. */
    leaveMember: () => void
    /** `offerId`: the turn this answers. It is replaced, together with the words typed in it. */
    askMember: (topic: InsightTopic, linkId: string, offerId?: number) => void
    clear: () => void
}

const isSameLink = (a: LinkKey, b: LinkKey | null): boolean => a.linkId === b?.linkId && a.createdAt === b.createdAt

/** One question at a time: the next one may follow up on this answer. */
export const isAsking = ({ turns }: Pick<HelpState, "turns">): boolean => turns.some(({ reply }) => reply.kind === "asking")

/** From the guide documents only, so it holds nothing about a member. A compound answer may only end with a guide. */
const isGuideText = (answer: CoachAnswer): boolean =>
    [answer, ...(answer.parts ?? [])].every(({ topic, rows }) => topic === "GUIDE" && rows.length === 0) && !isCompound(answer)

/** From the guide documents only, so it holds nothing about a member. A compound answer may only end with a guide. */
const isGuideAnswer = ({ reply }: Turn): boolean => reply.kind === "guide" || (reply.kind === "coach" && isGuideText(reply.answer))
const isDataAnswer = (turn: Turn): boolean => turn.reply.kind === "coach" && !isGuideAnswer(turn)
/** Typed words, or an answer to them, that mean nothing or too much once the words are gone. */
const needsWords = (turn: Turn): boolean => ["who", "asking", "stopped"].includes(turn.reply.kind) || isDataAnswer(turn)

/** Typed words can name any member, so they stay only as long as the names they were typed next to. */
const withoutWords = (turns: Turn[]): Turn[] => turns.filter((turn) => !needsWords(turn)).map((turn) => ({ ...turn, question: null, sent: null }))

/** What may stay when nobody is selected any more: also open questions, which ask who is meant. */
const withoutAnswers = (turns: Turn[]): Turn[] => turns.filter((turn) => turn.reply.kind !== "insight")

const withoutInsights = (turns: Turn[]): Turn[] =>
    turns.map((turn) => (turn.reply.kind === "insight" && turn.reply.insight ? { ...turn, reply: { ...turn.reply, insight: null } } : turn))

const withoutHeld = (turns: Turn[]): Turn[] => turns.map((turn) => (turn.reply.kind === "who" && turn.reply.held ? { ...turn, reply: { kind: "who" } } : turn))

/** `opened`: the link the page was opened for. It comes from the address, so it is only ever compared with the confirmed list. */
export function createHelpSession(accountId: string, opened: string | null = null): HelpSession {
    let state = EMPTY
    let wanted = opened
    let lastTurn = 0
    /** The next check, or during one the end of the time it may take. */
    let timer: ReturnType<typeof setTimeout> | undefined
    /** Until when the last successful check counts. A device that slept may be late with every timer. */
    let validUntil = 0
    const listeners = new Set<() => void>()
    /** The newest request per subject: "access", "guides", "ask", "search:<guide>", "insight:<topic>". */
    const inFlight = new Map<string, AbortController>()

    const set = (patch: Partial<HelpState>) => {
        const next = { ...state, ...patch }
        const sameMember = next.member === state.member
        const follows = sameMember && next.turns.some(({ id }) => id === next.followUp?.turnId)
        state = { ...next, followUp: follows ? next.followUp : null, turns: sameMember ? next.turns : withoutHeld(next.turns) }
        // A question that left the screen is not waited for, so its answer cannot arrive either.
        if (!isAsking(state)) cut("ask")
        listeners.forEach((listener) => listener())
    }

    /** For names that moved or are not confirmed any more. */
    const forgetWords = (turns: Turn[]): Partial<HelpState> => ({
        turns: withoutWords(turns),
        cleared: state.cleared || state.turns.some(needsWords),
        followUp: null,
        wordsEpoch: state.wordsEpoch + 1,
    })

    const cut = (prefix: string) => {
        for (const [key, request] of inFlight) {
            if (!key.startsWith(prefix)) continue
            request.abort()
            inFlight.delete(key)
        }
    }

    /** An aborted request changes nothing when it ends, whether or not the network honoured the abort. */
    const run = <T>(
        key: string,
        load: (signal: AbortSignal) => Promise<T>,
        done: (value: T) => void,
        failed: (error: TrainerErrorKind, timedOut: boolean) => void,
    ) => {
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
            (cause: unknown) => settle(() => failed(classifyTrainerError(cause), isTimeoutError(cause))),
        )
    }

    const wipe = (access: HelpState["access"], accessError: TrainerErrorKind | null = null) => {
        clearTimeout(timer)
        cut("")
        set({ ...EMPTY, access, accessError, wordsEpoch: state.wordsEpoch + 1 })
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
        if (state.access === "ready") set({ links: null, accessError, member: null, ...forgetWords(withoutInsights(state.turns)) })
    }

    /**
     * Something was refused, so the link, a consent or the feature may have ended. The other answers leave the screen
     * first. Those behind a button are asked for again once the link is confirmed, and this cannot loop: refresh skips
     * answers with an error. What the assistant said does not come back, because only the trainer may ask it.
     */
    const reconfirm = () => {
        cut("insight:")
        set({
            turns: withoutInsights(state.turns)
                .filter((turn) => !isDataAnswer(turn))
                .map((turn) => (turn.reply.kind === "asking" ? { ...turn, reply: { kind: "stopped" } } : turn)),
            cleared: state.cleared || state.turns.some(isDataAnswer),
            followUp: null,
        })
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
        const validFor = validUntil - Date.now()
        if (state.links && validFor <= 0) hideMembers()
        // Starting over, as every focus does, cannot go past the end of what was confirmed.
        if (state.links) timer = setTimeout(() => hideMembers("unavailable"), Math.min(validFor, CHECK_MS))
        run(
            "access",
            async (signal) => {
                const me = await helpApi.me(accountId, signal)
                return me.role === "TRAINER" ? helpApi.links(accountId, signal) : null
            },
            (links) => {
                if (links === null) return wipe("denied")
                const { member, turns, links: shown } = state
                const nameIn = (list: TrainerLink[] | null) => list?.find((link) => isSameLink(link, member))?.partnerAlias
                const ended = member !== null && nameIn(links) === undefined
                // The trainer picked a name. Under another one the same link has to be picked again.
                const kept = nameIn(links) === nameIn(shown) ? member : null
                if (!kept) cut("insight:")
                const asked = links.find(({ linkId }) => linkId === wanted)
                const unlisted = wanted !== null && !asked
                wanted = null
                const left = ended ? [] : kept ? turns : withoutAnswers(turns)
                // Someone left or was renamed, so a typed name can mean another member now. Without a list there is nothing to compare.
                const namesMoved = !shown?.every((link) => links.some((next) => isSameLink(next, link) && next.partnerAlias === link.partnerAlias))
                set({
                    access: "ready",
                    accessError: null,
                    links,
                    member: asked ? { linkId: asked.linkId, createdAt: asked.createdAt } : kept,
                    ended: ended || state.ended,
                    unlisted: unlisted || state.unlisted,
                    ...(namesMoved ? forgetWords(left) : { turns: left }),
                })
                if (state.guides === null && state.guidesError === null && !inFlight.has("guides")) loadGuides()
                for (const { reply } of state.turns) {
                    if (reply.kind === "insight" && reply.error === null && state.member) loadInsight(reply.topic, state.member)
                }
                clearTimeout(timer)
                timer = setTimeout(refresh, POLL_MS)
                validUntil = Date.now() + VALID_MS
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

    const addTurn = (turns: Turn[], question: string | null, reply: Reply, sent: Turn["sent"] = null): Turn[] =>
        [...turns, { id: ++lastTurn, question, sent, reply }].slice(-MAX_TURNS)

    const showGuide = (guideId: string) => {
        const guide = state.guides?.find((item) => item.id === guideId)
        if (!guide) return
        const others = state.turns.filter((turn) => turn.reply.kind !== "guide" || turn.reply.guideId !== guideId)
        set({ turns: addTurn(others, null, { kind: "guide", guideId, relatedIds: [], status: "loading", error: null }) })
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

    /** Selects a member. The conversation about another one ends with that, and the new one starts empty. */
    const select = (linkId: string): LinkKey | null => {
        const link = state.links?.find((item) => item.linkId === linkId)
        if (!link) return null
        if (isSameLink(link, state.member)) return state.member
        cut("insight:")
        if (state.member) cut("search:")
        const member = { linkId: link.linkId, createdAt: link.createdAt }
        set({ member, ended: false, cleared: false, unlisted: false, turns: state.member ? [] : state.turns })
        return member
    }

    /** What this device can offer when the assistant did not answer: guides and records behind buttons. */
    const offer = (question: string, error: TrainerErrorKind | "unsent"): Reply => {
        const reading = readQuestion(question, state.guides ?? [], availableTopics())
        if (reading.type === "guide") return { kind: "offer", error, reason: "guide", topics: [], guideIds: [reading.guide.id] }
        return { kind: "offer", error, reason: reading.reason, topics: reading.topics, guideIds: reading.guides.map((guide) => guide.id) }
    }

    /**
     * What a question that waits for its member would have followed up on. Only right after it was asked, while the list is
     * confirmed, and while that answer is still there: a refusal takes the answer away but leaves the question.
     */
    const heldBy = (turn: Turn): FollowUp | null => {
        const held = turn.reply.kind === "who" && turn.id === state.turns.at(-1)?.id ? turn.reply.held : undefined
        return held && state.links && Date.now() < validUntil && state.turns.some(({ id }) => id === held.turnId) ? held : null
    }

    /**
     * The trainer typed the question before once more without what looked like a name, so it goes on where that one was
     * stopped. A linked member, a title or several names in it may have meant somebody else, and so may a new question.
     */
    const heldFor = (text: string, links: readonly TrainerLink[]): FollowUp | null => {
        const last = state.turns.at(-1)
        const held = last ? heldBy(last) : null
        if (!held || !last?.question) return null
        const before = readNames(last.question, links)
        return before.guesses.length > 0 && !before.several && isRewrite(before.text, text) ? held : null
    }

    /**
     * Sends `text`, the question without names, about whoever is selected. `replaces`: the turn it was asked in before.
     * `followUp`: must be about the selected member too.
     */
    const send = (question: string, text: string, replaces?: number, followUp = state.followUp) => {
        const { member } = state
        const scoped = member !== null
        const sent = { text, linkId: member?.linkId ?? null }
        const prior = followUp
        const context = prior?.context ?? null
        const history = member ? prior?.history : undefined
        const others = state.turns.filter((turn) => turn.id !== replaces)
        set({ turns: addTurn(others, question, { kind: "asking", scoped }, sent), followUp, cleared: false, unlisted: false })
        const id = lastTurn
        const settle = (reply: Reply, patch: Partial<HelpState> = {}) =>
            set({ turns: state.turns.map((turn) => (turn.id === id ? { ...turn, reply } : turn)), ...patch })
        run(
            "ask",
            (signal) => helpApi.ask(accountId, { question: sent.text, linkId: sent.linkId, context, history }, signal),
            (answer) => {
                const next = contextOf(answer)
                // Somebody was selected meanwhile: the next question is not a follow-up on this answer.
                const previous = member && state.followUp === prior && context ? history ?? [context] : []
                const trail = next && previous.length ? { history: [...previous.slice(1 - MAX_HISTORY), next] } : {}
                const followUp = next && state.member === member ? { turnId: id, context: next, ...trail } : null
                settle({ kind: "coach", scoped, answer, at: kstClock().time }, { followUp })
            },
            (error, timedOut) => {
                if (closedBy(error)) return
                settle(offer(question, error), timedOut ? { followUp: null } : {})
                if (error === "forbidden" || error === "notFound") reconfirm()
            },
        )
    }

    /** A name in the question never picks a member. Unless it can only be the selected one's, the trainer says who is meant. */
    const submit = (question: string, replaces?: number) => {
        const { links, member } = state
        const others = state.turns.filter((turn) => turn.id !== replaces)
        if (!links) return set({ turns: addTurn(others, question, offer(question, "unsent")) })
        const names = readNames(question, links)
        const followUp = state.followUp ?? heldFor(names.text, links)
        if (!names.named || names.isOnly(links.find((link) => isSameLink(link, member)))) return send(question, names.text, replaces, followUp)
        // This may be about somebody else, so what is asked next is no follow-up on the answer before it.
        set({ turns: addTurn(others, question, { kind: "who", ...(followUp && { held: followUp }) }), cleared: false, unlisted: false, followUp: null })
    }

    /** A question that can go out now: its words, and the names in them. */
    const askable = (turnId: number) => {
        const turn = state.turns.find((item) => item.id === turnId)
        if (!turn || turn.question === null || !state.links || isAsking(state)) return null
        return { question: turn.question, sent: turn.sent, names: readNames(turn.question, state.links), held: heldBy(turn) }
    }

    const leaveMember = () => {
        if (!state.member) return
        cut("insight:")
        cut("search:")
        set({ member: null, ended: false, cleared: false, turns: [] })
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
            if (!question || state.access !== "ready" || isAsking(state)) return
            if (hasPrivateIdentifier(text)) {
                set({ turns: addTurn(state.turns, null, { kind: "private" }), followUp: null })
                return
            }
            submit(question)
        },
        retry: (turnId) => {
            const turn = askable(turnId)
            if (!turn) return
            // Who is meant was settled when it was sent, but only for that member. Somebody may have been selected since.
            if (turn.sent && turn.sent.linkId === (state.member?.linkId ?? null)) send(turn.question, turn.sent.text, turnId)
            else submit(turn.question, turnId)
        },
        askAbout: (linkId, turnId) => {
            const turn = askable(turnId)
            const { member } = state
            if (!turn || !select(linkId)) return
            // Still the same member, and the name in it is not that of another one: the question goes on where it was stopped.
            const { same, similar, several } = turn.names
            const meant = [...same, ...similar]
            const goesOn = state.member === member && !several && (meant.length === 0 || meant.some((link) => link.linkId === linkId))
            send(turn.question, turn.names.text, turnId, (goesOn ? turn.held : null) ?? state.followUp)
        },
        askAboutNobody: (turnId) => {
            const turn = askable(turnId)
            if (!turn || turn.names.certain) return
            leaveMember()
            send(turn.question, turn.names.text, turnId)
        },
        askAsTyped: (turnId) => {
            const turn = askable(turnId)
            if (turn && turn.names.guesses.length > 0) send(turn.question, turn.question, turnId)
        },
        stopAsking: () => {
            if (!isAsking(state)) return
            set({ turns: state.turns.map((turn) => (turn.reply.kind === "asking" ? { ...turn, reply: { kind: "stopped", byTrainer: true } } : turn)) })
        },
        dropFollowUp: () => set({ followUp: null, turns: withoutHeld(state.turns) }),
        askGuide: (guideId) => showGuide(guideId),
        reloadGuides: () => {
            if (state.access === "ready") loadGuides()
        },
        pickMember: (linkId) => void select(linkId),
        leaveMember,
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
            set({ turns: [], member: null, ended: false, cleared: false, unlisted: false })
        },
    }
}
