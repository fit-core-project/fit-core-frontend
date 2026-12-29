import { act, type ReactNode, useSyncExternalStore } from "react"
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest"
import CareClient from "@/app/trainer/members/care/CareClient"
import { type Care, parseCare } from "@/app/trainer/members/care/careContract"
import { byMeal, careHref, commentHref, compare, daysOf, readView, recentParts, setCount, signed, totalsOf, trendOf } from "@/app/trainer/members/care/careModel"
import { RECHECK_MS } from "@/app/trainer/members/care/MemberCare"
import MemberCarePage from "@/app/trainer/members/care/page"
import { button, buttons, countOf, held, installDom, local, mount, press, resetServer, sent, server, session, settle, showTab, status, text, timeout, TOKEN, unmount } from "./flow-harness"

/* One member's records as a trainer meets them: real page, real axios instance. Only the network and the address bar are replaced. */

const auth = vi.hoisted(() => ({ token: null as string | null, isLoading: false, user: { email: "me@example.invalid" }, logout: vi.fn() }))
const address = vi.hoisted(() => ({ search: "", listeners: new Set<() => void>() }))
vi.mock("next/navigation", () => ({
    useSearchParams: () => {
        const search = useSyncExternalStore(
            (run) => {
                address.listeners.add(run)
                return () => address.listeners.delete(run)
            },
            () => address.search
        )
        return new URLSearchParams(search)
    },
    notFound: () => {
        throw new Error("NOT_FOUND")
    },
}))
vi.mock("next/link", () => ({
    default: ({ href, children, onClick, "aria-label": label }: { href: string; children: ReactNode; onClick?: () => void; "aria-label"?: string }) => (
        <a href={href} aria-label={label} onClick={onClick}>
            {children}
        </a>
    ),
}))
vi.mock("sonner", () => ({ toast: Object.assign(vi.fn(), { error: vi.fn() }) }))
vi.mock("@/store/authStore", () => ({
    useAuthStore: Object.assign((selector: (state: typeof auth) => unknown) => selector(auth), { getState: () => auth }),
}))
vi.mock("recharts", () => {
    const Nothing = () => null
    return { Bar: Nothing, BarChart: Nothing, CartesianGrid: Nothing, Line: Nothing, LineChart: Nothing, ResponsiveContainer: Nothing, Tooltip: Nothing, XAxis: Nothing, YAxis: Nothing }
})

const LINK = "11111111-1111-4111-8111-111111111111"
const OTHER = "22222222-2222-4222-8222-222222222222"
const SHARE = "33333333-3333-4333-8333-333333333333"
const TODAY = "2026-12-29"
const CARE = (linkId = LINK) => `get /api/trainer/care/${encodeURIComponent(linkId)}`

const set = (kg: number | null, reps: number | null, kind: string | null = "WORKING") => ({ kg, reps, kind })
const pt = (over: object = {}) => ({ remaining: 13, completed: 7, nextConfirmed: null, nextPending: null, pendingCount: 0, today: [], ...over })
const person = (over: object = {}) => ({
    linkId: LINK,
    name: "하늘",
    sharing: true,
    bodyAllowed: true,
    targetsAllowed: true,
    attention: [],
    lastWorkoutDate: "2026-12-29",
    lastDietDate: "2026-12-29",
    workouts7d: 2,
    dietDays7d: 1,
    pt: pt(),
    ...over,
})
const bench = (over: object = {}) => ({
    name: "바벨 벤치프레스",
    unit: "KG",
    sets: [set(40, 10, "WARMUP"), set(72.5, 5), set(70, 6)],
    previousDate: "2026-12-22",
    previousSets: [set(40, 10, "WARMUP"), set(70, 5)],
    comparison: "EXACT",
    ...over,
})
const answer = (over: object = {}) => ({
    today: TODAY,
    days: 28,
    member: person(),
    // Out of order on purpose.
    workouts: [
        { date: "2026-12-26", shareId: "w-26", durationMinutes: 35, exercises: [{ ...bench(), name: "스쿼트", comparison: "UNKNOWN" }] },
        { date: "2026-12-29", shareId: SHARE, durationMinutes: 61, exercises: [bench()] },
    ],
    dietDays: [
        {
            date: "2026-12-29",
            kcal: 914,
            proteinG: 62,
            items: [
                { shareId: "d-2", meal: "lunch", name: "닭가슴살 비빔밥", kcal: 612, proteinG: 42 },
                { shareId: "d-1", meal: "breakfast", name: "그릭요거트와 바나나", kcal: 302, proteinG: 20 },
            ],
        },
    ],
    body: [
        { date: "2026-12-01", weightKg: 70, bodyFatPct: 20, muscleKg: null },
        { date: "2026-12-28", weightKg: 68.8, bodyFatPct: null, muscleKg: null },
    ],
    targets: { kcal: 2100, proteinG: 140 },
    ...over,
})
const SECRET = /72\.5|비빔밥|914|68\.8|2,100|하늘/
const parsed = (over: object = {}): Care => parseCare(answer(over), LINK, 28)
const fails = (error: Error) => () => {
    throw error
}

