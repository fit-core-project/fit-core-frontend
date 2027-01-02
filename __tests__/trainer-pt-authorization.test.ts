import { act, createElement, type ReactElement, type ReactNode } from "react"
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest"
import { createPtCalendarStore } from "@/app/pt-calendar/calendarStore"
import type { Appointment } from "@/app/pt-calendar/contract"
import { isPtCalendarEnabled } from "@/app/pt-calendar/flag"
import PtCalendarClient from "@/app/pt-calendar/PtCalendarClient"
import type { Summary } from "@/app/pt-sessions/ptSessionContract"
import { createPtSessionStore } from "@/app/pt-sessions/ptSessionStore"
import { isTrainerArea } from "@/app/trainer/flag"
import AuthProvider, { ProtectedContent } from "@/components/AuthProvider"
import AxiosController from "@/lib/axios/AxiosController"
import { isProtectedPath, isPublicPath, markManualLogout } from "@/lib/axios/authRedirect"

/*
 * Who may see the PT calendar, and for how long. The route guard, the login redirect and the screen are the real ones.
 * Stand-ins replace only modules this copy does not contain, and the small DOM at the bottom follows
 * trainer-coach-integration.test.ts, because the offline runner has none.
 */
const auth = vi.hoisted(() => ({ token: null as string | null, isLoading: false, clearToken: () => {} }))
const demo = vi.hoisted(() => ({ on: false }))
const nav = vi.hoisted(() => ({ path: "/pt-calendar", router: { replace: vi.fn(), push: vi.fn() } }))

vi.mock("@/lib/axios/AxiosController", () => ({ default: { get: vi.fn(), post: vi.fn(), put: vi.fn(), patch: vi.fn(), delete: vi.fn() } }))
vi.mock("@/store/authStore", () => ({
    useAuthStore: Object.assign((selector: (state: typeof auth) => unknown) => selector(auth), { getState: () => auth }),
}))
vi.mock("@/utils/demoMode", () => ({ isDemoMode: () => demo.on }))
vi.mock("@/utils/accountScopedStorage", () => ({
    normalizeAccountId: (value: unknown) => (typeof value === "string" && value.trim() ? value.trim().toLowerCase() : null),
    setAsideAccountDataForDemo: () => {},
}))
vi.mock("@/utils/activeWorkout", () => ({
    httpStatusOf: (error: { response?: { status?: number } } | null) => error?.response?.status ?? null,
}))
vi.mock("@/utils/routeLine", () => ({ lineForRoutine: () => "" }))
vi.mock("@/utils/displayLabels", () => ({ setTypeLabel: (value: string) => value }))
vi.mock("jwt-decode", () => ({ jwtDecode: (token: string) => JSON.parse(Buffer.from(token.split(".")[1], "base64url").toString()) }))
vi.mock("sonner", () => ({ toast: { error: () => {} } }))
vi.mock("next/navigation", () => ({ notFound: () => null, usePathname: () => nav.path, useRouter: () => nav.router }))
vi.mock("next/link", () => ({ default: "a" }))
vi.mock("lucide-react", () => ({ ArrowLeft: () => null, CalendarDays: () => null, ChevronDown: () => null, ChevronLeft: () => null, ChevronRight: () => null }))
vi.mock("@/app/admin/ai-budget/AiBudgetAdminEntry", () => ({ AiBudgetAdminEntry: () => null }))
vi.mock("@/app/trainer/api", () => ({ default: {} }))
vi.mock("@/app/trainer/MemberPanel", () => ({ MemberPanel: () => null }))
vi.mock("@/app/trainer/TrainerPanel", () => ({ TrainerPanel: () => null }))
vi.mock("@/components/ui", async () => {
    const react = await import("react")
    const h = react.createElement as unknown as (tag: string, props: object | null, ...children: unknown[]) => ReactElement
    type Props = { children?: ReactNode } & Record<string, unknown>
    const STYLE = ["variant", "size", "block", "icon", "loading", "tone", "prefetch"]
    const plain = (props: Props) => Object.fromEntries(Object.entries(props).filter(([key]) => !STYLE.includes(key)))
    const box = (tag: string) =>
        function Box(props: Props) {
            return h(tag, plain(props))
        }
    return {
        cx: (...parts: unknown[]) => parts.filter(Boolean).join(" "),
        Surface: box("div"),
        Skeleton: box("div"),
        Tag: box("span"),
        ButtonLink: box("a"),
        Button: (props: Props) => h("button", { type: "button", ...plain(props), disabled: Boolean(props.disabled || props.loading) }),
        ToggleChip: ({ pressed, ...props }: Props) => h("button", { type: "button", "aria-pressed": pressed as boolean, ...props }),
        Notice: ({ title, children }: Props) => h("div", null, title as string, children),
        EmptyState: ({ title, body, action }: Props) => h("div", null, h("p", null, title as string), h("p", null, body as string), action as ReactNode),
        Section: ({ title, action, children, ...rest }: Props) => h("section", rest, h("h2", null, title as string), action as ReactNode, children),
        TextField: ({ label, hint, error, ...input }: Props) =>
            h("label", null, label as string, h("input", { "aria-label": label as string, ...input }), hint as string, error as string),
        Sheet: ({ open, title, description, footer, children }: Props) =>
            open ? h("div", { role: "dialog" }, h("p", null, title as string), h("p", null, description as string), children, footer as ReactNode) : null,
    }
})

