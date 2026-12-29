import { describe, expect, it, vi } from "vitest"
import { OPERATIONS_PATH, createOperationsApi, parseOperations, worstOf } from "@/app/admin/accounts/_lib/operationsApi"
import { TrainerAdminError } from "@/app/admin/accounts/_lib/trainerAdminApi"

/** The example of contract 09, section O2, with every level at OK. */
const answer = (patch: object = {}) => ({
    generatedAt: "2026-12-29T03:00:00Z",
    level: "OK",
    aiUsage: { level: "OK", date: "2026-12-29", usedCalls: 120, limitCalls: 1000, usedPercent: 12, warningPercent: 70, criticalPercent: 90 },
    aiSettlement: { level: "OK", overdueCount: 0, oldestOverdueMinutes: null, overdueAfterMinutes: 10, unknownCount: 0 },
    memory: { level: "OK", availableMiB: 949, lowSeconds: 0, lowBelowMiB: 400, criticalAfterSeconds: 300, sampledAt: "2026-12-29T02:59:45Z" },
    backup: { level: "OK", lastSucceededAt: "2026-12-28T18:05:00Z", ageHours: 8, maxAgeHours: 26, lastRunFailed: false },
    restoreDrill: {
        level: "OK", lastPassedAt: "2026-12-20T02:21:00Z", ageDays: 9, maxAgeDays: 30,
        durationSeconds: 1260, maxDurationSeconds: 3600, lastRunFailed: false,
    },
    membership: {
        level: "OK", activeTrainers: 3, activeMemberships: 21, trainersAtCapacity: 1, trainersWithoutCapacity: 0, membersWithMultipleLinks: 0,
    },
    consentRevision: { level: "OK", noticeVersion: "2026-12-29.2", affectedMemberships: 21, outdatedConsents: 0 },
    audit: { level: "OK", windowDays: 30, counts: [{ action: "TRAINER_GRANTED", count: 2 }, { action: "CAPACITY_CHANGED", count: 4 }] },
    ...patch,
})

const refused = (status: number, data: unknown = "") => Object.assign(new Error("http"), { response: { status, data } })

function setup(reply: unknown, { enabled = true, demo = false } = {}) {
    const get = vi.fn(async (...args: [url: string, config?: { signal?: AbortSignal }]) => {
        void args
        if (reply instanceof Error) throw reply
        return reply
    })
    return { get, api: createOperationsApi({ http: { get }, enabled, isDemo: () => demo }) }
}
const failure = (promise: Promise<unknown>) =>
    promise.then(
        () => "no failure",
        (error: unknown) => (error instanceof TrainerAdminError ? error.kind : error),
    )

describe("GET operations", () => {
    it("asks for one path without parameters and reads every section", async () => {
        const { api, get } = setup(answer())
        const { signal } = new AbortController()
        const operations = await api.getOperations(signal)
        expect(get.mock.calls).toEqual([[OPERATIONS_PATH, { signal }]])
        expect(OPERATIONS_PATH).toBe("/api/trainer/admin/operations")
        expect(operations?.level).toBe("OK")
        expect(operations?.aiUsage).toEqual({
            level: "OK",
            data: { usedCalls: 120, limitCalls: 1000, usedPercent: 12, warningPercent: 70, criticalPercent: 90 },
        })
        expect(operations?.audit.data?.counts).toEqual([{ action: "TRAINER_GRANTED", count: 2 }, { action: "CAPACITY_CHANGED", count: 4 }])
    })

    it.each([
        ["the flag is off", { enabled: false }, "disabled"],
        ["demo mode or a test role", { demo: true }, "demo"],
    ])("sends nothing while %s", async (_name, options, kind) => {
        const { api, get } = setup(answer(), options)
        expect(await failure(api.getOperations())).toBe(kind)
        expect(get).not.toHaveBeenCalled()
    })

    it.each([refused(404), refused(404, { code: "FEATURE_DISABLED" })])("is null while the server does not have it", async (error) => {
        expect(await setup(error).api.getOperations()).toBeNull()
    })

    it.each([
        [401, "", "unauthenticated"],
        [403, { code: "ACCOUNT_ACCESS_DENIED" }, "forbidden"],
        [500, "", "server"],
    ])("fails on %i", async (status, data, kind) => {
        expect(await failure(setup(refused(status, data)).api.getOperations())).toBe(kind)
    })

    it.each([["a login page", "<!doctype html>"], ["nothing", null], ["a list", []], ["no time", answer({ generatedAt: "soon" })]])(
        "does not read %s as an answer",
        async (_name, body) => {
            expect(await failure(setup(body).api.getOperations())).toBe("malformed")
        },
    )
})

