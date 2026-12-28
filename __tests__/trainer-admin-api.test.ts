import { describe, expect, it, vi } from "vitest"
import { PAGE_SIZE, TrainerAdminError, createTrainerAdminApi, toTrainerAdminError } from "@/app/admin/accounts/_lib/trainerAdminApi"

const ACCOUNT_ID = "3f0c1f6e-8f7e-4a52-9d6f-1f2f9a0b1c2d"
const OTHER_ID = "9a1b2c3d-0000-4a52-9d6f-1f2f9a0b1c2d"

const account = {
    accountId: ACCOUNT_ID,
    nickname: "운동하는곰",
    maskedEmail: "be***@example.invalid",
    status: "ACTIVE",
    role: "MEMBER",
    trainerStatus: null,
    activeLinkCount: 2,
    createdAt: "2026-12-01T00:00:00Z",
}

const application = {
    applicationId: "app-1",
    displayName: "곰트레이너",
    introduction: null,
    status: "PENDING",
    reasonCode: null,
    submittedAt: "2026-12-28T01:00:00Z",
    decidedAt: null,
}

const page = (content: unknown[]) => ({ content, number: 0, size: PAGE_SIZE, totalPages: 1, totalElements: content.length })

function setup(reply: unknown, { enabled = true, demo = false } = {}) {
    const respond = async () => {
        if (reply instanceof HttpFailure) throw reply
        return reply
    }
    const http = { get: vi.fn(respond), post: vi.fn(respond), delete: vi.fn(respond) }
    const calls = () => http.get.mock.calls.length + http.post.mock.calls.length + http.delete.mock.calls.length
    return { api: createTrainerAdminApi({ http, enabled, isDemo: () => demo }), http, calls }
}

/** Same shape as an axios error, including the request data that must not leak into our error. */
class HttpFailure extends Error {
    config = { headers: { Authorization: "Bearer secret" }, data: "someone@example.invalid" }
    response: { status: number; data: unknown }
    constructor(status: number, code?: string) {
        super("Request failed")
        this.response = { status, data: code ? { code, message: "내부 메시지" } : "" }
    }
}

const kindOf = (promise: Promise<unknown>) =>
    promise.then(
        () => "resolved",
        (error: unknown) => (error instanceof TrainerAdminError ? error.kind : "other"),
    )

describe("fail closed before any request", () => {
    it.each([
        ["flag off", { enabled: false }, "disabled"],
        ["demo mode", { demo: true }, "demo"],
    ] as const)("%s sends nothing", async (_name, options, kind) => {
        const { api, calls } = setup({ role: "ADMIN", applicationStatus: "NONE" }, options)
        expect(await kindOf(api.getAccess())).toBe(kind)
        expect(await kindOf(api.searchAccounts({ page: 0 }))).toBe(kind)
        expect(await kindOf(api.suspendAccount(ACCOUNT_ID, "OTHER"))).toBe(kind)
        expect(await kindOf(api.withdrawApplication())).toBe(kind)
        expect(calls()).toBe(0)
    })

    it.each(["..", "../me", "a/b", "a?b=1", "", "a b"])("rejects %j as an id in a path", async (id) => {
        const { api, calls } = setup(account)
        expect(await kindOf(api.getAccount(id))).toBe("malformed")
        expect(await kindOf(api.revokeTrainer(id, "OTHER"))).toBe("malformed")
        expect(await kindOf(api.approveApplication(id, "OTHER"))).toBe("malformed")
        expect(calls()).toBe(0)
    })
})

describe("GET /api/trainer/me", () => {
    it("returns the role and application state only", async () => {
        const { api, http } = setup({ role: "MEMBER", applicationStatus: "REVOKED", email: "x@example.invalid" })
        expect(await api.getAccess()).toEqual({ role: "MEMBER", applicationStatus: "REVOKED" })
        expect(http.get).toHaveBeenCalledWith("/api/trainer/me", { signal: undefined })
    })

    it.each([
        null,
        "",
        "<html></html>",
        [],
        {},
        { role: "ADMIN" },
        { role: "ROLE_ADMIN", applicationStatus: "NONE" },
        { role: "admin", applicationStatus: "NONE" },
        { role: ["ADMIN"], applicationStatus: "NONE" },
        { role: "ADMIN", applicationStatus: "CANCELED" },
    ])("refuses %j instead of guessing a role", async (reply) => {
        expect(await kindOf(setup(reply).api.getAccess())).toBe("malformed")
    })

    it("treats a missing endpoint as a closed feature", async () => {
        expect(await kindOf(setup(new HttpFailure(404)).api.getAccess())).toBe("disabled")
        expect(await kindOf(setup(new HttpFailure(404, "FEATURE_DISABLED")).api.getAccess())).toBe("disabled")
    })
})

