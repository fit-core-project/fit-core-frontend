import { beforeEach, describe, expect, it, vi } from "vitest"
import type { Persona } from "@/app/admin/sandbox/_lib/sandboxContract"
import { permits } from "@/app/admin/sandbox/pt/allow"
import { createPtApi } from "@/app/admin/sandbox/pt/api"
import { soonSlot } from "@/app/admin/sandbox/pt/lessonText"
import {
    parseConsents,
    parseDiet,
    parseMemberShares,
    parseReceivedShare,
    parseReceivedShares,
    parseShareConsent,
    parseSharePreview,
    parseWorkouts,
} from "@/app/admin/sandbox/pt/parse"
import { slotProblem } from "@/app/pt-calendar/calendar"

const L = "0a1b2c3d-0000-4000-8000-00000000000a"
const I = "0a1b2c3d-0000-4000-8000-00000000000b"
const HASH = "ab".repeat(32)

const set = { setIndex: 1, setType: "working", reps: 8, weightKg: 60, restSec: 90 }
const workout = { date: "2026-12-28", minutes: 40, exercises: [{ name: "스쿼트", sets: [set] }], food: null }
const food = { mealType: "lunch", name: "현미밥", amountG: null, kcal: 300, proteinG: 6, carbsG: null, fatG: null }
const diet = { date: "2026-12-29", minutes: null, exercises: null, food }
const period = { approvedAt: "2026-12-29T01:00:00Z", expiresAt: "2027-01-28T01:00:00Z" }
const share = { shareId: I, itemType: "WORKOUT", itemId: L, ...period, content: workout }
const preview = {
    linkId: L,
    itemType: "WORKOUT",
    itemId: I,
    previewHash: HASH,
    noticeVersion: "share-v1",
    shareDays: 30,
    content: workout,
}

describe("requests", () => {
    const call = vi.fn()
    beforeEach(() => call.mockReset().mockResolvedValue(null))
    const api = createPtApi({ call: call as never })
    const appointment = { id: I, version: 3 } as never
    const grant = { kind: "GRANT", body: { version: 1, requestId: "r", quantity: 10 } } as const
    const outcome = {
        kind: "OUTCOME",
        appointmentId: I,
        body: { version: 1, requestId: "r", appointmentVersion: 2, outcome: "COMPLETED" },
    } as const

    const COMMON: [string, () => Promise<unknown>, string][] = [
        ["links", () => api.links(), "GET /api/trainer/links"],
        ["summary", () => api.summary(L), `GET /api/trainer/pt/links/${L}/sessions/summary`],
        ["cancel", () => api.decide(L, appointment, "cancel"), `POST /api/trainer/pt/links/${L}/appointments/${I}/cancel`],
    ]
    const TRAINER: typeof COMMON = [
        [
            "propose",
            () => api.propose(L, { date: "2027-01-05", startTime: "10:00", endTime: "11:00" }),
            `POST /api/trainer/pt/links/${L}/appointments`,
        ],
        ["grant", () => api.write(L, grant), `POST /api/trainer/pt/links/${L}/sessions/grants`],
        ["outcome", () => api.write(L, outcome), `POST /api/trainer/pt/links/${L}/sessions/appointments/${I}/outcome`],
        ["received", () => api.received(L), `GET /api/trainer/shares/received/${L}`],
        ["receivedOne", () => api.receivedOne(L, I), `GET /api/trainer/shares/received/${L}/${I}`],
    ]
    const MEMBER: typeof COMMON = [
        ["accept", () => api.decide(L, appointment, "accept"), `POST /api/trainer/pt/links/${L}/appointments/${I}/accept`],
        ["decline", () => api.decide(L, appointment, "decline"), `POST /api/trainer/pt/links/${L}/appointments/${I}/decline`],
        ["consents", () => api.consents(), "GET /api/trainer/privacy/consents"],
        ["grantSensitive", () => api.grantSensitive("s1"), "PUT /api/trainer/privacy/consents/SENSITIVE"],
        ["grantSharing", () => api.grantSharing(L, "share-v1"), `PUT /api/trainer/shares/links/${L}/consent`],
        ["withdrawSharing", () => api.withdrawSharing(L), `DELETE /api/trainer/shares/links/${L}/consent`],
        ["workouts", () => api.workouts(2), "GET /api/workouts/recent?page=2&size=10"],
        ["diet", () => api.diet("2026-12-29"), "GET /api/diet-logs/summary?date=2026-12-29"],
        ["preview", () => api.preview(L, { itemType: "DIET", itemId: I }), "POST /api/trainer/shares/preview"],
        ["share", () => api.share(preview as never), "POST /api/trainer/shares"],
        ["stopShare", () => api.stopShare(I), `DELETE /api/trainer/shares/${I}`],
    ]

    it.each([
        ...COMMON.map((row) => [...row, ["TRAINER", "MEMBER_1"]] as const),
        ...TRAINER.map((row) => [...row, ["TRAINER"]] as const),
        ...MEMBER.map((row) => [...row, ["MEMBER_1", "MEMBER_2"]] as const),
    ])("%s asks one allowed route", async (_, send, expected, personas) => {
        await send()
        expect(call).toHaveBeenCalledTimes(1)
        const [method, path] = call.mock.calls[0]
        expect(`${method} ${path}`).toBe(expected)
        for (const persona of personas) expect(permits(method, path, persona as Persona)).toBe(true)
    })

    it("asks for six weeks of appointments from today in Korea", async () => {
        vi.useFakeTimers({ toFake: ["Date"], now: Date.UTC(2026, 11, 29, 15, 30) }) // 00:30 of the 30th in Korea
        try {
            await api.appointments(L)
        } finally {
            vi.useRealTimers()
        }
        const [method, path] = call.mock.calls[0]
        expect(path).toBe(`/api/trainer/pt/links/${L}/appointments?from=2026-12-30&to=2027-02-09`)
        expect(permits(method, path, "TRAINER")).toBe(true)
    })

    it("sends only the agreed fields", async () => {
        const slot = { date: "2027-01-05", startTime: "10:00", endTime: "11:00", memo: "x" }
        await api.propose(L, slot)
        await api.decide(L, { id: I, version: 3, linkId: L } as never, "accept")
        await api.write(L, outcome)
        await api.grantSensitive("s1")
        await api.preview(L, { itemType: "DIET", itemId: I })
        await api.share(preview as never)
        expect(call.mock.calls.map(([, , , options]) => options.body)).toEqual([
            { date: "2027-01-05", startTime: "10:00", endTime: "11:00" },
            { version: 3 },
            outcome.body,
            { version: "s1", confirmed: true },
            { linkId: L, itemType: "DIET", itemId: I },
            {
                linkId: L,
                itemType: "WORKOUT",
                itemId: I,
                previewHash: HASH,
                noticeVersion: "share-v1",
                confirmed: true,
            },
        ])
    })
})

