import { act, createElement, StrictMode, type ReactElement, type ReactNode } from "react"
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest"
import AxiosController from "@/lib/axios/AxiosController"
import PtCalendarPage from "@/app/pt-calendar/page"
import PtCalendarClient, { linkLabels } from "@/app/pt-calendar/PtCalendarClient"
import {
    actionsFor,
    dateLabel,
    kstClock,
    mondayOf,
    moveByKey,
    slotProblem,
    windowContaining,
    windowDates,
} from "@/app/pt-calendar/calendar"
import { createPtCalendarStore } from "@/app/pt-calendar/calendarStore"
import { type Appointment, parseAppointment, parseAppointments } from "@/app/pt-calendar/contract"
import { isPtCalendarEnabled } from "@/app/pt-calendar/flag"
import ptApi from "@/app/pt-calendar/ptApi"

/*
 * The real screen runs here on the real React DOM. Only modules that are outside this scope (UI kit, auth store,
 * axios, sibling panels) are stand-ins, and the DOM is the small one at the bottom of this file.
 */
const auth = vi.hoisted(() => ({ token: null as string | null, isLoading: false }))
const demo = vi.hoisted(() => ({ on: false }))

vi.mock("@/lib/axios/AxiosController", () => ({ default: { get: vi.fn(), post: vi.fn(), put: vi.fn(), patch: vi.fn(), delete: vi.fn() } }))
vi.mock("@/store/authStore", () => ({ useAuthStore: (selector: (state: typeof auth) => unknown) => selector(auth) }))
vi.mock("@/utils/demoMode", () => ({ isDemoMode: () => demo.on }))
vi.mock("@/lib/axios/authRedirect", () => ({ buildLoginUrl: (path: string) => `/login?next=${encodeURIComponent(path)}` }))
vi.mock("@/utils/accountScopedStorage", () => ({
    normalizeAccountId: (value: unknown) => (typeof value === "string" && value.trim() ? value.trim().toLowerCase() : null),
}))
vi.mock("@/utils/activeWorkout", () => ({
    httpStatusOf: (error: { response?: { status?: number } } | null) => error?.response?.status ?? null,
}))
vi.mock("@/utils/routeLine", () => ({ lineForRoutine: () => "" }))
vi.mock("@/utils/displayLabels", () => ({ setTypeLabel: (value: string) => value }))
vi.mock("jwt-decode", () => ({ jwtDecode: (token: string) => JSON.parse(Buffer.from(token.split(".")[1], "base64url").toString()) }))
vi.mock("next/navigation", () => ({
    notFound: () => {
        throw new Error("NOT_FOUND")
    },
}))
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
    const STYLE = ["variant", "size", "block", "icon", "loading", "tone"]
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
        TextField: ({ label, ...input }: Props) => h("label", null, label as string, h("input", { "aria-label": label as string, ...input })),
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
const BASE = `/api/trainer/pt/links/${LINK}/appointments`
const DAY = "2027년 1월 5일 (화)"

const encode = (value: unknown) => Buffer.from(JSON.stringify(value)).toString("base64url")
const tokenFor = (sub: string) => `${encode({ alg: "none" })}.${encode({ sub })}.sig`
const httpError = (status: number) => Object.assign(new Error("http"), { response: { status, data: { message: "RAW-SERVER-TEXT" } } })
const link = (linkId: string, partnerAlias: string, createdAt = "2026-12-01T03:00:00Z") => ({ linkId, partnerAlias, createdAt })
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

function deferred<T = unknown>() {
    let resolve!: (value: T) => void
    let reject!: (error: unknown) => void
    const promise = new Promise<T>((onResolve, onReject) => {
        resolve = onResolve
        reject = onReject
    })
    return { promise, resolve, reject }
}

let server: { role: string; links: unknown[]; rows: Appointment[] }
let storage: Map<string, string>
let logs: { mock: { calls: unknown[][] } }[]

function login(account: string) {
    storage.set("auth-storage", JSON.stringify({ state: { token: tokenFor(account) } }))
}

/** Answers like the contract: the caller's role, active links, and only the asked link and inclusive day range. */
async function answer(url: string): Promise<unknown> {
    if (url === "/api/trainer/me") return { role: server.role, applicationStatus: "NONE" }
    if (url === "/api/trainer/links") return server.links
    const { pathname, searchParams } = new URL(url, "https://example.invalid")
    const linkId = pathname.split("/")[5]
    return server.rows.filter((item) => item.linkId === linkId && item.date >= searchParams.get("from")! && item.date <= searchParams.get("to")!)
}

const listCalls = () => http.get.mock.calls.filter(([url]) => String(url).startsWith("/api/trainer/pt/"))
const rangeOf = (from: string, to: string) => `${BASE}?from=${from}&to=${to}`