type FakeNode = {
    nodeName: string
    textContent: string
    childNodes: FakeNode[]
    parentNode: FakeNode | null
    listeners: { type: string; capture: boolean; run: (event: object) => void }[]
    getAttribute: (name: string) => string | null
    setAttribute: (name: string, value: string) => void
    appendChild: (child: FakeNode) => void
    scrollTop?: number
}
const page = () => document as unknown as { visibilityState: string; body: FakeNode; createElement: (tag: string) => FakeNode }
const all = (node: FakeNode): FakeNode[] => node.childNodes.flatMap((child) => [child, ...all(child)])
const every = (tag: string) => all(page().body).filter((node) => node.nodeName === tag)
const hrefs = () => every("A").map((node) => node.getAttribute("href"))
const pressed = (name: string) => button(name).getAttribute("aria-pressed")
const go = (href: string) => {
    address.search = href.includes("?") ? href.slice(href.indexOf("?")) : ""
    address.listeners.forEach((run) => run())
}
const open = async (href = careHref({ linkId: LINK })) => {
    go(href)
    await mount(<CareClient />)
}
async function wait(ms: number) {
    await act(async () => void vi.advanceTimersByTime(ms))
    await settle()
}
async function tab(state: "visible" | "hidden") {
    page().visibilityState = state
    await showTab()
}
async function follow(href: string) {
    const link = every("A").find((node) => node.getAttribute("href") === href)!
    const path: FakeNode[] = []
    for (let node: FakeNode | null = link; node; node = node.parentNode) path.push(node)
    const event = { type: "click", target: link, bubbles: true, button: 0, timeStamp: 0, preventDefault: () => {}, stopPropagation: () => {} }
    await act(async () => path.forEach((node) => node.listeners.forEach((item) => item.type === "click" && !item.capture && item.run(event))))
}

beforeAll(installDom)
afterAll(() => vi.unstubAllGlobals())
beforeEach(() => {
    vi.useFakeTimers({ toFake: ["Date", "setInterval", "clearInterval"], now: Date.UTC(2026, 11, 29, 1, 0) })
    resetServer()
    vi.stubEnv("NEXT_PUBLIC_TRAINER_PT_ENABLED", "true")
    vi.stubEnv("NEXT_PUBLIC_TRAINER_HELP_ENABLED", "true")
    auth.token = TOKEN
    address.search = ""
    page().visibilityState = "visible"
    Object.assign(window.history, { replaceState: (_: unknown, __: string, href: string) => go(href) })
    server["get /api/trainer/me"] = () => ({ role: "TRAINER", applicationStatus: "APPROVED" })
    server[CARE()] = ({ params }) => answer({ days: params.days })
})
afterEach(async () => {
    await unmount()
    // Nothing about the member is kept in the browser or put into an address.
    expect([...local.keys()]).toEqual(["auth-storage"])
    expect([...session.keys()]).toEqual([])
    expect(decodeURIComponent(address.search)).not.toMatch(/하늘|바다|비빔밥|914/)
    for (const config of sent) expect(`${config.method} ${config.url} ${JSON.stringify(config.params ?? null)}`).not.toMatch(/하늘|바다/)
    expect(sent.every((config) => config.method === "get")).toBe(true)
    // React uses it for missing keys, wrong nesting and updates after an unmount.
    expect(vi.mocked(console.error).mock.calls).toEqual([])
    vi.useRealTimers()
    vi.unstubAllEnvs()
    vi.restoreAllMocks()
})

