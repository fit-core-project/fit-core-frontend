import { act, type ReactNode } from "react"
import { renderToStaticMarkup } from "react-dom/server"
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest"
import MembersClient from "@/app/trainer/members/MembersClient"
import { MemberPanel } from "@/app/trainer/MemberPanel"
import { roleLinks } from "@/app/trainer/roleLinks"
import SharesClient from "@/app/trainer/shares/SharesClient"
import { TrainerPanel } from "@/app/trainer/TrainerPanel"
import WeightPage from "@/app/trainer/weight/page"
import WeightClient from "@/app/trainer/weight/WeightClient"
import { RECHECK_MS } from "@/app/trainer/weight/WeightPanel"
import {
    bodiesOf,
    button,
    buttons,
    countOf,
    held,
    installDom,
    local,
    ME,
    mount,
    press,
    resetServer,
    sent,
    server,
    settle,
    showTab,
    status,
    text,
    timeout,
    TOKEN,
    typeInto,
    unmount,
} from "./flow-harness"

/* The weight screens as a user meets them: real page, real components, real axios instance. Only the network is replaced. */

const auth = vi.hoisted(() => ({ token: null as string | null, isLoading: false, user: { email: "me@example.invalid" }, logout: vi.fn() }))
vi.mock("next/navigation", () => ({
    useRouter: () => ({ push: () => {}, replace: () => {}, back: () => {} }),
    notFound: () => {
        throw new Error("NOT_FOUND")
    },
}))
vi.mock("next/link", () => ({
    default: ({ href, children, "aria-label": label }: { href: string; children: ReactNode; "aria-label"?: string }) => (
        <a href={href} aria-label={label}>
            {children}
        </a>
    ),
}))
vi.mock("sonner", () => ({ toast: Object.assign(vi.fn(), { success: vi.fn(), error: vi.fn(), warning: vi.fn(), info: vi.fn() }) }))
vi.mock("@/store/authStore", () => ({
    useAuthStore: Object.assign((selector: (state: typeof auth) => unknown) => selector(auth), { getState: () => auth }),
}))
vi.mock("recharts", () => {
    const Nothing = () => null
    return { CartesianGrid: Nothing, Line: Nothing, LineChart: Nothing, ResponsiveContainer: Nothing, Tooltip: Nothing, XAxis: Nothing, YAxis: Nothing }
})

const NOW = Date.UTC(2026, 11, 29, 1, 0) // 2026-12-29, 10:00 in Korea
const LINKS = "get /api/trainer/links"
const SHARING = "get /api/weight/sharing"
const PUT_SHARING = "put /api/weight/sharing"
const CONSENT = "get /api/weight/analytics-consent"
const PUT_CONSENT = "put /api/weight/analytics-consent"
const MINE = "get /api/weight/prescriptions"
/** The link id is what the weight API knows the member by (WEIGHT-links.md). */
const of = (linkId: string, what = "prescriptions") => `get /api/weight/members/${linkId}/${what}`
const PUT_BENCH = "put /api/weight/members/link-a/prescriptions/bench"
const DELETE_BENCH = "delete /api/weight/members/link-a/prescriptions/bench"

const link = (linkId: string, partnerAlias: string) => ({ linkId, partnerAlias, createdAt: "2026-12-01T03:00:00Z" })
const HANEUL = link("link-a", "하늘")
const BADA = link("link-b", "바다")
const BENCH = {
    exerciseId: "bench",
    weightKg: 62.5,
    fixed: true,
    maxWeightKg: 70,
    unitKg: 2.5,
    minReps: 6,
    maxReps: 8,
    targetRir: 2,
    deloadUntil: "2027-01-05",
    deloadPercent: 10,
    note: "천천히 내려요",
}
const result = (over: object = {}) => ({
    recommendationId: "r-1",
    exerciseId: "bench",
    decision: "MODIFIED",
    recommendedWeightKg: 60,
    actualWeightKg: 57.5,
    actualReps: 8,
    actualRir: 1,
    failed: false,
    formIssue: false,
    pain: true,
    setType: "WORKING",
    recordedAt: "2026-12-28T03:00:00Z",
    ...over,
})
const fails = (error: Error) => () => {
    throw error
}
const weightRequests = () => sent.map((config) => `${config.method} ${config.url}`).filter((request) => request.includes("/api/weight"))
const writes = () => sent.filter((config) => config.method !== "get").map((config) => `${config.method} ${config.url}`)

