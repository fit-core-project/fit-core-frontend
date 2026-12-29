import type { ReactNode } from "react"
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest"
import { AiBudgetCard } from "@/app/ai-budget/AiBudgetCard"
import { parseMemberBudget } from "@/app/ai-budget/contract"
import { canUse, exhausted, LOCK_COPY, memberLock } from "@/app/ai-budget/memberBudget"
import QuickLogPage from "@/app/ai_quicklog/page"
import SupplementChatPage from "@/app/ai_supplement/page"
import { aiBlock, requireAllowance } from "@/lib/axios/paidAccess"
import { aiErrorMessage } from "@/utils/aiRequestError"
import { getKstToday } from "@/utils/date"
import { classifyGenerateError, generateErrorCopy } from "@/utils/displayLabels"
import { requestOutcome } from "@/utils/requestOutcome"
import { allowance, BUDGET, button, buttons, countOf, inTurn, installDom, mount, press, resetServer, server, status, text, TOKEN, type, unmount } from "./flow-harness"

/* A member shares the trainer's AI credits. The server sends no numbers, and that must neither lock AI nor show any. */

const nav = vi.hoisted(() => ({ push: vi.fn(), back: vi.fn(), replace: vi.fn() }))
const auth = vi.hoisted(() => ({ token: null as string | null, isLoading: false, user: null, logout: vi.fn() }))
vi.mock("next/navigation", () => ({ useRouter: () => nav }))
vi.mock("next/image", () => ({ default: () => null }))
vi.mock("next/link", () => ({ default: ({ href, children }: { href: string; children: ReactNode }) => <a href={href}>{children}</a> }))
vi.mock("sonner", () => ({ toast: Object.assign(vi.fn(), { success: vi.fn(), error: vi.fn(), warning: vi.fn(), info: vi.fn() }) }))
vi.mock("@/store/authStore", () => ({
    useAuthStore: Object.assign((selector: (state: typeof auth) => unknown) => selector(auth), { getState: () => auth }),
}))

const PARSE = "post /api/ai/parse-diet"
const CHAT = "post /api/ai/supplement-chat"
/** The contract's example for a real member. */
const member = (patch: object = {}) => ({
    approved: true, enabled: true, dayKst: getKstToday(), limits: [], blockReason: null, unlimited: false, quotaScope: "ACCOUNT", ...patch,
})
const NUMBERS = /\d+\s*회|무제한|남은 횟수|크레딧/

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

describe("an empty list of counts", () => {
    const budget = (patch: object = {}) => parseMemberBudget(member(patch))

    it("does not mean that nothing is left for a member", () => {
        expect(memberLock(budget())).toBeNull()
        expect(canUse(budget(), ["DIET", "WORKOUT"])).toBe(true)
        expect(exhausted(budget(), ["DIET", "SUPPLEMENT"])).toEqual([])
        expect(() => requireAllowance("/api/ai/parse-diet", member())).not.toThrow()
    })

    it("still opens nothing that is unsupported, unnamed or from another day", () => {
        expect(canUse(budget(), ["IMAGE"])).toBe(false)
        expect(canUse(budget(), [])).toBe(false)
        expect(() => requireAllowance("/api/ai/parse-diet", member({ dayKst: "2000-01-01" }))).toThrow()
    })

    it.each(["MASTER", "SANDBOX", "SANDBOX_TRAINER"])("stays a broken answer for %s", (quotaScope) => {
        expect(canUse(budget({ quotaScope }), ["DIET"])).toBe(false)
    })

    it.each([
        [{ blockReason: "AI_TRAINER_REQUIRED", approved: false }, "trainer", "trainerRequired"],
        [{ approved: false, enabled: false, blockReason: "UNAVAILABLE" }, "paused", "paidUnavailable"],
        [{ blockReason: "AI_CREDIT_EXHAUSTED" }, "credit", "creditExhausted"],
        [{ blockReason: "AI_RATE_LIMIT" }, "limited", "dailyLimit"],
        [{ blockReason: "SOMETHING_NEW" }, "paused", "paidUnavailable"],
        [{ enabled: false }, "paused", "paidUnavailable"],
    ] as const)("locks for %j before anything is sent", (patch, lock, block) => {
        expect(memberLock(budget(patch))).toBe(lock)
        expect(canUse(budget(patch), ["DIET"])).toBe(false)
        try {
            requireAllowance("/api/ai/parse-diet", member(patch))
            expect.unreachable()
        } catch (error) {
            expect(aiBlock(error)).toBe(block)
            expect(requestOutcome(error)).toBe("notSent")
        }
    })
})