describe("who gets in", () => {
    it("has no page while the trainer feature is off", () => {
        vi.stubEnv("NEXT_PUBLIC_TRAINER_ENABLED", "")
        expect(() => MemberCarePage()).toThrow("NOT_FOUND")
        vi.stubEnv("NEXT_PUBLIC_TRAINER_ENABLED", "true")
        expect(() => MemberCarePage()).not.toThrow()
    })

    it("asks a visitor to sign in, requests nothing and comes back to the same member", async () => {
        auth.token = null
        await open(careHref({ linkId: LINK, days: 90 }))
        expect(text()).toContain("로그인이 필요해요")
        expect(hrefs()).toContain(`/login?next=${encodeURIComponent(`/trainer/members/care?linkId=${LINK}&days=90`)}`)
        expect(sent).toEqual([])
    })

    it.each(["MEMBER", "ADMIN"])("asks for nobody's records as %s", async (role) => {
        server["get /api/trainer/me"] = () => ({ role, applicationStatus: "NONE" })
        await open()
        expect(text()).toContain("트레이너 계정에서 볼 수 있어요")
        expect(sent.map((config) => config.url)).toEqual(["/api/trainer/me"])
    })

    it.each(["/x", "/x?linkId=", "/x?linkId=%20", "/x?linkId=.."])("asks for nobody without a usable member: %s", async (href) => {
        await open(href)
        expect(text()).toContain("회원을 먼저 골라 주세요")
        expect(sent.map((config) => config.url)).toEqual(["/api/trainer/me"])
    })
})