describe("what cannot be read is never fine", () => {
    const SECTIONS = ["aiUsage", "aiSettlement", "memory", "backup", "restoreDrill", "membership", "consentRevision", "audit"] as const

    it.each(SECTIONS)("%s: missing, UNKNOWN and broken all close only that section", (name) => {
        const fine = answer()[name]
        for (const section of [undefined, null, "OK", { ...fine, level: "UNKNOWN" }, { ...fine, level: "GREAT" }, { level: "OK" }]) {
            const operations = parseOperations(answer({ [name]: section }))
            expect(operations[name]).toEqual({ level: "UNKNOWN", data: null })
            expect(operations.level).toBe("UNKNOWN")
            for (const other of SECTIONS) if (other !== name) expect(operations[other].data).not.toBeNull()
        }
    })

    it("keeps a warning whose numbers are broken", () => {
        const operations = parseOperations(answer({ backup: { level: "CRITICAL", maxAgeHours: "26" } }))
        expect(operations.backup).toEqual({ level: "CRITICAL", data: null })
        expect(operations.level).toBe("CRITICAL")
    })

    it("does not show the fixed values of an UNKNOWN section as measured ones", () => {
        const aiUsage = { level: "UNKNOWN", date: "2026-12-29", usedCalls: null, limitCalls: 1000, usedPercent: null, warningPercent: 70, criticalPercent: 90 }
        expect(parseOperations(answer({ aiUsage })).aiUsage).toEqual({ level: "UNKNOWN", data: null })
    })

    it("takes the worst level, whatever the summary says", () => {
        expect(parseOperations(answer({ level: "OK", aiUsage: { ...answer().aiUsage, level: "WARNING" } })).level).toBe("WARNING")
        expect(parseOperations(answer({ level: "CRITICAL" })).level).toBe("CRITICAL")
        expect(parseOperations(answer({ level: undefined })).level).toBe("UNKNOWN")
        expect(worstOf(["WARNING", "UNKNOWN", "OK"])).toBe("WARNING")
        expect(worstOf([])).toBe("OK")
    })

    it("reads a closed paid AI, but not a missing percentage next to a limit", () => {
        const closed = { ...answer().aiUsage, limitCalls: 0, usedPercent: null }
        expect(parseOperations(answer({ aiUsage: closed })).aiUsage.data?.usedPercent).toBeNull()
        expect(parseOperations(answer({ aiUsage: { ...closed, limitCalls: 1000 } })).aiUsage).toEqual({ level: "UNKNOWN", data: null })
    })

    it("reads 'none recorded' as an answer", () => {
        const backup = { level: "CRITICAL", lastSucceededAt: null, ageHours: null, maxAgeHours: 26, lastRunFailed: false }
        expect(parseOperations(answer({ backup })).backup.data).toEqual({ lastSucceededAt: null, ageHours: null, maxAgeHours: 26, lastRunFailed: false })
    })
})

it("drops money, names and ids that were sent by mistake", () => {
    const leak = { costUsd: 12.5, email: "someone@example.invalid", nickname: "운동하는곰", accountId: "3f0c1f6e" }
    const operations = parseOperations(
        answer({ ...leak, membership: { ...answer().membership, ...leak }, audit: { level: "OK", windowDays: 30, counts: [{ action: "ADMIN_GRANTED", count: 1, ...leak }] } }),
    )
    expect(JSON.stringify(operations)).not.toMatch(/costUsd|12\.5|example\.invalid|운동하는곰|3f0c1f6e/)
})

it("does not accept free text as the name of an action", () => {
    const counts = [{ action: "김회원 정지", count: 1 }]
    expect(parseOperations(answer({ audit: { level: "OK", windowDays: 30, counts } })).audit).toEqual({ level: "UNKNOWN", data: null })
})
