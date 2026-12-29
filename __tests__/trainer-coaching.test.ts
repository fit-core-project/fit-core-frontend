import { createElement } from "react"
import { renderToStaticMarkup } from "react-dom/server"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import AxiosController from "@/lib/axios/AxiosController"
import coachingApi from "@/app/coaching/coachingApi"
import CommentThread, { CommentList } from "@/app/coaching/CommentThread"
import { WeeklySummary } from "@/app/coaching/ReportPanel"
import { ProposalDates } from "@/app/coaching/SchedulePanel"
import {
    coachingErrorMessage,
    coachingThreadHref,
    groupComments,
    isAccessLost,
    isCoachingEnabled,
    newRequestId,
    noticeLabel,
    parseThreadHash,
    percentLabel,
    planningDays,
    requestFor,
    scheduleChange,
    scoreLabel,
} from "@/app/coaching/coachingLogic"
import type { CoachingComment, WeeklyReport } from "@/app/coaching/coachingTypes"
import { isDemoMode } from "@/utils/demoMode"

vi.mock("@/lib/axios/AxiosController", () => ({
    default: { get: vi.fn(), post: vi.fn(), put: vi.fn(), delete: vi.fn() },
}))
vi.mock("@/utils/demoMode", () => ({ isDemoMode: vi.fn(() => false) }))

const axios = AxiosController as unknown as Record<"get" | "post" | "put" | "delete", ReturnType<typeof vi.fn>>
const LINK = "11111111-1111-4111-8111-111111111111"
const SHARE = "22222222-2222-4222-8222-222222222222"
const BASE = "/api/trainer/coaching"

const comment = (over: Partial<CoachingComment>): CoachingComment => ({
    commentId: "c1",
    parentId: null,
    authorRole: "TRAINER",
    mine: false,
    body: "좋아요",
    deleted: false,
    createdAt: "2026-12-28T03:00:00Z",
    ...over,
})

const week = (over: Partial<WeeklyReport>): WeeklyReport => ({
    weekStart: "2026-12-28",
    weekEnd: "2027-01-03",
    inProgress: true,
    completedDays: 0,
    validSets: 0,
    volumeKg: null,
    plannedDays: 0,
    dueDays: 0,
    doneDays: 0,
    adherenceRate: null,
    checkInDays: 0,
    avgEnergy: null,
    avgSleepQuality: null,
    avgSoreness: null,
    ...over,
})

beforeEach(() => {
    vi.clearAllMocks()
    vi.mocked(isDemoMode).mockReturnValue(false)
    vi.stubEnv("NEXT_PUBLIC_TRAINER_ENABLED", "true")
})
afterEach(() => vi.unstubAllEnvs())

describe("feature flag", () => {
    it.each([["", false], ["false", false], ["TRUE", false], ["1", false], [" true", false], ["true", true]] as const)(
        "%s -> %s",
        (flag, expected) => {
            vi.stubEnv("NEXT_PUBLIC_TRAINER_ENABLED", flag)
            expect(isCoachingEnabled()).toBe(expected)
        },
    )

    it("sends no request and renders nothing when off", async () => {
        vi.stubEnv("NEXT_PUBLIC_TRAINER_ENABLED", "false")
        await expect(coachingApi.comments(LINK, SHARE)).rejects.toThrow()
        await expect(coachingApi.addComment(LINK, SHARE, { requestId: "r", parentId: null, body: "x" })).rejects.toThrow()
        expect(axios.get).not.toHaveBeenCalled()
        expect(axios.post).not.toHaveBeenCalled()
        expect(renderToStaticMarkup(createElement(CommentThread, { linkId: LINK, shareId: SHARE }))).toBe("")
    })

    it("sends no request in demo mode", async () => {
        vi.mocked(isDemoMode).mockReturnValue(true)
        await expect(coachingApi.me()).rejects.toThrow()
        await expect(coachingApi.saveCheckIn("2026-12-28", { energy: 1, sleepQuality: 1, soreness: 1 }, true)).rejects.toThrow()
        expect(axios.get).not.toHaveBeenCalled()
        expect(axios.put).not.toHaveBeenCalled()
    })
})

describe("API contract", () => {
    it("scopes comments to one link and one share", async () => {
        await coachingApi.addComment(LINK, SHARE, { requestId: "r1", parentId: null, body: "안녕하세요" })
        expect(axios.post).toHaveBeenCalledWith(`${BASE}/links/${LINK}/shares/${SHARE}/comments`, {
            requestId: "r1",
            parentId: null,
            body: "안녕하세요",
        })
        await coachingApi.deleteComment(LINK, SHARE, "a/b")
        expect(axios.delete).toHaveBeenCalledWith(`${BASE}/links/${LINK}/shares/${SHARE}/comments/a%2Fb`)
    })

    it("sends schedule decisions with an explicit confirmation", async () => {
        await coachingApi.decide(LINK, "s1", "ACCEPT")
        expect(axios.post).toHaveBeenCalledWith(`${BASE}/links/${LINK}/schedules/s1/decision`, { action: "ACCEPT", confirmed: true })
    })

    it("passes the member's own check-in confirmation through and never names another user", async () => {
        await coachingApi.saveCheckIn("2026-12-28", { energy: 4, sleepQuality: 3, soreness: 2 }, false)
        expect(axios.put).toHaveBeenCalledWith(`${BASE}/me/check-ins/2026-12-28`, { energy: 4, sleepQuality: 3, soreness: 2, confirmed: false })
        await coachingApi.weeklyReports(8)
        expect(axios.get.mock.calls[0][0]).toBe(`${BASE}/me/weekly-reports?weeks=8`)
    })
})