/* ---------- what the shared harness has no word for ---------- */

type Heard = { type: string; capture: boolean; run: (event: object) => void }
type FakeNode = {
    nodeName: string
    textContent: string
    childNodes: FakeNode[]
    parentNode: FakeNode | null
    listeners: Heard[]
    value: string
    checked?: boolean
    disabled?: boolean
    getAttribute: (name: string) => string | null
}
const page = () => document as unknown as FakeNode & { visibilityState: string; body: FakeNode; focused: FakeNode | null }
const browser = () => window as unknown as { listeners: Heard[]; location: { hash: string; search: string } }
const all = (node: FakeNode): FakeNode[] => node.childNodes.flatMap((child) => [child, ...all(child)])
const every = (tag: string) => all(page().body).filter((node) => node.nodeName === tag)
const hrefs = () => every("A").map((node) => node.getAttribute("href"))

/** `times` events land before React can render in between, like a double tap. */
async function fire(target: FakeNode, type: string, times = 1) {
    const path: FakeNode[] = []
    for (let node: FakeNode | null = target; node; node = node.parentNode) path.push(node)
    const event = { type, target, bubbles: true, button: 0, timeStamp: 0, defaultPrevented: false, preventDefault: () => {}, stopPropagation: () => {} }
    const run = (nodes: FakeNode[], capture: boolean) =>
        nodes.forEach((node) => [...node.listeners].forEach((item) => item.type === type && item.capture === capture && item.run(event)))
    await act(async () => {
        for (let i = 0; i < times; i++) {
            run([...path].reverse(), true)
            run(path, false)
        }
    })
    await settle()
}

const boxes = () => every("INPUT").filter((node) => node.getAttribute("type") === "checkbox" || (node as unknown as { type: string }).type === "checkbox")
async function tick(label: string) {
    const box = every("LABEL").filter((node) => node.textContent.includes(label)).flatMap(all).find((node) => node.nodeName === "INPUT")
    if (!box || box.disabled) throw new Error(`cannot tick "${label}" on: ${text()}`)
    box.checked = !box.checked
    await fire(box, "click")
}
/** The save button of the only form. */
async function submit(times = 1) {
    if (button("처방 저장").disabled) throw new Error("the save button is disabled")
    await fire(every("FORM")[0], "submit", times)
}
async function tab(state: "visible" | "hidden") {
    page().visibilityState = state
    await showTab()
}
async function wait(ms: number) {
    await act(async () => void vi.advanceTimersByTime(ms))
    await settle()
}
async function emit(type: string, init: object = {}) {
    await act(async () => browser().listeners.filter((item) => item.type === type).forEach((item) => item.run({ type, ...init })))
    await settle()
}
/** The whole label of the chip for a person: the connection time is part of it. */
const member = (name: string) => every("BUTTON").map((node) => node.textContent).find((label) => label.startsWith(`${name} · `))!

beforeAll(installDom)
afterAll(() => vi.unstubAllGlobals())
beforeEach(() => {
    vi.useFakeTimers({ toFake: ["Date", "setInterval", "clearInterval"], now: NOW })
    resetServer()
    auth.token = TOKEN
    page().visibilityState = "visible"
    browser().location.hash = ""
    browser().location.search = ""
    server["get /api/exercises/catalog"] = () => [
        { id: "bench", nameKr: "벤치프레스", nameEn: "Bench Press" },
        { id: "squat", nameKr: "스쿼트", nameEn: "Squat" },
    ]
})
afterEach(async () => {
    await unmount()
    // The people behind the ids are named in no request of any test, and nothing is kept in the browser.
    for (const config of sent) expect(`${config.url} ${JSON.stringify(config.data ?? null)}`).not.toMatch(/하늘|바다|example\.invalid/)
    expect([...local.keys()]).toEqual(["auth-storage"])
    // The harness mutes this one. React uses it for missing keys, wrong nesting and updates after an unmount.
    expect(vi.mocked(console.error).mock.calls).toEqual([])
    vi.useRealTimers()
    vi.unstubAllEnvs()
    vi.restoreAllMocks()
})

