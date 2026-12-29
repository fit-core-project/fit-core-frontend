import type { ReactNode } from "react"
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest"
import { AiBudgetCard } from "@/app/ai-budget/AiBudgetCard"
import RoutineGenerator from "@/app/ai_routine/generator/page"
import QuickLogPage from "@/app/ai_quicklog/page"
import SupplementChatPage from "@/app/ai_supplement/page"
import { ACTIVE_ROUTINE_KEY } from "@/utils/activeWorkout"
import { SUPPLEMENT_CHAT_STORAGE_KEY } from "@/utils/supplementChatStorage"
import {
    allowance,
    bodiesOf,
    BUDGET,
    button,
    buttons,
    countOf,
    fieldValue,
    health,
    held,
    inTurn,
    installDom,
    local,
    mount,
    press,
    READINESS,
    readiness,
    resetServer,
    server,
    session,
    showTab,
    status,
    text,
    timeout,
    TOKEN,
    type,
    unmount,
} from "./flow-harness"

/* The three AI screens: one press is one paid request, and a failure says honestly what it may have cost. */

const nav = vi.hoisted(() => ({ push: vi.fn(), back: vi.fn(), replace: vi.fn() }))
const auth = vi.hoisted(() => ({ token: null as string | null, isLoading: false, user: null, logout: vi.fn() }))
vi.mock("next/navigation", () => ({ useRouter: () => nav }))
vi.mock("next/image", () => ({ default: () => null }))
vi.mock("next/link", () => ({ default: ({ href, children }: { href: string; children: ReactNode }) => <a href={href}>{children}</a> }))
vi.mock("sonner", () => ({ toast: Object.assign(vi.fn(), { success: vi.fn(), error: vi.fn(), warning: vi.fn(), info: vi.fn() }) }))
vi.mock("@/store/authStore", () => ({
    useAuthStore: Object.assign((selector: (state: typeof auth) => unknown) => selector(auth), { getState: () => auth }),
}))
vi.mock("@/app/components/AnatomyModel", () => ({ default: () => null }))
vi.mock("@/services/userDataService", () => ({ getUserPreferences: async () => ({ goal: "strength", timeAvailable: 60, equipment: ["BARBELL"] }) }))

const NOT_SENT = "AI에 보내지 않아서 횟수는 줄지 않았어요"
const MAYBE_COUNTED = "보낸 요청이 이미 횟수에 포함됐을 수 있어요"
const STOPPED = "기다리기를 멈췄어요"
const AVAILABLE = "지금 쓸 수 있어요: 식단 분석"
const UNAVAILABLE = "지금은 쓸 수 없어요: 식단 분석"

beforeAll(installDom)
afterAll(() => vi.unstubAllGlobals())
beforeEach(() => {
    resetServer()
    auth.token = TOKEN
    server["get /api/nutrition-targets/me"] = () => null
})
afterEach(async () => {
    await unmount()
    vi.unstubAllEnvs()
    vi.restoreAllMocks()
    vi.clearAllMocks()
})

/** The harness signs a member in, who never sees a count. */
const signInAs = (role: "TRAINER" | "ADMIN") => (server["get /api/trainer/me"] = () => ({ role, applicationStatus: "NONE" }))

