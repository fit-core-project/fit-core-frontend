import { beforeAll, beforeEach, describe, expect, it } from "vitest"
import { SessionChangedError } from "@/app/trainer/session"
import {
    emailAuthApi,
    emailProblem,
    normalizeEmailCode,
    parseChallenge,
    parseEmailLink,
    parseLoginCode,
    parseSignupTicket,
    publicProblem,
} from "@/lib/auth/emailAuthApi"
import { emailCodeError, emailError, passwordError } from "@/lib/auth/emailRules"
import { PublicApiError } from "@/lib/auth/publicApi"
import { clearChallenge, readChallenge, saveChallenge } from "@/lib/auth/savedChallenge"
import { health, installDom, resetServer, session, status } from "../flow-harness"
import { answers, BACKEND, CODE, EMAIL, LOGIN_CODE, PASSWORD, publicCalls, resetEntry } from "./entryHarness"

/* The email calls against the contract in auth.md. Only `fetch` is replaced. */

const CHALLENGE = "0123456789abcdef".repeat(2)
const proof = { challengeId: CHALLENGE, code: "ab12-cd34", password: PASSWORD }
const failure = async (request: Promise<unknown>) => request.then(() => null, (error: unknown) => error)

beforeAll(installDom)
beforeEach(() => {
    resetServer()
    resetEntry("/login")
})

describe("a public call", () => {
    it("sends what the contract names, without the login in use and without cookies", async () => {
        answers["POST /api/v1/auth/email/signup/complete"] = { status: 200, data: { loginCode: LOGIN_CODE } }
        expect(await emailAuthApi.completeSignup({ ...proof, invitationCode: CODE, name: "  새 회원 " })).toBe(LOGIN_CODE)
        const [{ body, init }] = publicCalls
        expect(body).toEqual({ challengeId: CHALLENGE, code: "AB12CD34", password: PASSWORD, invitationCode: CODE, name: "새 회원" })
        expect([init.credentials, init.cache, init.redirect, init.headers]).toEqual(["omit", "no-store", "error", { "Content-Type": "application/json" }])
        expect(health.mock.calls[0][0]).toBe(`${BACKEND}/api/v1/auth/email/signup/complete`)
    })

    it("leaves out a name nobody typed", async () => {
        answers["POST /api/v1/auth/email/signup/complete"] = { status: 200, data: { loginCode: LOGIN_CODE } }
        await emailAuthApi.completeSignup({ ...proof, invitationCode: CODE, name: "  " })
        expect(publicCalls[0].body).not.toHaveProperty("name")
    })

    it("says nothing about what was sent or answered when it fails", async () => {
        answers["POST /api/v1/auth/email/login"] = { status: 401, data: { code: "EMAIL_LOGIN_FAILED", message: `no ${EMAIL}` } }
        const refused = await failure(emailAuthApi.login(EMAIL, PASSWORD))
        answers["POST /api/v1/auth/email/login"] = "offline"
        const lost = await failure(emailAuthApi.login(EMAIL, PASSWORD))
        answers["POST /api/v1/auth/email/login"] = { status: 200, data: { loginCode: "short-secret" } }
        const odd = await failure(emailAuthApi.login(EMAIL, PASSWORD))
        for (const error of [refused, lost, odd]) {
            const seen = `${String(error)} ${JSON.stringify(error)} ${(error as Error).stack}`
            for (const secret of [PASSWORD, EMAIL, "short-secret"]) expect(seen).not.toContain(secret)
            expect((error as Error).cause).toBeUndefined()
        }
        expect([refused, lost, odd].map((error) => publicProblem(error).kind)).toEqual(["login", "unknown", "unknown"])
    })

    it("takes only a clear yes as available", async () => {
        const said = []
        for (const data of [{ available: true }, { available: false }, { available: "true" }, {}, null]) {
            answers["GET /api/v1/auth/email/status"] = { status: 200, data }
            said.push(await emailAuthApi.available())
        }
        expect(said).toEqual([true, false, false, false, false])
    })
})

describe("why it failed", () => {
    it.each([
        ["EMAIL_INVALID", 400, "email"],
        ["PASSWORD_INVALID", 400, "password"],
        ["CODE_INVALID", 400, "code"],
        ["EMAIL_LOGIN_FAILED", 401, "login"],
        ["INVITATION_REQUIRED", 403, "invitationRequired"],
        ["INVITATION_INVALID", 403, "invitationInvalid"],
        ["INVITATION_UNAVAILABLE", 503, "invitationUnavailable"],
        ["EMAIL_ALREADY_REGISTERED", 409, "registered"],
        ["EMAIL_ALREADY_LINKED", 409, "linked"],
        ["REVERSE_REQUIRED", 409, "reverse"],
        ["LINK_CONFLICT", 409, "conflict"],
        ["INVALID_STATE", 409, "changed"],
        ["REAUTH_REQUIRED", 403, "reauth"],
        ["UNLINK_FORBIDDEN", 409, "unlinkForbidden"],
        ["AUTH_BUSY", 409, "busy"],
        ["RATE_LIMITED", 429, "limited"],
        ["EMAIL_UNAVAILABLE", 503, "unavailable"],
    ])("reads %s the same way with and without a login", (code, httpStatus, kind) => {
        expect(publicProblem(new PublicApiError(httpStatus, code)).kind).toBe(kind)
        expect(emailProblem(status(httpStatus, { code })).kind).toBe(kind)
    })

    it.each([
        [401, "unsupported", "session"],
        [403, "unsupported", "rejected"],
        [404, "unsupported", "unsupported"],
        [429, "limited", "limited"],
        [500, "unknown", "unknown"],
        [503, "unavailable", "unavailable"],
        [0, "unknown", "unknown"],
    ])("without a known code, %s is %s before a login and %s with one", (httpStatus, before, after) => {
        expect(publicProblem(new PublicApiError(httpStatus)).kind).toBe(before)
        expect(emailProblem(httpStatus ? status(httpStatus) : new Error("lost")).kind).toBe(after)
    })

    it("does not take a name from Object for a code", () => {
        expect(emailProblem(status(400, { code: "constructor" })).kind).toBe("rejected")
    })

    it("knows how long to wait, and that another account signed in meanwhile", () => {
        expect(publicProblem(new PublicApiError(429, "RATE_LIMITED", 90))).toEqual({ kind: "limited", retryAfterSec: 90 })
        expect(publicProblem(new PublicApiError(429, "RATE_LIMITED")).retryAfterSec).toBeNull()
        expect(emailProblem(new SessionChangedError()).kind).toBe("session")
    })
})