const h = createElement
const http = AxiosController as unknown as Record<"get" | "post" | "put" | "patch" | "delete", ReturnType<typeof vi.fn>>

const NOW = Date.UTC(2026, 11, 29, 1, 0) // Tuesday 2026-12-29, 10:00 in Korea
const ME = "me@example.invalid"
const OTHER = "other@example.invalid"
const LINK = "link-a"
const ROUTE = "/pt-calendar"
const LOGIN = "/login?next=%2Fpt-calendar"
const BASE = `/api/trainer/pt/links/${LINK}/appointments`
const DAY = "2027년 1월 5일 (화)"
/** Everything on the open day that is about the other person. */
const PRIVATE = /튼튼|1\d:00|(?:대기|확정) 1건|RAW-SERVER-TEXT/

const encode = (value: unknown) => Buffer.from(JSON.stringify(value)).toString("base64url")
const tokenFor = (sub: string, claims: object = {}) => `${encode({ alg: "none" })}.${encode({ sub, ...claims })}.sig`
const httpError = (status: number, code?: string) =>
    Object.assign(new Error("http"), { response: { status, data: { code, message: "RAW-SERVER-TEXT" } } })
const busy = () => httpError(409, "TRAINER_PT_BUSY")
const timeout = () => Object.assign(new Error("timeout of 30000ms exceeded"), { code: "ECONNABORTED" })
const link = (linkId: string, createdAt = "2026-12-01T03:00:00Z") => ({ linkId, partnerAlias: "튼튼", createdAt })
const row = (over: Partial<Appointment> = {}): Appointment => ({
    id: "apt-1",
    linkId: LINK,
    date: "2027-01-05",
    startTime: "10:00",
    endTime: "11:00",
    status: "PENDING",
    version: 3,
    ...over,
})
const summary = (over: Partial<Summary> = {}): Summary => ({
    version: 1,
    registered: 10,
    completed: 0,
    deducted: 0,
    remaining: 10,
    futureConfirmed: 0,
    weekConfirmed: 0,
    weekPending: 0,
    nextAppointment: null,
    unprocessed: [],
    unprocessedCount: 0,
    ...over,
})

function deferred<T = unknown>() {
    let resolve!: (value: T) => void
    let reject!: (cause: unknown) => void
    const promise = new Promise<T>((onResolve, onReject) => {
        resolve = onResolve
        reject = onReject
    })
    return { promise, resolve, reject }
}

let server: { role: string; links: unknown[]; rows: Appointment[] }
let storage: Map<string, string>
let session: Map<string, string>
let logs: { mock: { calls: unknown[][] } }[]

function login(token: string | null) {
    if (token === null) storage.delete("auth-storage")
    else storage.set("auth-storage", JSON.stringify({ state: { token } }))
}

function flags(trainer: string | undefined, pt: string | undefined) {
    vi.stubEnv("NEXT_PUBLIC_TRAINER_ENABLED", trainer as string)
    vi.stubEnv("NEXT_PUBLIC_TRAINER_PT_ENABLED", pt as string)
}

async function answer(url: string): Promise<unknown> {
    if (url === "/api/trainer/me") return { role: server.role, applicationStatus: "NONE" }
    if (url === "/api/trainer/links") return server.links
    if (url.endsWith("/sessions/summary")) return summary()
    const { searchParams } = new URL(url, "https://example.invalid")
    return server.rows.filter(({ date }) => date >= searchParams.get("from")! && date <= searchParams.get("to")!)
}

/** Answers one path differently from now on. */
const reply = (path: string, result: () => unknown) =>
    http.get.mockImplementation(async (url: string) => (url.startsWith(path) ? result() : answer(url)))
const refuse = (error: unknown) => () => {
    throw error
}
const lists = () => http.get.mock.calls.filter(([url]) => String(url).startsWith(BASE))

