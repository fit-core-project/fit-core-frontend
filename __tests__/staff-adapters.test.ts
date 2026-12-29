/** The adapters against the shapes in role.md and data.md, and the rules that need no screen. */
import { NextRequest } from "next/server"
import { afterEach, describe, expect, it, vi } from "vitest"
import { createDelegationApi, readEmail } from "@/app/admin/delegation/_lib/delegationApi"
import { auditPerson, inviteLink } from "@/app/admin/delegation/_lib/delegationModel"
import { createResearchApi, CSV_HEADER } from "@/app/research/_lib/researchApi"
import { csvName, formatMean, formatWeek, groupByWeek, researchStep } from "@/app/research/_lib/researchModel"
import { isAccountManagement, isTrainerArea } from "@/app/trainer/flag"
import { createAnalysisConsentApi, mayOptIn } from "@/components/analysis-consent/analysisConsentApi"
import { createDelegationAccessApi, readCode, readInviteToken, spacedSecret } from "@/lib/api/staff/delegationAccessApi"
import { formatDay } from "@/lib/api/staff/staffHttp"
import { isOnboardingGuardedPath, isProtectedPath } from "@/lib/axios/authRedirect"
import { proxy } from "@/proxy"
import { answer, makeHttp, refusal, sent, type Answers } from "./staff-dom"

const TOKEN = "ab".repeat(32)

function setUp(answers: Answers, isolated = false) {
    const http = makeHttp()
    answer(http, answers)
    return { http, options: { http, enabled: true, isIsolated: () => isolated } }
}

afterEach(() => vi.unstubAllEnvs())

describe("owner's delegation adapter", () => {
    const issued = { inviteId: "i1", inviteToken: TOKEN, maskedEmail: "le***@example.com", grantType: "OPERATOR", expiresAt: "2026-12-30T07:41:00Z" }

    it("reads grants and invites, and drops an address that was not masked", async () => {
        const { options } = setUp({
            "GET /api/v1/admin/delegation": {
                grants: [{ grantId: "g1", accountId: "a1", nickname: null, maskedEmail: "kim@example.com", grantType: "RESEARCHER", active: false, grantedAt: "2026-12-29T07:41:00Z", secret: "x" }],
                invites: [],
            },
        })
        expect(await createDelegationApi(options).getDirectory()).toEqual({
            grants: [{ grantId: "g1", accountId: "a1", nickname: null, maskedEmail: null, grantType: "RESEARCHER", active: false, grantedAt: "2026-12-29T07:41:00.000Z" }],
            invites: [],
        })
    })

    it("takes a missing endpoint as not open yet, and a refusal as a refusal", async () => {
        expect(await createDelegationApi(setUp({}).options).getDirectory()).toBeNull()
        const refused = setUp({ "GET /api/v1/admin/delegation": refusal(403) })
        await expect(createDelegationApi(refused.options).getDirectory()).rejects.toMatchObject({ kind: "forbidden" })
    })

    it("sends the address in the body and accepts only the grant that was asked for", async () => {
        const { http, options } = setUp({ "POST /api/v1/admin/delegation/invites": issued })
        const api = createDelegationApi(options)
        expect((await api.invite("lee@example.com", "OPERATOR")).inviteToken).toBe(TOKEN)
        expect(http.post).toHaveBeenCalledWith("/api/v1/admin/delegation/invites", { email: "lee@example.com", grantType: "OPERATOR" })
        await expect(api.invite("lee@example.com", "RESEARCHER")).rejects.toMatchObject({ kind: "malformed" })
    })

    it("never puts an unsafe id in a path", async () => {
        const { http, options } = setUp({})
        await expect(createDelegationApi(options).revoke("../accounts")).rejects.toMatchObject({ kind: "malformed" })
        expect(sent(http)).toEqual([])
    })

    it("counts audit pages from the total and keeps an unknown action", async () => {
        const { http, options } = setUp({
            "GET /api/v1/admin/delegation/audit": { content: [{ auditId: "12", action: "NEW_ONE", grantType: null, inviteId: null, actorId: null, targetId: null, createdAt: "2026-12-29T07:41:00Z" }], totalElements: 41 },
        })
        const page = await createDelegationApi(options).getAudit(2)
        expect(page).toMatchObject({ page: 2, totalPages: 3, totalItems: 41, items: [{ action: "UNKNOWN", targetId: null }] })
        expect(http.get.mock.calls[0][1].params).toEqual({ page: 2, size: 20 })
    })

    it("reads an address, links with a fragment, and names who it can", () => {
        expect([readEmail(" lee@example.com "), readEmail("lee@example"), readEmail("a b@example.com"), readEmail("")]).toEqual(["lee@example.com", null, null, null])
        expect(inviteLink("https://app.example.invalid", TOKEN)).toBe(`https://app.example.invalid/delegation/accept#${TOKEN}`)
        expect(auditPerson("385c1234-0000", [])).toBe("ID 385c1234")
    })
})

