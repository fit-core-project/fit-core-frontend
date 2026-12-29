import type { ReactNode } from "react"
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest"
import type { InternalAxiosRequestConfig } from "axios"
import MemberShares from "@/app/trainer/shares/MemberShares"
import { goAbroad } from "./abroad"
import { bodiesOf, button, buttons, check, countOf, held, installDom, mount, press, resetServer, server, settle, status, text, timeout, TOKEN, unmount } from "./flow-harness"

/* Several records in one approval: all of it is seen first, only what is ticked goes out, and a failure never shares blindly. */

const auth = vi.hoisted(() => ({ token: null as string | null, isLoading: false, user: null, logout: vi.fn() }))
vi.mock("@/store/authStore", () => ({
    useAuthStore: Object.assign((selector: (state: typeof auth) => unknown) => selector(auth), { getState: () => auth }),
}))
vi.mock("next/navigation",() => ({ useRouter: () => ({ push: vi.fn() }) }))
vi.mock("next/link", () => ({ default: ({ href, children }: { href: string; children: ReactNode }) => <a href={href}>{children}</a> }))
vi.mock("sonner", () => ({ toast: Object.assign(vi.fn(), { success: vi.fn(), error: vi.fn(), warning: vi.fn(), info: vi.fn() }) }))

const LINK = { linkId: "link-1", partnerAlias: "김코치", createdAt: "2026-12-01T00:00:00Z" }
const CONSENT = "get /api/trainer/shares/links/link-1/consent"
const MINE = "get /api/trainer/shares/links/link-1"
const PREVIEW = "post /api/trainer/shares/preview"
const SHARE = "post /api/trainer/shares"
const DAILY = "get /api/diet-logs/daily-summary"
const SUMMARY = "get /api/diet-logs/summary"

type Ref = { itemType: string; itemId: string }
const FOODS: Record<string, [day: string, name: string]> = {
    a: ["2026-12-28", "현미밥"],
    b: ["2026-12-28", "닭가슴살"],
    c: ["2026-12-26", "치킨"],
}
const contentOf = (id: string) => ({
    date: FOODS[id]?.[0] ?? "2026-12-20",
    minutes: null,
    exercises: null,
    food: { mealType: "lunch", name: FOODS[id]?.[1] ?? id, amountG: 200, kcal: 300, proteinG: 10, carbsG: null, fatG: null },
})
const shareOf = (id: string) => ({
    shareId: `share-${id}`,
    itemType: "DIET",
    itemId: id,
    approvedAt: "2026-12-28T05:00:00Z",
    expiresAt: "2027-01-27T05:00:00Z",
    content: contentOf(id),
})
const bodyOf = (config: InternalAxiosRequestConfig) => JSON.parse(config.data as string) as Ref
const sharedIds = () => (bodiesOf(SHARE) as Ref[]).map((body) => body.itemId)
/** What the server has. */
let mine: string[]
/** An Error for a record is thrown once, after `lands` decided whether the share happened all the same. */
let failing: Record<string, { error: Error; lands?: boolean }>

