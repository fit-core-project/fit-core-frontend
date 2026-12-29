import type { ReactNode } from "react"
import { toast } from "sonner"
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest"
import QuickLogPage from "@/app/ai_quicklog/page"
import DietDraftNotice from "@/app/components/DietDraftNotice"
import ManualEntryModal from "@/app/my/nutrition/ManualEntryModal"
import type { DietLogRequest } from "@/types/project"
import { claimAccountData, DEMO_SET_ASIDE_KEY, DIET_DRAFT_KEYS, forgetAccountData, setAsideAccountDataForDemo } from "@/utils/accountScopedStorage"
import { DIET_DRAFT_MAX_AGE_MS, readReviewDraft } from "@/utils/dietDraftStorage"
import { goAbroad } from "./abroad"
import {
    bodiesOf,
    button,
    buttons,
    check,
    countOf,
    fieldValue,
    held,
    inTurn,
    installDom,
    local,
    mount,
    press,
    resetServer,
    server,
    settle,
    status,
    text,
    timeout,
    TOKEN,
    type,
    typeInto,
    unmount,
} from "./flow-harness"

/* A meal that was not saved yet survives leaving the page, for its owner only, on its own day, and never as a duplicate. */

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
const SAVE = "post /api/diet-logs"
const SUMMARY = "get /api/diet-logs/summary"
const DAILY = "get /api/diet-logs/daily-summary"

const REVIEW = DIET_DRAFT_KEYS.review
const FORM = DIET_DRAFT_KEYS.form

/** Korean wall-clock time. Only Date is faked, so the page's own timers keep running. */
function clock(day: string, time: string) {
    const now = new Date(`${day}T${time}:00+09:00`)
    vi.setSystemTime(now)
    expect(Date.now()).toBe(now.getTime())
}

const food = (name: string, extra: object = {}) => ({ food_name: name, protein_g: 10, carbs_g: 20, fat_g: 5, meal_type: "dinner", source: "ai", ...extra })
const saved = () => bodiesOf(SAVE) as DietLogRequest[][]

goAbroad()
beforeAll(installDom)
afterAll(() => vi.unstubAllGlobals())
beforeEach(() => {
    vi.useFakeTimers({ toFake: ["Date"] })
    clock("2026-12-28", "23:50")
    resetServer()
    auth.token = TOKEN
    local.set("fitcore_account_owner", "member-1")
    server["get /api/nutrition-targets/me"] = () => null
    server[PARSE] = () => ({ items: [food("제육볶음"), food("현미밥")] })
    server[SAVE] = () => []
})
afterEach(async () => {
    await unmount()
    vi.useRealTimers()
    vi.unstubAllEnvs()
    vi.restoreAllMocks()
    vi.clearAllMocks()
})

async function analyse() {
    await mount(<QuickLogPage />)
    await type("quicklog-input", "저녁에 제육볶음이랑 밥")
    await press("분석 보내기")
}

async function reopen() {
    await unmount()
    await mount(<QuickLogPage />)
}

describe("an analysed meal", () => {
    it("is still there after leaving, without a second analysis", async () => {
        await analyse()
        await press("현미밥 빼기")
        await reopen()
        expect(text()).toContain("저장하지 않은 식단을 불러왔어요")
        expect(buttons("제육볶음 수정")).toHaveLength(1)
        expect(buttons("현미밥 수정")).toHaveLength(0)
        expect(fieldValue("quicklog-input")).toBe("저녁에 제육볶음이랑 밥")
        expect(countOf(PARSE)).toBe(1)
    })

    it("stays on the day it was eaten when it is saved after midnight", async () => {
        await analyse()
        await unmount()
        clock("2026-12-29", "00:10")
        await mount(<QuickLogPage />)
        expect(text()).toContain("저장할 날짜는 12월 28일이에요")
        await press("12월 28일 식단으로 저장")
        expect(saved()[0].map((row) => [row.logDate, row.foodName])).toEqual([
            ["2026-12-28", "제육볶음"],
            ["2026-12-28", "현미밥"],
        ])
        expect(local.has(REVIEW)).toBe(false)
        await reopen()
        expect(text()).not.toContain("불러왔어요")
        expect(fieldValue("quicklog-input")).toBe("")
    })

    it("does the same when the page stays open over midnight", async () => {
        await analyse()
        clock("2026-12-29", "00:10")
        await type("quicklog-input", "저녁에 제육볶음이랑 밥!")
        await press("12월 28일 식단으로 저장")
        expect(saved()[0][0].logDate).toBe("2026-12-28")
    })

    it("keeps the words that were not sent yet", async () => {
        await mount(<QuickLogPage />)
        await type("quicklog-input", "점심에 김밥")
        await reopen()
        expect(fieldValue("quicklog-input")).toBe("점심에 김밥")
        expect(text()).not.toContain("불러왔어요")
        await type("quicklog-input", "")
        expect(local.has(REVIEW)).toBe(false)
    })

    it("goes away when the user starts over", async () => {
        await analyse()
        await reopen()
        await press("지우고 새로 적기")
        expect(local.has(REVIEW)).toBe(false)
        expect(buttons("제육볶음 수정")).toHaveLength(0)
    })

    it("keeps the foods that could not be saved in the list", async () => {
        server[PARSE] = () => ({ items: [food("제육볶음"), food("엄마표 반찬", { protein_g: null, carbs_g: null, fat_g: null })] })
        await analyse()
        await press("식단 저장")
        expect(saved()[0].map((row) => row.foodName)).toEqual(["제육볶음"])
        expect(buttons("엄마표 반찬 수정")).toHaveLength(1)
        expect(buttons("제육볶음 수정")).toHaveLength(0)
        await reopen()
        expect(buttons("엄마표 반찬 수정")).toHaveLength(1)
        expect(buttons("제육볶음 수정")).toHaveLength(0)
    })
})

