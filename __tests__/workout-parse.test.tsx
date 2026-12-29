import type { ReactNode } from "react"
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest"
import QuickLogPage from "@/app/ai_quicklog/page"
import WorkoutParsePage from "@/app/ai_quicklog/workout/page"
import { parseWorkoutLog } from "@/utils/workoutParse"
import {
    allowance,
    bodiesOf,
    BUDGET,
    button,
    buttons,
    countOf,
    fieldValue,
    held,
    installDom,
    inTurn,
    local,
    mount,
    press,
    readiness,
    READINESS,
    render,
    resetServer,
    sent,
    server,
    session,
    settle,
    status,
    text,
    timeout,
    TOKEN,
    type,
    unmount,
} from "./flow-harness"

/* The workout sentence screen: one press is one paid request, its answer is only shown, and nothing is ever saved. */

const nav = vi.hoisted(() => ({ push: vi.fn(), back: vi.fn(), replace: vi.fn() }))
const auth = vi.hoisted(() => ({ token: null as string | null, isLoading: false, user: null, logout: vi.fn() }))
vi.mock("next/navigation", () => ({ useRouter: () => nav }))
vi.mock("next/image", () => ({ default: () => null }))
vi.mock("next/link", () => ({
    default: ({ href, children }: { href: string; children: ReactNode }) => (
        <a href={href}>
            {children}[{href}]
        </a>
    ),
}))
vi.mock("sonner", () => ({ toast: Object.assign(vi.fn(), { success: vi.fn(), error: vi.fn(), warning: vi.fn(), info: vi.fn() }) }))
vi.mock("@/store/authStore", () => ({
    useAuthStore: Object.assign((selector: (state: typeof auth) => unknown) => selector(auth), { getState: () => auth }),
}))

const PARSE = "post /api/ai/parse-log"
const INPUT = "workout-parse-input"
const SEND = "운동 분석 보내기"
const answer = (workout_logs: unknown = [{ exercise_name: "벤치프레스", weight_kg: 60, sets: 3, reps: 10 }], patch: object = {}) => ({
    workout_logs,
    diet_logs: [],
    overall_summary: "기록을 저장했어요. 세부 분석은 잠시 후 다시 시도해 주세요.",
    ...patch,
})

beforeAll(installDom)
afterAll(() => vi.unstubAllGlobals())
beforeEach(() => {
    resetServer()
    auth.token = TOKEN
    server["get /api/nutrition-targets/me"] = () => null
})
afterEach(async () => {
    // In every test: the analysis is the only thing that may be sent with a body, and no text stays on the device.
    expect(sent.filter(({ method }) => method !== "get").every(({ url }) => url === "/api/ai/parse-log")).toBe(true)
    expect(JSON.stringify([...local, ...session])).not.toContain("벤치")
    await unmount()
    vi.unstubAllEnvs()
    vi.restoreAllMocks()
    vi.clearAllMocks()
})

async function analyse(words = "벤치 60kg 10회 3세트", times = 1) {
    await type(INPUT, words)
    await press(SEND, times)
}

it("is one press away from the food screen, and back", async () => {
    await mount(<QuickLogPage />)
    expect(text()).toContain("운동 문장 분석[/ai_quicklog/workout]")
    await unmount()
    await mount(<WorkoutParsePage />)
    expect(text()).toContain("식단 분석[/ai_quicklog]")
    expect(countOf(PARSE)).toBe(0)
})

describe("an analysis", () => {
    it("shows name, sets, weight and reps for checking, and never says that it was saved", async () => {
        server[PARSE] = () => answer([{ exercise_name: "벤치프레스", weight_kg: 62.5, sets: 3, reps: 10 }, { exercise_name: "풀업", weight_kg: null, sets: 4 }])
        await mount(<WorkoutParsePage />)
        await analyse("  벤치 62.5kg 10회 3세트, 풀업 4세트 ")
        expect(bodiesOf(PARSE)).toEqual([{ text: "벤치 62.5kg 10회 3세트, 풀업 4세트" }])
        expect(text()).toContain("벤치프레스세트3세트무게62.5kg횟수10회")
        expect(text()).toContain("풀업세트4세트무게안 적음횟수안 적음")
        expect(text()).toContain("저장되지 않아요")
        expect(text()).not.toMatch(/저장했어요|기록했습니다/)
        expect(nav.push).not.toHaveBeenCalled()
    })

    it("checks the allowance and the readiness before the one request of a double tap", async () => {
        const pending = held()
        server[PARSE] = pending.answer
        await mount(<WorkoutParsePage />)
        sent.length = 0
        await analyse(undefined, 2)
        expect(countOf(PARSE)).toBe(1)
        expect(sent.slice(0, 3).map(({ url }) => url)).toEqual(["/api/trainer/ai-budget/me", "/api/v1/ai/readiness", "/api/ai/parse-log"])
        pending.resolve(answer())
        await settle()
        expect(text()).toContain("벤치프레스")
    })

    it("sends nothing for an empty sentence", async () => {
        await mount(<WorkoutParsePage />)
        expect(button(SEND).disabled).toBe(true)
        await type(INPUT, " \n ")
        expect(button(SEND).disabled).toBe(true)
    })

    it("says so when there is no exercise, and where food belongs", async () => {
        server[PARSE] = () => answer([], { diet_logs: [{ food_name: "밥" }] })
        await mount(<WorkoutParsePage />)
        await analyse("밥 200g")
        expect(text()).toContain("찾은 운동이 없어요")
        expect(text()).toContain("문장에 음식도 있어요")
        expect(text()).not.toContain("분석하지 못했어요")
    })

    it("tells when the server used its substitute", async () => {
        server[PARSE] = inTurn(answer(), answer(undefined, { status: "fallback" }))
        await mount(<WorkoutParsePage />)
        await analyse()
        expect(text()).not.toContain("간단 분석으로 정리했어요")
        await press(SEND)
        expect(text()).toContain("간단 분석으로 정리했어요")
    })
})