describe("one member", () => {
    it("jumps directly to the latest workout or meal from the compact member header", async () => {
        await open(careHref({ linkId: LINK, date: "2026-12-26" }))
        await press("최근 식단")
        expect(address.search).toContain("show=diet")
        expect(address.search).not.toContain("date=")
        expect(text()).toContain("914kcal")
        await press("최근 운동")
        expect(address.search).toContain("show=workout")
        expect(text()).toContain("72.5kg")
        expect(text()).not.toContain("그릭요거트와 바나나")
    })

    it("shows the newest day with its workout, both meals and the shared total, without a dialog", async () => {
        await open()
        expect(sent.at(-1)).toMatchObject({ url: `/api/trainer/care/${LINK}`, params: { days: 28 } })
        expect(countOf(CARE())).toBe(1)
        expect(pressed("12월 29일 (화), 운동 1건, 식단 2건")).toBe("true")
        expect(text()).toContain("1시간 1분 · 1종목")
        expect(text()).toContain("가장 무거운 본세트 72.5kg × 5회")
        expect(text()).toContain("지난번과 비교해 무게 +2.5kg · 횟수 같음")
        expect(text()).toContain("워밍업40kg × 10회")
        expect(text()).toContain("공유된 2건 합계 914kcal · 단백질 62g")
        expect(text().indexOf("그릭요거트와 바나나")).toBeLessThan(text().indexOf("닭가슴살 비빔밥"))
        expect(text()).toContain("하루 2,100kcal · 단백질 140g")
        expect(text()).toContain("68.8kg12월 1일 (화)부터 -1.2kg")
        expect(every("DIALOG")).toEqual([])
    })

    it("shows an earlier day beside its previous record without a difference nobody confirmed", async () => {
        await open()
        await press("이전 기록 날짜")
        expect(address.search).toBe(`?linkId=${LINK}&date=2026-12-26`)
        expect(text()).toContain("스쿼트")
        expect(text()).toContain("12월 22일 (화)")
        expect(text()).toContain("같은 조건인지 확인되지 않아 차이는 계산하지 않았어요.")
        expect(text()).not.toContain("지난번과 비교해")
        expect(button("이전 기록 날짜").disabled).toBe(true)
        await press("다음 기록 날짜")
        expect(text()).toContain("바벨 벤치프레스")
    })

    it("filters by kind and moves to the closest day that has it", async () => {
        await open(careHref({ linkId: LINK, date: "2026-12-26" }))
        await press("식단")
        expect(address.search).toBe(`?linkId=${LINK}&show=diet`)
        expect(text()).toContain("닭가슴살 비빔밥")
        expect(text()).not.toMatch(/벤치프레스|스쿼트/)
        await press("운동")
        expect(text()).toContain("바벨 벤치프레스")
        expect(text()).not.toContain("비빔밥")
    })

    it("reads another period and keeps the address in step", async () => {
        await open()
        await press("90일")
        expect(address.search).toBe(`?linkId=${LINK}&days=90`)
        expect(sent.at(-1)?.params).toEqual({ days: 90 })
        expect(text()).toContain("최근 90일 요약")
        expect(pressed("90일")).toBe("true")
        expect(countOf("get /api/trainer/me")).toBe(1)
    })

    it("does not call a day outside a shorter period unshared, and finds it again", async () => {
        server[CARE()] = ({ params }) => {
            const { workouts, ...rest } = answer({ days: params.days })
            return { ...rest, workouts: params.days === 90 ? [...workouts, { ...workouts[0], date: "2026-11-10", shareId: "w-old" }] : workouts }
        }
        await open(careHref({ linkId: LINK, days: 90 }))
        await press("11월 10일 (화), 운동 1건")
        await press("28일")
        expect(text()).toContain("11월 10일 (화)은 최근 28일보다 전이라 가장 최근 날을 보여요.")
        expect(text()).not.toContain("볼 수 있는 운동이 없어")
        expect(text()).not.toContain("볼 수 있는 기록이 없어")
        await press("90일")
        expect(pressed("11월 10일 (화), 운동 1건")).toBe("true")
        expect(text()).not.toContain("가장 최근 날을 보여요")
    })

    it("lists the days in the direction of the arrows, oldest first", async () => {
        await open()
        const strip = every("BUTTON").map((node) => node.getAttribute("aria-label")).filter((label) => label?.includes("건"))
        expect(strip).toEqual(["12월 26일 (토), 운동 1건", "12월 29일 (화), 운동 1건, 식단 2건"])
    })

    it("falls back to 28 days for a period the server does not have", async () => {
        await open(`/x?linkId=${LINK}&days=365&date=2026-02-31&show=secret`)
        expect(sent.at(-1)?.params).toEqual({ days: 28 })
        expect(text()).toContain("바벨 벤치프레스")
    })

    it("drops the late answer about a period that is no longer asked for", async () => {
        const late = held()
        server[CARE()] = ({ params }) => (params.days === 90 ? late.answer() : answer({ days: params.days }))
        await open()
        await press("90일")
        expect(text()).toContain("최근 90일 기록을 불러오는 중…")
        await press("7일")
        expect(text()).toContain("최근 7일 요약")
        late.resolve(answer({ days: 90, member: person({ name: "늦은 답" }) }))
        await settle()
        expect(text()).not.toContain("늦은 답")
    })

    it("never shows one member's late answer under another", async () => {
        const late = held()
        server[CARE()] = late.answer
        server[CARE(OTHER)] = () => answer({ member: person({ linkId: OTHER, name: "바다" }), workouts: [], dietDays: [], body: [], targets: null })
        await open()
        await act(async () => go(careHref({ linkId: OTHER })))
        await settle()
        late.resolve(answer())
        await settle()
        expect(every("H1").map((node) => node.textContent)).toEqual(["바다"])
        expect(text()).not.toMatch(SECRET)
    })

    it("refuses an answer about somebody else", async () => {
        server[CARE()] = () => answer({ member: person({ linkId: OTHER }) })
        await open()
        expect(text()).toContain("회원 기록을 불러오지 못했어요")
        expect(text()).not.toMatch(SECRET)
    })

    it("encodes an opaque id exactly once, everywhere", async () => {
        const odd = "a/b c+%&#?"
        const encoded = encodeURIComponent(odd)
        server[CARE(odd)] = () => answer({ member: person({ linkId: odd }) })
        await open(careHref({ linkId: odd }))
        expect(sent.at(-1)?.url).toBe(`/api/trainer/care/${encoded}`)
        for (const path of ["/trainer/members", "/trainer/weight", "/trainer/shares", "/trainer/help", "/pt-calendar"]) {
            expect(hrefs()).toContain(`${path}?linkId=${encoded}`)
        }
    })

    it("links to a comment only for ids the coaching screen reads", async () => {
        await open()
        expect(hrefs()).toContain(`/coaching#thread=${LINK}.${SHARE}`)
        expect(hrefs().filter((href) => href?.startsWith("/coaching"))).toHaveLength(1)
        expect(commentHref(LINK, "w-26")).toBeNull()
    })
})