describe("answers", () => {
    it("copies only what may be shown", () => {
        const extra = { ...share, memberEmail: "x@example.invalid", content: { ...workout, memo: "비공개" } }
        expect(JSON.stringify(parseMemberShares([extra]))).not.toMatch(/비공개|example/)
        expect(parseReceivedShares([{ ...share, date: null }])).toEqual([
            {
                shareId: I,
                itemType: "WORKOUT",
                date: null,
                approvedAt: "2026-12-29T01:00:00.000Z",
                expiresAt: "2027-01-28T01:00:00.000Z",
            },
        ])
    })

    it("reads a meal and a workout", () => {
        const asked = { itemType: "DIET", itemId: I } as const
        expect(parseSharePreview({ ...preview, itemType: "DIET", content: diet }, L, asked).content).toEqual(diet)
        expect(parseReceivedShare(share, I).content).toEqual(workout)
        expect(parseReceivedShare({ ...share, itemType: "DIET", content: diet }, I).content).toEqual(diet)
    })

    const asked = { itemType: "WORKOUT", itemId: I } as const
    it.each<[string, () => unknown]>([
        ["a preview of another record", () => parseSharePreview({ ...preview, itemId: L }, L, asked)],
        ["a preview for another trainer", () => parseSharePreview({ ...preview, linkId: I }, L, asked)],
        ["a preview of another kind", () => parseSharePreview({ ...preview, itemType: "DIET", content: diet }, L, asked)],
        ["a preview without its hash", () => parseSharePreview({ ...preview, previewHash: "" }, L, asked)],
        ["a preview without content", () => parseSharePreview({ ...preview, content: null }, L, asked)],
        ["a workout without exercises", () => parseReceivedShare({ ...share, content: { ...workout, exercises: null } }, I)],
        ["a meal without food", () => parseReceivedShare({ ...share, itemType: "DIET", content: workout }, I)],
        ["another share", () => parseReceivedShare({ ...share, shareId: L }, I)],
        ["the consent of another link", () => parseShareConsent({ linkId: I }, L)],
        ["a consent that is not a clear yes or no", () => parseShareConsent({ linkId: L, granted: "true" }, L)],
        ["an unknown record kind", () => parseMemberShares([{ ...share, itemType: "NOTE" }])],
        ["a share without an end", () => parseMemberShares([{ ...share, expiresAt: null }])],
        ["a page instead of a list", () => parseMemberShares({ content: [share] })],
        ["meals of another day", () => parseDiet({ date: "2026-12-28", items: [] }, "2026-12-29")],
        ["workouts without an end mark", () => parseWorkouts({ content: [] })],
        ["consents of an unknown purpose", () => parseConsents({ consents: [{ purpose: "ALL" }] })],
        ["no answer", () => parseConsents(null)],
    ])("refuses %s", (_, read) => {
        expect(read).toThrow(/^\[Trainer Contract\] /)
    })

    it("names the field and never the value", () => {
        expect(() => parseMemberShares([{ ...share, itemType: "SECRET-VALUE" }])).toThrow("[Trainer Contract] itemType")
    })

    it("lists own records with their titles", () => {
        const page = { last: false, content: [{ id: I, workoutDate: "2026-12-28", sets: [{}, {}] }] }
        expect(parseWorkouts(page)).toEqual({ last: false, records: [{ id: I, title: "12월 28일", meta: "2세트" }] })
        const items = [
            { id: I, foodName: "현미밥", mealType: "lunch", kcal: 300 },
            { id: L, foodName: "물", mealType: null, kcal: null },
        ]
        expect(parseDiet({ date: "2026-12-29", items }, "2026-12-29").records).toEqual([
            { id: I, title: "현미밥", meta: "점심 · 300kcal" },
            { id: L, title: "물", meta: "기타" },
        ])
    })
})

describe("soonSlot", () => {
    const kst = (day: number, hour: number, minute: number, second = 0) =>
        Date.UTC(2026, 11, day, hour - 9, minute, second)

    it("starts in five minutes and lasts one", () => {
        expect(soonSlot(kst(29, 10, 0))).toEqual({ date: "2026-12-29", startTime: "10:05", endTime: "10:06" })
    })

    it("is a valid proposal at every minute of a day, around midnight too", () => {
        for (let minute = 0; minute < 1440; minute++) {
            const now = kst(29, 0, minute, 59)
            const clock = { date: "2026-12-29", time: new Date(now + 9 * 3_600_000).toISOString().slice(11, 16) }
            expect(slotProblem(soonSlot(now), clock), clock.time).toBeNull()
        }
    })
})