beforeEach(() => {
    vi.useFakeTimers({ toFake: ["Date"], now: NOW })
    vi.stubEnv("NEXT_PUBLIC_TRAINER_ENABLED", "true")
    vi.stubEnv("NEXT_PUBLIC_TRAINER_PT_ENABLED", "true")
    vi.resetAllMocks()
    storage = new Map()
    login(ME)
    auth.token = tokenFor(ME)
    auth.isLoading = false
    demo.on = false
    server = { role: "MEMBER", links: [link(LINK, "튼튼")], rows: [] }
    http.get.mockImplementation(answer)
    logs = (["log", "info", "warn", "error"] as const).map((method) => vi.spyOn(console, method).mockImplementation(() => {}))
})
afterEach(async () => {
    await unmount()
    // Neither React nor the feature may print anything: an axios error holds the request.
    for (const log of logs) expect(log.mock.calls).toEqual([])
    expect([...storage.keys()]).toEqual(storage.has("auth-storage") ? ["auth-storage"] : [])
    vi.useRealTimers()
    vi.unstubAllEnvs()
})

describe("feature flag", () => {
    it.each([
        [undefined, undefined, false],
        ["true", undefined, false],
        [undefined, "true", false],
        ["true", "TRUE", false],
        ["true", "1", false],
        ["true", " true", false],
        ["true", "true", true],
    ])("trainer=%j pt=%j -> %j", (trainer, pt, expected) => {
        vi.stubEnv("NEXT_PUBLIC_TRAINER_ENABLED", trainer as string)
        vi.stubEnv("NEXT_PUBLIC_TRAINER_PT_ENABLED", pt as string)
        expect(isPtCalendarEnabled()).toBe(expected)
        if (expected) expect(() => PtCalendarPage()).not.toThrow()
        else expect(() => PtCalendarPage()).toThrow("NOT_FOUND")
    })

    it("sends nothing when off or in demo mode", async () => {
        demo.on = true
        await expect(ptApi.account(ME)).rejects.toThrow()
        demo.on = false
        vi.stubEnv("NEXT_PUBLIC_TRAINER_PT_ENABLED", "")
        await expect(ptApi.list(ME, LINK, "2026-12-28", "2027-02-07")).rejects.toThrow()
        await expect(ptApi.decide(ME, LINK, row(), "accept")).rejects.toThrow()
        expect(http.get).not.toHaveBeenCalled()
        expect(http.post).not.toHaveBeenCalled()
    })
})

describe("API contract", () => {
    const slot = { date: "2027-01-05", startTime: "10:00", endTime: "11:00" }

    it("uses exactly the agreed paths and bodies", async () => {
        http.post.mockImplementation(async () => row())
        await ptApi.list(ME, LINK, "2026-12-28", "2027-02-07")
        expect(http.get.mock.calls[0][0]).toBe(rangeOf("2026-12-28", "2027-02-07"))

        await ptApi.propose(ME, LINK, slot)
        await ptApi.reschedule(ME, LINK, row(), slot)
        for (const action of ["accept", "decline", "cancel"] as const) await ptApi.decide(ME, LINK, row(), action)
        expect(http.post.mock.calls).toEqual([
            [BASE, slot],
            [`${BASE}/apt-1/reschedule`, { version: 3, ...slot }],
            [`${BASE}/apt-1/accept`, { version: 3 }],
            [`${BASE}/apt-1/decline`, { version: 3 }],
            [`${BASE}/apt-1/cancel`, { version: 3 }],
        ])
    })

    it("encodes opaque ids", async () => {
        http.post.mockResolvedValue(row({ id: "x/../y", linkId: "a?b" }))
        await ptApi.decide(ME, "a?b", row({ id: "x/../y" }), "cancel")
        expect(http.post.mock.calls[0][0]).toBe("/api/trainer/pt/links/a%3Fb/appointments/x%2F..%2Fy/cancel")
    })

    it("reads role and links from the existing account endpoints and never from the V19 module", async () => {
        await expect(ptApi.account(ME)).resolves.toMatchObject({ role: "MEMBER", links: [{ linkId: LINK, partnerAlias: "튼튼" }] })
        expect(http.get.mock.calls.map(([url]) => url)).toEqual(["/api/trainer/me", "/api/trainer/links"])
    })

    it("does not ask for an administrator's links", async () => {
        server.role = "ADMIN"
        await expect(ptApi.account(ME)).resolves.toEqual({ role: "ADMIN", links: [] })
        expect(http.get).toHaveBeenCalledTimes(1)
    })

    it("sends nothing as another account and drops an answer that arrives after a switch", async () => {
        login(OTHER)
        await expect(ptApi.decide(ME, LINK, row(), "accept")).rejects.toThrow("account changed")
        expect(http.post).not.toHaveBeenCalled()

        login(ME)
        http.get.mockImplementationOnce(async () => {
            login(OTHER)
            return [row()]
        })
        await expect(ptApi.list(ME, LINK, "2026-12-28", "2027-02-07")).rejects.toThrow("account changed")
    })
})