describe("the unlimited owner after the standard daily limits", () => {
    beforeEach(() => void signInAs("ADMIN"))
    const { limits, ...rest } = allowance()
    /** Everything used once more than an ordinary account may. */
    const master = (patch: object = {}) => ({
        ...rest,
        limits: limits.map((row) => ({ ...row, used: row.limit + 1, remaining: 0 })),
        unlimited: true,
        quotaScope: "MASTER",
        ...patch,
    })

    it("analyses food again and again, also by voice", async () => {
        server[BUDGET] = () => master()
        server["post /api/ai/parse-diet"] = () => ({ items: [{ food_name: "제육볶음", meal_type: "lunch", source: "ai" }] })
        await mount(<QuickLogPage />)
        expect(text()).toContain("하루 횟수 무제한: 식단 분석, 운동 추출·음성 입력")
        expect(text()).not.toMatch(/오늘은 더 쓸 수 없어요|\d+회/)
        for (const times of [1, 2]) {
            await type("quicklog-input", "점심에 제육볶음")
            await press("분석 보내기")
            expect(countOf("post /api/ai/parse-diet")).toBe(times)
        }
    })

    it("opens the supplement chat and the routine generator", async () => {
        server[BUDGET] = () => master()
        await mount(<SupplementChatPage />)
        expect(text()).toContain("하루 횟수 무제한: 운동 추출·음성 입력, 영양제 상담")
        expect(text()).toContain("지금 쓸 수 있어요: 영양제 상담")
        await unmount()
        await mount(<RoutineGenerator />)
        expect(text()).toContain("하루 횟수 무제한: AI 루틴 만들기")
        expect(text()).toContain("지금 쓸 수 있어요: AI 루틴 만들기")
    })

    it("sees what was used on the usage card, and a trainer what is left", async () => {
        server[BUDGET] = () => master()
        await mount(<AiBudgetCard />)
        for (const part of ["오늘 쓴 AI 횟수", "오늘 11회 사용", "무제한"]) expect(text()).toContain(part)
        expect(text()).not.toContain("오늘 남은 AI 횟수")
        await unmount()

        signInAs("TRAINER")
        server[BUDGET] = () => ({ ...allowance(4), unlimited: false, quotaScope: "ACCOUNT" })
        await mount(<AiBudgetCard />)
        for (const part of ["오늘 남은 AI 횟수", "하루 10회 중 4회 사용", "6회 남음"]) expect(text()).toContain(part)
        expect(text()).not.toContain("무제한")
    })

    it("is stopped by the limit of the whole service, before anything is sent", async () => {
        server[BUDGET] = () => master({ blockReason: "AI_RATE_LIMIT" })
        await mount(<QuickLogPage />)
        expect(text()).toContain("오늘의 AI 한도에 도달했어요")
        expect(text()).not.toContain("무제한")
        expect(button("분석 보내기").disabled).toBe(true)
        expect(countOf(READINESS)).toBe(0)
    })
})

describe("a member, who shares the credit of the trainer", () => {
    /** The contract's answer for a real member. */
    const shared = (blockReason: string | null = null) => ({ ...allowance(), limits: [], unlimited: false, quotaScope: "ACCOUNT", blockReason })
    const COUNT = /\d+회|무제한|남은 횟수/

    it("sends an analysis without ever seeing a number, on a new server and on an older one", async () => {
        server["post /api/ai/parse-diet"] = () => ({ items: [{ food_name: "제육볶음", meal_type: "lunch", source: "ai" }] })
        for (const [index, answer] of [shared(), allowance(4)].entries()) {
            server[BUDGET] = () => answer
            await mount(<QuickLogPage />)
            expect(text()).toContain("사용 가능: 식단 분석, 운동 추출·음성 입력")
            await type("quicklog-input", "점심에 제육볶음")
            await press("분석 보내기")
            expect(countOf("post /api/ai/parse-diet")).toBe(index + 1)
            expect(text()).not.toMatch(COUNT)
            await unmount()
        }
    })

    it.each([
        ["AI_CREDIT_EXHAUSTED", "공동 AI 이용량이 부족해요"],
        ["AI_TRAINER_REQUIRED", "트레이너와 연결하면 AI를 쓸 수 있어요"],
        ["AI_RATE_LIMIT", "오늘은 AI 이용이 마감됐어요"],
    ])("reads why nothing can be sent: %s", async (reason, words) => {
        server[BUDGET] = () => shared(reason)
        await mount(<QuickLogPage />)
        expect(text()).toContain(words)
        expect(text()).not.toMatch(COUNT)
        expect(button("분석 보내기").disabled).toBe(true)
    })

    it("sees states on the usage card", async () => {
        for (const answer of [shared(), allowance(4)]) {
            server[BUDGET] = () => answer
            await mount(<AiBudgetCard />)
            expect(text()).toContain("지금 쓸 수 있는 AI")
            expect(text()).toContain("식단 분석사용 가능")
            expect(text()).not.toMatch(COUNT)
            await unmount()
        }
    })
})

