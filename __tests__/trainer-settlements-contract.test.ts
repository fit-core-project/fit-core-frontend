import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { isSettlementsEnabled } from "@/app/trainer/settlements/flag"
import { parsePartners, parsePastLessons, parseSettlement, parseSettlements, type Settlement } from "@/app/trainer/settlements/settlementContract"
import {
    cannotComplete,
    closedMessage,
    doneMessage,
    foundMessage,
    lessonLabel,
    linkHref,
    linkIdOfHash,
    linkNumber,
    outcomeNotes,
    partnerName,
    refusedMessage,
    resultLabel,
    startLabel,
} from "@/app/trainer/settlements/settlementText"

const LINK = "7c0e5a52-6f0e-4a55-9a53-0d1f2f1f0a01"
const OTHER_LINK = "7c0e5a52-6f0e-4a55-9a53-0d1f2f1f0a02"
const APPLICATION = "b1b7c8f0-2f0b-4a7e-8c55-3f4f6d1e0b02"
const LESSON = "0b8f2f60-9d8e-4c33-8f0e-5a1c7e2d0c03"

const lesson = (over: object = {}) => ({
    id: LESSON,
    linkId: LINK,
    date: "2026-12-28",
    startTime: "10:00",
    endTime: "11:00",
    status: "CONFIRMED",
    version: 2,
    ...over,
})
/** The example of settlement.md. */
const body = (over: object = {}) => ({
    linkId: LINK,
    applicationId: APPLICATION,
    state: "ENDED",
    stoppedAt: "2026-12-29T18:30:00+09:00",
    version: 4,
    registered: 10,
    completed: 3,
    deducted: 3,
    remaining: 7,
    unprocessed: [lesson()],
    unprocessedCount: 1,
    ...over,
})

describe("settlement answer", () => {
    it("reads the example of the contract, in UTC", () => {
        expect(parseSettlement(body(), LINK)).toMatchObject({ linkId: LINK, stoppedAt: "2026-12-29T09:30:00.000Z", remaining: 7, linkedAt: null })
    })

    it.each([
        ["beside the other fields", { linkedAt: "2026-06-01T09:00:00+09:00" }],
        ["inside link", { link: { linkedAt: "2026-06-01T09:00:00+09:00" } }],
    ])("reads linkedAt %s", (_, over) => {
        expect(parseSettlement(body(over)).linkedAt).toBe("2026-06-01T00:00:00.000Z")
    })

    it.each([
        ["missing", {}],
        ["null", { linkedAt: null }],
        ["without an offset", { linkedAt: "2026-06-01T09:00:00" }],
        ["not a time", { linkedAt: "soon" }],
        ["after the stop", { linkedAt: "2027-01-01T09:00:00+09:00" }],
        ["in a link that is null", { link: null }],
    ])("keeps the settlement when linkedAt is %s", (_, over) => {
        expect(parseSettlement(body(over))).toMatchObject({ linkedAt: null, remaining: 7 })
    })

    it("keeps 'never registered' apart from zero", () => {
        expect(parseSettlement(body({ registered: null, remaining: null }))).toMatchObject({ registered: null, remaining: null })
        expect(parseSettlement(body({ remaining: 0 })).remaining).toBe(0)
    })

    it.each([
        ["another link", { linkId: OTHER_LINK, unprocessed: [], unprocessedCount: 0 }],
        ["a lesson of another link", { unprocessed: [lesson({ linkId: OTHER_LINK })] }],
        ["a waiting lesson that is not confirmed", { unprocessed: [lesson({ status: "PENDING" })] }],
        ["fewer waiting lessons than listed", { unprocessedCount: 0 }],
        ["a remainder without a registration", { registered: null }],
        ["a negative remainder", { remaining: -1 }],
        ["an unknown state", { state: "ACTIVE" }],
        ["a stop time without an offset", { stoppedAt: "2026-12-29T18:30:00" }],
        ["no version", { version: undefined }],
        ["an id that is not one", { applicationId: "../x" }],
    ])("refuses %s", (_, over) => {
        expect(() => parseSettlement(body(over), LINK)).toThrow()
    })

    it("reads a page and refuses one that does not say whether there is more", () => {
        expect(parseSettlements({ items: [body()], hasNext: true })).toMatchObject({ hasNext: true, items: [{ linkId: LINK }] })
        expect(() => parseSettlements({ items: [] })).toThrow()
        expect(() => parseSettlements([body()])).toThrow()
    })
})

describe("past lessons", () => {
    it("reads every result and none", () => {
        const page = parsePastLessons({ items: ["COMPLETED", "NO_SHOW", null].map((outcome) => ({ lesson: lesson(), outcome })), hasNext: false }, LINK)
        expect(page.items.map(resultLabel)).toEqual(["완료", "불참", "결과 없음"])
    })

    it("does not call an unanswered proposal a lesson without a result", () => {
        const page = parsePastLessons({ items: [{ lesson: lesson({ status: "PENDING" }), outcome: null }], hasNext: false }, LINK)
        expect(resultLabel(page.items[0])).toBe("확정 안 됨")
    })

    it.each([
        ["a lesson of another link", { lesson: lesson({ linkId: OTHER_LINK }), outcome: null }],
        ["a cancelled lesson", { lesson: lesson({ status: "CANCELLED" }), outcome: null }],
        ["an unknown result", { lesson: lesson(), outcome: "LATE" }],
        ["a missing result", { lesson: lesson() }],
    ])("refuses %s", (_, item) => {
        expect(() => parsePastLessons({ items: [item], hasNext: false }, LINK)).toThrow()
    })
})