describe("response guards", () => {
    it("copies only the contract fields", () => {
        const parsed = parseAppointment({ ...row(), memberName: "PRIVATE", note: "PRIVATE" }, LINK)
        expect(parsed).toEqual(row())
    })

    it.each([
        ["a number id", { id: 7 }],
        ["an empty id", { id: " " }],
        ["another link", { linkId: "link-b" }],
        ["a day that does not exist", { date: "2027-02-30" }],
        ["a loose date", { date: "2027-1-5" }],
        ["seconds", { startTime: "10:00:00" }],
        ["a loose time", { startTime: "9:00" }],
        ["24:00", { endTime: "24:00" }],
        ["an empty slot", { endTime: "10:00" }],
        ["a reversed slot", { startTime: "12:00" }],
        ["an unknown status", { status: "PROPOSED" }],
        ["a text version", { version: "3" }],
        ["a negative version", { version: -1 }],
    ])("rejects %s", (_name, over) => {
        expect(() => parseAppointment({ ...row(), ...over }, LINK)).toThrow("[Trainer Contract]")
    })

    it("accepts version 0 and rejects an answer about another appointment", () => {
        expect(parseAppointment(row({ version: 0 }), LINK).version).toBe(0)
        expect(() => parseAppointment(row({ id: "apt-2" }), LINK, "apt-1")).toThrow("[Trainer Contract]")
    })

    it("rejects a list that is not one, repeats a row or leaves the asked range", () => {
        const parse = (data: unknown) => parseAppointments(data, LINK, "2027-01-04", "2027-01-05")
        expect(parse([row()])).toHaveLength(1)
        expect(() => parse({ content: [] })).toThrow()
        expect(() => parse([row(), row()])).toThrow()
        expect(() => parse([row({ date: "2027-01-06" })])).toThrow()
    })

    it("never puts a value into an error message", () => {
        expect(() => parseAppointment(row({ linkId: "PRIVATE-LINK" }), LINK)).toThrow(expect.not.objectContaining({ message: expect.stringContaining("PRIVATE") }))
    })
})

describe("Korean time", () => {
    it("changes the day at midnight in Korea, whatever the browser's zone is", () => {
        expect(kstClock(Date.parse("2026-12-31T14:59:59Z"))).toEqual({ date: "2026-12-31", time: "23:59" })
        expect(kstClock(Date.parse("2026-12-31T15:00:00Z"))).toEqual({ date: "2027-01-01", time: "00:00" })
    })

    it("shows Monday-first weeks and never asks for more than 42 days", () => {
        expect(mondayOf("2026-12-28")).toBe("2026-12-28")
        expect(mondayOf("2027-01-03")).toBe("2026-12-28")
        const days = windowDates("2026-12-28")
        expect(days).toHaveLength(42)
        expect([days[0], days[41]]).toEqual(["2026-12-28", "2027-02-07"])
        expect(dateLabel("2027-01-03")).toBe("2027년 1월 3일 (일)")
    })

    it("pages by whole windows in both directions", () => {
        expect(windowContaining("2026-12-28", "2027-02-07")).toBe("2026-12-28")
        expect(windowContaining("2026-12-28", "2027-02-08")).toBe("2027-02-08")
        expect(windowContaining("2026-12-28", "2026-12-27")).toBe("2026-11-16")
    })

    it.each([
        ["ArrowLeft", "2026-12-31"],
        ["ArrowRight", "2027-01-02"],
        ["ArrowUp", "2026-12-25"],
        ["ArrowDown", "2027-01-08"],
        ["Home", "2026-12-28"],
        ["End", "2027-01-03"],
        ["PageUp", "2026-11-20"],
        ["PageDown", "2027-02-12"],
        ["Enter", null],
    ])("%s from New Year's Day goes to %s", (key, expected) => expect(moveByKey("2027-01-01", key)).toBe(expected))

    it("accepts only a future slot inside one day", () => {
        const clock = { date: "2026-12-29", time: "10:00" }
        const check = (startTime: string, endTime: string, date = clock.date) => slotProblem({ date, startTime, endTime }, clock)
        expect(check("10:01", "11:00")).toBeNull()
        expect(check("10:00", "11:00")).toBe("past")
        expect(check("23:00", "23:59", "2026-12-28")).toBe("past")
        expect(check("11:00", "11:00")).toBe("order")
        expect(check("23:00", "01:00")).toBe("order")
        expect(check("", "11:00")).toBe("incomplete")
        // Sending the same slot would only turn a confirmed appointment back into a proposal.
        expect(slotProblem({ date: "2027-01-05", startTime: "10:00", endTime: "11:00" }, clock, row())).toBe("unchanged")
    })
})

describe("who may do what", () => {
    const clock = { date: "2026-12-29", time: "10:00" }

    it.each([
        ["TRAINER", "PENDING", ["reschedule", "cancel"]],
        ["TRAINER", "CONFIRMED", ["reschedule", "cancel"]],
        ["MEMBER", "PENDING", ["accept", "decline"]],
        ["MEMBER", "CONFIRMED", ["cancel"]],
        ["TRAINER", "DECLINED", []],
        ["TRAINER", "CANCELLED", []],
        ["MEMBER", "DECLINED", []],
        ["MEMBER", "CANCELLED", []],
    ] as const)("%s on %s: %j", (role, status, expected) => expect(actionsFor(role, row({ status }), clock)).toEqual(expected))

    it("does not offer to accept a proposal whose start has passed", () => {
        expect(actionsFor("MEMBER", row({ date: "2026-12-29", startTime: "10:00" }), clock)).toEqual(["decline"])
    })
})

