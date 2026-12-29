import { describe, expect, it, vi } from "vitest"
import {
    PAGE_SIZE,
    TrainerAdminError,
    createCapacityAdminApi,
    createTrainerAdminApi,
    isOutcomeUnknown,
} from "@/app/admin/accounts/_lib/trainerAdminApi"

const TRAINER_ID = "3f0c1f6e-8f7e-4a52-9d6f-1f2f9a0b1c2d"
const OTHER_ID = "9a1b2c3d-0000-4a52-9d6f-1f2f9a0b1c2d"
const CAPACITY_URL = `/api/admin/trainers/${TRAINER_ID}/capacity`

class HttpFailure extends Error {
    response: { status: number; data: unknown }
    constructor(status: number, code?: string) {
        super("Request failed")
        this.response = { status, data: code ? { code } : "" }
    }
}

function setup(reply: unknown, { enabled = true, demo = false } = {}) {
    const respond = async () => {
        if (reply instanceof HttpFailure) throw reply
        return reply
    }
    const http = { get: vi.fn(respond), post: vi.fn(respond), put: vi.fn(respond) }
    const options = { http, enabled, isDemo: () => demo }
    const calls = () => Object.values(http).reduce((sum, method) => sum + method.mock.calls.length, 0)
    return { capacity: createCapacityAdminApi(options), accounts: createTrainerAdminApi(options), http, calls }
}

const failureOf = (promise: Promise<unknown>): Promise<TrainerAdminError> =>
    promise.then(
        () => {
            throw new Error("expected a failure")
        },
        (error: unknown) => {
            if (error instanceof TrainerAdminError) return error
            throw error
        },
    )
const kindOf = async (promise: Promise<unknown>) => (await failureOf(promise)).kind

const saved = { maxMembers: 10, activeCount: 3, remaining: 7 }

describe("capacity requests fail closed", () => {
    it.each([
        ["flag off", { enabled: false }, "disabled"],
        ["demo mode", { demo: true }, "demo"],
    ] as const)("%s sends nothing", async (_name, options, kind) => {
        const { capacity, calls } = setup(saved, options)
        expect(await kindOf(capacity.getCapacity(TRAINER_ID))).toBe(kind)
        expect(await kindOf(capacity.setCapacity(TRAINER_ID, 10))).toBe(kind)
        expect(calls()).toBe(0)
    })

    it.each([null, undefined, 0, -1, 10.5, 10_001, Number.NaN, Number.POSITIVE_INFINITY, "10"])("never sends %j as a capacity", async (value) => {
        const { capacity, calls } = setup(saved)
        expect(await kindOf(capacity.setCapacity(TRAINER_ID, value as number))).toBe("invalid")
        expect(calls()).toBe(0)
    })

    it.each(["..", "../me", "a/b", "a?b=1", ""])("rejects %j as an id in a path", async (id) => {
        const { capacity, calls } = setup(saved)
        expect(await kindOf(capacity.getCapacity(id))).toBe("malformed")
        expect(await kindOf(capacity.setCapacity(id, 10))).toBe("malformed")
        expect(calls()).toBe(0)
    })

    it("has no call that assigns members, changes a role or edits an identity", () => {
        expect(Object.keys(setup(null).capacity).sort()).toEqual(["getCapacity", "setCapacity"])
    })
})