describe("food analysis", () => {
    const PARSE = "post /api/ai/parse-diet"
    const SAVE = "post /api/diet-logs"
    const food = (name: string) => ({ items: [{ food_name: name, protein_g: 10, carbs_g: 20, fat_g: 5, meal_type: "lunch", source: "ai" }] })

    async function analyse(words = "점심에 제육볶음", times = 1) {
        await type("quicklog-input", words)
        await press("분석 보내기", times)
    }

    it("sends one request for a double tap", async () => {
        const pending = held()
        server[PARSE] = pending.answer
        await mount(<QuickLogPage />)
        await analyse("점심에 제육볶음", 2)
        expect(countOf(PARSE)).toBe(1)
        pending.resolve(food("제육볶음"))
    })

    it("never resends on its own, and shows only the server's count after a lost answer", async () => {
        signInAs("TRAINER")
        server[PARSE] = inTurn(timeout(), food("제육볶음"))
        await mount(<QuickLogPage />)
        server[BUDGET] = () => allowance(1)
        await analyse()
        expect(countOf(PARSE)).toBe(1)
        expect(text()).toContain(MAYBE_COUNTED)
        expect(text()).toContain("식단 분석 9회")
        await press("분석 보내기")
        expect(countOf(PARSE)).toBe(2)
        expect(text()).toContain("제육볶음")
        expect(text()).not.toContain(MAYBE_COUNTED)
    })

    it("says that nothing was used when the check before sending failed", async () => {
        server[BUDGET] = inTurn(allowance(), status(500), allowance())
        await mount(<QuickLogPage />)
        await analyse()
        expect(countOf(PARSE)).toBe(0)
        expect(text()).toContain(NOT_SENT)
        expect(button("분석 보내기").disabled).toBe(false)
    })

    it("shows no count at all when the count cannot be read again", async () => {
        server[PARSE] = inTurn(timeout())
        await mount(<QuickLogPage />)
        // The gate before the request still passes; only the reload after it fails.
        server[BUDGET] = inTurn(allowance(), status(500))
        await analyse()
        expect(text()).toContain(MAYBE_COUNTED)
        expect(text()).not.toMatch(/\d+회/)
        expect(button("분석 보내기").disabled).toBe(true)
        expect(buttons("다시 확인")).toHaveLength(1)
    })

    it.each<[string, unknown]>([
        ["a server error", status(503)],
        ["an answer that is no result", { status: "ok" }],
        ["an empty body", null],
    ])("keeps the earlier unsaved result after %s", async (_, answer) => {
        server[PARSE] = inTurn(food("제육볶음"), answer)
        await mount(<QuickLogPage />)
        await analyse()
        await analyse("저녁에 비빔밥")
        expect(countOf(PARSE)).toBe(2)
        expect(text()).toContain("분석하지 못했어요")
        expect(text()).toContain("이전에 분석한 결과는 아래에 그대로 있어요")
        expect(buttons("제육볶음 수정")).toHaveLength(1)
    })

    it("does not call an unreadable answer an empty meal", async () => {
        server[PARSE] = inTurn({ status: "ok" })
        await mount(<QuickLogPage />)
        await analyse()
        expect(text()).not.toContain("저장할 음식이 없어요")
        expect(text()).toContain(MAYBE_COUNTED)
    })

    it("does not promise a free cancel", async () => {
        server[PARSE] = held().answer
        await mount(<QuickLogPage />)
        await analyse()
        await press("취소")
        expect(text()).toContain(STOPPED)
        expect(fieldValue("quicklog-input")).toBe("점심에 제육볶음")
        expect(countOf(PARSE)).toBe(1)
    })

    describe("while the server checks AI readiness", () => {
        const RECHECK = "AI 상태 다시 확인"

        it("asks once on opening and sends no AI request, whatever the public health check says", async () => {
            health.mockImplementation(async () => ({ ok: false, json: async () => null }))
            // Voice input is not part of the check, so a missing WORKOUT is no outage here.
            server[READINESS] = () => readiness("DIET")
            await mount(<QuickLogPage />)
            expect(countOf(READINESS)).toBe(1)
            expect(countOf(PARSE)).toBe(0)
            expect(health).not.toHaveBeenCalled()
            expect(text()).toContain(AVAILABLE)
            expect(buttons(RECHECK)).toHaveLength(0)
        })

        it("does not ask again when the counts refresh on their own", async () => {
            await mount(<QuickLogPage />)
            const before = countOf(BUDGET)
            await showTab()
            expect(countOf(BUDGET)).toBe(before + 1)
            expect(countOf(READINESS)).toBe(1)
        })

        it("shows the outage and keeps the text on the device", async () => {
            server[READINESS] = () => readiness("WORKOUT")
            await mount(<QuickLogPage />)
            expect(text()).toContain(UNAVAILABLE)
            await analyse()
            expect(countOf(PARSE)).toBe(0)
            expect(text()).toContain(NOT_SENT)
            expect(text()).toContain(UNAVAILABLE)
            expect(fieldValue("quicklog-input")).toBe("점심에 제육볶음")
        })

        it("asks again only when pressed", async () => {
            server[READINESS] = inTurn(readiness(), readiness("DIET"))
            await mount(<QuickLogPage />)
            expect(text()).toContain(UNAVAILABLE)
            await press(RECHECK)
            expect(countOf(READINESS)).toBe(2)
            expect(countOf(PARSE)).toBe(0)
            expect(text()).toContain(AVAILABLE)
            expect(text()).not.toContain(UNAVAILABLE)
        })

        it.each<[string, unknown]>([
            ["a server error", status(500)],
            ["a bare 503", status(503)],
            ["a timeout", timeout()],
            ["an unreadable answer", { paidReady: "true", readyFeatures: ["DIET"] }],
        ])("claims neither state after %s", async (_, answer) => {
            server[READINESS] = inTurn(answer)
            await mount(<QuickLogPage />)
            expect(text()).toContain("쓸 수 있는지 확인하지 못했어요: 식단 분석")
            expect(text()).not.toMatch(/차감|횟수에 포함/)
            for (const state of [AVAILABLE, UNAVAILABLE]) expect(text()).not.toContain(state)
            expect(countOf(READINESS)).toBe(1)
        })

        it("stays quiet with a server that has no such check, and still sends", async () => {
            server[READINESS] = inTurn(status(404))
            server[PARSE] = inTurn(food("제육볶음"))
            await mount(<QuickLogPage />)
            expect(text()).not.toMatch(/쓸 수 있어요: |쓸 수 없어요: |확인하지 못했어요/)
            await analyse()
            expect(countOf(PARSE)).toBe(1)
        })

        it("leaves it to the counts when none are left", async () => {
            const { limits, ...rest } = allowance()
            server[BUDGET] = () => ({
                ...rest,
                limits: limits.map((row) => (row.feature === "DIET" ? { ...row, used: row.limit, remaining: 0 } : row)),
            })
            await mount(<QuickLogPage />)
            expect(text()).toContain("오늘은 더 쓸 수 없어요")
            expect(text()).not.toContain(AVAILABLE)
            expect(countOf(READINESS)).toBe(0)
        })

        it("says that a refused request was not counted, drops the old state and does not resend", async () => {
            // Ready on opening and before sending. The server's own check is the one that refuses.
            server[READINESS] = inTurn(readiness("DIET"), readiness("DIET"), readiness())
            server[PARSE] = inTurn(status(503, { code: "AI_NOT_READY" }))
            await mount(<QuickLogPage />)
            await analyse()
            expect(countOf(PARSE)).toBe(1)
            expect(text()).toContain("이번 요청으로 AI 이용 횟수는 차감되지 않았어요")
            expect(text()).not.toContain(MAYBE_COUNTED)
            expect(text()).toContain(UNAVAILABLE)
            expect(text()).not.toContain(AVAILABLE)
        })

        it("makes no such claim for any other failure after sending", async () => {
            server[PARSE] = inTurn(status(503))
            await mount(<QuickLogPage />)
            await analyse()
            expect(countOf(PARSE)).toBe(1)
            expect(text()).toContain(MAYBE_COUNTED)
            expect(text()).not.toContain("차감되지 않았어요")
        })
    })

    describe("saving the result", () => {
        const SUMMARY = "get /api/diet-logs/summary"
        const row = (foodName: string) => ({ id: "row-1", foodName, mealType: "lunch", kcal: 165, source: "ai", logDate: "2026-12-29" })

        async function saveWithoutAnswer(later: unknown = []) {
            server[PARSE] = inTurn(food("제육볶음"))
            server[SAVE] = inTurn(timeout(), later)
            await mount(<QuickLogPage />)
            await analyse()
            await press("식단 저장", 2)
            expect(countOf(SAVE)).toBe(1)
        }

        it("locks everything until the day's records were read", async () => {
            await saveWithoutAnswer()
            server[SUMMARY] = inTurn(status(500), { items: "broken" }, { items: [] })
            expect(text()).toContain("저장됐는지 확인이 필요해요")
            for (const name of ["식단 저장", "다시 저장", "제육볶음 수정"]) expect(buttons(name)).toHaveLength(0)
            expect(button("분석 보내기").disabled).toBe(true)
            for (let i = 0; i < 2; i++) {
                await press("기록 확인하기")
                expect(text()).toContain("기록을 불러오지 못했어요")
                expect(buttons("다시 저장")).toHaveLength(0)
            }
            await press("기록 확인하기")
            expect(countOf(SAVE)).toBe(1)
            await press("다시 저장", 2)
            expect(countOf(SAVE)).toBe(2)
            const [first, second] = bodiesOf(SAVE)
            expect(second).toEqual(first)
            expect(buttons("다시 저장")).toHaveLength(0)
            expect(fieldValue("quicklog-input")).toBe("")
        })

        it("sends nothing again when the user finds the record", async () => {
            await saveWithoutAnswer()
            server[SUMMARY] = () => ({ items: [row("제육볶음"), row("커피")] })
            await press("기록 확인하기")
            expect(text()).toContain("보낸 음식 1건 중 1건이")
            expect(text()).not.toContain("커피")
            await press("네, 저장됐어요")
            expect(countOf(SAVE)).toBe(1)
            for (const name of ["식단 저장", "아니요, 1건 다시 저장"]) expect(buttons(name)).toHaveLength(0)
            expect(fieldValue("quicklog-input")).toBe("")
        })

        it("lets the user save again when the match is an older meal", async () => {
            await saveWithoutAnswer()
            server[SUMMARY] = () => ({ items: [row("제육볶음")] })
            await press("기록 확인하기")
            await press("아니요, 1건 다시 저장")
            expect(countOf(SAVE)).toBe(2)
        })

        it("asks for another check when the resend is refused", async () => {
            await saveWithoutAnswer(status(429))
            server[SUMMARY] = () => ({ items: [] })
            await press("기록 확인하기")
            await press("다시 저장")
            expect(countOf(SAVE)).toBe(2)
            expect(buttons("다시 저장")).toHaveLength(0)
            expect(buttons("기록 확인하기")).toHaveLength(1)
        })

        it("keeps the review open after a plain refusal", async () => {
            server[PARSE] = inTurn(food("제육볶음"))
            server[SAVE] = inTurn(status(400))
            await mount(<QuickLogPage />)
            await analyse()
            await press("식단 저장")
            expect(text()).not.toContain("저장됐는지 확인이 필요해요")
            expect(buttons("식단 저장")).toHaveLength(1)
        })
    })
})