describe("the screen", () => {
    it("lets a member accept only after confirming, once, with the version they saw", async () => {
        server.rows = [row()]
        await mount()
        expect(listCalls().map(([url]) => url)).toEqual([rangeOf("2026-12-28", "2027-02-07")])
        expect(text()).toContain("수락 대기 1건")
        expect(text()).not.toContain("제안하기")

        await press(`${DAY}, 수락 대기 1건`)
        await press("10:00~11:00 수락")
        expect(dialog()).toContain(`튼튼 트레이너 · ${DAY} 10:00~11:00`)
        expect(http.post).not.toHaveBeenCalled()

        const response = deferred()
        http.post.mockReturnValueOnce(response.promise)
        const confirm = button("일정 수락하기")
        await act(async () => {
            click(confirm)
            click(confirm)
        })
        expect(http.post.mock.calls).toEqual([[`${BASE}/apt-1/accept`, { version: 3 }]])

        server.rows = [row({ status: "CONFIRMED", version: 4 })]
        await act(async () => response.resolve(server.rows[0]))
        await settle()
        expect(dialog()).toBeNull()
        expect(focused()).toContain("확정")
        expect(names()).toContain("10:00~11:00 일정 취소")
        expect(names()).not.toContain("10:00~11:00 수락")
        expect(listCalls()).toHaveLength(2)
    })

    it("lets a trainer choose a day with the keyboard and propose a time", async () => {
        server.role = "TRAINER"
        await mount()
        const today = button("2026년 12월 29일 (화), 오늘, 일정 없음")
        expect(today.getAttribute("tabindex")).toBe("0")
        expect(today.getAttribute("aria-current")).toBe("date")
        expect(walk(page.body).filter((el) => el.getAttribute("data-date") && el.getAttribute("tabindex") === "0")).toHaveLength(1)

        await keyDown(today, "ArrowDown")
        expect(page.activeElement.getAttribute("data-date")).toBe("2027-01-05")

        await press("이 날짜에 제안하기")
        expect(button("제안 내용 확인").disabled).toBe(true)
        await type("시작", "19:00")
        expect(input("종료").value).toBe("20:00")
        await type("종료", "19:50")
        await press("제안 내용 확인")
        expect(dialog()).toContain(`튼튼 회원 · ${DAY} 19:00~19:50`)
        expect(http.post).not.toHaveBeenCalled()

        const created = row({ id: "apt-9", startTime: "19:00", endTime: "19:50", version: 0 })
        http.post.mockImplementationOnce(async () => {
            server.rows = [created]
            return created
        })
        await press("제안 보내기")
        expect(http.post.mock.calls).toEqual([[BASE, { date: "2027-01-05", startTime: "19:00", endTime: "19:50" }]])
        expect(focused()).toContain("회원이 수락하면")
        expect(names()).toContain("19:00~19:50 시간 변경")
        expect(names()).not.toContain("19:00~19:50 수락")
    })

    it("moves a confirmed appointment to another day and says it needs a new acceptance", async () => {
        server.role = "TRAINER"
        server.rows = [row({ status: "CONFIRMED" })]
        await mount()
        await press(`${DAY}, 확정 1건`)
        await press("10:00~11:00 시간 변경")
        // Unchanged: nothing to send yet.
        expect(button("제안 내용 확인").disabled).toBe(true)
        await press("2027년 1월 6일 (수), 일정 없음")
        await press("제안 내용 확인")
        expect(dialog()).toContain(`지금${DAY} 10:00~11:00`)
        expect(dialog()).toContain("바꿀 시간2027년 1월 6일 (수) 10:00~11:00")
        expect(dialog()).toContain("다시 수락")
        http.post.mockResolvedValueOnce(row({ date: "2027-01-06", version: 4 }))
        await press("변경 제안 보내기")
        expect(http.post.mock.calls).toEqual([[`${BASE}/apt-1/reschedule`, { version: 3, date: "2027-01-06", startTime: "10:00", endTime: "11:00" }]])
    })

    it("does not send again after a lost answer, and waits for a fresh list before the next action", async () => {
        server.rows = [row()]
        await mount()
        await press(`${DAY}, 수락 대기 1건`)
        await press("10:00~11:00 수락")
        const reread = deferred()
        http.get.mockReturnValueOnce(reread.promise)
        http.post.mockRejectedValueOnce(Object.assign(new Error("timeout of 30000ms exceeded"), { code: "ECONNABORTED" }))
        await press("일정 수락하기")

        expect(dialog()).toBeNull()
        expect(focused()).toContain("이미 처리됐을 수")
        expect(button("10:00~11:00 수락").disabled).toBe(true)
        expect(listCalls()).toHaveLength(2)

        await act(async () => reread.resolve([row({ status: "CONFIRMED", version: 4 })]))
        await settle()
        expect(http.post).toHaveBeenCalledTimes(1)
        expect(names()).not.toContain("10:00~11:00 수락")
        expect(button("10:00~11:00 일정 취소").disabled).toBe(false)
    })

    it("treats an unreadable answer to a proposal as unknown and does not keep the form ready to send again", async () => {
        server.role = "TRAINER"
        await mount()
        await press(`${DAY}, 일정 없음`)
        await press("이 날짜에 제안하기")
        await type("시작", "10:00")
        await press("제안 내용 확인")
        http.post.mockResolvedValueOnce({ ...row(), linkId: "someone-else" })
        await press("제안 보내기")
        expect(focused()).toContain("이미 처리됐을 수")
        expect(names()).not.toContain("제안 내용 확인")
        expect(http.post).toHaveBeenCalledTimes(1)
        expect(text()).not.toContain("someone-else")
    })

    it("reloads after a version conflict and never retries with a newer version by itself", async () => {
        server.rows = [row()]
        await mount()
        await press(`${DAY}, 수락 대기 1건`)
        await press("10:00~11:00 수락")
        server.rows = [row({ startTime: "15:00", endTime: "16:00", version: 5 })]
        http.post.mockRejectedValueOnce(httpError(409))
        await press("일정 수락하기")
        expect(http.post).toHaveBeenCalledTimes(1)
        expect(dialog()).toBeNull()
        expect(focused()).toContain("바뀌었")
        expect(text()).not.toContain("RAW-SERVER-TEXT")

        await press("15:00~16:00 수락")
        http.post.mockResolvedValueOnce(row({ startTime: "15:00", endTime: "16:00", version: 6, status: "CONFIRMED" }))
        await press("일정 수락하기")
        expect(http.post.mock.calls[1]).toEqual([`${BASE}/apt-1/accept`, { version: 5 }])
    })

    it("keeps the typed time after a booking conflict so another one can be chosen", async () => {
        server.role = "TRAINER"
        await mount()
        await press(`${DAY}, 일정 없음`)
        await press("이 날짜에 제안하기")
        await type("시작", "10:00")
        await press("제안 내용 확인")
        http.post.mockRejectedValueOnce(httpError(409))
        await press("제안 보내기")
        expect(focused()).toContain("다른 시간")
        expect(input("시작").value).toBe("10:00")
        await type("시작", "12:00")
        await type("종료", "13:00")
        expect(button("제안 내용 확인").disabled).toBe(false)
    })

    it("closes an open confirmation when coming back shows that the appointment changed", async () => {
        server.rows = [row()]
        await mount()
        await press(`${DAY}, 수락 대기 1건`)
        await press("10:00~11:00 수락")
        server.rows = [row({ startTime: "20:00", endTime: "21:00", version: 4 })]
        await returnToTab()
        expect(dialog()).toBeNull()
        expect(focused()).toContain("바뀌었")
        expect(http.post).not.toHaveBeenCalled()
    })

    it("ignores an answer for a period that is no longer shown", async () => {
        const first = deferred()
        http.get.mockImplementation((url: string) => (url === rangeOf("2026-12-28", "2027-02-07") ? first.promise : answer(url)))
        server.rows = [row({ date: "2027-02-09", id: "apt-next" })]
        await mount()
        expect(text()).toContain("불러오는 중")
        // Unknown is not "none".
        expect(names()).toContain(`${DAY}, 일정 확인 전`)

        await press("다음 6주")
        expect(listCalls().map(([url]) => url)).toEqual([rangeOf("2026-12-28", "2027-02-07"), rangeOf("2027-02-08", "2027-03-21")])
        expect((listCalls()[0][1] as { signal: AbortSignal }).signal.aborted).toBe(true)
        await act(async () => first.resolve([row(), row({ id: "apt-2" })]))
        await settle()
        expect(text()).toContain("수락 대기 1건")
        expect(names()).toContain("2027년 2월 9일 (화), 수락 대기 1건")
    })

    it("drops everything when access ends and does not ask again by itself", async () => {
        server.rows = [row()]
        await mount()
        await press(`${DAY}, 수락 대기 1건`)
        http.get.mockImplementation(async (url: string) => {
            if (url.startsWith("/api/trainer/pt/")) throw httpError(403)
            return answer(url)
        })
        await returnToTab()
        expect(text()).toContain("연결이 끝났")
        expect(text()).not.toMatch(/튼튼|10:00|RAW-SERVER-TEXT/)
        const calls = http.get.mock.calls.length
        await settle()
        expect(http.get).toHaveBeenCalledTimes(calls)

        server.links = []
        await press("다시 확인")
        expect(text()).toContain("아직 연결된 트레이너가 없어요")
    })

    it("drops everything when an action is refused because access ended", async () => {
        server.rows = [row()]
        await mount()
        await press(`${DAY}, 수락 대기 1건`)
        await press("10:00~11:00 거절")
        http.post.mockRejectedValueOnce(httpError(404))
        await press("제안 거절하기")
        expect(text()).toContain("연결이 끝났")
        expect(text()).not.toMatch(/튼튼|10:00/)
        expect(http.post).toHaveBeenCalledTimes(1)
    })

    it("ignores the late answer of a write whose link has ended", async () => {
        server.links = [link(LINK, "튼튼"), link("link-b", "새벽")]
        server.rows = [row()]
        await mount()
        await press("튼튼")
        await press(`${DAY}, 수락 대기 1건`)
        await press("10:00~11:00 수락")
        const response = deferred()
        http.post.mockReturnValueOnce(response.promise)
        await press("일정 수락하기")
        server.links = [link("link-b", "새벽")]
        await returnToTab()
        expect(text()).toContain("이 연결은 끝났어요")
        const calls = http.get.mock.calls.length
        await act(async () => response.resolve(row({ status: "CONFIRMED", version: 4 })))
        await settle()
        expect(text()).toContain("이 연결은 끝났어요")
        expect(text()).not.toContain("10:00")
        expect(http.get).toHaveBeenCalledTimes(calls)
    })

    it("closes when another tab signs in as someone else", async () => {
        server.rows = [row()]
        await mount()
        login(OTHER)
        await act(async () => fakeWindow.emit("storage", { key: "auth-storage" }))
        await settle()
        expect(text()).toContain("로그인한 계정이 바뀌었어요")
        expect(text()).not.toContain("튼튼")
    })

    it("drops an answer read for another account before the switch is noticed", async () => {
        const list = deferred()
        http.get.mockImplementation((url: string) => (url.startsWith("/api/trainer/pt/") ? list.promise : answer(url)))
        await mount()
        login(OTHER)
        await act(async () => list.resolve([row()]))
        await settle()
        expect(text()).toContain("계정이 바뀌었어요")
        expect(text()).not.toMatch(/튼튼|수락 대기 1건/)
    })

    it("asks which of two people with the same name is meant", async () => {
        server.role = "TRAINER"
        server.links = [link(LINK, "튼튼"), link("link-b", "튼튼", "2026-12-20T03:00:00Z")]
        await mount()
        expect(listCalls()).toHaveLength(0)
        expect(text()).toContain("회원을 고르세요")
        const labels = names().filter((name) => name.startsWith("튼튼"))
        expect(new Set(labels).size).toBe(2)
        await press(labels[1])
        expect(listCalls()[0][0]).toContain("/links/link-b/")
        // Every heading and confirmation uses the distinguishing label too.
        expect(text()).toContain(`${labels[1]} 회원`)
    })

    it("tells apart even links with the same name and time", () => {
        const same = [link("1", "튼튼"), link("2", "튼튼"), link("3", "새벽")]
        const labels = linkLabels(same)
        expect(new Set(labels.values()).size).toBe(3)
        expect(labels.get("3")).toBe("새벽")
    })

    it("shows a load failure as an error, not as an empty calendar, and recovers on request", async () => {
        http.get.mockImplementation(async (url: string) => {
            if (url.startsWith("/api/trainer/pt/")) throw new Error("network")
            return answer(url)
        })
        await mount()
        expect(walk(page.body).some((el) => el.getAttribute("role") === "alert" && el.textContent.includes("일정을 불러오지 못했어요"))).toBe(true)
        expect(text()).not.toContain("일정이 없어요")
        expect(names()).toContain(`${DAY}, 일정 확인 전`)
        http.get.mockImplementation(answer)
        await press("다시 불러오기")
        expect(text()).toContain("이 기간에 예정된 일정이 없어요")
    })

    it("lets the suggested end follow a start that is still being typed, but not once the end was chosen", async () => {
        server.role = "TRAINER"
        await mount()
        await press(`${DAY}, 일정 없음`)
        await press("이 날짜에 제안하기")
        // A time input reports 19:03 on the way to 19:30.
        await type("시작", "19:03")
        await type("시작", "19:30")
        expect(input("종료").value).toBe("20:30")
        await type("종료", "20:15")
        await type("시작", "19:20")
        expect(input("종료").value).toBe("20:15")
    })

    it("says why when a proposal is accepted just after its start", async () => {
        server.rows = [row({ date: "2026-12-29", startTime: "10:05" })]
        await mount()
        vi.setSystemTime(NOW + 6 * 60_000)
        await press("10:05~11:00 수락")
        expect(dialog()).toBeNull()
        expect(focused()).toContain("시작 시각이 지나")
        expect(names()).not.toContain("10:05~11:00 수락")
        expect(http.post).not.toHaveBeenCalled()
    })

    it("goes to the current day after the screen stayed open past midnight in Korea", async () => {
        await mount()
        vi.setSystemTime(NOW + 24 * 3_600_000)
        await press("오늘로 가기")
        const today = button("2026년 12월 30일 (수), 오늘, 일정 없음")
        expect(today.getAttribute("aria-pressed")).toBe("true")
        expect(today.getAttribute("aria-current")).toBe("date")
    })

    it("asks for another member in correct Korean when a link ends", async () => {
        server.role = "TRAINER"
        server.links = [link(LINK, "튼튼"), link("link-b", "새벽")]
        await mount()
        await press("튼튼")
        server.links = [link("link-b", "새벽")]
        await returnToTab()
        expect(text()).toContain("다른 회원을 골라 주세요")
    })

    it("lists finished appointments without any action", async () => {
        server.rows = [row({ status: "DECLINED" }), row({ id: "apt-2", status: "CANCELLED", startTime: "12:00", endTime: "13:00" })]
        await mount()
        await press(`${DAY}, 일정 없음`)
        expect(text()).toContain("거절됨")
        expect(text()).toContain("취소됨")
        expect(names().filter((name) => /^1\d:00~/.test(name))).toEqual([])
    })

    it("shows an administrator, a signed-out visitor and demo mode no calendar", async () => {
        server.role = "ADMIN"
        await mount()
        expect(text()).toContain("관리자 계정")
        expect(listCalls()).toHaveLength(0)
        await unmount()

        http.get.mockClear()
        auth.token = null
        await mount()
        expect(text()).toContain("로그인이 필요해요")
        await unmount()

        auth.token = tokenFor(ME)
        demo.on = true
        await mount()
        expect(text()).toContain("다시 로그인해 주세요")
        expect(http.get).not.toHaveBeenCalled()
    })

    it("works when React mounts it twice (StrictMode)", async () => {
        server.rows = [row()]
        await mount(h(StrictMode, null, h(PtCalendarClient)))
        expect(text()).toContain("수락 대기 1건")
        await press(`${DAY}, 수락 대기 1건`)
        await press("10:00~11:00 거절")
        http.post.mockResolvedValueOnce(row({ status: "DECLINED", version: 4 }))
        await press("제안 거절하기")
        expect(http.post).toHaveBeenCalledTimes(1)
        expect(focused()).toContain("거절했어요")
    })
})