describe("what an answer must look like", () => {
    it("reads a challenge with this device's clock, and never waits longer than an hour", () => {
        expect(parseChallenge({ challengeId: CHALLENGE, expiresIn: 600, resendAfter: 60 }, 1_000)).toEqual({
            challengeId: CHALLENGE,
            expiresAt: 601_000,
            resendAt: 61_000,
        })
        expect(parseChallenge({ challengeId: CHALLENGE, expiresIn: "soon", resendAfter: 1e9 }, 0)).toMatchObject({ expiresAt: 600_000, resendAt: 3_600_000 })
        for (const data of [null, {}, { challengeId: CHALLENGE.toUpperCase() }, { challengeId: `${CHALLENGE}0` }]) expect(() => parseChallenge(data)).toThrow()
    })

    it("accepts only a login code, a ticket and an address that can be one", () => {
        expect(parseLoginCode({ loginCode: LOGIN_CODE })).toBe(LOGIN_CODE)
        for (const loginCode of [undefined, "", `${LOGIN_CODE}x`, `${LOGIN_CODE.slice(1)}&`]) expect(() => parseLoginCode({ loginCode })).toThrow()
        expect(parseSignupTicket({ ticket: "t".repeat(43) })).toBe("t".repeat(43))
        for (const ticket of [undefined, "t".repeat(31), `${"t".repeat(40)}"><`]) expect(() => parseSignupTicket({ ticket })).toThrow()
        expect([parseEmailLink({ email: null }), parseEmailLink({ email: EMAIL })]).toEqual([null, EMAIL])
        // A page from a proxy is no "nothing linked".
        for (const data of [null, {}, "<html>", { email: "x" }]) expect(() => parseEmailLink(data)).toThrow()
    })
})

describe("what is checked before asking", () => {
    it("lets through every address that can be one", () => {
        expect(emailError("  a.b+c@mail.example.co.kr ")).toBeUndefined()
        for (const value of ["", "a", "a@b", "a b@c.de", `${"a".repeat(250)}@b.co`]) expect(emailError(value)).toBeTruthy()
    })

    it("counts the password in characters and in bytes, as the server does", () => {
        expect(passwordError("가나다라마바사아자차", EMAIL)).toBeUndefined()
        expect(passwordError("long enough to be a sentence", EMAIL)).toBeUndefined()
        expect(passwordError("짧은비번", EMAIL)).toContain("10자 이상")
        expect(passwordError("가".repeat(24) + "나", EMAIL)).toContain("너무 길어요")
        expect(passwordError("aaaaaaaaaaaa", EMAIL)).toContain("같은 글자")
        expect(passwordError(EMAIL.toUpperCase(), EMAIL)).toContain("이메일과 다른")
    })

    it("takes the code as people paste it", () => {
        expect(normalizeEmailCode(" ab12\u200b-cd34\n")).toBe("AB12CD34")
        expect(emailCodeError("AB12CD34")).toBeUndefined()
        for (const code of ["", "AB12CD3", "AB12CD345", "AB12CD3!"]) expect(emailCodeError(code)).toBeTruthy()
    })
})

describe("a code that is being read in the mail app", () => {
    const challenge = { challengeId: CHALLENGE, expiresAt: Date.now() + 600_000, resendAt: Date.now() + 60_000 }

    it("is still known after the page came back, for the same purpose only", () => {
        saveChallenge("signup", { email: EMAIL, challenge })
        expect([readChallenge("signup"), readChallenge("reset")]).toEqual([{ email: EMAIL, challenge }, null])
        expect(Object.keys(JSON.parse(session.get("fitcore_email_challenge")!)).sort()).toEqual(["challengeId", "email", "expiresAt", "purpose", "resendAt"])
        clearChallenge()
        expect(session.size).toBe(0)
    })

    it("is forgotten once it has expired or was changed", () => {
        saveChallenge("signup", { email: EMAIL, challenge: { ...challenge, expiresAt: Date.now() - 1 } })
        expect(readChallenge("signup")).toBeNull()
        for (const broken of ["{", "null", JSON.stringify({ purpose: "signup", email: 1, ...challenge }), JSON.stringify({ purpose: "signup", email: EMAIL, ...challenge, challengeId: "x" })]) {
            session.set("fitcore_email_challenge", broken)
            expect(readChallenge("signup")).toBeNull()
        }
    })
})