goAbroad()
beforeAll(installDom)
afterAll(() => vi.unstubAllGlobals())
beforeEach(() => {
    vi.useFakeTimers({ toFake: ["Date"] })
    vi.setSystemTime(new Date("2026-12-28T14:00:00+09:00"))
    resetServer()
    auth.token = TOKEN
    mine = []
    failing = {}
    server[CONSENT] = () => ({ linkId: LINK.linkId, granted: true, grantedAt: "2026-12-01T00:00:00Z", sensitiveAllowed: true, noticeVersion: "v1", notice: [] })
    server[MINE] = () => mine.map(shareOf)
    server["get /api/workouts/recent"] = () => ({ content: [], last: true })
    server["get /api/workouts"] = () => ({ content: [], last: true })
    server[DAILY] = () => [
        { date: "2026-12-26", count: 1 },
        { date: "2026-12-27", count: 0 },
        { date: "2026-12-28", count: 2 },
    ]
    server[SUMMARY] = (config) => {
        const day = /date=([\d-]+)/.exec(config.url!)![1]
        return {
            items: Object.entries(FOODS)
                .filter(([, [date]]) => date === day)
                .map(([id, [, foodName]]) => ({ id, foodName, mealType: "lunch", kcal: 300 })),
        }
    }
    server[PREVIEW] = (config) => {
        const { itemType, itemId } = bodyOf(config)
        return { linkId: LINK.linkId, itemType, itemId, previewHash: `hash-${itemId}`, noticeVersion: "v1", shareDays: 30, content: contentOf(itemId) }
    }
    server[SHARE] = (config) => {
        const { itemId } = bodyOf(config)
        const failure = failing[itemId]
        delete failing[itemId]
        if (!failure || failure.lands) mine.push(itemId)
        if (failure) throw failure.error
        return shareOf(itemId)
    }
})
afterEach(async () => {
    await unmount()
    vi.useRealTimers()
    vi.unstubAllEnvs()
    vi.restoreAllMocks()
    vi.clearAllMocks()
})

const WEEK = "12월 22일~12월 28일 식단 한 번에 확인"
async function openWeek() {
    await mount(<MemberShares link={LINK} />)
    await press("식단")
    await press(WEEK)
}
const agree = () => check("고른 식단")

describe("a week of meals", () => {
    it("shows every food before anything is shared, and shares only what stays ticked", async () => {
        await openWeek()
        for (const part of ["12월 28일", "현미밥", "닭가슴살", "12월 26일", "치킨", "김코치 트레이너에게 아래 내용이 그대로 보여요"]) expect(text()).toContain(part)
        expect(countOf(SHARE)).toBe(0)
        expect(button("3개 공유하기").disabled).toBe(true)

        await agree()
        expect(button("3개 공유하기").disabled).toBe(false)
        // A changed choice needs its own yes.
        await check("치킨", false)
        expect(text()).toContain("고른 식단 2개를 30일 동안 공유하는 데 동의해요")
        expect(button("2개 공유하기").disabled).toBe(true)
        await agree()
        await press("2개 공유하기", 2)

        expect(bodiesOf(SHARE)).toEqual(
            ["a", "b"].map((itemId) => ({ linkId: "link-1", itemType: "DIET", itemId, previewHash: `hash-${itemId}`, noticeVersion: "v1", confirmed: true })),
        )
        expect(text()).toContain("식단 2개를 공유했어요")
        await press("확인")
        expect(buttons("공유 멈추기")).toHaveLength(2)
    })

    it("asks only for days with records and leaves out what is shared already", async () => {
        mine = ["a"]
        await openWeek()
        expect(countOf(PREVIEW)).toBe(2)
        expect(buttons("2개 공유하기")).toHaveLength(1)
    })

    it("fits under the cap of 50, newest first", async () => {
        mine = Array.from({ length: 48 }, (_, i) => `old-${i}`)
        await openWeek()
        expect((bodiesOf(PREVIEW) as Ref[]).map((body) => body.itemId)).toEqual(["a", "b"])
        expect(text()).toContain("50개까지 공유할 수 있어서 1개는 빠졌어요")
    })

    it("sends nothing when the list is full", async () => {
        mine = Array.from({ length: 50 }, (_, i) => `old-${i}`)
        await openWeek()
        expect(countOf(PREVIEW)).toBe(0)
        expect(text()).toContain("공유 중인 항목이 50개예요")
        expect(buttons("0개 공유하기")).toHaveLength(0)
    })

    it("cannot be closed while it is sending", async () => {
        await openWeek()
        const pending = held()
        server[SHARE] = pending.answer
        await agree()
        await press("3개 공유하기")
        expect(text()).toContain("3개 중 0개를 공유했어요")
        await press("닫기")
        expect(text()).toContain("3개 중 0개를 공유했어요")
        server[SHARE] = (config) => shareOf(bodyOf(config).itemId)
        pending.resolve(shareOf("a"))
        await settle()
        expect(text()).toContain("식단 3개를 공유했어요")
    })
})