describe("calendar store", () => {
    const flush = async () => {
        for (let i = 0; i < 20; i++) await Promise.resolve()
    }
    const open = async (role: "MEMBER" | "TRAINER") => {
        const onLost = vi.fn()
        const store = createPtCalendarStore({ accountId: ME, linkId: LINK, role, onLost })
        store.start()
        await flush()
        return { store, onLost }
    }

    it("refuses actions of the other participant even when called directly", async () => {
        server.rows = [row()]
        const trainer = await open("TRAINER")
        trainer.store.ask({ kind: "accept", target: row() })
        expect(trainer.store.getState().command).toBeNull()

        const member = await open("MEMBER")
        member.store.openDraft(null)
        member.store.ask({ kind: "propose", slot: row() })
        member.store.ask({ kind: "reschedule", target: row(), slot: row({ startTime: "09:00" }) })
        expect(member.store.getState()).toMatchObject({ draft: null, command: null })
        await member.store.confirm()
        expect(http.post).not.toHaveBeenCalled()
    })

    it("does not send a time that passed while the confirmation was open", async () => {
        server.role = "TRAINER"
        const { store } = await open("TRAINER")
        store.ask({ kind: "propose", slot: { date: "2026-12-29", startTime: "10:05", endTime: "11:00" } })
        expect(store.getState().command).not.toBeNull()
        vi.setSystemTime(NOW + 5 * 60_000)
        await store.confirm()
        expect(http.post).not.toHaveBeenCalled()
        expect(store.getState()).toMatchObject({ command: null, outcome: { tone: "danger" } })
    })

    it("does not let a list read before a write overwrite its result", async () => {
        server.rows = [row()]
        const { store } = await open("MEMBER")
        const old = deferred()
        http.get.mockReturnValueOnce(old.promise)
        store.refresh()
        store.ask({ kind: "accept", target: row() })
        http.post.mockResolvedValueOnce(row({ status: "CONFIRMED", version: 4 }))
        const reread = deferred()
        http.get.mockReturnValueOnce(reread.promise)
        await store.confirm()
        old.resolve([row()])
        await flush()
        expect(store.getState().appointments).toEqual([row({ status: "CONFIRMED", version: 4 })])
    })

    it("gives up a move after a conflict when the page it reads again does not show the appointment", async () => {
        const target = row({ date: "2027-02-05" })
        server.rows = [target]
        const { store } = await open("TRAINER")
        store.openDraft(target)
        store.select("2027-02-10")
        await flush()
        expect(store.getState().draft?.target).toEqual(target)
        store.submitDraft()
        http.post.mockRejectedValueOnce(httpError(409))
        await store.confirm()
        await flush()
        // The version is out of date or not, and this page cannot tell: sending it again could never work.
        expect(store.getState()).toMatchObject({ phase: "ready", mustRead: false, draft: null, outcome: { tone: "danger" } })
    })

    it("keeps a move after a conflict when the appointment is still the one that was shown", async () => {
        server.rows = [row()]
        const { store } = await open("TRAINER")
        store.openDraft(row())
        store.select("2027-01-06")
        store.submitDraft()
        http.post.mockRejectedValueOnce(httpError(409))
        await store.confirm()
        await flush()
        expect(store.getState().draft?.target).toEqual(row())
    })

    it("closes only what changed when the form and the confirmation are about different appointments", async () => {
        const second = row({ id: "apt-2", startTime: "15:00", endTime: "16:00" })
        server.rows = [row(), second]
        const moving = await open("TRAINER")
        moving.store.openDraft(row())
        moving.store.ask({ kind: "cancel", target: second })
        server.rows = [row({ status: "CONFIRMED", version: 4 }), second]
        moving.store.refresh()
        await flush()
        expect(moving.store.getState()).toMatchObject({ draft: null, command: { kind: "cancel", target: second }, outcome: { tone: "danger" } })

        server.rows = [second]
        const proposing = await open("TRAINER")
        proposing.store.openDraft(null)
        proposing.store.editDraft({ startTime: "18:00" })
        proposing.store.ask({ kind: "cancel", target: second })
        server.rows = [{ ...second, status: "DECLINED", version: 4 }]
        proposing.store.refresh()
        await flush()
        expect(proposing.store.getState()).toMatchObject({ draft: { target: null, startTime: "18:00" }, command: null, outcome: { tone: "danger" } })
    })

    it("keeps nothing after it stops", async () => {
        server.rows = [row()]
        const { store, onLost } = await open("MEMBER")
        expect(store.getState().appointments).toHaveLength(1)
        const late = deferred()
        http.get.mockReturnValueOnce(late.promise)
        store.refresh()
        store.stop()
        late.reject(httpError(403))
        await flush()
        expect(store.getState().appointments).toEqual([])
        expect(onLost).not.toHaveBeenCalled()
    })

    it.each([
        [401, true],
        [403, true],
        [404, true],
        [429, false],
        [500, false],
    ])("HTTP %d on a load ends access: %j", async (status, lost) => {
        http.get.mockRejectedValueOnce(httpError(status))
        const { store, onLost } = await open("MEMBER")
        expect(onLost).toHaveBeenCalledTimes(lost ? 1 : 0)
        expect(store.getState().phase).toBe(lost ? "loading" : "error")
    })
})