describe("GET capacity", () => {
    it.each([
        [{ maxMembers: null, activeCount: 0, remaining: 0 }],
        [{ maxMembers: 10, activeCount: 3, remaining: 7 }],
        [{ maxMembers: 3, activeCount: 3, remaining: 0 }],
    ])("reads %j without writing anything", async (reply) => {
        const { capacity, http, calls } = setup({ ...reply, email: "bear@example.invalid" })
        expect(await capacity.getCapacity(TRAINER_ID)).toStrictEqual(reply)
        expect(http.get).toHaveBeenCalledWith(CAPACITY_URL, { signal: undefined })
        expect(calls()).toBe(1)
    })

    it.each([
        ["nothing", ""],
        ["no maximum", { activeCount: 0, remaining: 0 }],
        ["no member count", { maxMembers: 10, remaining: 10 }],
        ["no remaining seats", { maxMembers: 10, activeCount: 3 }],
        ["a text number", { maxMembers: "10", activeCount: 3, remaining: 7 }],
        ["a negative count", { maxMembers: 10, activeCount: -1, remaining: 11 }],
        ["an out-of-range maximum", { maxMembers: 10_001, activeCount: 0, remaining: 10_001 }],
        ["seats without a maximum", { maxMembers: null, activeCount: 0, remaining: 10 }],
        ["numbers that disagree", { maxMembers: 10, activeCount: 10, remaining: 1 }],
    ])("refuses a reply with %s", async (_name, reply) => {
        expect(await kindOf(setup(reply).capacity.getCapacity(TRAINER_ID))).toBe("malformed")
    })

    it.each([
        [403, undefined],
        [404, undefined],
        [404, "FEATURE_DISABLED"],
    ])("closes only the capacity on %i %s", async (status, code) => {
        expect(await setup(new HttpFailure(status, code)).capacity.getCapacity(TRAINER_ID)).toBeNull()
    })

    it.each([
        [401, "unauthenticated"],
        [500, "server"],
    ])("still fails on %i", async (status, kind) => {
        expect(await kindOf(setup(new HttpFailure(status)).capacity.getCapacity(TRAINER_ID))).toBe(kind)
    })
})

describe("PUT capacity", () => {
    it("sends the number alone, once", async () => {
        const { capacity, http, calls } = setup(saved)
        expect(await capacity.setCapacity(TRAINER_ID, 10)).toEqual(saved)
        expect(http.put.mock.calls).toStrictEqual([[CAPACITY_URL, { maxMembers: 10 }]])
        expect(calls()).toBe(1)
    })

    it("does not report success when the server saved another number", async () => {
        expect(isOutcomeUnknown(await failureOf(setup(saved).capacity.setCapacity(TRAINER_ID, 20)))).toBe(true)
    })

    it.each([
        [400, "invalid"],
        [403, "forbidden"],
        [409, "conflict"],
    ])("reports a refusal with %i", async (status, kind) => {
        expect(await kindOf(setup(new HttpFailure(status)).capacity.setCapacity(TRAINER_ID, 10))).toBe(kind)
    })
})

describe("V14 AccountViews", () => {
    const page = (content: unknown[]) => ({ content, number: 0, size: PAGE_SIZE, totalPages: 1, totalElements: content.length })

    it("returns the account state that a decision left behind", async () => {
        const reply = { accountId: TRAINER_ID, status: "BANNED", role: "TRAINER", trainerStatus: "SUSPENDED", changed: true }
        expect(await setup(reply).accounts.suspendAccount(TRAINER_ID, "SECURITY_RISK")).toEqual({
            changed: true,
            account: { status: "BANNED", role: "TRAINER", trainerStatus: "SUSPENDED" },
        })
    })

    it("reads who made a change, and shows only tokens or a short number as its state", async () => {
        const log = {
            auditId: "1",
            action: "TRAINER_REVOKED",
            actorId: OTHER_ID,
            targetId: TRAINER_ID,
            reasonCode: "OTHER",
            beforeState: "TRAINER/ACTIVE",
            afterState: "MEMBER/ACTIVE",
            createdAt: "2026-12-28T01:00:00Z",
        }
        const read = async (patch: object) => (await setup(page([{ ...log, ...patch }])).accounts.listAuditLogs({}, 0)).items[0]
        expect(await read({})).toMatchObject({ actorId: OTHER_ID, beforeState: "TRAINER/ACTIVE", afterState: "MEMBER/ACTIVE" })
        expect(await read({ action: "MASTER_BOOTSTRAPPED", actorId: null })).toMatchObject({ action: "MASTER_BOOTSTRAPPED", actorId: null })
        expect(await read({ beforeState: "10", afterState: "010-1234-5678" })).toMatchObject({ beforeState: "10", afterState: null })
    })
})