describe("a failure", () => {
    it.each<[string, unknown, string]>([
        ["a timeout", timeout(), "너무 오래 걸려"],
        ["a server error", status(503), "AI 서버가 바빠요"],
        ["a refused sentence", status(422), "운동 이름과 세트"],
        ["an empty body", null, "분석하지 못했어요"],
        ["an answer without exercises", { overall_summary: "ok" }, "분석하지 못했어요"],
        ["a broken number", answer([{ exercise_name: "스쿼트", sets: "3" }]), "분석하지 못했어요"],
    ])("keeps the sentence and the earlier result after %s, without a second request", async (_, failure, words) => {
        server[PARSE] = inTurn(answer(), failure)
        await mount(<WorkoutParsePage />)
        await analyse()
        await analyse("스쿼트 3세트")
        expect(countOf(PARSE)).toBe(2)
        expect(text()).toContain(words)
        expect(text()).toContain("이전에 분석한 결과는 아래에 그대로 있어요")
        expect(text()).toContain("벤치프레스세트3세트")
        expect(text()).not.toContain("음식")
        expect(fieldValue(INPUT)).toBe("스쿼트 3세트")
        expect(button(SEND).disabled).toBe(false)
    })

    it("does not send when WORKOUT is not ready, although the others are", async () => {
        server[READINESS] = () => readiness("DIET")
        await mount(<WorkoutParsePage />)
        await analyse()
        expect(countOf(PARSE)).toBe(0)
        expect(text()).toContain("AI에 보내지 않아서 횟수는 줄지 않았어요")
        expect(text()).toContain("운동은 운동 화면에서 직접 기록할 수 있어요")
    })

    it("is locked when only WORKOUT is used up", async () => {
        const { limits, ...rest } = allowance()
        server[BUDGET] = () => ({ ...rest, limits: limits.map((row) => (row.feature === "WORKOUT" ? { ...row, used: row.limit, remaining: 0 } : row)) })
        await mount(<WorkoutParsePage />)
        expect(text()).toContain("오늘은 더 쓸 수 없어요")
        expect(button(SEND).disabled).toBe(true)
        expect(countOf(READINESS)).toBe(0)
    })

    it("does not promise a free cancel", async () => {
        server[PARSE] = held().answer
        await mount(<WorkoutParsePage />)
        await analyse()
        await press("취소")
        expect(text()).toContain("기다리기를 멈췄어요")
        expect(buttons("취소")).toHaveLength(0)
        expect(fieldValue(INPUT)).toBe("벤치 60kg 10회 3세트")
    })
})

describe("another account", () => {
    const encode = (value: unknown) => Buffer.from(JSON.stringify(value)).toString("base64url")
    const OTHER = `${encode({ alg: "none" })}.${encode({ sub: "other@example.invalid", auth: "ROLE_USER" })}.sig`
    const store = (token: string) => local.set("auth-storage", JSON.stringify({ state: { token } }))
    async function signInOther() {
        store(OTHER)
        auth.token = OTHER
        await render(<WorkoutParsePage />)
    }

    it("sees neither the sentence nor the result", async () => {
        server[PARSE] = () => answer()
        await mount(<WorkoutParsePage />)
        await analyse()
        expect(text()).toContain("벤치프레스세트3세트")
        await signInOther()
        expect(text()).not.toContain("벤치프레스세트3세트")
        expect(fieldValue(INPUT)).toBe("")
    })

    it("does not get an answer that was on its way", async () => {
        const pending = held()
        server[PARSE] = pending.answer
        await mount(<WorkoutParsePage />)
        await analyse()
        await signInOther()
        pending.resolve(answer())
        await settle()
        expect(text()).not.toContain("벤치프레스세트3세트")
        expect(text()).not.toContain("분석하지 못했어요")
        expect(countOf(PARSE)).toBe(1)
    })

    it("signed in from another tab: the answer is thrown away before this one knows", async () => {
        const pending = held()
        server[PARSE] = pending.answer
        await mount(<WorkoutParsePage />)
        await analyse()
        store(OTHER)
        pending.resolve(answer())
        await settle()
        expect(text()).not.toContain("벤치프레스세트3세트")
    })
})

describe("parseWorkoutLog", () => {
    it("reads the contract", () => {
        expect(parseWorkoutLog(answer([{ exercise_name: " 스쿼트 ", weight_kg: 0, sets: null, reps: 5 }]))).toEqual({
            workouts: [{ name: "스쿼트", sets: null, weightKg: 0, reps: 5 }],
            hasDiet: false,
            fallback: false,
        })
    })

    it.each([
        { exercise_name: " " },
        { sets: 3 },
        { exercise_name: "스쿼트", sets: 0 },
        { exercise_name: "스쿼트", sets: 2.5 },
        { exercise_name: "스쿼트", reps: -1 },
        { exercise_name: "스쿼트", weight_kg: -5 },
        { exercise_name: "스쿼트", weight_kg: 10_000 },
        { exercise_name: "스쿼트", weight_kg: "60" },
        null,
    ])("refuses the whole answer for %j", (item) => {
        expect(() => parseWorkoutLog(answer([{ exercise_name: "벤치프레스" }, item]))).toThrow("parse-log")
    })
})