describe("PT", () => {
    it("keeps a waiting lesson apart from a confirmed one, with next year's date in full", async () => {
        const nextPending = { date: "2027-01-06", startTime: "15:00:00", endTime: "15:50:00", status: "PENDING" }
        server[CARE()] = () => answer({ member: person({ attention: ["PENDING_PT", "SOMETHING_NEW"], pt: pt({ nextPending, pendingCount: 1 }) }) })
        await open()
        expect(text()).toContain("잔여13회완료7회다음 확정없음수락 대기1건2027년 1월 6일 (수) 15:00~15:50")
        expect(text()).not.toContain("SOMETHING")
    })

    it("names the state of every lesson of today and what is running out", async () => {
        const at = (startTime: string, state: string) => ({ date: TODAY, startTime, endTime: "20:00", status: state })
        server[CARE()] = () => answer({ member: person({ attention: ["LOW_PT"], pt: pt({ remaining: 2, today: [at("19:00", "PENDING"), at("09:00", "CONFIRMED")] }) }) })
        await open()
        expect(text()).toContain("PT 잔여 2회")
        expect(text()).toContain("오늘 수업09:00~20:00 확정19:00~20:00 수락 대기")
    })

    it("shows neither figures nor links of a feature that is off", async () => {
        vi.stubEnv("NEXT_PUBLIC_TRAINER_PT_ENABLED", "")
        vi.stubEnv("NEXT_PUBLIC_TRAINER_HELP_ENABLED", "")
        server[CARE()] = () => answer({ member: person({ attention: ["LOW_PT", "NO_SHARED_WORKOUT_7D"] }) })
        await open()
        expect(text()).not.toContain("PT")
        expect(text()).toContain("최근 7일 공유된 운동 없음")
        expect(hrefs().some((href) => /pt-calendar|help/.test(href ?? ""))).toBe(false)
    })
})