describe("a day", () => {
    it("is offered from two records on", async () => {
        await mount(<MemberShares link={LINK} />)
        await press("식단")
        await press("12월 28일 식단 2개 한 번에 확인")
        expect(countOf(DAILY)).toBe(0)
        await agree()
        await press("2개 공유하기")
        expect(sharedIds()).toEqual(["a", "b"])
        await press("확인")
        expect(buttons("12월 28일 식단 2개 한 번에 확인")).toHaveLength(0)
        expect(buttons("현미밥 공유 중")).toHaveLength(1)
    })
})

describe("when something goes wrong", () => {
    it("shares nothing when the previews cannot be read, and tries again on request", async () => {
        const answer = server[PREVIEW]
        server[PREVIEW] = () => {
            throw status(500)
        }
        await openWeek()
        expect(text()).toContain("이번에 공유한 기록은 없어요")
        server[PREVIEW] = answer
        await press("다시 불러오기")
        expect(buttons("3개 공유하기")).toHaveLength(1)
        expect(countOf(SHARE)).toBe(0)
    })

    it("leaves out a record that is gone, and says so", async () => {
        const answer = server[PREVIEW]
        server[PREVIEW] = (config) => {
            if (bodyOf(config).itemId === "b") throw status(404)
            return answer(config)
        }
        await openWeek()
        expect(text()).toContain("지워진 기록 1개는 빠졌어요")
        expect(buttons("2개 공유하기")).toHaveLength(1)
    })

    it("goes on after a record that changed since its preview, and names it", async () => {
        failing.b = { error: status(409, { code: "SHARE_PREVIEW_CHANGED" }) }
        await openWeek()
        await agree()
        await press("3개 공유하기")
        expect(sharedIds()).toEqual(["a", "b", "c"])
        expect(text()).toContain("식단 2개를 공유했어요")
        expect(text()).toContain("닭가슴살: 미리보기를 연 뒤 기록이 바뀌었어요")
        expect(buttons("남은 1개 이어서 공유하기")).toHaveLength(0)
    })

    it("stops when the consent has ended, and asks for it again", async () => {
        failing.b = { error: status(409, { code: "SHARE_CONSENT_REQUIRED" }) }
        await openWeek()
        await agree()
        await press("3개 공유하기")
        expect(sharedIds()).toEqual(["a", "b"])
        expect(text()).toContain("2개는 공유를 끝내지 못했어요")
        expect(buttons("남은 2개 이어서 공유하기")).toHaveLength(0)
        const reads = countOf(CONSENT)
        await press("확인")
        expect(countOf(CONSENT)).toBe(reads + 1)
    })

    it.each([
        ["had arrived", true, ["a", "b", "c"]],
        ["had not arrived", false, ["a", "b", "b", "c"]],
    ])("reads the list after a lost answer and sends only what is missing (it %s)", async (_, lands, sent) => {
        failing.b = { error: timeout(), lands }
        await openWeek()
        await agree()
        await press("3개 공유하기")
        expect(sharedIds()).toEqual(["a", "b"])
        await press("남은 2개 이어서 공유하기", 2)
        expect(sharedIds()).toEqual(sent)
        expect(text()).toContain("식단 3개를 공유했어요")
        expect(mine).toEqual(["a", "b", "c"])
    })

    it("sends nothing while the list cannot be read", async () => {
        failing.b = { error: timeout() }
        await openWeek()
        await agree()
        await press("3개 공유하기")
        server[MINE] = () => {
            throw status(503)
        }
        await press("남은 2개 이어서 공유하기")
        expect(sharedIds()).toEqual(["a", "b"])
        expect(buttons("남은 2개 이어서 공유하기")).toHaveLength(1)
    })
})

it("keeps a long list short until asked", async () => {
    mine = Array.from({ length: 12 }, (_, i) => `old-${i}`)
    await mount(<MemberShares link={LINK} />)
    expect(buttons("공유 멈추기")).toHaveLength(10)
    await press("공유 중인 기록 12개 모두 보기")
    expect(buttons("공유 멈추기")).toHaveLength(12)
})