describe("invited person's adapter", () => {
    const secret = "A".repeat(32)

    it("reads a link, a fragment or the bare token, and nothing else", () => {
        for (const text of [TOKEN, `#${TOKEN}`, `https://app.example.invalid/delegation/accept#${TOKEN}`, ` ${TOKEN}\n`]) expect(readInviteToken(text)).toBe(TOKEN)
        for (const text of ["", TOKEN.slice(1), `${TOKEN}0`, `https://app.example.invalid/?t=${TOKEN}`, TOKEN.toUpperCase()]) expect(readInviteToken(text)).toBeNull()
        expect([readCode("123 456"), readCode("12345"), readCode("12345a")]).toEqual(["123456", null, null])
        expect(spacedSecret("ABCDEFGH")).toBe("ABCD EFGH")
    })

    it("accepts only an authenticator address as one", async () => {
        const enroll = (otpauthUri: unknown) =>
            createDelegationAccessApi(setUp({ "POST /api/v1/auth/delegation/enroll": { enrolled: false, secret, otpauthUri, issuer: "FitCore" } }).options).enroll(TOKEN)
        expect(await enroll(`otpauth://totp/FitCore:lee?secret=${secret}`)).toMatchObject({ enrolled: false, secret })
        await expect(enroll("javascript:alert(1)")).rejects.toMatchObject({ kind: "malformed" })
        await expect(enroll("https://qr.example.invalid/?d=x")).rejects.toMatchObject({ kind: "malformed" })
    })

    it("sends the token only in bodies", async () => {
        const { http, options } = setUp({ "POST /auth/delegation/preview": { grantType: "OPERATOR", maskedEmail: "le***@example.com", expiresAt: "2026-12-30T07:41:00Z" } })
        await createDelegationAccessApi(options).preview(TOKEN)
        expect(http.post.mock.calls[0].slice(0, 2)).toEqual(["/auth/delegation/preview", { inviteToken: TOKEN }])
        expect(sent(http).join()).not.toContain(TOKEN)
    })

    it("opens research only on the server's own yes", () => {
        const access = { grants: ["RESEARCHER" as const], verified: false, verifiedUntil: null, research: false }
        expect(researchStep(access)).toBe("code")
        expect(researchStep({ ...access, verified: true })).toBe("none")
        expect(researchStep({ ...access, verified: true, research: true })).toBe("open")
        expect(researchStep({ ...access, grants: ["OPERATOR"] })).toBe("none")
    })

    it("sends nothing from a demo or a test role", async () => {
        const { http, options } = setUp({}, true)
        await expect(createDelegationAccessApi(options).challenge("123456")).rejects.toMatchObject({ kind: "demo" })
        await expect(createResearchApi(options).getReports()).rejects.toMatchObject({ kind: "demo" })
        await expect(createAnalysisConsentApi(options).withdraw("TRAINING")).rejects.toMatchObject({ kind: "demo" })
        await expect(createDelegationApi(options).getDirectory()).rejects.toMatchObject({ kind: "demo" })
        expect(sent(http)).toEqual([])
    })
})

describe("research adapter", () => {
    const report = (metrics: unknown[], minContributors = 10) => ({
        minContributors,
        reports: [{ purpose: "TRAINING", weekStart: "2027-01-04", weekEnd: "2027-01-10", noticeVersion: "2026-12-29.1", dictionaryVersion: "2026-12-29.1", metrics }],
    })
    const read = async (value: unknown) => (await createResearchApi(setUp({ "GET /api/v1/research/reports": value }).options).getReports()).reports[0].metrics.map((item) => item.value)

    it("hides a suppressed value and any group under ten, whatever the server says", async () => {
        const metric = { metric: "workout_days", unit: "days", suppressed: false, contributors: 10, mean: 3.5 }
        expect(await read(report([metric]))).toEqual([{ contributors: 10, mean: 3.5 }])
        expect(await read(report([{ ...metric, suppressed: true, contributors: null, mean: null }]))).toEqual([null])
        expect(await read(report([{ ...metric, suppressed: true }]))).toEqual([null])
        expect(await read(report([{ ...metric, contributors: 5 }]))).toEqual([null])
        expect(await read(report([{ ...metric, contributors: 5 }], 5))).toEqual([null])
        expect(await read(report([{ ...metric, contributors: 15 }], 20))).toEqual([null])
    })

    it("refuses a value that does not say whether it is suppressed", async () => {
        await expect(read(report([{ metric: "workout_days", unit: "days", contributors: 10, mean: 3.5 }]))).rejects.toMatchObject({ kind: "malformed" })
    })

    it("saves only the promised columns", async () => {
        const save = (value: unknown) => createResearchApi(setUp({ "GET /api/v1/research/reports/export": value }).options).exportCsv("TRAINING")
        const csv = new Blob([`${CSV_HEADER}\r\nTRAINING,2027-01-04,2027-01-10,workout_days,days,true,,,v,v\r\n`])
        expect(await save(csv)).toBe(csv)
        await expect(save(new Blob(["<html></html>"]))).rejects.toMatchObject({ kind: "malformed" })
        await expect(save(new Blob([`member_id,${CSV_HEADER}\n`]))).rejects.toMatchObject({ kind: "malformed" })
        await expect(save("text")).rejects.toMatchObject({ kind: "malformed" })
    })

    it("words weeks, units and file names", () => {
        expect(formatDay("2027-01-04")).toBe("2027년 1월 4일")
        expect(formatWeek({ weekStart: "2027-01-04", weekEnd: "2027-01-10" })).toBe("2027년 1월 4일 ~ 1월 10일")
        expect(formatWeek({ weekStart: "2026-12-28", weekEnd: "2027-01-03" })).toBe("2026년 12월 28일 ~ 2027년 1월 3일")
        expect([formatMean(3.5, "days"), formatMean(2000, "kcal")]).toEqual(["3.5일", "2,000 kcal"])
        expect(csvName(null, new Date("2026-12-29T16:00:00Z"))).toBe("fitcore-research-all-2026-12-30.csv")
    })

    it("puts the newest week first and filters by field", async () => {
        const base = { noticeVersion: "v", dictionaryVersion: "v", metrics: [] }
        const reports = [
            { ...base, purpose: "TRAINING" as const, weekStart: "2027-01-04", weekEnd: "2027-01-10" },
            { ...base, purpose: "TRAINING" as const, weekStart: "2027-01-11", weekEnd: "2027-01-17" },
            { ...base, purpose: "NUTRITION" as const, weekStart: "2027-01-11", weekEnd: "2027-01-17" },
        ]
        expect(groupByWeek(reports, null).map((week) => [week.weekStart, week.reports.length])).toEqual([["2027-01-11", 2], ["2027-01-04", 1]])
        expect(groupByWeek(reports, "NUTRITION").map((week) => week.weekStart)).toEqual(["2027-01-11"])
    })
})