describe("supplement chat", () => {
    const CHAT = "post /api/ai/supplement-chat"
    const answer = { answer: "식후에 드세요." }

    async function ask(times = 1) {
        await type("supplement-input", "마그네슘은 언제 먹어?")
        await press("질문 보내기", times)
    }

    it("sends one question for a double tap", async () => {
        server[CHAT] = held().answer
        await mount(<SupplementChatPage />)
        await ask(2)
        expect(countOf(CHAT)).toBe(1)
    })

    it.each<[string, unknown]>([
        ["a timeout", timeout()],
        ["a server error", status(502)],
        ["an answer without text", { answer: " " }],
    ])("resends after %s only when asked, once per press", async (_, failure) => {
        server[CHAT] = inTurn(failure, answer)
        await mount(<SupplementChatPage />)
        await ask()
        expect(countOf(CHAT)).toBe(1)
        expect(text()).toContain(MAYBE_COUNTED)
        await press("다시 보내기", 2)
        expect(countOf(CHAT)).toBe(2)
        expect(text()).toContain("식후에 드세요.")
        expect(text()).not.toContain(MAYBE_COUNTED)
        // The failed attempt is not part of the conversation.
        expect(bodiesOf(CHAT)[1]).toEqual({ question: "마그네슘은 언제 먹어?", history: [] })
    })

    it("offers a resend when nothing left the device, and none when the server refused", async () => {
        server[BUDGET] = inTurn(allowance(), status(500), allowance())
        server[CHAT] = inTurn(status(403, { code: "AI_PAID_UNAVAILABLE" }))
        await mount(<SupplementChatPage />)
        await ask()
        expect(countOf(CHAT)).toBe(0)
        expect(text()).toContain(NOT_SENT)
        await press("다시 보내기")
        expect(countOf(CHAT)).toBe(1)
        expect(buttons("다시 보내기")).toHaveLength(0)
        expect(text()).not.toMatch(/횟수는 줄지 않았어요|포함됐을 수/)
    })

    it("keeps the cancel note out of the stored conversation", async () => {
        server[CHAT] = held().answer
        await mount(<SupplementChatPage />)
        await ask()
        await press("취소")
        expect(text()).toContain(STOPPED)
        expect(session.get(SUPPLEMENT_CHAT_STORAGE_KEY) ?? "").not.toContain("기다리기")
        expect(fieldValue("supplement-input")).toBe("마그네슘은 언제 먹어?")
    })

    it("offers the question again after a refresh in the middle, without sending it", async () => {
        session.set(SUPPLEMENT_CHAT_STORAGE_KEY, JSON.stringify([{ id: "1", role: "user", content: "마그네슘은 언제 먹어?" }]))
        server[CHAT] = inTurn(answer)
        await mount(<SupplementChatPage />)
        expect(countOf(CHAT)).toBe(0)
        expect(text()).toContain(MAYBE_COUNTED)
        await press("다시 보내기")
        expect(bodiesOf(CHAT)).toEqual([{ question: "마그네슘은 언제 먹어?", history: [] }])
    })
})

