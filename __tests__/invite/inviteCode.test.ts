import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import {
    codeFromHash,
    codeFromInput,
    dropInvite,
    forgetInviteVisit,
    heldInvite,
    holdInvite,
    isDelegationToken,
    readInviteVisit,
    rememberInviteVisit,
    takeInviteFromAddress,
} from "@/lib/invite/inviteCode"
import { invitationApi, inviteProblem, parseClaim, parsePending, parsePreview } from "@/lib/invite/invitationApi"
import { PublicApiError } from "@/lib/auth/publicApi"
import { SessionChangedError } from "@/app/trainer/session"

const CODE = `Trainer-Link_${"a".repeat(30)}`
const OTHER = `Another-Link_${"b".repeat(30)}`
const GRANT = "0123456789abcdef".repeat(4)
const ID = "11111111-1111-4111-8111-111111111111"

const storage = new Map<string, string>()
const location = { pathname: "/invite", hash: "", search: "" }
const replaceState = vi.fn((_state: unknown, _title: string, url: string) => Object.assign(location, { pathname: url, hash: "" }))

beforeEach(() => {
    storage.clear()
    replaceState.mockClear()
    location.hash = ""
    const sessionStorage = {
        getItem: (key: string) => storage.get(key) ?? null,
        setItem: (key: string, value: string) => void storage.set(key, value),
        removeItem: (key: string) => void storage.delete(key),
    }
    vi.stubGlobal("window", { location, history: { state: { __NA: true, kept: 1 }, replaceState }, sessionStorage })
    vi.stubGlobal("sessionStorage", sessionStorage)
    dropInvite()
})
afterEach(() => vi.unstubAllGlobals())

describe("the code in a link", () => {
    it("is read exactly as it is, in both shapes the contracts name", () => {
        expect(codeFromHash(`#code=${CODE}`)).toBe(CODE)
        expect(codeFromHash(`#code=${GRANT}`)).toBe(GRANT)
        expect([isDelegationToken(GRANT), isDelegationToken(CODE), isDelegationToken(GRANT.toUpperCase())]).toEqual([true, false, false])
    })

    it.each(["", "#", "#content", `#${CODE}`, "#code=", `#code=${CODE.slice(1)}`, `#code=${CODE}x`, `#code=${CODE}&next=/my`, `#code=%20${CODE}`, `#CODE=${CODE}`])(
        "is not guessed from %j",
        (hash) => expect(codeFromHash(hash)).toBeNull(),
    )

    it("is taken out of the address at once and kept in memory only", () => {
        location.hash = `#code=${CODE}`
        expect(takeInviteFromAddress()).toBe("taken")
        expect(heldInvite()).toBe(CODE)
        // Without the state of the Next router, which could write the old address back.
        expect(replaceState.mock.calls).toEqual([[{ kept: 1 }, "", "/invite"]])
        expect([...storage.values()].join()).not.toContain(CODE)
        expect(takeInviteFromAddress()).toBe("none")
        expect(heldInvite()).toBe(CODE)
    })

    it("replaces the earlier one, also when the new link was cut off", () => {
        holdInvite(CODE)
        location.hash = `#code=${OTHER}`
        takeInviteFromAddress()
        expect(heldInvite()).toBe(OTHER)
        location.hash = `#code=${CODE.slice(5)}`
        expect(takeInviteFromAddress()).toBe("unreadable")
        expect([heldInvite(), location.hash]).toEqual([null, ""])
    })

    it("leaves other fragments, like the skip link's, alone", () => {
        holdInvite(CODE)
        location.hash = "#content"
        expect([takeInviteFromAddress(), heldInvite(), replaceState.mock.calls.length]).toEqual(["none", CODE, 0])
    })

    it("is dropped only when it is still the one that was used", () => {
        holdInvite(OTHER)
        dropInvite(CODE)
        expect(heldInvite()).toBe(OTHER)
        dropInvite(OTHER)
        expect(heldInvite()).toBeNull()
        holdInvite("not a code")
        expect(heldInvite()).toBeNull()
    })
})

describe("a pasted message", () => {
    it.each([
        ["the code alone", CODE],
        ["with spaces around", `  ${CODE}\n`],
        ["a code a chat app broke over two lines", `${CODE.slice(0, 20)}\n${CODE.slice(20)}`],
        ["with invisible characters", `\u200B${CODE}\uFEFF`],
        ["the link", `https://app.example.invalid/invite#code=${CODE}`],
        ["a whole message", `안녕하세요! 초대예요 👉 https://app.example.invalid/invite#code=${CODE} 7일 안에 눌러 주세요.`],
        ["the same link twice", `https://a.invalid/invite#code=${CODE} https://a.invalid/invite#code=${CODE}`],
        ["a full stop after the link", `https://a.invalid/invite#code=${CODE}.`],
    ])("finds the code in %s", (_name, input) => expect(codeFromInput(input)).toBe(CODE))

    it.each([
        ["nothing", ""],
        ["words", "초대해 주세요"],
        ["a cut-off link", `https://a.invalid/invite#code=${CODE.slice(3)}`],
        ["two different invitations", `https://a.invalid/invite#code=${CODE} https://a.invalid/invite#code=${OTHER}`],
        ["a code next to other words", `코드는 ${CODE}`],
    ])("does not guess with %s", (_name, input) => expect(codeFromInput(input)).toBeNull())
})