describe("what may not be seen", () => {
    it("says only that nothing can be seen, even when an answer carried more", async () => {
        server[CARE()] = () =>
            answer({ member: person({ sharing: false, bodyAllowed: false, targetsAllowed: false, attention: ["NO_SHARED_WORKOUT_7D"] }) })
        await open()
        expect(text()).toContain("지금 볼 수 있는 기록이 없어요")
        expect(text()).toContain("회원이 신체 기록 보기를 따로 허용하면 여기에 보여요.")
        expect(text()).toContain("회원이 목표 보기를 따로 허용하면 여기에 보여요.")
        expect(text()).not.toMatch(/72\.5|비빔밥|914|68\.8|2,100|최근 7일|마지막|요약/)
    })

    it.each([
        ["the link ended", status(404), "지금은 이 회원을 볼 수 없어요"],
        ["the role was taken away", status(403), "이용 권한이 바뀌었어요"],
        ["the answer is missing", timeout(), "회원 기록을 불러오지 못했어요"],
    ])("clears everything when %s while the screen just stays open", async (_, error, message) => {
        await open()
        expect(text()).toMatch(SECRET)
        server[CARE()] = fails(error)
        await wait(RECHECK_MS)
        expect(text()).toContain(message)
        expect(text()).not.toMatch(SECRET)
        const asked = countOf(CARE())
        await wait(RECHECK_MS * 4)
        expect(countOf(CARE())).toBe(asked)
    })

    it("asks for the role again before anything else after a refusal", async () => {
        server[CARE()] = fails(status(403))
        await open()
        server["get /api/trainer/me"] = () => ({ role: "MEMBER", applicationStatus: "NONE" })
        await press("다시 확인")
        expect(text()).toContain("트레이너 계정에서 볼 수 있어요")
        expect(countOf(CARE())).toBe(1)
    })

    it("does not bring back a day whose sharing ended", async () => {
        await open(careHref({ linkId: LINK, date: "2026-12-26" }))
        expect(text()).toContain("스쿼트")
        server[CARE()] = () => answer({ workouts: [], days: 28 })
        await wait(RECHECK_MS)
        expect(text()).not.toContain("스쿼트")
        expect(text()).toContain("12월 26일 (토)에는 지금 볼 수 있는 기록이 없어 가장 최근 날을 보여요.")
        expect(buttons("12월 29일 (화), 식단 2건")).toHaveLength(1)
    })
})

describe("coming back", () => {
    const scroller = () => {
        const element = page().createElement("div")
        element.setAttribute("id", "content")
        page().body.appendChild(element)
        return element
    }

    it("shows nothing in a hidden tab, then reads again at the same place", async () => {
        const content = scroller()
        await open(careHref({ linkId: LINK, date: "2026-12-26" }))
        content.scrollTop = 640
        await tab("hidden")
        expect(text()).not.toMatch(SECRET)
        const asked = countOf(CARE())
        await wait(RECHECK_MS * 2)
        expect(countOf(CARE())).toBe(asked)
        content.scrollTop = 0
        await tab("visible")
        expect(countOf(CARE())).toBe(asked + 1)
        expect(text()).toContain("스쿼트")
        expect(content.scrollTop).toBe(640)
    })

    it("finds the member, the day and the place after another screen, once", async () => {
        let content = scroller()
        await open()
        await press("이전 기록 날짜")
        content.scrollTop = 420
        await follow(`/pt-calendar?linkId=${LINK}&date=2026-12-26`)
        await unmount()

        content = scroller()
        content.scrollTop = 0
        await mount(<CareClient />)
        expect(text()).toContain("스쿼트")
        expect(content.scrollTop).toBe(420)
        await unmount()

        content = scroller()
        content.scrollTop = 0
        await mount(<CareClient />)
        expect(content.scrollTop).toBe(0)
    })
})

