import { createElement, type ReactElement, type ReactNode } from "react"
import { renderToStaticMarkup } from "react-dom/server"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import AxiosController from "@/lib/axios/AxiosController"
import type { TrainerLink } from "@/app/trainer/contract"
import { HelpChat } from "@/app/trainer/help/HelpChat"
import { availableTopics } from "@/app/trainer/help/helpRoutes"
import { createHelpSession, type HelpSession, type HelpState, POLL_MS } from "@/app/trainer/help/helpSession"
import { TOPIC_LABEL } from "@/app/trainer/help/helpText"

/*
 * How long a picked member stays picked. The pick was made on a name in a confirmed list, so it ends when that name
 * changes and when the list leaves the screen, also if the very same link comes back. Only a new click picks again.
 * Session and screen are the real ones. Only the HTTP client, icons, design parts and modules this copy does not
 * contain are stand-ins. All data is synthetic.
 */
vi.mock("@/lib/axios/AxiosController", () => ({ default: { get: vi.fn(), post: vi.fn(), put: vi.fn(), patch: vi.fn(), delete: vi.fn() } }))
vi.mock("@/lib/api/routine/routineApiClient", () => ({ default: {} }))
vi.mock("@/utils/demoMode", () => ({ isDemoMode: () => false }))
vi.mock("@/utils/date", () => ({ getKstToday: () => new Date(Date.now() + 9 * 3_600_000).toISOString().slice(0, 10) }))
vi.mock("@/utils/accountScopedStorage", () => ({
    normalizeAccountId: (value: unknown) => (typeof value === "string" && value.trim() ? value.trim().toLowerCase() : null),
}))
vi.mock("@/utils/activeWorkout", () => ({
    httpStatusOf: (error: { response?: { status?: number } } | null) => error?.response?.status ?? null,
}))
vi.mock("@/utils/routeLine", () => ({ lineForRoutine: () => "" }))
vi.mock("@/utils/displayLabels", () => ({ setTypeLabel: (value: string) => value }))
vi.mock("jwt-decode", () => ({ jwtDecode: (token: string) => JSON.parse(Buffer.from(token.split(".")[1], "base64url").toString()) }))
vi.mock("lucide-react", () => {
    const Icon = () => null
    return { ArrowLeft: Icon, BookOpen: Icon, CalendarDays: Icon, Check: Icon, ChevronDown: Icon, ChevronLeft: Icon, ChevronRight: Icon, Copy: Icon, Send: Icon, X: Icon }
})
vi.mock("@/components/ui", async () => {
    const react = await import("react")
    const h = react.createElement as unknown as (tag: string, props: object | null, ...children: unknown[]) => ReactElement
    type Props = { children?: ReactNode } & Record<string, unknown>
    const box = ({ title, action, children }: Props) => h("div", null, title as string, action as ReactNode, children)
    return {
        Section: box,
        Surface: box,
        Notice: box,
        EmptyState: box,
        Skeleton: box,
        Tag: box,
        ButtonLink: box,
        Button: ({ disabled, children }: Props) => h("button", { type: "button", disabled }, children),
        ToggleChip: ({ pressed, children }: Props) => h("button", { type: "button", "aria-pressed": pressed }, children),
        TextField: ({ label, value }: Props) => h("label", null, label as string, h("input", { value, readOnly: true })),
    }
})

const http = AxiosController as unknown as Record<"get" | "post", ReturnType<typeof vi.fn>>

const ME = "me@example.invalid"
const QUESTION = "하늘 이번 달 운동 며칠 했어?"
const link = (linkId: string, partnerAlias: string, createdAt = "2026-12-01T01:00:00.000Z"): TrainerLink => ({ linkId, partnerAlias, createdAt })
const A = link("link-a", "하늘")
/** Another person with the same name. */
const B = link("link-b", "하늘", "2026-12-20T01:00:00.000Z")
/** The same link as A, by id and by time. */
const RENAMED = { ...A, partnerAlias: "바다" }