describe("a refusal that comes after sending", () => {
    it.each([
        [403, "AI_TRAINER_REQUIRED", "트레이너와 연결"],
        [429, "AI_CREDIT_EXHAUSTED", "공동 AI 이용량이 부족"],
    ])("%i %s is explained and not retried", (code, name, words) => {
        const error = { response: { status: code, data: { code: name, message: "PRIVATE 14979" } } }
        expect(requestOutcome(error)).toBe("refused")
        for (const task of ["parse", "chat", "stt"] as const) {
            expect(aiErrorMessage(error, task)).toContain(words)
            // Credits do not come back by waiting, and the balance is nobody's business here.
            expect(aiErrorMessage(error, task)).not.toMatch(/잠시 후|자정|PRIVATE|\d/)
        }
        expect(generateErrorCopy(classifyGenerateError(error)).retryable).toBe(false)
    })

    it("does not promise that credits come back at midnight", () => {
        expect(`${LOCK_COPY.credit.title} ${LOCK_COPY.credit.body}`).not.toMatch(/자정|내일|잠시/)
    })
})

describe("the member's screens", () => {
    it("analyse food without showing a number", async () => {
        server[BUDGET] = () => member()
        server[PARSE] = () => ({ items: [{ food_name: "제육볶음", protein_g: 10, carbs_g: 20, fat_g: 5, meal_type: "lunch", source: "ai" }] })
        await mount(<QuickLogPage />)
        expect(text()).not.toMatch(NUMBERS)
        expect(text()).not.toContain("쓸 수 없어요")
        await type("quicklog-input", "점심에 제육볶음")
        await press("분석 보내기")
        expect(countOf(PARSE)).toBe(1)
        expect(buttons("제육볶음 수정")).toHaveLength(1)
    })

    it("answer a supplement question", async () => {
        server[BUDGET] = () => member()
        server[CHAT] = () => ({ answer: "식후에 드세요." })
        await mount(<SupplementChatPage />)
        expect(text()).not.toMatch(NUMBERS)
        await type("supplement-input", "마그네슘은 언제 먹어?")
        await press("질문 보내기")
        expect(countOf(CHAT)).toBe(1)
        expect(text()).toContain("식후에 드세요.")
    })

    it("say what is missing without a trainer, and keep manual recording", async () => {
        server[BUDGET] = () => member({ approved: false, blockReason: "AI_TRAINER_REQUIRED" })
        await mount(<QuickLogPage />)
        expect(text()).toContain("트레이너와 연결하면 AI를 쓸 수 있어요")
        expect(text()).toContain("식단 직접 기록")
        expect(button("분석 보내기").disabled).toBe(true)
    })

    it("keep what was typed when the credits ran out for this request", async () => {
        server[BUDGET] = () => member()
        server[PARSE] = inTurn(status(429, { code: "AI_CREDIT_EXHAUSTED" }))
        await mount(<QuickLogPage />)
        await type("quicklog-input", "점심에 제육볶음")
        await press("분석 보내기")
        expect(text()).toContain("공동 AI 이용량이 부족")
        expect(text()).toContain("식단은 직접 기록할 수 있어요")
        expect(text()).not.toMatch(NUMBERS)
    })

    it("show a state instead of counts on the usage page", async () => {
        server[BUDGET] = () => member()
        await mount(<AiBudgetCard />)
        expect(text()).toContain("사용 가능")
        expect(text()).not.toMatch(NUMBERS)
        expect(text()).not.toContain("오늘 남은 AI 횟수")
    })

    it.each([
        ["TRAINER", "ACCOUNT", 3400, "3,400"],
        ["TRAINER", "ACCOUNT", 0, "0"],
        ["TRAINER", "ACCOUNT", undefined, null],
        ["TRAINER", "ACCOUNT", -1, null],
        ["MEMBER", "ACCOUNT", 3400, null],
        ["ADMIN", "ACCOUNT", 3400, null],
        ["TRAINER", "SANDBOX_TRAINER", 3400, null],
    ] as const)("limits shared balance to the real trainer: %s %s %s", async (role, quotaScope, sharedAvailableCredits, expected) => {
        server["get /api/trainer/me"] = () => ({ role, applicationStatus: "NONE" })
        server[BUDGET] = () => member({ limits: allowance().limits, sharedAvailableCredits, quotaScope })
        await mount(<AiBudgetCard />)
        if (expected === null) expect(text()).not.toContain("공유 크레딧 잔액")
        else expect(text()).toContain("공유 크레딧 잔액 " + expected)
    })

    it("hide the numbers of a sandbox member too", async () => {
        const { limits } = allowance()
        server[BUDGET] = () => member({ limits, unlimited: true, quotaScope: "SANDBOX_MEMBER" })
        await mount(<AiBudgetCard />)
        expect(text()).toContain("사용 가능")
        expect(text()).not.toMatch(NUMBERS)
    })
})