describe("account responses", () => {
    it("drops every field that is not in the contract", async () => {
        const leaky = {
            ...account,
            realName: "홍길동",
            email: "bear@example.invalid",
            birthDate: "1990-01-01",
            bodyCompositionSnapshot: [{ weight: 80 }],
        }
        const { items } = await setup(page([leaky])).api.searchAccounts({ page: 0 })
        expect(items).toEqual([{ ...account, createdAt: "2026-12-01T00:00:00.000Z" }])
    })

    it("hides an email the backend did not mask", async () => {
        const { items } = await setup(page([{ ...account, maskedEmail: "bear@example.invalid" }])).api.searchAccounts({ page: 0 })
        expect(items[0].maskedEmail).toBeNull()
    })

    it("marks unknown enum values instead of failing the whole list", async () => {
        const { items } = await setup(page([{ ...account, role: "ROLE_USER", status: "LOCKED", trainerStatus: "PAUSED" }])).api.searchAccounts({
            page: 0,
        })
        expect(items[0]).toMatchObject({ role: "UNKNOWN", status: "UNKNOWN", trainerStatus: "UNKNOWN" })
    })

    it("removes characters that can disguise a nickname", async () => {
        const { items } = await setup(page([{ ...account, nickname: "\u202Eabc\u200B" }])).api.searchAccounts({ page: 0 })
        expect(items[0].nickname).toBe("abc")
    })

    it("refuses details of a different account", async () => {
        const { api } = setup({ ...account, accountId: OTHER_ID, links: [] })
        expect(await kindOf(api.getAccount(ACCOUNT_ID))).toBe("malformed")
    })

    it("keeps only share counts for links", async () => {
        const link = {
            linkId: "link-1",
            accountIsTrainer: false,
            counterpartAccountId: OTHER_ID,
            counterpartNickname: null,
            status: "ACTIVE",
            activeShareCount: 3,
            linkedAt: "2026-12-10T00:00:00",
            endedAt: null,
            shares: [{ itemType: "DIET_LOG" }],
        }
        const { links } = await setup({ ...account, links: [link] }).api.getAccount(ACCOUNT_ID)
        const { shares, ...expected } = link
        expect(shares).toHaveLength(1)
        // No offset in the timestamp: read as UTC, whatever the device time zone.
        expect(links).toEqual([{ ...expected, linkedAt: "2026-12-10T00:00:00.000Z" }])
    })

    it("accepts Page and PagedModel, and refuses a list without paging numbers", async () => {
        const nested = { content: [account], page: { number: 2, size: PAGE_SIZE, totalPages: 3, totalElements: 41 } }
        expect(await setup(nested).api.searchAccounts({ page: 2 })).toMatchObject({ page: 2, totalPages: 3, totalItems: 41 })
        expect(await kindOf(setup([account]).api.searchAccounts({ page: 0 }))).toBe("malformed")
        expect(await kindOf(setup({ content: [account] }).api.searchAccounts({ page: 0 }))).toBe("malformed")
    })
})

describe("requests", () => {
    it("sends the search text in the body, never in the URL", async () => {
        const { api, http } = setup(page([]))
        await api.searchAccounts({ queryType: "EMAIL_EXACT", query: "bear@example.invalid", role: "TRAINER", status: "BANNED", page: 1 })
        expect(http.post).toHaveBeenCalledWith(
            "/api/admin/accounts/search",
            { queryType: "EMAIL_EXACT", query: "bear@example.invalid", role: "TRAINER", status: "BANNED", page: 1, size: PAGE_SIZE },
            { signal: undefined },
        )
        expect(http.get).not.toHaveBeenCalled()
    })

    it("sends a reason code with every decision", async () => {
        const { api, http } = setup({ accountId: ACCOUNT_ID, status: "BANNED", trainerStatus: null, changed: true })
        await api.suspendAccount(ACCOUNT_ID, "SECURITY_RISK")
        await api.restoreAccount(ACCOUNT_ID, "OWNER_REQUEST", false)
        await api.revokeTrainer(ACCOUNT_ID, "POLICY_VIOLATION")
        await api.approveApplication("app-1", "OWNER_REQUEST")
        await api.rejectApplication("app-1", "OTHER")
        expect(http.post.mock.calls).toEqual([
            [`/api/admin/accounts/${ACCOUNT_ID}/suspend`, { reasonCode: "SECURITY_RISK" }],
            [`/api/admin/accounts/${ACCOUNT_ID}/restore`, { reasonCode: "OWNER_REQUEST", restoreTrainer: false }],
            [`/api/admin/trainers/${ACCOUNT_ID}/revoke`, { reasonCode: "POLICY_VIOLATION" }],
            ["/api/admin/trainer-applications/app-1/approve", { reasonCode: "OWNER_REQUEST" }],
            ["/api/admin/trainer-applications/app-1/reject", { reasonCode: "OTHER" }],
        ])
    })

    it("does not call a decision done when the reply is empty or about another account", async () => {
        expect(await kindOf(setup("").api.suspendAccount(ACCOUNT_ID, "OTHER"))).toBe("malformed")
        expect(await kindOf(setup({ accountId: OTHER_ID, changed: true }).api.suspendAccount(ACCOUNT_ID, "OTHER"))).toBe("malformed")
    })

    it("sends audit filters as given", async () => {
        const { api, http } = setup(page([]))
        await api.listAuditLogs({ action: "ACCOUNT_SUSPENDED", targetId: ACCOUNT_ID, from: "2026-12-01T00:00:00.000Z" }, 0)
        expect(http.get).toHaveBeenCalledWith("/api/admin/audit-logs", {
            signal: undefined,
            params: { action: "ACCOUNT_SUSPENDED", targetId: ACCOUNT_ID, from: "2026-12-01T00:00:00.000Z", page: 0, size: PAGE_SIZE },
        })
    })

    it("offers no way to assign an admin or to edit the audit log", () => {
        expect(Object.keys(setup(null).api).sort()).toEqual([
            "approveApplication",
            "getAccess",
            "getAccount",
            "getMyApplication",
            "listApplications",
            "listAuditLogs",
            "rejectApplication",
            "restoreAccount",
            "revokeTrainer",
            "searchAccounts",
            "submitApplication",
            "suspendAccount",
            "withdrawApplication",
        ])
    })
})