describe("who gets in", () => {
    it("has no page while the trainer feature is off", () => {
        vi.stubEnv("NEXT_PUBLIC_TRAINER_ENABLED", "")
        expect(() => WeightPage()).toThrow("NOT_FOUND")
        vi.stubEnv("NEXT_PUBLIC_TRAINER_ENABLED", "true")
        expect(() => WeightPage()).not.toThrow()
    })

    it("asks a visitor to sign in and requests nothing", async () => {
        auth.token = null
        await mount(<WeightClient />)
        expect(text()).toContain("로그인이 필요해요")
        expect(hrefs().some((href) => href?.startsWith("/login"))).toBe(true)
        expect(sent).toEqual([])
    })

    it("asks an administrator's account for nobody's weights", async () => {
        server["get /api/trainer/me"] = () => ({ role: "ADMIN", applicationStatus: "NONE" })
        await mount(<WeightClient />)
        expect(text()).toContain("관리자 계정이에요")
        expect(sent.map((config) => config.url)).toEqual(["/api/trainer/me"])
    })
})

describe("trainer", () => {
    beforeEach(() => {
        server["get /api/trainer/me"] = () => ({ role: "TRAINER", applicationStatus: "APPROVED" })
        server[LINKS] = () => [HANEUL, BADA]
        server[of("link-a")] = () => [BENCH]
        server[of("link-a", "feedback")] = () => [result()]
        server[of("link-a", "equipment")] = () => []
        server[of("link-b")] = () => []
        server[of("link-b", "feedback")] = () => []
        server[of("link-b", "equipment")] = () => []
    })
    const open = async (name = "하늘") => {
        await mount(<WeightClient />)
        await press(member(name))
    }

    it("asks for nobody's weights until a member is picked, and then only for that one", async () => {
        await mount(<WeightClient />)
        expect(weightRequests()).toEqual([])
        await press(member("하늘"))
        expect(weightRequests().sort()).toEqual([
            "get /api/weight/members/link-a/equipment",
            "get /api/weight/members/link-a/feedback",
            "get /api/weight/members/link-a/prescriptions",
        ])
        expect(text()).toContain("62.5kg 고정")
        expect(text()).toContain("최대 70kg · 6~8회 · RIR 2 · 2.5kg 단위")
        expect(text()).toContain("디로드 2027년 1월 5일까지 · 10% 줄이기")
        expect(text()).toContain("추천 60kg → 실제 57.5kg-2.5kg")
        expect(text()).toContain("통증 있었음")
    })

    it("opens the care hub selection after verifying this trainer's live links", async () => {
        browser().location.search = "?linkId=link-b"
        await mount(<WeightClient />)
        expect(weightRequests().length).toBeGreaterThan(0)
        expect(weightRequests().every((request) => request.includes("/members/link-b/"))).toBe(true)
        expect(text()).toContain("회원 기록으로 돌아가기")
    })

    it.each(["?linkId=link-old", "?linkId=link-b&linkId=link-a"])("ignores an untrusted or ambiguous care link %s", async (search) => {
        browser().location.search = search
        await mount(<WeightClient />)
        expect(weightRequests()).toEqual([])
        expect(text()).not.toContain("회원 기록으로 돌아가기")
    })

    it("opens the member the list linked to", async () => {
        browser().location.hash = "#member=link-b"
        await mount(<WeightClient />)
        expect(weightRequests().every((request) => request.includes("/members/link-b/"))).toBe(true)
        expect(text()).toContain("아직 처방이 없어요")
    })

    it("prefers the member in the query to the hash of an earlier one", async () => {
        browser().location.search = "?linkId=link-b"
        browser().location.hash = "#member=link-a"
        await mount(<WeightClient />)
        expect(weightRequests().length).toBeGreaterThan(0)
        expect(weightRequests().every((request) => request.includes("/members/link-b/"))).toBe(true)
    })

    it("asks for nobody when the linked member's connection has ended", async () => {
        browser().location.hash = "#member=link-old"
        await mount(<WeightClient />)
        expect(text()).toContain("이 회원과의 연결이 끝났어요")
        expect(weightRequests()).toEqual([])
    })

    it("keeps the other members when one does not share", async () => {
        server[of("link-a")] = fails(status(403))
        server[of("link-a", "feedback")] = fails(status(404))
        server[of("link-a", "equipment")] = fails(status(404))
        await open()
        expect(text()).toContain("지금은 볼 수 없어요")
        expect(buttons("운동 골라 처방하기")).toHaveLength(0)
        await press(member("바다"))
        expect(text()).toContain("아직 처방이 없어요")
    })

    it("clears figures and draft when sharing ends while the screen just stays open", async () => {
        await open()
        await press("벤치프레스 처방 수정")
        await typeInto("상한 무게", "77")
        for (const what of ["prescriptions", "feedback", "equipment"]) server[of("link-a", what)] = fails(status(403))
        await wait(RECHECK_MS)
        expect(text()).toContain("지금은 볼 수 없어요")
        expect(text()).not.toMatch(/62\.5|57\.5|벤치프레스|천천히/)
        expect(every("INPUT")).toEqual([])

        // Shared again: what the server has, not what was typed back then.
        server[of("link-a")] = () => [BENCH]
        server[of("link-a", "feedback")] = () => []
        server[of("link-a", "equipment")] = () => []
        await press("다시 확인")
        expect(text()).toContain("62.5kg 고정")
        expect(every("FORM")).toEqual([])
    })

    it("does not go on showing what it could not confirm, and does not keep asking by itself", async () => {
        await open()
        server[of("link-a")] = fails(timeout())
        await wait(RECHECK_MS)
        expect(text()).toContain("처방을 불러오지 못했어요")
        expect(text()).not.toMatch(/62\.5|57\.5/)
        const asked = countOf(of("link-a"))
        await wait(RECHECK_MS * 4)
        expect(countOf(of("link-a"))).toBe(asked)
    })

    it("shows and asks nothing in a hidden tab, and keeps the draft for the way back", async () => {
        await open()
        await press("벤치프레스 처방 수정")
        await typeInto("상한 무게", "77")
        await tab("hidden")
        expect(text()).not.toMatch(/57\.5|천천히/)
        expect(every("INPUT")).toEqual([])
        const asked = sent.length
        await wait(RECHECK_MS * 4)
        expect(sent).toHaveLength(asked)
        await tab("visible")
        await submit()
        expect(bodiesOf(PUT_BENCH)).toEqual([expect.objectContaining({ maxWeightKg: 77, weightKg: 62.5 })])
    })

    it("drops an answer about one member that arrives after the other was picked", async () => {
        const late = held()
        server[of("link-a")] = late.answer
        await open()
        await press(member("바다"))
        late.resolve([BENCH])
        await settle()
        expect(text()).toContain("아직 처방이 없어요")
        expect(text()).not.toContain("62.5kg")
    })

    it("shows nothing of an answer that arrives in a hidden tab", async () => {
        const late = held()
        server[of("link-a")] = late.answer
        await open()
        await tab("hidden")
        late.resolve([BENCH])
        await settle()
        expect(text()).not.toMatch(/62\.5|천천히/)
    })

    it("does not let a read from before a save undo it", async () => {
        await open()
        await press("벤치프레스 처방 수정")
        await typeInto("처방 무게", "65")
        const old = held()
        server[of("link-a")] = old.answer
        await wait(RECHECK_MS)
        server[PUT_BENCH] = () => {
            server[of("link-a")] = () => [{ ...BENCH, weightKg: 65 }]
            return { ...BENCH, weightKg: 65 }
        }
        await submit()
        old.resolve([BENCH])
        await settle()
        expect(text()).toContain("65kg 고정")
        expect(text()).not.toContain("62.5kg 고정")
    })

    it("saves everything in one request, also on a double tap", async () => {
        const answer = held()
        server[PUT_BENCH] = answer.answer
        await open()
        await press("벤치프레스 처방 수정")
        await typeInto("처방 무게", "65")
        await submit(2)
        expect(button("처방 저장").disabled).toBe(true)
        server[of("link-a")] = () => [{ ...BENCH, weightKg: 65 }]
        answer.resolve({ ...BENCH, weightKg: 65 })
        await settle()
        const { exerciseId, ...body } = BENCH
        expect(exerciseId).toBe("bench")
        expect(bodiesOf(PUT_BENCH)).toEqual([{ ...body, weightKg: 65 }])
        expect(text()).toContain("처방을 저장했어요")
        expect(text()).toContain("65kg 고정")
    })

    it("explains what is wrong and sends nothing", async () => {
        await open()
        await press("벤치프레스 처방 수정")
        await typeInto("처방 무게", "90")
        await submit()
        expect(text()).toContain("상한은 무게보다 작을 수 없어요")
        expect(writes()).toEqual([])
    })

    it("prescribes a new exercise from the list, starting from empty fields", async () => {
        const PUT_SQUAT = "put /api/weight/members/link-a/prescriptions/squat"
        server[PUT_SQUAT] = (config) => ({ exerciseId: "squat", ...JSON.parse(config.data as string) })
        await open()
        await press("운동 골라 처방하기")
        await typeInto("운동 찾기", "스쿼")
        await press("스쿼트Squat")
        expect(every("INPUT").map((node) => node.value).filter(Boolean)).toEqual([])
        await typeInto("상한 무게", "80")
        await typeInto("최소 횟수", "5")
        await submit()
        expect(bodiesOf(PUT_SQUAT)).toEqual([
            {
                weightKg: null,
                fixed: false,
                maxWeightKg: 80,
                unitKg: null,
                minReps: 5,
                maxReps: null,
                targetRir: null,
                deloadUntil: null,
                deloadPercent: null,
                note: null,
            },
        ])
        // What is typed into the search never leaves the page.
        expect(sent.some((config) => /스쿼/.test(decodeURIComponent(`${config.url}${JSON.stringify(config.params ?? "")}`)))).toBe(false)
    })

    it("never repeats a save without an answer, and finds out by reading whether it arrived", async () => {
        server[PUT_BENCH] = () => {
            server[of("link-a")] = () => [{ ...BENCH, weightKg: 65 }]
            throw timeout()
        }
        await open()
        await press("벤치프레스 처방 수정")
        await typeInto("처방 무게", "65")
        await submit()
        expect(text()).toContain("저장됐는지 확인하지 못했어요")
        expect(text()).toContain("적은 내용이 이미 저장돼 있어요")
        await wait(RECHECK_MS * 4)
        expect(countOf(PUT_BENCH)).toBe(1)
    })

    it("does not call it saved when the answer is about another exercise", async () => {
        server[PUT_BENCH] = () => ({ ...BENCH, exerciseId: "squat", weightKg: 999 })
        await open()
        await press("벤치프레스 처방 수정")
        await submit()
        expect(text()).toContain("저장됐는지 확인하지 못했어요")
        expect(text()).not.toMatch(/처방을 저장했어요|999/)
    })

    it("warns before writing over what changed in the meantime", async () => {
        await open()
        await press("벤치프레스 처방 수정")
        await typeInto("처방 무게", "65")
        server[of("link-a")] = () => [{ ...BENCH, note: "다른 기기에서" }]
        await wait(RECHECK_MS)
        expect(text()).toContain("편집하는 동안 이 처방이 바뀌었어요")
        expect(writes()).toEqual([])
    })

    it("closes the form when a save is refused because sharing ended", async () => {
        await open()
        await press("벤치프레스 처방 수정")
        for (const what of ["prescriptions", "feedback", "equipment"]) server[of("link-a", what)] = fails(status(404))
        server[PUT_BENCH] = fails(status(404))
        await submit()
        expect(countOf(PUT_BENCH)).toBe(1)
        expect(text()).toContain("지금은 볼 수 없어요")
        expect(text()).not.toMatch(/62\.5|천천히/)
    })

    it("deletes once, after a confirmation", async () => {
        server[DELETE_BENCH] = () => {
            server[of("link-a")] = () => []
            return ""
        }
        await open()
        await press("벤치프레스 처방 지우기")
        expect(text()).toContain("이 처방을 지울까요?")
        expect(writes()).toEqual([])
        await press("처방 지우기", 2)
        expect(writes()).toEqual(["delete /api/weight/members/link-a/prescriptions/bench"])
        expect(text()).toContain("처방을 지웠어요")
        expect(text()).toContain("아직 처방이 없어요")
    })

    it("keeps the prescriptions when only the results cannot be read", async () => {
        server[of("link-a", "feedback")] = fails(status(404))
        await open()
        expect(text()).toContain("62.5kg 고정")
        expect(text()).toContain("실제 기록을 볼 수 없어요")
        // One more look at the prescriptions, not a loop.
        expect(countOf(of("link-a"))).toBe(2)
        expect(countOf(of("link-a", "feedback"))).toBe(1)
    })

    it("shows only shared machines, and no id of an exercise it cannot name", async () => {
        const machine = { gymName: "강남점", alias: "체스트 프레스", exerciseId: "bench", unitKg: 5, weightsKg: [5, 10] }
        server[of("link-a")] = () => [{ ...BENCH, exerciseId: "x-9f" }]
        server[of("link-a", "equipment")] = () => [
            { ...machine, id: "e-1", sharedWithTrainer: true },
            { ...machine, id: "e-2", alias: "비밀 머신", sharedWithTrainer: false },
        ]
        await open()
        expect(text()).toContain("강남점 · 체스트 프레스")
        expect(text()).toContain("이름을 확인하지 못한 운동")
        expect(text()).not.toMatch(/비밀 머신|x-9f/)
        expect(hrefs()).toContain("/my/equipment")
    })

    it("forgets everything when another tab signs in as someone else, also a late answer", async () => {
        await open()
        const late = held()
        server[of("link-a")] = late.answer
        await press("무게 처방 새로고침")
        const other = `${TOKEN.split(".")[0]}.${Buffer.from(JSON.stringify({ sub: "other@example.invalid", auth: "ROLE_USER" })).toString("base64url")}.sig`
        local.set("auth-storage", JSON.stringify({ state: { token: other } }))
        await emit("storage", { key: "auth-storage" })
        late.resolve([BENCH])
        await settle()
        expect(text()).toContain("로그인한 계정이 바뀌었어요")
        expect(text()).not.toMatch(/하늘|62\.5|57\.5/)
        expect(ME).not.toBe("other@example.invalid")
    })

    it("holds nothing for the back button to bring back", async () => {
        await open()
        server[of("link-a")] = fails(status(403))
        await emit("pagehide", { persisted: true })
        expect(text()).not.toMatch(/62\.5|57\.5/)
    })
})