const encode = (value: unknown) => Buffer.from(JSON.stringify(value)).toString("base64url")
const energy = (deficitKcal: number) => ({
    topic: "ENERGY_DEFICIT",
    from: "2026-12-28",
    to: "2026-12-29",
    source: "합성 근거",
    available: true,
    evidenceDays: 1,
    dates: ["2026-12-28"],
    confirmed: null,
    pending: null,
    deficitKcal,
    reason: null,
})

function deferred() {
    let resolve!: (value: unknown) => void
    const promise = new Promise<unknown>((onResolve) => {
        resolve = onResolve
    })
    return { promise, resolve }
}

/** A value, a promise of one, or an HTTP status to fail with. */
let server: { me: unknown; links: unknown; insights: Record<string, unknown> }
let page: EventTarget & { visibilityState: string }
let stop: (() => void) | undefined

async function reply(value: unknown): Promise<unknown> {
    const answer = await value
    if (typeof answer === "number") throw Object.assign(new Error("http"), { response: { status: answer } })
    return answer
}
const flush = () => vi.advanceTimersByTimeAsync(0)
const poll = () => vi.advanceTimersByTimeAsync(POLL_MS)
/** Without waiting for anything, so that a test can look at what is left in the same moment. */
const turnTab = (visibilityState: "visible" | "hidden") => {
    page.visibilityState = visibilityState
    page.dispatchEvent(new Event("visibilitychange"))
}
const focus = () => window.dispatchEvent(new Event("focus"))

beforeEach(() => {
    vi.useFakeTimers({ now: Date.UTC(2026, 11, 29, 1, 0) }) // Tuesday, 10:00 in Korea
    vi.resetAllMocks()
    for (const flag of ["TRAINER", "TRAINER_PT", "TRAINER_HELP"]) vi.stubEnv(`NEXT_PUBLIC_${flag}_ENABLED`, "true")
    vi.stubEnv("NEXT_PUBLIC_TRAINER_PT_SESSIONS_ENABLED", "")
    const login = JSON.stringify({ state: { token: `${encode({ alg: "none" })}.${encode({ sub: ME })}.sig` } })
    const localStorage = { getItem: (key: string) => (key === "auth-storage" ? login : null) }
    page = Object.assign(new EventTarget(), { visibilityState: "visible" })
    vi.stubGlobal("window", Object.assign(new EventTarget(), { localStorage }))
    vi.stubGlobal("document", page)
    server = { me: { role: "TRAINER", applicationStatus: "APPROVED" }, links: [A, B], insights: { "link-a": energy(111), "link-b": energy(222) } }
    http.get.mockImplementation((url: string) => reply(url === "/api/trainer/me" ? server.me : url === "/api/trainer/links" ? server.links : []))
    http.post.mockImplementation((url: string) => reply(server.insights[url.split("/")[5]]))
})
afterEach(() => {
    stop?.()
    stop = undefined
    vi.useRealTimers()
    vi.unstubAllEnvs()
    vi.unstubAllGlobals()
})

async function open(): Promise<HelpSession> {
    const session = createHelpSession(ME)
    stop = session.start()
    await flush()
    expect(session.getState()).toMatchObject({ access: "ready", links: [A, B], member: null })
    return session
}

/** Whose records were asked for, in order. */
const asked = () => http.post.mock.calls.map(([url]) => String(url)).filter((url) => url.endsWith("/insights")).map((url) => url.split("/")[5])
const insights = ({ turns }: HelpState) => turns.flatMap(({ reply }) => (reply.kind === "insight" ? [reply] : []))
const amounts = (session: HelpSession) => insights(session.getState()).map(({ insight }) => (insight?.available && insight.topic === "ENERGY_DEFICIT" ? insight.deficitKcal : null))
const typed = (session: HelpSession) => session.getState().turns.flatMap(({ question }) => question ?? [])