describe("analysis consent adapter", () => {
    const notice = { title: "t", purpose: "p", items: "i", recipient: "r", retention: "k", refusal: "f", withdrawal: "w" }
    const consent = (purpose: string, extra = {}) => ({ purpose, granted: false, available: true, reconsentRequired: false, version: "2026-12-29.1", grantedAt: null, countedFrom: null, notice, ...extra })
    const overview = (extra = {}) => ({ consents: [consent("TRAINING", extra), consent("NUTRITION"), consent("RECOMMENDATION")], history: [] })

    it("takes no opt-in without the whole notice, and still reads the state", async () => {
        const { options } = setUp({ "GET /api/v1/research/consents": overview({ granted: true, notice: { ...notice, refusal: "" } }) })
        const loaded = await createAnalysisConsentApi(options).getOverview()
        expect(loaded?.consents[0]).toMatchObject({ granted: true, notice: null })
        expect(loaded?.consents.map(mayOptIn)).toEqual([false, true, true])
    })

    it("believes a change only when the answer shows it", async () => {
        const { http, options } = setUp({ "PUT /api/v1/research/consents/TRAINING": overview(), "DELETE /api/v1/research/consents/TRAINING": overview() })
        const api = createAnalysisConsentApi(options)
        await expect(api.grant("TRAINING", "2026-12-29.1")).rejects.toMatchObject({ kind: "malformed" })
        expect(http.put.mock.calls[0]).toEqual(["/api/v1/research/consents/TRAINING", { version: "2026-12-29.1", confirmed: true }])
        expect((await api.withdraw("TRAINING")).consents).toHaveLength(3)
    })

    it("refuses an overview that misses or repeats a field", async () => {
        for (const consents of [[consent("TRAINING")], [consent("TRAINING"), consent("TRAINING"), consent("NUTRITION")]]) {
            const { options } = setUp({ "GET /api/v1/research/consents": { consents, history: [] } })
            await expect(createAnalysisConsentApi(options).getOverview()).rejects.toMatchObject({ kind: "malformed" })
        }
    })
})

describe("routes", () => {
    const visit = (path: string, cookie = "fit-core-role=ROLE_USER") => proxy(new NextRequest(`https://app.example.invalid${path}`, { headers: { cookie } })).headers.get("location")

    it("lets the page itself ask who is the owner, and leaves the older admin pages as they were", () => {
        vi.stubEnv("NEXT_PUBLIC_TRAINER_ENABLED", "true")
        expect([isAccountManagement("/admin/delegation"), isAccountManagement("/admin/delegationx")]).toEqual([true, false])
        expect(visit("/admin/delegation")).toBeNull()
        expect(visit("/admin/exercises")).toBe("https://app.example.invalid/")
    })

    it("changes nothing while the feature is off", () => {
        vi.stubEnv("NEXT_PUBLIC_TRAINER_ENABLED", "")
        expect(isAccountManagement("/admin/delegation")).toBe(false)
        expect(visit("/admin/delegation")).toBe("https://app.example.invalid/")
    })

    it("asks a researcher for no member onboarding, and an invited person for no login before the link opens", () => {
        vi.stubEnv("NEXT_PUBLIC_TRAINER_ENABLED", "true")
        for (const path of ["/research", "/delegation/accept"]) {
            expect([isTrainerArea(path), isOnboardingGuardedPath(path), isProtectedPath(path)]).toEqual([false, false, false])
        }
    })
})