beforeEach(() => {
    vi.useFakeTimers({ toFake: ["Date", "setTimeout", "clearTimeout", "setInterval", "clearInterval"], now: NOW })
    flags("true", "true")
    vi.stubEnv("NEXT_PUBLIC_TRAINER_PT_SESSIONS_ENABLED", "")
    vi.resetAllMocks()
    storage = new Map()
    session = new Map()
    login(tokenFor(ME))
    auth.token = tokenFor(ME)
    auth.isLoading = false
    auth.clearToken = () => {
        auth.token = null
        login(null)
    }
    demo.on = false
    page.visibilityState = "visible"
    server = { role: "MEMBER", links: [link(LINK)], rows: [row()] }
    http.get.mockImplementation(answer)
    logs = (["log", "info", "warn", "error"] as const).map((method) => vi.spyOn(console, method).mockImplementation(() => {}))
})
afterEach(async () => {
    await unmount()
    for (const log of logs) expect(log.mock.calls).toEqual([])
    // Nothing about anyone's appointments is ever kept in the browser.
    expect([...storage.keys()].filter((key) => key !== "auth-storage")).toEqual([])
    vi.useRealTimers()
    vi.unstubAllEnvs()
})

describe("route guard", () => {
    const Probe = () => h("p", null, "PROBE")
    const guarded = (content: ReactElement) => h(AuthProvider, null, h(ProtectedContent, null, content))
    const open = async (content: ReactElement = h(Probe)) => {
        await mount(guarded(content))
        await wait(1)
    }
    /** The stand-in store does not notify, so a changed login shows with the next render. */
    const rerender = async (content: ReactElement = h(Probe)) => {
        await act(async () => root!.render(guarded(content)))
        await settle()
    }

    it.each([
        [undefined, undefined],
        [undefined, "true"],
        ["", "true"],
        ["true", undefined],
        ["true", ""],
        ["true", "TRUE"],
        ["true", "1"],
        ["true", " true"],
    ])("treats the route like any unknown address while it is off (trainer=%j pt=%j)", async (trainer, pt) => {
        flags(trainer, pt)
        expect(isPtCalendarEnabled()).toBe(false)
        for (const path of [ROUTE, `${ROUTE}/`, `${ROUTE}/any`]) {
            expect([isTrainerArea(path), isProtectedPath(path)]).toEqual([false, false])
        }
        auth.token = null
        login(null)
        await open()
        // Every address that is not public asks for a login, so this answer does not tell a visitor that the feature exists.
        expect(text()).toBe("")
        expect(nav.router.replace.mock.calls).toEqual([[LOGIN]])
        auth.token = tokenFor(ME)
        login(auth.token)
        await rerender()
        // The plain 404 of the page itself.
        expect(text()).toBe("PROBE")
    })

    it("covers the route and what is below it when both flags are on, and nothing that only starts alike", () => {
        expect(isPtCalendarEnabled()).toBe(true)
        for (const path of [ROUTE, `${ROUTE}/`, `${ROUTE}/any`]) {
            expect([isTrainerArea(path), isProtectedPath(path), isPublicPath(path)]).toEqual([true, true, false])
        }
        for (const path of ["/pt-calendars", "/pt", "/x/pt-calendar", "/pt-sessions"]) {
            expect([isTrainerArea(path), isProtectedPath(path)]).toEqual([false, false])
        }
    })

    it("does not make the other trainer areas depend on the PT flag", () => {
        const areas = ["/trainer", "/trainer/help", "/challenge", "/coaching", "/privacy/trainer", "/admin/accounts", "/ai-budget", "/admin/ai-budget"]
        for (const pt of ["true", undefined]) {
            flags("true", pt)
            expect(areas.filter((path) => !isTrainerArea(path))).toEqual([])
        }
    })

    it("shows a signed-out visitor nothing and asks for a login once the login state is known", async () => {
        auth.token = null
        auth.isLoading = true
        login(null)
        await open()
        expect(text()).toBe("")
        expect(nav.router.replace).not.toHaveBeenCalled()

        auth.isLoading = false
        await rerender()
        expect(text()).toBe("")
        expect(nav.router.replace.mock.calls).toEqual([[LOGIN]])
        expect(http.get).not.toHaveBeenCalled()
    })

    it("comes back to the calendar after an expired login, but not after a deliberate logout", async () => {
        auth.token = tokenFor(ME, { exp: NOW / 1000 - 60 })
        await open()
        expect(nav.router.replace.mock.calls[0]).toEqual([LOGIN])
        expect([...session.values()]).toEqual([ROUTE])
        await unmount()

        nav.router.replace.mockClear()
        auth.token = null
        markManualLogout()
        await open()
        expect(nav.router.replace.mock.calls).toEqual([["/login"]])
        expect([...session.values()]).toEqual([])
    })

    it.each<[string, () => void]>([
        ["demo mode", () => void (demo.on = true)],
        [
            "a demo login",
            () => {
                auth.token = tokenFor(ME, { demo: true })
                login(auth.token)
            },
        ],
    ])("does not even mount the page for %s", async (_name, start) => {
        start()
        await open()
        expect(text()).toContain("다시 로그인해 주세요")
        expect(text()).not.toContain("PROBE")
        await rerender(h(PtCalendarClient))
        expect(http.get).not.toHaveBeenCalled()
    })

    it("takes no name, link, day or time along to the login page", async () => {
        await open(h(PtCalendarClient))
        await press(`${DAY}, 수락 대기 1건`)
        await press("10:00~11:00 수락")
        expect(dialog()).toMatch(PRIVATE)
        auth.clearToken()
        await rerender(h(PtCalendarClient))
        expect(text()).toBe("")
        expect(nav.router.replace.mock.calls).toEqual([[LOGIN]])
        expect([...session.values()]).toEqual([ROUTE])
    })
})