/** What the trainer can see and press. */
function screen(session: HelpSession) {
    const html = renderToStaticMarkup(createElement(HelpChat, { state: session.getState(), session }))
    const buttons = [...html.matchAll(/<button([^>]*)>([\s\S]*?)<\/button>/g)].map(([, attributes, inside]) => ({ attributes, text: inside.replace(/<[^>]*>/g, "") }))
    const topics = availableTopics().map((topic) => TOPIC_LABEL[topic])
    return {
        html,
        pressed: buttons.filter(({ attributes }) => attributes.includes('aria-pressed="true"')).length,
        /** Whether each "ask about the picked member" button works. */
        topics: buttons.filter(({ text }) => topics.includes(text)).map(({ attributes }) => !attributes.includes("disabled")),
    }
}
const ON = [true, true, true]
const OFF = [false, false, false]

type Interruption = (session: HelpSession) => Promise<unknown>
const failing = (part: "me" | "links", again: (session: HelpSession) => void): Interruption => async (session) => {
    const before = server[part]
    server[part] = 503
    await poll()
    expect(session.getState()).toMatchObject({ access: "ready", links: null })
    expect(session.getState().accessError).not.toBeNull()
    server[part] = before
    again(session)
    await flush()
}
const INTERRUPTIONS: [string, TrainerLink[], Interruption][] = [
    [
        "they were renamed and the list came in another order",
        [B, RENAMED],
        async () => {
            server.links = [B, RENAMED]
            await poll()
        },
    ],
    [
        "the tab was hidden and shown again",
        [A, B],
        async () => {
            turnTab("hidden")
            await flush()
            turnTab("visible")
            await flush()
        },
    ],
    ["the links failed with 503 and the trainer checked again", [A, B], failing("links", (session) => session.recheck())],
    ["the links failed with 503 and the window got the focus", [A, B], failing("links", focus)],
    ["the role failed with 503 and the trainer checked again", [A, B], failing("me", (session) => session.recheck())],
]

describe("a picked member has to be picked again", () => {
    it.each(INTERRUPTIONS)("after %s", async (_name, links, interrupt) => {
        const session = await open()
        session.ask(QUESTION)
        session.askMember("ENERGY_DEFICIT", "link-a")
        await flush()
        expect(amounts(session)).toEqual([111])
        expect(screen(session)).toMatchObject({ pressed: 1, topics: ON })

        await interrupt(session)
        // The list is back, and with the same link. Nobody is picked, and that is not the end of a link.
        expect(session.getState()).toMatchObject({ access: "ready", accessError: null, links, member: null, ended: false })
        expect([amounts(session), typed(session)]).toEqual([[], []])
        expect(screen(session)).toMatchObject({ pressed: 0, topics: OFF })
        expect(screen(session).html).not.toMatch(/111|며칠/)

        // Neither at once nor with later checks is anybody asked about.
        await poll()
        await poll()
        expect(asked()).toEqual(["link-a"])
        expect(session.getState().member).toBeNull()

        session.pickMember("link-a")
        expect(screen(session)).toMatchObject({ pressed: 1, topics: ON })
        expect(asked()).toEqual(["link-a"])
        session.askMember("ENERGY_DEFICIT", "link-a")
        await flush()
        expect(amounts(session)).toEqual([111])
        expect(asked()).toEqual(["link-a", "link-a"])
    })

    it.each(INTERRUPTIONS)("and gets no late answer of the first pick after %s", async (_name, _links, interrupt) => {
        const [first, second] = [deferred(), deferred()]
        server.insights["link-a"] = first.promise
        const session = await open()
        session.askMember("ENERGY_DEFICIT", "link-a")
        server.insights["link-a"] = second.promise
        await interrupt(session)
        expect([session.getState().member, asked()]).toEqual([null, ["link-a"]])

        // The same person and the same question again: only the answer to the new question counts.
        session.askMember("ENERGY_DEFICIT", "link-a")
        first.resolve(energy(777))
        await flush()
        expect(amounts(session)).toEqual([null])
        second.resolve(energy(333))
        await flush()
        expect(amounts(session)).toEqual([333])
        expect(asked()).toEqual(["link-a", "link-a"])
    })

    it("when the pick was made on the old name while the renamed list was on its way", async () => {
        const session = await open()
        const renamed = deferred()
        server.links = renamed.promise
        focus()
        await flush()
        session.askMember("ENERGY_DEFICIT", "link-a")
        await flush()
        expect(amounts(session)).toEqual([111])
        renamed.resolve([RENAMED, B])
        await flush()
        expect(session.getState()).toMatchObject({ links: [RENAMED, B], member: null, ended: false, turns: [] })
        expect(asked()).toEqual(["link-a"])
    })
})