describe("what this tab was doing", () => {
    it("names the sort of invitation and never the invitation", () => {
        holdInvite(CODE)
        rememberInviteVisit({ via: "signup", kind: "MEMBER" })
        expect([...storage.entries()]).toEqual([["fitcore_invite_visit", "signup:MEMBER"]])
        expect(readInviteVisit()).toEqual({ via: "signup", kind: "MEMBER" })
        rememberInviteVisit({ via: "login", kind: null })
        expect(readInviteVisit()).toEqual({ via: "login", kind: null })
        forgetInviteVisit()
        expect(readInviteVisit()).toBeNull()
    })

    it("ignores anything it did not write", () => {
        storage.set("fitcore_invite_visit", "admin:OWNER")
        expect(readInviteVisit()).toBeNull()
        storage.set("fitcore_invite_visit", "signup:OWNER")
        expect(readInviteVisit()).toEqual({ via: "signup", kind: null })
    })
})

describe("answers of the server", () => {
    it("reads a preview, whose QR has no end", () => {
        expect(parsePreview({ kind: "MEMBER", inviterName: "코치", expiresAt: "2027-01-05T03:00:00Z", extra: 1 })).toEqual({
            kind: "MEMBER",
            inviterName: "코치",
            expiresAt: "2027-01-05T03:00:00.000Z",
        })
        expect(parsePreview({ kind: "APPLICATION", inviterName: " ", expiresAt: null })).toEqual({
            kind: "APPLICATION",
            inviterName: "이름 없는 사용자",
            expiresAt: null,
        })
        expect(() => parsePreview({ kind: "ADMIN", inviterName: "x", expiresAt: null })).toThrow()
        expect(() => parsePreview("<html>")).toThrow()
    })

    it("reads the reservations with and without a kind", () => {
        const row = { invitationId: ID, inviterName: "코치", expiresAt: "2027-01-05T03:00:00Z" }
        expect(parsePending([row, { ...row, kind: "APPLICATION" }]).map(({ kind }) => kind)).toEqual(["MEMBER", "APPLICATION"])
        expect(parsePending([])).toEqual([])
        for (const wrong of [null, {}, [{ ...row, kind: "TRAINER" }], [{ ...row, invitationId: "../x" }]]) expect(() => parsePending(wrong)).toThrow()
    })

    it("reads what came of a claim, and takes nothing else for a success", () => {
        expect(parseClaim({ result: "TRAINER_GRANTED", reauthenticate: true, membership: null })).toEqual({ result: "TRAINER_GRANTED", partnerAlias: null })
        expect(parseClaim({ result: "MEMBER_LINKED", membership: { status: "PAUSED", partnerAlias: "코치" } })).toEqual({
            result: "MEMBER_LINKED",
            partnerAlias: "코치",
        })
        for (const wrong of [null, "", {}, { result: "OK" }]) expect(() => parseClaim(wrong)).toThrow()
    })
})

describe("why it did not work", () => {
    const http = (status: number, code?: string, headers = {}) => Object.assign(new Error(CODE), { response: { status, data: { code }, headers } })

    it.each([
        [404, "INVITATION_INVALID", "invalid"],
        [409, "TRAINER_SERVICE_CONSENT_REQUIRED", "consent"],
        [409, "HTTP_409", "consentChanged"],
        [409, "TRAINER_CAPACITY_FULL", "full"],
        [409, "TRAINER_CAPACITY_NOT_SET", "full"],
        [409, "TRAINER_MEMBER_HAS_TRAINER", "hasTrainer"],
        [409, "SOMETHING_NEW", "conflict"],
        [403, "U004", "forbidden"],
        [403, "ACCOUNT_ACCESS_DENIED", "forbidden"],
        [429, "TRAINER_RATE_LIMIT", "limited"],
        [401, undefined, "signIn"],
        [404, undefined, "unsupported"],
        [500, undefined, "unknown"],
        [502, "toString", "unknown"],
    ])("%s %s is %s, for both kinds of call", (status, code, kind) => {
        expect(inviteProblem(http(status, code)).kind).toBe(kind)
        expect(inviteProblem(new PublicApiError(status, code ?? null)).kind).toBe(kind)
    })

    it("tells how long to wait, and nothing of the request", () => {
        const problem = inviteProblem(http(429, "TRAINER_RATE_LIMIT", { "retry-after": "42" }))
        expect(problem).toEqual({ kind: "limited", retryAfterSec: 42 })
        expect(inviteProblem(new SessionChangedError())).toEqual({ kind: "session", retryAfterSec: null })
        expect(inviteProblem(new Error("offline"))).toEqual({ kind: "unknown", retryAfterSec: null })
        expect(JSON.stringify(problem)).not.toContain(CODE)
    })
})

it("sends the code in the body only, and without a login when there is none", async () => {
    vi.stubEnv("NEXT_PUBLIC_BASE_URL", "https://backend.example.invalid")
    const fetch = vi.fn(async (_url: string, _init: RequestInit) => ({
        ok: true,
        status: 200,
        headers: new Headers(),
        json: async () => ({ kind: "MEMBER", inviterName: "코치", expiresAt: null }),
    }))
    vi.stubGlobal("fetch", fetch)
    await invitationApi.preview(CODE, null)
    const [url, init] = fetch.mock.calls[0]
    expect(url).toBe("https://backend.example.invalid/api/v1/invitations/preview")
    expect([init.method, init.credentials, init.headers, init.body]).toEqual(["POST", "omit", { "Content-Type": "application/json" }, JSON.stringify({ code: CODE })])
    vi.unstubAllEnvs()
})