describe("routine", () => {
    const GENERATE = "post /api/routines/generate"
    const OLD = JSON.stringify({ routineDraftId: "old" })
    const draft = {
        routineDraftId: "new",
        generationStatus: "success",
        statusReasonCode: "none",
        isFallback: false,
        totalEstimatedTime: 40,
        summaryTitle: "가슴 루틴",
        rationaleSummary: [],
        warnings: [],
        routineBlocks: [{ order: 1, exerciseId: "bench", exerciseName: "벤치프레스", exerciseRationale: "", prescription: [] }],
    }

    // Left by the condition check, the step before this page. Without it the page sends the member back there.
    beforeEach(() => {
        local.set("fitcore_pain_areas", JSON.stringify(["front-deltoids"]))
        local.set("fitcore_doms_data", JSON.stringify({ chest: 2 }))
    })

    async function generate(times = 1) {
        await mount(<RoutineGenerator />)
        await press("밀기")
        await press("루틴 만들기", times)
    }

    it("sends one request for a double tap and none while the next page opens", async () => {
        server[GENERATE] = inTurn(draft)
        await generate(2)
        expect(countOf(GENERATE)).toBe(1)
        // The condition check and the profile (barbell only) both arrived before the request left.
        expect(bodiesOf(GENERATE)[0]).toMatchObject({
            goal: "strength",
            currentPainAreas: ["front-deltoids"],
            currentDoms: [{ bodyPart: "chest", level: "moderate" }],
            unavailableEquipment: ["DUMBBELL", "MACHINE", "CABLE"],
        })
        expect(nav.push.mock.calls).toEqual([["/routine/draft"]])
        expect(button("루틴 만들기").disabled).toBe(true)
    })

    it("shows the count inside the error sheet and resends once per press", async () => {
        signInAs("TRAINER")
        server[GENERATE] = inTurn(timeout(), draft)
        await mount(<RoutineGenerator />)
        await press("밀기")
        server[BUDGET] = () => allowance(3)
        await press("루틴 만들기")
        expect(countOf(GENERATE)).toBe(1)
        expect(text()).toContain("응답이 너무 늦어요")
        expect(text()).toContain(MAYBE_COUNTED)
        // On the page behind the sheet, and in the sheet.
        expect(text().split("AI 루틴 만들기 2회")).toHaveLength(3)
        await press("다시 시도하기", 2)
        expect(countOf(GENERATE)).toBe(2)
    })

    it("can unlock the retry from the sheet when the count could not be read", async () => {
        server[GENERATE] = inTurn(status(500), draft)
        server[BUDGET] = inTurn(allowance(), allowance(), status(500), allowance(1))
        await generate()
        expect(button("다시 시도하기").disabled).toBe(true)
        // One on the page behind, one in the sheet.
        expect(buttons("다시 확인")).toHaveLength(2)
    })

    it("allows a retry when the request never left, not when the server refused it", async () => {
        server[BUDGET] = inTurn(allowance(), status(500), allowance())
        server[GENERATE] = inTurn(status(403, { code: "AI_PAID_UNAVAILABLE" }))
        await generate()
        expect(countOf(GENERATE)).toBe(0)
        expect(text()).toContain("요청을 보내지 않았어요")
        expect(text()).toContain(NOT_SENT)
        await press("다시 시도하기")
        expect(countOf(GENERATE)).toBe(1)
        expect(text()).toContain("AI 이용이 제한됐어요")
        expect(buttons("다시 시도하기")).toHaveLength(0)
        expect(buttons("내 운동으로 이동")).toHaveLength(1)
    })

    it("does not replace the active routine after the user went back", async () => {
        local.set(ACTIVE_ROUTINE_KEY, OLD)
        const pending = held()
        server[GENERATE] = pending.answer
        await generate()
        await unmount()
        pending.resolve(draft)
        await new Promise((resolve) => setTimeout(resolve, 5))
        expect(local.get(ACTIVE_ROUTINE_KEY)).toBe(OLD)
        expect(nav.push).not.toHaveBeenCalled()
    })

    it("tells that leaving does not take the request back", async () => {
        server[GENERATE] = held().answer
        await generate()
        await press("그만두기")
        expect(text()).toContain("이미 보낸 요청은 횟수에 포함될 수 있어요")
    })
})