describe("what a picked member leaves behind", () => {
    const withAnswer = async () => {
        const session = await open()
        session.ask(QUESTION)
        session.askMember("ENERGY_DEFICIT", "link-a")
        await flush()
        return session
    }
    const nothingPrivate = (state: HelpState) => {
        expect(state.member).toBeNull()
        expect(JSON.stringify(state)).not.toMatch(/link-|하늘|바다|며칠|111/)
    }

    it("is gone in the same moment in which the tab is hidden", async () => {
        const session = await withAnswer()
        turnTab("hidden")
        nothingPrivate(session.getState())
    })

    it("is never published next to a missing list or a new name", async () => {
        const session = await withAnswer()
        const states: HelpState[] = []
        session.subscribe(() => states.push(session.getState()))
        server.links = 503
        await poll()
        expect(states.length).toBeGreaterThan(0)
        states.forEach(nothingPrivate)

        server.links = [A, B]
        session.recheck()
        await flush()
        session.askMember("ENERGY_DEFICIT", "link-a")
        await flush()
        states.length = 0
        server.links = [B, RENAMED]
        await poll()
        expect(states.length).toBeGreaterThan(0)
        for (const state of states) expect([state.member, insights(state)]).toEqual([null, []])
    })

    it("cannot be asked about while there is no list", async () => {
        const session = await withAnswer()
        server.links = 503
        await poll()
        session.pickMember("link-a")
        session.askMember("ENERGY_DEFICIT", "link-a")
        await flush()
        expect(session.getState().member).toBeNull()
        expect(asked()).toEqual(["link-a"])
    })

    it("is not an answer to the question that stays open: the next click alone decides who is meant", async () => {
        const session = await open()
        // Without a name it is sent. This server does not answer, so what stays is the offer of this device.
        session.ask("이번 주 에너지 적자는 얼마야?")
        await flush()
        session.askMember("ENERGY_DEFICIT", "link-a")
        await flush()
        turnTab("hidden")
        turnTab("visible")
        await flush()
        const { turns } = session.getState()
        expect(turns).toMatchObject([{ question: null, reply: { kind: "offer", reason: "member" } }])
        session.askMember("ENERGY_DEFICIT", "link-b", turns[0].id)
        await flush()
        expect(session.getState()).toMatchObject({ member: { linkId: "link-b" }, turns: [{ reply: { kind: "insight" } }] })
        expect(amounts(session)).toEqual([222])
        expect(asked()).toEqual(["link-a", "link-b"])
    })
})

describe("a picked member stays picked", () => {
    it.each<[string, TrainerLink[], () => Promise<unknown>]>([
        ["a check that changed nothing", [{ ...A }, { ...B }], poll],
        ["a check that found another order", [B, A], poll],
        ["a check that found somebody new", [link("link-c", "새벽", "2026-12-29T00:30:00.000Z"), A, B], poll],
        [
            "a check because the window got the focus",
            [A, B],
            async () => {
                focus()
                await flush()
            },
        ],
    ])("through %s", async (_name, links, check) => {
        const session = await open()
        session.ask(QUESTION)
        session.askMember("ENERGY_DEFICIT", "link-a")
        await flush()
        const states: HelpState[] = []
        session.subscribe(() => states.push(session.getState()))
        server.links = links
        server.insights["link-a"] = energy(112)
        await check()
        // Not even for a moment without the member, and the answer is as recent as the check.
        expect(states.length).toBeGreaterThan(0)
        for (const { member } of states) expect(member).toEqual({ linkId: "link-a", createdAt: A.createdAt })
        expect([amounts(session), typed(session)]).toEqual([[112], [QUESTION]])
        expect(screen(session)).toMatchObject({ pressed: 1, topics: ON })
        expect(asked()).toEqual(["link-a", "link-a"])
    })
})