describe("audit log", () => {
    it("shows fixed state tokens and hides free text or JSON", async () => {
        const log = {
            auditId: "audit-1",
            action: "ACCOUNT_SUSPENDED",
            targetType: "ACCOUNT",
            targetId: null,
            reasonCode: "OTHER",
            beforeState: "ACTIVE",
            afterState: '{"email":"bear@example.invalid"}',
            createdAt: "2026-12-28T01:00:00Z",
        }
        const { items } = await setup(page([log])).api.listAuditLogs({}, 0)
        expect(items[0]).toMatchObject({ beforeState: "ACTIVE", afterState: null, targetId: null })
    })
})

describe("trainer application", () => {
    it("returns null only when the server says there is no application", async () => {
        expect(await setup(new HttpFailure(404, "APPLICATION_NOT_FOUND")).api.getMyApplication()).toBeNull()
        expect(await kindOf(setup(new HttpFailure(404)).api.getMyApplication())).toBe("not-found")
    })

    it("submits with the explicit confirmation", async () => {
        const { api, http } = setup(application)
        await api.submitApplication({ displayName: "곰트레이너", introduction: null, noticeVersion: "v1" })
        expect(http.post).toHaveBeenCalledWith("/api/trainer-applications", {
            displayName: "곰트레이너",
            introduction: null,
            noticeVersion: "v1",
            confirmed: true,
        })
    })

    it("withdraws on an empty 204 reply", async () => {
        const { api, http } = setup("")
        await expect(api.withdrawApplication()).resolves.toBeUndefined()
        expect(http.delete).toHaveBeenCalledWith("/api/trainer-applications/me")
    })

    it("does not invent who applied when the backend leaves it out", async () => {
        const { items } = await setup(page([application])).api.listApplications({ status: "PENDING", page: 0 })
        expect(items[0]).toMatchObject({ applicationId: "app-1", accountId: null, nickname: null, maskedEmail: null })
    })
})

describe("toTrainerAdminError", () => {
    it.each([
        [400, "invalid"],
        [401, "unauthenticated"],
        [403, "forbidden"],
        [404, "not-found"],
        [409, "conflict"],
        [429, "rate-limited"],
        [500, "server"],
        [503, "server"],
    ])("maps %i to %s", (status, kind) => {
        expect(toTrainerAdminError(new HttpFailure(status)).kind).toBe(kind)
    })

    it("keeps the server code but none of the request", () => {
        const error = toTrainerAdminError(new HttpFailure(409, "INVALID_STATE"))
        expect(error).toMatchObject({ kind: "conflict", code: "INVALID_STATE" })
        const exposed = JSON.stringify([error.message, ...Object.values(error)])
        expect(exposed).not.toContain("secret")
        expect(exposed).not.toContain("example.invalid")
        expect(exposed).not.toContain("내부 메시지")
    })

    it("separates a cancelled request from an unreachable server", () => {
        expect(toTrainerAdminError({ code: "ERR_CANCELED" }).kind).toBe("canceled")
        expect(toTrainerAdminError({ code: "ERR_NETWORK" }).kind).toBe("unreachable")
        expect(toTrainerAdminError({ code: "ECONNABORTED" }).kind).toBe("unreachable")
    })
})