describe("thread links", () => {
    it("keeps identifiers in the hash and round-trips", () => {
        const url = new URL(coachingThreadHref(LINK, SHARE), "https://example.test")
        expect(url.pathname + url.search).toBe("/coaching")
        expect(parseThreadHash(url.hash)).toEqual({ linkId: LINK, shareId: SHARE })
    })

    it("reads the pressed link when the hash of an earlier one is still in front", () => {
        expect(parseThreadHash(`#thread=${SHARE}.${LINK}#thread=${LINK}.${SHARE}`)).toEqual({ linkId: LINK, shareId: SHARE })
    })

    it.each(["", "#thread=", `#thread=${LINK}`, `#thread=${LINK}.${SHARE}x`, `#thread=../../admin.${SHARE}`, `#other=${LINK}.${SHARE}`])(
        "rejects %s",
        (hash) => expect(parseThreadHash(hash)).toBeNull(),
    )
})

describe("retries", () => {
    it("reuses the id for the same content and changes it for new content", () => {
        let n = 0
        const createId = () => `id-${++n}`
        const first = requestFor(null, "a", createId)
        expect(requestFor(first, "a", createId)).toBe(first)
        expect(requestFor(first, "b", createId).requestId).toBe("id-2")
    })

    it("creates a v4 UUID without a secure context", () => {
        const id = newRequestId({ getRandomValues: globalThis.crypto.getRandomValues.bind(globalThis.crypto) })
        expect(id).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/)
    })
})

describe("schedule", () => {
    it("shows Monday-first weeks and blocks past days", () => {
        const days = planningDays("2026-12-30")
        expect(days).toHaveLength(28)
        expect(days[0]).toEqual({ date: "2026-12-28", selectable: false })
        expect(days[2]).toEqual({ date: "2026-12-30", selectable: true })
        expect(days[27].date).toBe("2027-01-24")
        expect(planningDays("2027-01-03")[0].date).toBe("2026-12-28")
    })

    it("tells the member exactly what a change adds and removes", () => {
        expect(scheduleChange(["2026-12-28", "2026-12-30"], ["2026-12-30", "2027-01-01"])).toEqual({
            added: ["2027-01-01"],
            removed: ["2026-12-28"],
            kept: ["2026-12-30"],
        })
        const html = renderToStaticMarkup(createElement(ProposalDates, { current: ["2026-12-28"], proposed: ["2027-01-01"] }))
        expect(html).toContain("추가")
        expect(html).toContain("제외")
        expect(html).not.toContain("그대로")
    })
})

describe("comments", () => {
    it("groups replies under their root and hides deleted text", () => {
        const comments = [comment({}), comment({ commentId: "c2", parentId: "c1", body: "남은 본문", deleted: true, mine: true })]
        expect(groupComments(comments)).toHaveLength(1)
        const html = renderToStaticMarkup(createElement(CommentList, { comments, busy: false, onReply: () => {}, onDelete: () => {} }))
        expect(html).toContain("삭제된 코멘트예요.")
        expect(html).not.toContain("남은 본문")
    })

    it("escapes markup in comment text", () => {
        const comments = [comment({ body: "<img src=x onerror=alert(1)>" })]
        const html = renderToStaticMarkup(createElement(CommentList, { comments, busy: false, onReply: () => {}, onDelete: () => {} }))
        expect(html).not.toContain("<img")
    })
})

describe("report", () => {
    it("shows missing values as missing, not as zero", () => {
        expect(percentLabel(null)).toBe("아직 없음")
        expect(percentLabel(0)).toBe("0%")
        expect(scoreLabel(null)).toBe("기록 없음")
        const html = renderToStaticMarkup(createElement(WeeklySummary, { reports: [week({})] }))
        expect(html).toContain("일정 없음")
        expect(html).toContain("기록 없음")
        expect(html).not.toContain("0kg")
    })
})

describe("errors", () => {
    const http = (status: number) => ({ response: { status, data: { message: "서버 내부 내용" } } })

    it("treats 403 and 404 as lost access with one neutral message", () => {
        expect(isAccessLost(http(403))).toBe(true)
        expect(isAccessLost(http(404))).toBe(true)
        expect(isAccessLost(http(409))).toBe(false)
        expect(isAccessLost(new Error("network"))).toBe(false)
        expect(coachingErrorMessage(http(403))).toBe(coachingErrorMessage(http(404)))
        expect(coachingErrorMessage(http(500))).not.toContain("서버 내부 내용")
    })

    it("labels unknown notices neutrally", () => {
        expect(noticeLabel("COMMENT")).toContain("코멘트")
        expect(noticeLabel("SOMETHING_NEW")).toBe("새 알림이 있어요")
    })
})