describe("member", () => {
    beforeEach(() => {
        server[LINKS] = () => [HANEUL]
        server[SHARING] = () => OFF
        server[CONSENT] = () => ({ enabled: false })
        server[MINE] = () => [BENCH]
    })
    const AGREE = "하늘 트레이너에게 제공하는 데 동의해요"
    /** `trainerId` in an answer is an account id. The screens must not take it for a link id. */
    const ON = { enabled: true, trainerId: "account-1", linkId: "link-a" }
    const OFF = { enabled: false, trainerId: null, linkId: null }
    const on = () => {
        server[SHARING] = () => ON
    }

    it("shares nothing by default and asks for nothing that needs a yes", async () => {
        await mount(<WeightClient />)
        expect(boxes().every((box) => !box.checked)).toBe(true)
        expect(button("무게 공유 켜기").disabled).toBe(true)
        expect(button("추천 분석 켜기").disabled).toBe(true)
        // Everything a trainer's screen shows is named before the yes.
        for (const named of ["통증처럼 건강과 관련된 내용도 들어 있어요", "운동 이름", "멈춘 이유", "켜기 전에 남긴 최근 기록도", "앱의 추천 무게도 그 처방에 맞춰"]) {
            expect(text()).toContain(named)
        }
        expect(weightRequests().sort()).toEqual(["get /api/weight/analytics-consent", "get /api/weight/sharing"])
    })

    it("starts sharing only after the box is ticked, with the named trainer, and leaves the other consent alone", async () => {
        server[PUT_SHARING] = () => {
            on()
            return ON
        }
        await mount(<WeightClient />)
        await tick(AGREE)
        expect(writes()).toEqual([])
        await press("무게 공유 켜기", 2)
        expect(bodiesOf(PUT_SHARING)).toEqual([{ enabled: true, trainerId: "link-a" }])
        expect(text()).toContain("하늘 트레이너가 내 무게 기록을 볼 수 있어요")
        expect(text()).toContain("62.5kg 고정")
        expect(countOf(PUT_CONSENT)).toBe(0)
        expect(button("추천 분석 켜기").disabled).toBe(true)
    })

    it("asks again whom to share with when the connection agreed to has ended", async () => {
        server[PUT_SHARING] = fails(status(404))
        await mount(<WeightClient />)
        await tick(AGREE)
        server[LINKS] = () => [BADA]
        await press("무게 공유 켜기")
        expect(bodiesOf(PUT_SHARING)).toEqual([{ enabled: true, trainerId: "link-a" }])
        expect(text()).toContain("트레이너와의 연결이 바뀌었을 수 있어요")
        expect(text()).toContain("바다 트레이너에게 보이게 될 내용")
        // The yes was for someone else.
        expect(button("무게 공유 켜기").disabled).toBe(true)
        expect(boxes().every((box) => !box.checked)).toBe(true)
    })

    it("does not call it done when the answer names someone else", async () => {
        server[LINKS] = () => [HANEUL, BADA]
        const wrong = { ...ON, linkId: "link-b" }
        server[PUT_SHARING] = () => {
            server[SHARING] = () => wrong
            return wrong
        }
        await mount(<WeightClient />)
        await press(member("하늘"))
        await tick(AGREE)
        await press("무게 공유 켜기")
        expect(text()).not.toContain("무게 공유를 켰어요")
        expect(text()).toContain("바다 트레이너가 내 무게 기록을 볼 수 있어요")
    })

    it("names nobody when the server does not say who, and can still be stopped", async () => {
        server[LINKS] = () => [HANEUL, BADA]
        server[SHARING] = () => ({ enabled: true, trainerId: "account-1" })
        server[PUT_SHARING] = () => OFF
        await mount(<WeightClient />)
        expect(text()).toContain("연결된 트레이너 한 명이 내 무게 기록을 볼 수 있어요")
        await press("무게 공유 끄기")
        expect(bodiesOf(PUT_SHARING)).toEqual([{ enabled: false }])
    })

    it("starts with an empty box for each trainer", async () => {
        server[LINKS] = () => [HANEUL, BADA]
        await mount(<WeightClient />)
        expect(buttons("무게 공유 켜기")).toHaveLength(0)
        await press(member("하늘"))
        await tick(AGREE)
        await press(member("바다"))
        expect(button("무게 공유 켜기").disabled).toBe(true)
        expect(text()).toContain("바다 트레이너에게 보이게 될 내용")
    })

    it("stops with one tap and hides the prescriptions at once", async () => {
        on()
        const answer = held()
        server[PUT_SHARING] = answer.answer
        await mount(<WeightClient />)
        expect(text()).toContain("62.5kg 고정")
        await press("무게 공유 끄기", 2)
        expect(text()).not.toContain("62.5kg")
        server[SHARING] = () => OFF
        answer.resolve(OFF)
        await settle()
        expect(bodiesOf(PUT_SHARING)).toEqual([{ enabled: false }])
        expect(text()).toContain("무게 공유를 껐어요")
        expect(boxes().every((box) => !box.checked)).toBe(true)
    })

    it("never says it is off without an answer", async () => {
        on()
        server[PUT_SHARING] = fails(timeout())
        await mount(<WeightClient />)
        await press("무게 공유 끄기")
        expect(text()).toContain("아직 트레이너에게 보일 수 있어요")
        expect(text()).toContain("공유 중")
        expect(text()).not.toContain("무게 공유를 껐어요")
        expect(button("무게 공유 끄기").disabled).toBe(false)
        expect(countOf(PUT_SHARING)).toBe(1)
    })

    it("can stop although the state could not be read", async () => {
        server[SHARING] = fails(status(500))
        server[PUT_SHARING] = () => OFF
        await mount(<WeightClient />)
        expect(text()).toContain("공유 상태를 확인하지 못했어요")
        server[SHARING] = () => OFF
        await press("무게 공유 끄기")
        expect(bodiesOf(PUT_SHARING)).toEqual([{ enabled: false }])
        expect(text()).toContain("무게 공유를 껐어요")
        expect(button("무게 공유 켜기").disabled).toBe(true)
    })

    it("says that a workout has to be shared first, and stays off", async () => {
        server[PUT_SHARING] = fails(status(409, { code: "WEIGHT_WORKOUT_SHARE_REQUIRED" }))
        await mount(<WeightClient />)
        await tick(AGREE)
        await press("무게 공유 켜기")
        expect(text()).toContain("이 트레이너에게 운동 기록을 먼저 공유해야 켤 수 있어요")
        expect(text()).not.toContain("WEIGHT_WORKOUT")
        expect(hrefs()).toContain("/trainer/shares")
        expect(text()).not.toContain("공유 중")
    })

    it("reads the member's own analysis only after a yes of its own", async () => {
        server[PUT_CONSENT] = () => {
            server[CONSENT] = () => ({ enabled: true })
            return { enabled: true }
        }
        server["get /api/weight/analytics"] = () => ({
            count: 12,
            adopted: 7,
            modified: 3,
            rejected: 2,
            targetMet: 8,
            tooLight: 1,
            tooHeavy: 2,
            failures: 1,
            meanAbsoluteErrorKg: 1.25,
            byEquipment: [
                { equipmentId: "e-1", count: 9, meanAbsoluteErrorKg: 0.75 },
                { equipmentId: "e-secret", count: 3, meanAbsoluteErrorKg: null },
            ],
        })
        // The member's own machine: its name shows here whether or not a trainer may see it.
        server["get /api/weight/equipment"] = () => [{ id: "e-1", gymName: "강남점", alias: "체스트 프레스", exerciseId: "bench", sharedWithTrainer: false }]
        await mount(<WeightClient />)
        expect(countOf("get /api/weight/analytics") + countOf("get /api/weight/equipment")).toBe(0)
        await tick("내 추천 결과를 분석하는 데 동의해요")
        await press("추천 분석 켜기")
        expect(bodiesOf(PUT_CONSENT)).toEqual([{ enabled: true }])
        expect(countOf(PUT_SHARING)).toBe(0)
        expect(text()).toContain("결과를 남긴 추천 12건 기준이에요")
        expect(text()).toContain("추천과 실제 무게의 평균 차이 1.25kg")
        expect(text()).toContain("강남점 · 체스트 프레스0.75kg · 9건")
        expect(text()).toContain("이름을 확인하지 못한 장비비교할 기록 없음 · 3건")
        expect(text()).not.toContain("e-secret")

        server[PUT_CONSENT] = () => {
            server[CONSENT] = () => ({ enabled: false })
            return { enabled: false }
        }
        await press("추천 분석 끄기")
        expect(text()).toContain("추천 분석을 껐어요")
        expect(text()).not.toContain("12건")
    })

    it("leaves the rest of the page alone when the weight service is not there yet", async () => {
        server[SHARING] = fails(status(404))
        server[CONSENT] = fails(status(404))
        await mount(<WeightClient />)
        expect(text()).toContain("운동과 기록은 그대로 쓸 수 있어요")
        expect(text()).not.toMatch(/\dkg/)
        expect(hrefs()).toEqual(expect.arrayContaining(["/trainer", "/trainer/shares"]))
    })
})