/* ---------- a DOM just large enough for React, because the offline runner has none ---------- */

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
    value = ""
    style = {}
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

const page = new FakeDocument()
const fakeWindow = Object.assign(new FakeTarget(), {
    document: page,
    location: { protocol: "http:", reload: () => {} },
    localStorage: { getItem: (key: string) => storage.get(key) ?? null, setItem: (key: string, value: string) => void storage.set(key, value) },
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
    vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true)
    // React DOM looks for a document while it loads, so it must come after the globals.
    const client = await import("react-dom/client")
    createRoot = client.createRoot as unknown as typeof createRoot
})
afterAll(() => vi.unstubAllGlobals())

const settle = () =>
    act(async () => {
        for (let i = 0; i < 4; i++) await new Promise((resolve) => setImmediate(resolve))
    })

async function mount(element: ReactElement = h(PtCalendarClient)) {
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
const text = () => page.body.textContent
/** Empty when nothing has focus. The body would otherwise answer with the text of the whole screen. */
const focused = () => (page.activeElement === page.body ? "" : page.activeElement.textContent)
const dialog = () => walk(page.body).find((el) => el.getAttribute("role") === "dialog")?.textContent ?? null
const nameOf = (el: FakeElement) => el.getAttribute("aria-label") ?? el.textContent
const names = () => walk(page.body).filter((el) => el.tagName === "BUTTON").map(nameOf)

function named(tag: string, name: string): FakeElement {
    const found = walk(page.body).filter((el) => el.tagName === tag && nameOf(el) === name)
    if (found.length !== 1) throw new Error(`${found.length} ${tag} named "${name}" among: ${names().join(" | ")}`)
    return found[0]
}
const button = (name: string) => named("BUTTON", name)
const input = (name: string) => named("INPUT", name)

function dispatch(target: FakeNode, type: string, init: Record<string, unknown> = {}) {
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
        ...init,
    }
    const visit = (nodes: FakeNode[], capture: boolean) => {
        for (const node of nodes) for (const item of [...node.listeners]) if (!stopped && item.type === type && item.capture === capture) item.run(event)
    }
    visit([...path].reverse(), true)
    visit(path, false)
    return event
}

function click(el: FakeElement) {
    if (el.disabled) throw new Error(`"${nameOf(el)}" is disabled`)
    dispatch(el, "click")
    if (el.getAttribute("type") !== "submit") return
    let form: FakeNode | null = el
    while (form && form.nodeName !== "FORM") form = form.parentNode
    if (form) dispatch(form, "submit")
}

async function press(name: string) {
    const el = button(name)
    await act(async () => click(el))
    await settle()
}

async function keyDown(el: FakeElement, key: string) {
    let event: FakeEvent | undefined
    await act(async () => {
        event = dispatch(el, "keydown", { key })
    })
    await settle()
    // Otherwise the page would scroll as well.
    expect(event?.defaultPrevented).toBe(true)
}

async function type(label: string, value: string) {
    const el = input(label)
    await act(async () => {
        el.value = value
        dispatch(el, "input")
    })
}

async function returnToTab() {
    await act(async () => page.emit("visibilitychange"))
    await settle()
}