describe("whose meal it is", () => {
    it("is never shown to another account", async () => {
        await analyse()
        await unmount()
        local.set("fitcore_account_owner", "member-2")
        await mount(<QuickLogPage />)
        // "제육볶음" is also one of the page's own examples.
        expect(text()).not.toMatch(/현미밥|불러왔어요/)
        expect(buttons("제육볶음 수정")).toHaveLength(0)
        expect(fieldValue("quicklog-input")).toBe("")
    })

    it("is not stored at all without a known account", async () => {
        local.delete("fitcore_account_owner")
        await analyse()
        expect(local.has(REVIEW)).toBe(false)
    })

    it("leaves the device with an account switch or a withdrawal, not with a new login of the same account", async () => {
        await analyse()
        claimAccountData("member-1")
        expect(readReviewDraft()?.items).toHaveLength(2)
        claimAccountData("member-2")
        expect(local.has(REVIEW)).toBe(false)

        local.set("fitcore_account_owner", "member-1")
        await type("quicklog-input", "저녁")
        expect(local.has(REVIEW)).toBe(true)
        forgetAccountData()
        expect(local.has(REVIEW)).toBe(false)
    })

    it("waits aside during a demo and comes back to its owner", async () => {
        await analyse()
        await unmount()
        setAsideAccountDataForDemo()
        claimAccountData("demo", { isDemo: true })
        expect(local.has(REVIEW)).toBe(false)
        expect(readReviewDraft()).toBeNull()
        claimAccountData("member-1")
        expect(local.has(DEMO_SET_ASIDE_KEY)).toBe(false)
        expect(readReviewDraft()?.items?.map((item) => item.foodName)).toEqual(["제육볶음", "현미밥"])
    })

    it("is forgotten after a week, and unreadable data is ignored", async () => {
        await analyse()
        await unmount()
        vi.setSystemTime(Date.now() + DIET_DRAFT_MAX_AGE_MS)
        expect(readReviewDraft()).toBeNull()

        const entry = (content: object) => local.set(REVIEW, JSON.stringify({ owner: "member-1", savedAt: Date.now(), ...content }))
        for (const items of ["x", [null, 3, { key: "a" }, { key: "a", foodName: "밥", source: "??" }]]) {
            entry({ items, logDate: "2026-12-28", text: "" })
            expect(readReviewDraft()).toBeNull()
        }
        local.set(REVIEW, "{broken")
        expect(readReviewDraft()).toBeNull()
    })
})