describe("rules", () => {
    it.each([
        ["an unknown lesson state", { member: person({ pt: pt({ today: [{ date: TODAY, startTime: "09:00", endTime: "10:00", status: "CANCELLED" }] }) }) }],
        ["a missing permission", { member: person({ bodyAllowed: undefined }) }],
        ["another period", { days: 7 }],
        ["an amount that is text", { targets: { kcal: "2100", proteinG: null } }],
        ["a day that does not exist", { today: "2026-02-31" }],
        ["two totals for one day", { dietDays: [...answer().dietDays, ...answer().dietDays] }],
    ])("refuses %s", (_, over) => {
        expect(() => parsed(over)).toThrow("[Trainer Contract]")
    })

    it("does not name a value in an error", () => {
        expect(() => parsed({ member: person({ linkId: "someone-else" }) })).toThrow(/^\[Trainer Contract\] member\.linkId$/)
    })

    it("keeps unknown apart from zero", () => {
        const care = parsed({
            dietDays: [
                { date: "2026-12-29", kcal: null, proteinG: null, items: [{ shareId: "a", meal: null, name: "물", kcal: null, proteinG: null }] },
                { date: "2026-12-28", kcal: 0, proteinG: 10, items: [] },
                { date: "2026-12-27", kcal: null, proteinG: null, items: [] },
            ],
        })
        expect(care.dietDays.map(({ date }) => date)).toEqual(["2026-12-29", "2026-12-28"])
        expect(totalsOf(care)).toMatchObject({ workoutDays: 2, sets: 4, minutes: 96, untimed: 0, dietDays: 2, kcal: 0, proteinG: 10 })
        const trend = trendOf(care)
        expect(trend).toHaveLength(28)
        expect(trend[0]).toEqual({ date: "2026-12-02", sets: null, kcal: null, proteinG: null })
        expect(trend.slice(-2)).toEqual([
            { date: "2026-12-28", sets: null, kcal: 0, proteinG: 10 },
            { date: TODAY, sets: 2, kcal: null, proteinG: null },
        ])
    })

    it("subtracts only ordinary sets that the server calls the same", () => {
        const of = (over: object) => compare(parsed({ workouts: [{ date: TODAY, shareId: "w", durationMinutes: null, exercises: [bench(over)] }] }).workouts[0].exercises[0])
        expect(of({}).change).toBe("무게 +2.5kg · 횟수 같음")
        expect(of({ comparison: "UNKNOWN" }).change).toBeNull()
        expect(of({ comparison: "SOMETHING" }).change).toBeNull()
        // A heavier warm-up, drop set or set of unknown kind is not the top set.
        expect(of({ sets: [set(100, 1, "WARM_UP"), set(90, 3, null), set(80, 8, "DROP"), set(70, 6)] })).toEqual({ top: "가장 무거운 본세트 70kg × 6회", change: "무게 같음 · 횟수 +1회", held: null })
        expect(of({ sets: [set(null, 12)] })).toMatchObject({ top: null, change: null, held: expect.stringContaining("본세트 무게가 없어") })
        expect(of({ previousSets: [], previousDate: null })).toMatchObject({ change: null, held: null })
        // Less help is the harder set, and the word says what the number counts.
        expect(of({ unit: "ASSIST_KG", sets: [set(20, 8), set(30, 8)], previousSets: [set(25, 8)] })).toMatchObject({
            top: "보조가 가장 적은 본세트 20kg × 8회",
            change: "보조 중량 -5kg · 횟수 같음",
        })
    })

    it("sorts meals through the day, unknown ones last, and counts sets without the warm-up", () => {
        const food = (meal: string | null) => ({ shareId: "x", meal, name: "x", kcal: null, proteinG: null })
        expect(byMeal([food(null), food("snack"), food("DINNER"), food("breakfast")]).map(({ meal }) => meal)).toEqual(["breakfast", "DINNER", "snack", null])
        expect(setCount(parsed().workouts[0])).toBe(2)
        expect(daysOf(parsed(), "all").map(({ date }) => date)).toEqual([TODAY, "2026-12-26"])
        expect([signed(0.04, "kg"), signed(-1.25, "kg", 2)]).toEqual(["변화 없음", "-1.25kg"])
    })

    it("dates the last shared record only when the week was empty, and never turns unknown into none", () => {
        const of = (over: object) => recentParts(parsed({ member: person(over) }).member, TODAY)
        expect(of({})).toEqual(["운동 2회", "식단 1일"])
        expect(of({ workouts7d: 0, lastWorkoutDate: "2025-12-01", dietDays7d: 0, lastDietDate: null })).toEqual(["운동 없음, 마지막 2025년 12월 1일 (월)", "식단 0일"])
        expect(of({ workouts7d: null, dietDays7d: null })).toEqual([])
    })

    it("reads back every address it writes", () => {
        const view = { linkId: "a/b c+%&#?", days: 7, show: "diet", date: "2026-12-26" } as const
        const href = careHref(view)
        expect(readView(new URLSearchParams(href.slice(href.indexOf("?"))))).toEqual(view)
        expect(careHref({ linkId: null })).toBe("/trainer/members/care")
    })
})