describe("names", () => {
    it("reads paused and unknown statuses, which the members screen refuses", () => {
        const names = parsePartners([
            { applicationId: "a", partnerAlias: "하늘", status: "PAUSED", linkId: null, createdAt: "2026-05-30T03:00:00Z" },
            { applicationId: "b", partnerAlias: null, status: "LATER", createdAt: "?" },
            null,
            { partnerAlias: "누구" },
        ])
        expect([...names]).toEqual([
            ["a", { alias: "하늘", appliedAt: "2026-05-30T03:00:00.000Z" }],
            ["b", { alias: null, appliedAt: null }],
        ])
    })

    it("falls back to the role of the other person", () => {
        expect(partnerName("TRAINER", undefined)).toBe("회원")
        expect(partnerName("MEMBER", { alias: null, appliedAt: null })).toBe("트레이너")
    })
})

describe("telling links apart", () => {
    const settlement = (over: object = {}): Settlement => parseSettlement(body(over))

    it("shows the last six characters, and the whole id if two links share them", () => {
        const twin = "00000000-0000-4000-8000-0d1f2f1f0a01"
        expect(linkNumber(LINK, [LINK, OTHER_LINK])).toBe("1f0a01")
        expect(linkNumber(LINK, [LINK, twin])).toBe(LINK)
    })

    it("always has the year", () => {
        expect(lessonLabel(parseSettlement(body()).unprocessed[0])).toBe("2026년 12월 28일 (월) 10:00~11:00")
        expect(startLabel(settlement({ linkedAt: "2025-06-01T09:00:00+09:00" }), undefined)).toContain("2025년 6월 1일")
    })

    it("never passes the day of the application off as the start", () => {
        const partner = { alias: "하늘", appliedAt: "2026-05-30T03:00:00.000Z" }
        expect(startLabel(settlement(), partner)).toBe("확인 안 됨 (2026년 5월 30일 신청)")
        expect(startLabel(settlement(), undefined)).toBe("확인 안 됨")
    })

    it("reads only its own address, also behind an earlier one", () => {
        expect(linkIdOfHash(linkHref(LINK))).toBe(LINK)
        expect(linkIdOfHash(`#link=${OTHER_LINK}#link=${LINK}`)).toBe(LINK)
        for (const hash of ["", "#", "#link=", "#link=../../admin", `#member=${LINK}`, `#link=${LINK}/x`]) expect(linkIdOfHash(hash)).toBeNull()
    })
})

describe("wording", () => {
    const { unprocessed, ...rest } = parseSettlement(body())
    const [first] = unprocessed

    it("says that a result is final and does not promise a deduction", () => {
        expect(outcomeNotes("COMPLETED", 7).join(" ")).toMatch(/남은 7회에서 1회를 차감.*처음 등록하기 전에 끝난 수업이면 차감하지 않아요.*고치거나 취소할 수 없어요/)
        expect(outcomeNotes("COMPLETED", null).join(" ")).toContain("차감 없이")
        expect(outcomeNotes("NO_SHOW", 7).join(" ")).toContain("남은 횟수는 그대로")
    })

    it("knows when completing is impossible", () => {
        expect([0, 1, null].map((remaining) => cannotComplete({ remaining }))).toEqual([true, false, false])
    })

    it("reports what the server has, not what was sent", () => {
        expect(doneMessage(first, "NO_SHOW", { ...rest, unprocessed })).toBe("2026년 12월 28일 (월) 10:00~11:00 수업을 불참으로 기록했어요. 남은 횟수는 7회예요.")
        expect(foundMessage(first, "COMPLETED", "COMPLETED")).toContain("완료로 기록된 것을 확인했어요")
        expect(foundMessage(first, "COMPLETED", "NO_SHOW")).toContain("이미 불참으로 기록돼 있어요. 이번 요청은 반영되지 않았어요")
    })

    it("does not claim that a refused replay saved nothing", () => {
        expect(refusedMessage("conflict", false)).toContain("기록하지 않았어요")
        expect(refusedMessage("conflict", true)).not.toContain("기록하지 않았어요")
    })

    it("explains a second factor instead of calling it missing access", () => {
        expect(closedMessage("forbidden", "MFA_REQUIRED")).toContain("추가 인증")
        expect(closedMessage("forbidden", "REAUTH_REQUIRED")).toContain("다시 로그인")
        expect(closedMessage("forbidden", undefined)).toContain("권한")
    })
})

describe("flags", () => {
    const FLAGS = ["NEXT_PUBLIC_TRAINER_ENABLED", "NEXT_PUBLIC_TRAINER_PT_ENABLED", "NEXT_PUBLIC_TRAINER_PT_SESSIONS_ENABLED"]
    beforeEach(() => FLAGS.forEach((flag) => vi.stubEnv(flag, "true")))
    afterEach(() => vi.unstubAllEnvs())

    it("needs all three", () => {
        expect(isSettlementsEnabled()).toBe(true)
    })

    it.each(FLAGS)("is off when %s is not exactly true", (flag) => {
        for (const value of ["", "false", "TRUE", "1"]) {
            vi.stubEnv(flag, value)
            expect(isSettlementsEnabled()).toBe(false)
        }
    })
})