describe("a calendar in a hidden tab", () => {
    const openDay = async () => {
        await mount(h(PtCalendarClient))
        await press(`${DAY}, 수락 대기 1건`)
        expect(text()).toMatch(PRIVATE)
    }

    it("shows nothing about the other person, asks nothing, and returns only after the link was confirmed", async () => {
        await openDay()
        const asked = http.get.mock.calls.length
        await tab("hidden")
        expect(text()).not.toMatch(PRIVATE)
        await wait(120_000)
        expect(http.get).toHaveBeenCalledTimes(asked)

        const links = deferred()
        reply("/api/trainer/links", () => links.promise)
        await tab("visible")
        expect(text()).not.toMatch(PRIVATE)
        expect(lists()).toHaveLength(1)
        links.resolve(server.links)
        await settle()
        expect(lists()).toHaveLength(2)
        expect(text()).toContain("튼튼 트레이너")
        expect(names()).toContain("10:00~11:00 수락")
    })

    it("closes without a request when a frozen tab missed that someone else signed in", async () => {
        await openDay()
        const asked = http.get.mock.calls.length
        await tab("hidden")
        expect(text()).not.toMatch(PRIVATE)
        // No storage event and no focus: the tab was frozen and only becomes visible again.
        login(tokenFor(OTHER))
        await tab("visible")
        expect(text()).toContain("다른 탭에서 계정이 바뀌어 이 화면을 닫았어요")
        expect(text()).not.toMatch(PRIVATE)
        expect(http.get).toHaveBeenCalledTimes(asked)
    })

    it("closes when demo mode began while it was hidden", async () => {
        await openDay()
        await tab("hidden")
        demo.on = true
        await tab("visible")
        expect(text()).toContain("다시 로그인해 주세요")
        expect(text()).not.toMatch(PRIVATE)
    })

    it.each<[string, unknown]>([
        ["401", httpError(401)],
        ["404", httpError(404)],
        ["429", httpError(429)],
        ["500", httpError(500)],
        ["a timeout", timeout()],
    ])("stays covered while the link cannot be confirmed (%s), and recovers when the user asks", async (_name, error) => {
        await openDay()
        await tab("hidden")
        reply("/api/trainer/links", refuse(error))
        await tab("visible")
        expect(text()).toContain("연결을 확인하지 못했어요")
        expect(text()).not.toMatch(PRIVATE)
        const asked = http.get.mock.calls.length
        await wait(120_000)
        expect(http.get).toHaveBeenCalledTimes(asked)

        http.get.mockImplementation(answer)
        await press("연결 다시 확인")
        expect(names()).toContain("10:00~11:00 수락")
    })

    it("covers the list of people before anyone was picked", async () => {
        server.role = "TRAINER"
        server.links = [link(LINK), link("link-b", "2026-12-20T03:00:00Z")]
        await mount(h(PtCalendarClient))
        const chips = () => walk(page.body).filter((el) => el.getAttribute("aria-label") === "회원 고르기").flatMap(walk).filter((el) => el.tagName === "BUTTON").map(nameOf)
        const people = chips()
        expect(people.filter((name) => name.includes("튼튼"))).toHaveLength(2)
        await tab("hidden")
        expect(text()).not.toMatch(PRIVATE)
        expect(chips()).toHaveLength(0)
        await tab("visible")
        expect(chips()).toEqual(people)
        expect(lists()).toHaveLength(0)
    })

    it("offers no lesson count without the member's name, and still knows an unanswered write afterwards", async () => {
        vi.stubEnv("NEXT_PUBLIC_TRAINER_PT_SESSIONS_ENABLED", "true")
        server.role = "TRAINER"
        await mount(h(PtCalendarClient))
        await type("연장할 횟수", "5")
        await press("횟수 연장")
        http.post.mockRejectedValueOnce(timeout())
        await press("5회 연장하기")
        expect(onScreen()).toContain("같은 요청으로 결과 확인")

        await tab("hidden")
        // The link cannot be confirmed, but the count itself is answered.
        reply("/api/trainer/links", refuse(httpError(500)))
        await tab("visible")
        expect(onScreen()).toContain("연결을 확인하지 못했어요")
        expect(onScreen()).not.toMatch(/튼튼|PT 수업 관리|잔여|같은 요청으로|PT 일정 새로고침/)

        http.get.mockImplementation(answer)
        await press("연결 다시 확인")
        expect(onScreen()).toContain("튼튼 회원")
        expect(onScreen()).toContain("같은 요청으로 결과 확인")
        expect(button("횟수 연장").disabled).toBe(true)
        expect(http.post).toHaveBeenCalledTimes(1)
    })

    it("never asks for the calendar of a link that was revoked meanwhile", async () => {
        await openDay()
        await tab("hidden")
        server.links = []
        await tab("visible")
        expect(text()).toContain("이 연결은 끝났어요")
        expect(text()).not.toMatch(PRIVATE)
        expect(lists()).toHaveLength(1)
    })

    it("drops answers that arrive while it is hidden", async () => {
        const first = deferred()
        reply("/api/trainer/links", () => first.promise)
        await mount(h(PtCalendarClient))
        await tab("hidden")
        first.resolve(server.links)
        await settle()
        expect(text()).not.toMatch(PRIVATE)
        expect(lists()).toHaveLength(0)

        http.get.mockImplementation(answer)
        await tab("visible")
        const second = deferred()
        reply(BASE, () => second.promise)
        await press("PT 일정 새로고침")
        await tab("hidden")
        expect((lists().at(-1)![1] as { signal: AbortSignal }).signal.aborted).toBe(true)
        second.resolve(server.rows)
        await settle()
        expect(text()).not.toMatch(PRIVATE)
    })

    it("lets a request that was already sent finish unseen, and reports it once on return", async () => {
        await openDay()
        await press("10:00~11:00 수락")
        const response = deferred()
        http.post.mockReturnValueOnce(response.promise)
        await press("일정 수락하기")
        await tab("hidden")
        expect(dialog()).toBeNull()
        const asked = http.get.mock.calls.length
        server.rows = [row({ status: "CONFIRMED", version: 4 })]
        response.resolve(server.rows[0])
        await settle()
        expect(text()).not.toMatch(PRIVATE)
        expect(http.get).toHaveBeenCalledTimes(asked)

        await tab("visible")
        expect(text()).toContain("일정을 확정했어요")
        expect(names()).toContain("10:00~11:00 일정 취소")
        expect(http.post).toHaveBeenCalledTimes(1)

        // It has been read now, so it does not take the focus again the next time.
        await tab("hidden")
        await tab("visible")
        expect(text()).not.toContain("일정을 확정했어요")
    })

    it("keeps a question open for the same appointment only", async () => {
        await openDay()
        await press("10:00~11:00 수락")
        await tab("hidden")
        expect(dialog()).toBeNull()
        const reread = deferred()
        reply(BASE, () => reread.promise)
        await tab("visible")
        // Not answerable before the appointment was read again.
        expect(button("일정 수락하기").disabled).toBe(true)
        reread.resolve(server.rows)
        await settle()
        expect(dialog()).toContain(`${DAY} 10:00~11:00`)
        expect(button("일정 수락하기").disabled).toBe(false)

        await tab("hidden")
        http.get.mockImplementation(answer)
        server.rows = [row({ startTime: "15:00", endTime: "16:00", version: 4 })]
        await tab("visible")
        expect(dialog()).toBeNull()
        expect(text()).toContain("그 사이 일정이 바뀌었어요")
        expect(http.post).not.toHaveBeenCalled()
    })

    it("gives a half-filled form back", async () => {
        server.role = "TRAINER"
        await openDay()
        await press("10:00~11:00 시간 변경")
        await type("시작", "12:00")
        await tab("hidden")
        expect(text()).not.toContain("지금 일정")
        await tab("visible")
        expect(text()).toContain(`지금 일정: ${DAY} 10:00~11:00`)
        expect(named("INPUT", "시작").value).toBe("12:00")
    })
})

