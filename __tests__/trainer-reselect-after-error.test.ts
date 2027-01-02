import { createElement, type ReactElement, type ReactNode } from "react"
import { renderToStaticMarkup } from "react-dom/server"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import AxiosController from "@/lib/axios/AxiosController"
import type { TrainerLink } from "@/app/trainer/contract"
import { HelpChat } from "@/app/trainer/help/HelpChat"
import { createHelpSession, type HelpSession, type HelpState, POLL_MS } from "@/app/trainer/help/helpSession"

/*
 * The member list failed, and when it came back it no longer meant the same people. trainer-selection-reset.test.ts
 * covers the same list coming back. Here a name, an id or a member is stale. Session and screen are the real ones.
 * Only the HTTP client, icons, design parts and modules this copy does not contain are stand-ins. All data is synthetic.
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
const A: TrainerLink = { linkId: "link-a", partnerAlias: "하늘", createdAt: "2026-12-01T01:00:00.000Z" }
const B: TrainerLink = { linkId: "link-b", partnerAlias: "바다", createdAt: "2026-12-20T01:00:00.000Z" }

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
let server: { links: unknown; insights: Record<string, unknown> }
let page: EventTarget & { visibilityState: string }
let stop: (() => void) | undefined

async function reply(value: unknown): Promise<unknown> {
    const answer = await value
    if (typeof answer === "number") throw Object.assign(new Error("http"), { response: { status: answer } })
    return answer
}
const flush = () => vi.advanceTimersByTimeAsync(0)
const poll = () => vi.advanceTimersByTimeAsync(POLL_MS)
const turnTab = async (visibilityState: "visible" | "hidden") => {
    page.visibilityState = visibilityState
    page.dispatchEvent(new Event("visibilitychange"))
    await flush()
}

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
    server = { links: [A, B], insights: { "link-a": energy(111), "link-b": energy(222) } }
    http.get.mockImplementation((url: string) =>
        reply(url === "/api/trainer/me" ? { role: "TRAINER", applicationStatus: "APPROVED" } : url === "/api/trainer/links" ? server.links : []),
    )
    http.post.mockImplementation((url: string) => reply(server.insights[url.split("/")[5]]))
})
afterEach(() => {
    stop?.()
    stop = undefined
    vi.useRealTimers()
    vi.unstubAllEnvs()
    vi.unstubAllGlobals()
})

/** Whose records were asked for, in order. */
const asked = () => http.post.mock.calls.map(([url]) => String(url).split("/")[5])
const insights = ({ turns }: HelpState) => turns.flatMap(({ reply }) => (reply.kind === "insight" ? [reply.insight] : []))
const amounts = (session: HelpSession) => insights(session.getState()).map((insight) => (insight?.available && insight.topic === "ENERGY_DEFICIT" ? insight.deficitKcal : null))
const html = (session: HelpSession) => renderToStaticMarkup(createElement(HelpChat, { state: session.getState(), session }))
/** The trainer reads names, so a test that is about names looks the id up in the list on screen. */
const idOf = (session: HelpSession, name: string) => session.getState().links!.find(({ partnerAlias }) => partnerAlias === name)!.linkId

/** The trainer asked about "하늘", which is link-a. */
async function askedAboutA(): Promise<HelpSession> {
    const session = createHelpSession(ME)
    stop = session.start()
    await flush()
    session.askMember("ENERGY_DEFICIT", idOf(session, "하늘"))
    await flush()
    expect(session.getState().member).toEqual({ linkId: "link-a", createdAt: A.createdAt })
    expect(html(session)).toContain('aria-pressed="true"')
    return session
}

async function outage(session: HelpSession, links: TrainerLink[]) {
    server.links = 503
    await poll()
    expect(session.getState()).toMatchObject({ access: "ready", links: null, member: null })
    server.links = links
    session.recheck()
    await flush()
    expect(session.getState()).toMatchObject({ access: "ready", accessError: null, links })
}

function expectNobody(session: HelpSession) {
    expect(session.getState().member).toBeNull()
    expect(insights(session.getState())).toEqual([])
    expect(html(session)).not.toMatch(/aria-pressed="true"|\d+kcal/)
    expect(asked()).toEqual(["link-a"])
}

describe("after the member list failed, a stale identity picks nobody", () => {
    it("asks about whoever has the name now, when two members swapped names", async () => {
        const session = await askedAboutA()
        expect(html(session)).toContain("111kcal")
        await outage(session, [
            { ...A, partnerAlias: "바다" },
            { ...B, partnerAlias: "하늘" },
        ])
        expectNobody(session)
        await poll()
        expectNobody(session)

        session.askMember("ENERGY_DEFICIT", idOf(session, "하늘"))
        await flush()
        expect(session.getState().member).toEqual({ linkId: "link-b", createdAt: B.createdAt })
        expect(asked()).toEqual(["link-a", "link-b"])
        expect(amounts(session)).toEqual([222])
        expect(html(session)).not.toContain("111kcal")
    })

    it("treats a reused link id as a new link, also for an answer that was still on its way", async () => {
        const [old, current] = [deferred(), deferred()]
        server.insights["link-a"] = old.promise
        const session = await askedAboutA()
        const again = { ...A, createdAt: "2026-12-29T00:30:00.000Z" }
        await outage(session, [again, B])
        expectNobody(session)

        server.insights["link-a"] = current.promise
        session.askMember("ENERGY_DEFICIT", "link-a")
        old.resolve(energy(777))
        await flush()
        expect(session.getState().member).toEqual({ linkId: "link-a", createdAt: again.createdAt })
        expect(amounts(session)).toEqual([null])
        current.resolve(energy(333))
        await flush()
        expect(amounts(session)).toEqual([333])
        expect(asked()).toEqual(["link-a", "link-a"])
    })

    it("ignores a late click on a member who left meanwhile", async () => {
        const session = await askedAboutA()
        await outage(session, [B])
        session.pickMember("link-a")
        session.askMember("ENERGY_DEFICIT", "link-a")
        await flush()
        expectNobody(session)

        session.askMember("ENERGY_DEFICIT", "link-b")
        await flush()
        expect(amounts(session)).toEqual([222])
        expect(asked()).toEqual(["link-a", "link-b"])
    })

    it("publishes no member and no figure through repeated failures and a hidden tab, until the next click", async () => {
        const session = await askedAboutA()
        const states: HelpState[] = []
        session.subscribe(() => states.push(session.getState()))
        server.links = 503
        await poll()
        session.recheck()
        await flush()
        await turnTab("hidden")
        await turnTab("visible")
        expect(session.getState().links).toBeNull()
        server.links = [A, B]
        session.recheck()
        await flush()
        expect(session.getState().links).toEqual([A, B])
        await poll()
        await poll()
        expect(states.length).toBeGreaterThan(0)
        for (const state of states) expect([state.member, insights(state).filter(Boolean)]).toEqual([null, []])
        expectNobody(session)

        session.askMember("ENERGY_DEFICIT", "link-a")
        await flush()
        expect(amounts(session)).toEqual([111])
        expect(asked()).toEqual(["link-a", "link-a"])
    })
})