describe("a save without an answer", () => {
    async function loseAnswer() {
        server[SAVE] = inTurn(timeout(), [])
        await analyse()
        await press("식단 저장")
        expect(countOf(SAVE)).toBe(1)
    }

    it("is asked about again after leaving, and nothing can be sent before the records were read", async () => {
        await loseAnswer()
        await reopen()
        expect(text()).toContain("저장됐는지 확인이 필요해요")
        for (const name of ["식단 저장", "다시 저장", "제육볶음 수정", "지난 식단에서 고르기"]) expect(buttons(name)).toHaveLength(0)
        expect(button("분석 보내기").disabled).toBe(true)

        // Midnight must not change the rows either.
        clock("2026-12-29", "00:10")
        server[SUMMARY] = () => ({ items: [] })
        await press("기록 확인하기")
        await press("다시 저장")
        expect(saved()[1]).toEqual(saved()[0])
        expect(saved()[1][0].logDate).toBe("2026-12-28")
        expect(local.has(REVIEW)).toBe(false)
    })

    it("is over once the user finds the record", async () => {
        await loseAnswer()
        await reopen()
        server[SUMMARY] = () => ({ items: [{ id: "1", foodName: "제육볶음", mealType: "dinner", kcal: 165 }] })
        await press("기록 확인하기")
        await press("네, 저장됐어요")
        expect(countOf(SAVE)).toBe(1)
        expect(local.has(REVIEW)).toBe(false)
        await reopen()
        expect(text()).not.toContain("저장됐는지 확인이 필요해요")
        expect(buttons("제육볶음 수정")).toHaveLength(0)
    })

    it("is kept from before the request leaves, and settled by an answer that comes after the page closed", async () => {
        const pending = held()
        server[SAVE] = pending.answer
        await analyse()
        await press("식단 저장")
        expect(readReviewDraft()?.unanswered).toHaveLength(2)
        await unmount()

        await mount(<DietDraftNotice />)
        expect(text()).toContain("저장됐는지 확인이 필요한 식단이 있어요")
        pending.resolve([])
        await settle()
        expect(local.has(REVIEW)).toBe(false)
        expect(text()).toBe("")
    })

    it("does not follow a plain refusal", async () => {
        server[SAVE] = () => {
            throw status(400)
        }
        await analyse()
        await press("식단 저장")
        expect(readReviewDraft()).toMatchObject({ unanswered: null, logDate: "2026-12-28" })
        await reopen()
        expect(buttons("12월 28일 식단으로 저장").length + buttons("식단 저장").length).toBe(1)
        expect(text()).not.toContain("저장됐는지 확인이 필요해요")
    })
})

describe("the way back", () => {
    it("names the meal and its day, and undoes a discard", async () => {
        await analyse()
        await unmount()
        clock("2026-12-29", "08:00")
        await mount(<DietDraftNotice />)
        for (const part of ["아직 저장하지 않은 식단이 있어요", "제육볶음 외 1개 · 12월 28일", "저장 전 식단 이어보기"]) expect(text()).toContain(part)

        await press("지우기")
        expect(text()).toBe("")
        expect(local.has(REVIEW)).toBe(false)
        const undo = vi.mocked(toast).mock.calls[0][1]!.action as unknown as { onClick: () => void }
        undo.onClick()
        await settle()
        expect(text()).toContain("제육볶음 외 1개")
    })

    it("stays quiet for words alone", async () => {
        await mount(<QuickLogPage />)
        await type("quicklog-input", "점심에 김밥")
        await unmount()
        await mount(<DietDraftNotice />)
        expect(text()).toBe("")
    })
})

describe("a meal typed by hand", () => {
    const open = async (defaultDate = "2026-12-28") => {
        const done = { onSaved: vi.fn(), onClose: vi.fn() }
        await unmount()
        await mount(<ManualEntryModal defaultDate={defaultDate} {...done} />)
        return done
    }

    it("is still there after the sheet was closed by accident", async () => {
        await open()
        await typeInto("음식 이름", "김밥")
        await typeInto("칼로리", "480")
        await press("닫기")
        const done = await open()
        expect(text()).toContain("적던 내용을 불러왔어요")
        await press("식단 저장")
        expect(saved()[0][0]).toMatchObject({ foodName: "김밥", kcal: 480, logDate: "2026-12-28" })
        expect(done.onClose).toHaveBeenCalledTimes(1)
        expect(local.has(FORM)).toBe(false)
    })

    it("keeps its day over midnight, and a chosen past day takes nothing over", async () => {
        await open()
        await typeInto("음식 이름", "김밥")
        await typeInto("칼로리", "480")
        clock("2026-12-29", "00:05")

        await open("2026-12-20")
        expect(text()).not.toContain("적던 내용을 불러왔어요")
        await open("2026-12-29")
        expect(text()).toContain("저장하면 12월 28일 식단에 남아요")
        await press("식단 저장")
        expect(saved()[0][0].logDate).toBe("2026-12-28")
    })

    it("can be cleared, and is then a meal of the day the sheet was opened for", async () => {
        await open()
        await typeInto("음식 이름", "김밥")
        clock("2026-12-29", "00:05")
        await open("2026-12-29")
        await press("지우고 새로 적기")
        expect(local.has(FORM)).toBe(false)
        await typeInto("음식 이름", "토스트")
        await typeInto("칼로리", "300")
        await press("식단 저장")
        expect(saved()[0][0]).toMatchObject({ foodName: "토스트", logDate: "2026-12-29" })
    })

    it("asks about an unanswered save again instead of offering the same form", async () => {
        server[SAVE] = inTurn(timeout(), [])
        await open()
        await typeInto("음식 이름", "김밥")
        await typeInto("칼로리", "480")
        await press("식단 저장")
        await press("닫기")
        await open()
        expect(text()).toContain("저장됐는지 확인이 필요해요")
        expect(buttons("식단 저장")).toHaveLength(0)
        server[SUMMARY] = () => ({ items: [{ id: "1", foodName: "김밥", kcal: 480 }] })
        await press("기록 확인하기")
        await press("네, 저장됐어요")
        expect(countOf(SAVE)).toBe(1)
        await open()
        expect(text()).not.toMatch(/확인이 필요해요|불러왔어요/)
    })
})