describe("409 TRAINER_PT_BUSY from the calendar (V24)", () => {
    it("says what happened, waits for one new list, and sends nothing by itself", async () => {
        await mount(h(PtCalendarClient))
        await press(`${DAY}, 수락 대기 1건`)
        await press("10:00~11:00 수락")
        const reread = deferred()
        reply(BASE, () => reread.promise)
        http.post.mockRejectedValueOnce(busy())
        await press("일정 수락하기")
        expect(dialog()).toBeNull()
        expect(text()).toContain("다른 요청을 처리하고 있어")
        // Nobody changed the appointment, so it must not say so.
        expect(text()).not.toMatch(/바뀌었|RAW-SERVER-TEXT|TRAINER_PT_BUSY/)
        expect(button("10:00~11:00 수락").disabled).toBe(true)

        reread.resolve([row({ version: 7 })])
        await settle()
        await wait(120_000)
        expect(http.post).toHaveBeenCalledTimes(1)
        expect(lists()).toHaveLength(2)

        // The next attempt is the user's own, confirmed again and with the version that was just read.
        await press("10:00~11:00 수락")
        expect(http.post).toHaveBeenCalledTimes(1)
        http.post.mockResolvedValueOnce(row({ status: "CONFIRMED", version: 8 }))
        await press("일정 수락하기")
        expect(http.post.mock.calls[1]).toEqual([`${BASE}/apt-1/accept`, { version: 7 }])
    })

    it("keeps a proposal's form and does not blame the chosen time", async () => {
        server.role = "TRAINER"
        server.rows = []
        await mount(h(PtCalendarClient))
        await press(`${DAY}, 일정 없음`)
        await press("이 날짜에 제안하기")
        await type("시작", "12:00")
        await press("제안 내용 확인")
        http.post.mockRejectedValueOnce(busy())
        await press("제안 보내기")
        expect(text()).toContain("다른 요청을 처리하고 있어")
        expect(text()).not.toMatch(/예약할 수 없어요|다른 시간을 골라/)
        expect(named("INPUT", "시작").value).toBe("12:00")
        expect(http.post).toHaveBeenCalledTimes(1)
    })

    it("still explains any other 409 as a conflict", async () => {
        await mount(h(PtCalendarClient))
        await press(`${DAY}, 수락 대기 1건`)
        for (const error of [httpError(409), httpError(409, "SOMETHING_NEW")]) {
            await press("10:00~11:00 수락")
            http.post.mockRejectedValueOnce(error)
            await press("일정 수락하기")
            expect(text()).toContain("그 사이 일정이 바뀌었어요")
        }
    })

    it("shows no old appointment when the list itself is refused, and does not ask again by itself", async () => {
        await mount(h(PtCalendarClient))
        await press(`${DAY}, 수락 대기 1건`)
        reply(BASE, refuse(busy()))
        await press("PT 일정 새로고침")
        expect(text()).toContain("일정을 불러오지 못했어요")
        expect(text()).toContain("다른 요청을 처리하고 있어")
        expect(text()).not.toMatch(/10:00|대기 1건|RAW-SERVER-TEXT/)
        await wait(120_000)
        expect(lists()).toHaveLength(2)
    })

    it("keeps nothing when the read after it finds that the link was revoked", async () => {
        const onLost = vi.fn()
        const store = createPtCalendarStore({ accountId: ME, linkId: LINK, role: "MEMBER", onLost })
        store.start()
        await settle()
        store.ask({ kind: "accept", target: row() })
        reply(BASE, refuse(httpError(404)))
        http.post.mockRejectedValueOnce(busy())
        await store.confirm()
        await settle()
        expect(onLost).toHaveBeenCalledTimes(1)
        expect(store.getState()).toMatchObject({ appointments: [], command: null, draft: null, outcome: null })
        await wait(120_000)
        expect(lists()).toHaveLength(2)
        expect(http.post).toHaveBeenCalledTimes(1)
        store.stop()
    })
})