describe("the way in", () => {
    it("is on the connection screen of both sides and not in the MyPage menu", () => {
        const none = () => {}
        expect(renderToStaticMarkup(<MemberPanel accountId={ME} onForbidden={none} />)).toContain('href="/trainer/weight"')
        expect(renderToStaticMarkup(<TrainerPanel accountId={ME} onForbidden={none} />)).toContain('href="/trainer/weight"')
        for (const role of ["MEMBER", "TRAINER", "ADMIN"] as const) {
            expect(JSON.stringify(roleLinks({ role }))).not.toContain("/trainer/weight")
        }
    })

    it("is on the sharing screen, for a member as the place to agree", async () => {
        server[LINKS] = () => [HANEUL]
        server["get /api/trainer/shares"] = () => []
        await mount(<SharesClient />)
        expect(hrefs()).toContain("/trainer/weight")
        expect(text()).toContain("무게 공유 관리하기")
    })

    it("is on the row of every connected member, and of nobody else", async () => {
        const row = (applicationId: string, linkId: string | null, partnerAlias: string, state = "ACTIVE") => ({
            applicationId,
            status: state,
            partnerAlias,
            linkId,
            createdAt: "2026-12-01T03:00:00Z",
        })
        server["get /api/trainer/me"] = () => ({ role: "TRAINER", applicationStatus: "APPROVED" })
        server["get /api/trainer/members"] = () => [row("a-1", "link-a", "하늘"), row("a-2", "link-b", "바다"), row("a-3", null, "강", "PENDING")]
        server["get /api/trainer/members/capacity"] = () => ({ maxMembers: 10, activeCount: 2, remaining: 8 })
        await mount(<MembersClient />)
        await press("전체 3")
        // The menu also leads to the screen itself, for nobody in particular.
        expect(hrefs().filter((href) => href?.startsWith("/trainer/weight#"))).toEqual(["/trainer/weight#member=link-a", "/trainer/weight#member=link-b"])
        // The list itself asks for no weights. What members share comes in one answer, not in one per member.
        expect(sent.map((config) => config.url).sort()).toEqual([
            "/api/trainer/care",
            "/api/trainer/me",
            "/api/trainer/members",
            "/api/trainer/members/capacity",
            "/api/trainer/relationships",
            "/api/v1/invitations",
        ])
    })
})