describe("an earlier meal again", () => {
    const log = (id: string, foodName: string, mealType: string, extra: object = {}) => ({
        id,
        foodName,
        mealType,
        logDate: "2026-12-27",
        loggedAt: "2026-12-27T08:10:00",
        kcal: 165,
        proteinG: 10,
        carbsG: 20,
        fatG: 5,
        source: "ai",
        ...extra,
    })

    beforeEach(() => {
        server[DAILY] = () => [
            { date: "2026-12-25", count: 0 },
            { date: "2026-12-26", count: 1 },
            { date: "2026-12-27", count: 3 },
        ]
        server[SUMMARY] = () => ({
            items: [
                log("1", "그릭요거트", "breakfast"),
                log("2", "바나나", "breakfast", { amountRaw: "1개", amountG: 118, source: "db", kcal: 105 }),
                log("3", "비빔밥", "lunch", { source: "manual", kcal: 620 }),
            ],
        })
    })

    it("goes to the review first and is saved for today", async () => {
        await mount(<QuickLogPage />)
        await press("지난 식단에서 고르기")
        for (const label of ["어제", "12월 26일"]) expect(buttons(label)).toHaveLength(1)
        expect(buttons("12월 25일")).toHaveLength(0)
        await press("아침 모두 고르기")
        await check("비빔밥")
        await check("그릭요거트", false)
        await press("2개 담기")
        expect(countOf(SAVE)).toBe(0)
        await press("식단 저장")
        expect(saved()[0]).toMatchObject([
            { foodName: "바나나", mealType: "breakfast", logDate: "2026-12-28", loggedAt: null, amountRaw: "1개", amountG: 118, source: "db", kcal: 105 },
            { foodName: "비빔밥", mealType: "lunch", logDate: "2026-12-28", loggedAt: null, source: "manual", kcal: 620 },
        ])
        expect(countOf(PARSE)).toBe(0)
    })

    it("joins the foods that are already in the list, twice if wanted, and survives leaving", async () => {
        await analyse()
        for (let i = 0; i < 2; i++) {
            await press("지난 식단에서 고르기")
            await check("비빔밥")
            await press("1개 담기")
        }
        await reopen()
        expect(buttons("비빔밥 수정")).toHaveLength(2)
        expect(buttons("제육볶음 수정")).toHaveLength(1)
    })

    it("works while AI is not available", async () => {
        server["get /api/trainer/ai-budget/me"] = () => ({ approved: false, enabled: true, dayKst: "2026-12-28", limits: [], blockReason: null })
        await mount(<QuickLogPage />)
        expect(button("분석 보내기").disabled).toBe(true)
        await press("지난 식단에서 고르기")
        await press("점심 모두 고르기")
        await press("1개 담기")
        await press("식단 저장")
        expect(saved()[0]).toHaveLength(1)
    })

    it("says when nothing was logged or loaded, and loads again on request", async () => {
        server[DAILY] = inTurn(status(500), [])
        await mount(<QuickLogPage />)
        await press("지난 식단에서 고르기")
        expect(text()).toContain("지난 식단을 불러오지 못했어요")
        await press("다시 불러오기")
        expect(text()).toContain("최근 2주 식단 기록이 없어요")
    })
})