describe("409 TRAINER_PT_BUSY from the lesson count (V25)", () => {
    let stop: () => void
    const onLost = vi.fn()

    const open = async () => {
        const store = createPtSessionStore(LINK, "TRAINER")
        stop = store.start(onLost)
        await settle()
        expect(store.getState().summary?.remaining).toBe(10)
        return store
    }
    const reads = () => http.get.mock.calls.length

    beforeEach(() => vi.stubEnv("NEXT_PUBLIC_TRAINER_PT_SESSIONS_ENABLED", "true"))
    afterEach(() => stop())

    it("treats a first attempt as not done, reads once, and sends nothing by itself", async () => {
        const store = await open()
        store.ask({ kind: "GRANT", quantity: 5 })
        http.post.mockRejectedValueOnce(busy())
        await store.confirm()
        await settle()
        await wait(120_000)
        expect(http.post).toHaveBeenCalledTimes(1)
        expect(reads()).toBe(2)
        const { confirm, notice, unresolved } = store.getState()
        expect([confirm, unresolved]).toEqual([null, null])
        expect(notice?.text).toContain("다른 요청을 처리하고 있어")
        expect(notice?.text).not.toMatch(/부족|바뀌었|RAW-SERVER-TEXT/)
    })

    it("does not forget an unanswered request when the check finds the server busy", async () => {
        const store = await open()
        store.ask({ kind: "GRANT", quantity: 5 })
        http.post.mockRejectedValueOnce(timeout())
        await store.confirm()
        await settle()
        const sent = store.getState().unresolved
        expect(sent).not.toBeNull()

        // The first attempt may be the very request that keeps the server busy.
        http.post.mockRejectedValueOnce(busy())
        await store.resolve()
        await settle()
        await wait(120_000)
        expect(store.getState().unresolved).toEqual(sent)
        expect(store.getState().notice?.text).toContain("아직 확인하지 못했어요")
        expect(http.post).toHaveBeenCalledTimes(2)

        // A new request id would register the same lessons twice.
        store.ask({ kind: "GRANT", quantity: 5 })
        expect(store.getState().confirm).toBeNull()

        http.post.mockResolvedValueOnce(summary({ version: 2, registered: 15, remaining: 15 }))
        await store.resolve()
        expect(new Set(http.post.mock.calls.map((call) => JSON.stringify(call))).size).toBe(1)
        expect(store.getState()).toMatchObject({ unresolved: null, summary: { remaining: 15 } })
    })

    it("shows no old figures when the count itself is refused", async () => {
        const store = await open()
        reply("/api/trainer/pt/", refuse(busy()))
        store.reload()
        await settle()
        await wait(120_000)
        expect(store.getState()).toMatchObject({ status: "error", summary: null, history: null })
        expect(store.getState().loadError).toContain("다른 요청을 처리하고 있어")
        expect(reads()).toBe(2)
    })

    it.each([403, 404])("forgets figures, history and the unanswered request when access ended (%d)", async (status) => {
        const store = await open()
        store.ask({ kind: "GRANT", quantity: 5 })
        http.post.mockRejectedValueOnce(timeout())
        await store.confirm()
        await settle()
        http.post.mockRejectedValueOnce(httpError(status))
        await store.resolve()
        const asked = reads()
        await wait(120_000)
        expect(store.getState()).toMatchObject({ status: "lost", summary: null, history: null, unresolved: null, confirm: null, notice: null })
        expect(onLost).toHaveBeenCalledTimes(1)
        expect(reads()).toBe(asked)
        expect(http.post).toHaveBeenCalledTimes(2)
    })
})

/* ---------- a DOM just large enough for React, as in trainer-coach-integration.test.ts ---------- */

type FakeEvent = Record<string, unknown> & { type: string }
type Listener = { type: string; run: (event: FakeEvent) => void; capture: boolean }

class FakeTarget {
    listeners: Listener[] = []
    addEventListener(type: string, run: Listener["run"], options?: boolean | { capture?: boolean }) {
        this.listeners.push({ type, run, capture: typeof options === "object" ? options.capture === true : options === true })
    }
    removeEventListener(type: string, run: Listener["run"]) {
        this.listeners = this.listeners.filter((item) => item.type !== type || item.run !== run)
    }
    emit(type: string, init: Record<string, unknown> = {}) {
        for (const item of [...this.listeners]) if (item.type === type) item.run({ type, target: this, ...init })
    }
}

class FakeNode extends FakeTarget {
    childNodes: FakeNode[] = []
    parentNode: FakeNode | null = null
    nodeValue: string | null = null
    constructor(
        readonly nodeType: number,
        readonly nodeName: string,
        readonly ownerDocument: FakeDocument | null,
    ) {
        super()
    }
    get firstChild(): FakeNode | null {
        return this.childNodes[0] ?? null
    }
    get lastChild(): FakeNode | null {
        return this.childNodes[this.childNodes.length - 1] ?? null
    }
    get textContent(): string {
        return this.nodeValue ?? this.childNodes.map((child) => child.textContent).join("")
    }
    set textContent(value: string) {
        for (const child of [...this.childNodes]) this.removeChild(child)
        if (value !== "") this.appendChild(this.ownerDocument!.createTextNode(value))
    }
    appendChild(child: FakeNode) {
        return this.insertBefore(child, null)
    }
    insertBefore(child: FakeNode, before: FakeNode | null) {
        child.parentNode?.removeChild(child)
        this.childNodes.splice(before ? this.childNodes.indexOf(before) : this.childNodes.length, 0, child)
        child.parentNode = this
        return child
    }
    removeChild(child: FakeNode) {
        const index = this.childNodes.indexOf(child)
        if (index < 0) throw new Error("not a child")
        this.childNodes.splice(index, 1)
        child.parentNode = null
        return child
    }
    contains(node: FakeNode | null): boolean {
        for (let current = node; current; current = current.parentNode) if (current === this) return true
        return false
    }
}

class FakeElement extends FakeNode {
    namespaceURI = "http://www.w3.org/1999/xhtml"
    /** The default of an input without a type. React only listens to typing in types it knows. */
    type = "text"
    value = ""
    style: Record<string, string> = {}
    private attributes = new Map<string, string>()
    get tagName() {
        return this.nodeName
    }
    get disabled() {
        return this.attributes.has("disabled")
    }
    setAttribute(name: string, value: unknown) {
        this.attributes.set(name.toLowerCase(), String(value))
    }
    removeAttribute(name: string) {
        this.attributes.delete(name.toLowerCase())
    }
    getAttribute(name: string) {
        return this.attributes.get(name.toLowerCase()) ?? null
    }
    focus() {
        this.ownerDocument!.focused = this
    }
}

class FakeDocument extends FakeNode {
    oninput = null
    visibilityState = "visible"
    focused: FakeElement | null = null
    defaultView: unknown = null
    readonly documentElement: FakeElement
    readonly body: FakeElement
    constructor() {
        super(9, "#document", null)
        this.documentElement = this.createElement("html")
        this.body = this.createElement("body")
        this.appendChild(this.documentElement)
        this.documentElement.appendChild(this.body)
    }
    get activeElement(): FakeElement {
        return this.focused && this.contains(this.focused) ? this.focused : this.body
    }
    createElement(tag: string) {
        return new FakeElement(1, tag.toUpperCase(), this)
    }
    createTextNode(value: string) {
        const node = new FakeNode(3, "#text", this)
        node.nodeValue = value
        return node
    }
}

const storageOf = (read: () => Map<string, string>) => ({
    getItem: (key: string) => read().get(key) ?? null,
    setItem: (key: string, value: string) => void read().set(key, value),
    removeItem: (key: string) => void read().delete(key),
})
const page = new FakeDocument()
const fakeWindow = Object.assign(new FakeTarget(), {
    document: page,
    location: { protocol: "http:", pathname: ROUTE, search: "", hash: "", reload: () => {} },
    localStorage: storageOf(() => storage),
    sessionStorage: storageOf(() => session),
    HTMLIFrameElement: class {},
})
page.defaultView = fakeWindow

type Root = { render: (element: ReactElement) => void; unmount: () => void }
let createRoot: (container: Element) => Root
let root: Root | null = null

beforeAll(async () => {
    vi.stubGlobal("window", fakeWindow)
    vi.stubGlobal("document", page)
    vi.stubGlobal("localStorage", fakeWindow.localStorage)
    vi.stubGlobal("sessionStorage", fakeWindow.sessionStorage)
    vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true)
    // React DOM looks for a document while it loads, so it must come after the globals.
    const client = await import("react-dom/client")
    createRoot = client.createRoot as unknown as typeof createRoot
})
afterAll(() => vi.unstubAllGlobals())

const settle = () =>
    act(async () => {
        for (let i = 0; i < 6; i++) await new Promise((resolve) => setImmediate(resolve))
    })

/** Lets the clock and every timer of the screen run. */
async function wait(ms: number) {
    await act(async () => {
        await vi.advanceTimersByTimeAsync(ms)
    })
    await settle()
}

async function mount(element: ReactElement) {
    const container = page.createElement("div")
    page.body.appendChild(container)
    root = createRoot(container as unknown as Element)
    await act(async () => root!.render(element))
    await settle()
}

async function unmount() {
    if (!root) return
    await act(async () => root!.unmount())
    root = null
    page.body.textContent = ""
}

const walk = (node: FakeNode): FakeElement[] => node.childNodes.flatMap((child) => (child instanceof FakeElement ? [child, ...walk(child)] : []))
const nameOf = (el: FakeElement) => el.getAttribute("aria-label") ?? el.textContent
/** Everything in the document, together with the names a screen reader gets. */
const text = () => page.body.textContent + walk(page.body).map((el) => el.getAttribute("aria-label") ?? "").join("")
/** The same without what is mounted but `hidden`. */
const onScreen = (node: FakeNode = page.body): string => {
    if (!(node instanceof FakeElement)) return node.textContent
    if (node.getAttribute("hidden") !== null) return ""
    return (node.getAttribute("aria-label") ?? "") + node.childNodes.map(onScreen).join("")
}
const dialog = () => walk(page.body).find((el) => el.getAttribute("role") === "dialog")?.textContent ?? null
const names = () => walk(page.body).filter((el) => el.tagName === "BUTTON").map(nameOf)

function named(tag: string, name: string): FakeElement {
    const found = walk(page.body).filter((el) => el.tagName === tag && nameOf(el) === name)
    if (found.length !== 1) throw new Error(`${found.length} ${tag} named "${name}" among: ${names().join(" | ")}`)
    return found[0]
}
const button = (name: string) => named("BUTTON", name)

function dispatch(target: FakeNode, type: string) {
    const path: FakeNode[] = []
    for (let node: FakeNode | null = target; node; node = node.parentNode) path.push(node)
    let stopped = false
    const event: FakeEvent = {
        type,
        target,
        bubbles: true,
        button: 0,
        timeStamp: 0,
        defaultPrevented: false,
        preventDefault: () => void (event.defaultPrevented = true),
        stopPropagation: () => void (stopped = true),
    }
    const visit = (nodes: FakeNode[], capture: boolean) => {
        for (const node of nodes) for (const item of [...node.listeners]) if (!stopped && item.type === type && item.capture === capture) item.run(event)
    }
    visit([...path].reverse(), true)
    visit(path, false)
}

async function press(name: string) {
    const el = button(name)
    if (el.disabled) throw new Error(`"${name}" is disabled`)
    await act(async () => {
        dispatch(el, "click")
        if (el.getAttribute("type") !== "submit") return
        let form: FakeNode | null = el
        while (form && form.nodeName !== "FORM") form = form.parentNode
        if (form) dispatch(form, "submit")
    })
    await settle()
}

async function type(label: string, value: string) {
    const el = named("INPUT", label)
    await act(async () => {
        el.value = value
        dispatch(el, "input")
    })
}

async function tab(visibilityState: "visible" | "hidden") {
    page.visibilityState = visibilityState
    await act(async () => page.emit("visibilitychange"))
    await settle()
}
