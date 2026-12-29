import type { ReactElement, ReactNode } from "react"
import { renderToStaticMarkup } from "react-dom/server"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import AxiosController from "@/lib/axios/AxiosController"
import { ContractError, type TrainerRole } from "@/app/trainer/contract"
import { INVALID_CODE_MESSAGE } from "@/app/trainer/errors"
import { MemberPanel } from "@/app/trainer/MemberPanel"
import { ApplicationRow } from "@/app/trainer/members/MemberApplications"
import membersApi, { type Membership, type MembershipStatus, parseCapacity, parseMembership, parseMemberships } from "@/app/trainer/members/membersApi"
import MembersClient, { MembersContent } from "@/app/trainer/members/MembersClient"
import { ApprovalNeededNotice, ManualRecordNotice } from "@/app/trainer/members/MembershipGuide"
import {
    appliedMessage,
    approvalBlock,
    decidedMessage,
    endMembership,
    filterMemberships,
    type MembershipAction,
    settle,
    upsertMembership,
} from "@/app/trainer/members/membersModel"
import MembersPage from "@/app/trainer/members/page"
import { CapacitySummary, MemberRow, ParticipationCodeCard } from "@/app/trainer/members/TrainerMembers"
import { SessionChangedError } from "@/app/trainer/session"
import { TrainerPanel } from "@/app/trainer/TrainerPanel"

const auth = vi.hoisted(() => ({ token: null as string | null, isLoading: false }))

vi.mock("@/store/authStore", () => ({ useAuthStore: (selector: (state: typeof auth) => unknown) => selector(auth) }))
vi.mock("@/utils/demoMode", () => ({ isDemoMode: () => false }))
vi.mock("@/lib/axios/AxiosController", () => ({ default: { get: vi.fn(), post: vi.fn(), delete: vi.fn() } }))
vi.mock("@/lib/api/routine/routineApiClient", () => ({ default: { getMyFinals: vi.fn(), createManualDraft: vi.fn() } }))
vi.mock("next/navigation", () => ({
    useRouter: () => ({ push: vi.fn() }),
    notFound: () => {
        throw new Error("NOT_FOUND")
    },
}))
vi.mock("next/link", () => ({
    default: function MockLink({ href, children }: { href: string; children: ReactNode }) {
        return <a href={href}>{children}</a>
    },
}))

const axiosMock = AxiosController as unknown as Record<"get" | "post" | "delete", ReturnType<typeof vi.fn>>

const TRAINER = "trainer@example.invalid"
const MEMBER = "member@example.invalid"
const CODE = "SeCrEt-Join_123"
const CREATED_AT = "2026-12-28T14:00:00.000Z"

const encode = (value: unknown) => Buffer.from(JSON.stringify(value)).toString("base64url")
const tokenFor = (claims: object) => `${encode({ alg: "none" })}.${encode(claims)}.sig`
const html = (element: ReactElement) => renderToStaticMarkup(element)
const noop = () => {}
const httpError = (status: number) => Object.assign(new Error("http"), { response: { status }, config: { data: JSON.stringify({ code: CODE }) } })

const membership = (status: MembershipStatus = "PENDING", extra: Partial<Membership> = {}): Membership => ({
    applicationId: "app-1",
    status,
    partnerAlias: "하늘",
    linkId: status === "ACTIVE" ? "link-1" : null,
    createdAt: CREATED_AT,
    ...extra,
})

let store: Map<string, string>
const login = (sub: string) => store.set("auth-storage", JSON.stringify({ state: { token: tokenFor({ sub }) } }))

beforeEach(() => {
    vi.resetAllMocks()
    auth.token = null
    auth.isLoading = false
    store = new Map()
})
afterEach(() => {
    vi.unstubAllGlobals()
    vi.unstubAllEnvs()
})

describe("API", () => {
    beforeEach(() => {
        const localStorage = { getItem: (k: string) => store.get(k) ?? null, setItem: (k: string, v: string) => void store.set(k, v) }
        vi.stubGlobal("window", { localStorage })
        vi.stubGlobal("localStorage", localStorage)
        login(TRAINER)
    })

    it("uses the V20 endpoints, separate from routine invites", async () => {
        axiosMock.get.mockResolvedValueOnce([]).mockResolvedValueOnce([]).mockResolvedValueOnce({ maxMembers: 10, activeCount: 0, remaining: 10 })
        await membersApi.listMembers(TRAINER)
        await membersApi.listApplications(TRAINER)
        await membersApi.getCapacity(TRAINER)
        expect(axiosMock.get.mock.calls).toEqual([["/api/trainer/members"], ["/api/trainer/members/applications"], ["/api/trainer/members/capacity"]])

        axiosMock.post
            .mockResolvedValueOnce({ code: CODE, expiresAt: CREATED_AT })
            .mockResolvedValueOnce(membership())
            .mockResolvedValueOnce(membership("ACTIVE"))
            .mockResolvedValueOnce(membership("REJECTED"))
        await membersApi.issueCode(TRAINER)
        await membersApi.apply(TRAINER, CODE)
        await membersApi.approve(TRAINER, "app-1")
        await membersApi.reject(TRAINER, "app-1")
        expect(axiosMock.post.mock.calls).toEqual([
            ["/api/trainer/members/code"],
            ["/api/trainer/members/applications", { code: CODE }],
            ["/api/trainer/members/app-1/approve"],
            ["/api/trainer/members/app-1/reject"],
        ])

        axiosMock.delete.mockResolvedValue("")
        await expect(membersApi.revokeCode(TRAINER)).resolves.toBeUndefined()
        await expect(membersApi.cancelApplication(TRAINER, "a/../b")).resolves.toBeUndefined()
        expect(axiosMock.delete.mock.calls).toEqual([["/api/trainer/members/code"], ["/api/trainer/members/applications/a%2F..%2Fb"]])
    })

    it("sends nothing as another account and drops an answer that arrives after a switch", async () => {
        login(MEMBER)
        await expect(membersApi.approve(TRAINER, "app-1")).rejects.toBeInstanceOf(SessionChangedError)
        expect(axiosMock.post).not.toHaveBeenCalled()

        login(TRAINER)
        axiosMock.get.mockImplementationOnce(async () => {
            login(MEMBER)
            return [membership()]
        })
        await expect(membersApi.listMembers(TRAINER)).rejects.toBeInstanceOf(SessionChangedError)
    })

    it("does not take an answer about another application as this approval", async () => {
        axiosMock.post.mockResolvedValueOnce(membership("ACTIVE", { applicationId: "app-2" }))
        await expect(membersApi.approve(TRAINER, "app-1")).rejects.toBeInstanceOf(ContractError)
    })

    it("leaves no trace of the code in storage, URLs, logs or messages, also when a call fails", async () => {
        const logs = [vi.spyOn(console, "error"), vi.spyOn(console, "warn"), vi.spyOn(console, "log")]
        const before = [...store.entries()]
        axiosMock.post.mockResolvedValueOnce({ code: CODE, expiresAt: CREATED_AT }).mockRejectedValueOnce(httpError(500))
        await membersApi.issueCode(TRAINER)
        const failed = await settle("apply", () => membersApi.apply(TRAINER, CODE))

        expect(failed.type).toBe("failed")
        expect(JSON.stringify(failed)).not.toContain(CODE)
        expect([...store.entries()]).toEqual(before)
        for (const [url] of axiosMock.post.mock.calls) expect(url).not.toContain(CODE)
        for (const log of logs) expect(log).not.toHaveBeenCalled()
    })
})

describe("response guards", () => {
    it("keeps only the contract fields and a neutral alias", () => {
        const parsed = parseMembership({ ...membership("PENDING"), partnerAlias: " ", email: "PRIVATE", userId: "PRIVATE" })
        expect(parsed).toEqual(membership("PENDING", { partnerAlias: "이름 없는 사용자" }))
    })

    it("needs a link for an active member and drops the link of an ended one", () => {
        expect(() => parseMembership({ ...membership("ACTIVE"), linkId: null })).toThrow("linkId")
        expect(parseMembership({ ...membership("RELEASED"), linkId: "old-link" }).linkId).toBeNull()
    })

    it("rejects unknown states without repeating the value", () => {
        expect(() => parseMemberships([{ ...membership(), status: CODE }])).toThrow(/status$/)
        expect(() => parseMemberships({ content: [] })).toThrow(ContractError)
    })

    it("tells an unset capacity from a broken one", () => {
        expect(parseCapacity({ maxMembers: null, activeCount: 0, remaining: 0 }).maxMembers).toBeNull()
        for (const maxMembers of [undefined, 0, -1, 1.5, "10"]) {
            expect(() => parseCapacity({ maxMembers, activeCount: 0, remaining: 0 })).toThrow("maxMembers")
        }
    })
})

describe("outcome of a request", () => {
    const fail = (action: MembershipAction, status: number) => settle(action, () => Promise.reject(httpError(status)))

    it.each(["cancel", "release", "revokeCode"] as const)("treats a 404 on %s as already gone", async (action) => {
        expect((await fail(action, 404)).type).toBe("gone")
    })

    it.each(["apply", "approve", "reject"] as const)("never reports a 404 on %s as a success", async (action) => {
        expect(await fail(action, 404)).toMatchObject({ type: "failed", refresh: true })
    })

    it("does not reveal why a code was refused, and points to the list after a lost answer", async () => {
        const refused = await fail("apply", 404)
        expect(refused).toMatchObject({ message: expect.stringContaining(INVALID_CODE_MESSAGE) })
        expect(refused).toMatchObject({ message: expect.stringContaining("신청 내역") })
    })

    it("reports a full trainer as a refusal, not as a connection failure", async () => {
        const full = await fail("approve", 409)
        expect(full).toMatchObject({ type: "failed", refresh: true, message: expect.stringContaining("남은 자리") })
        expect(full).not.toMatchObject({ message: expect.stringContaining("연결하지 못했어요") })
    })

    it("reloads after a lost answer but not when rate limited or signed out", async () => {
        expect(await fail("approve", 500)).toMatchObject({ refresh: true, message: expect.stringContaining("이미 처리됐을 수 있") })
        expect(await fail("approve", 429)).toMatchObject({ refresh: false })
        expect(await fail("approve", 401)).toMatchObject({ refresh: false })
    })

    it("passes a lost role on instead of showing a message", async () => {
        expect(await fail("approve", 403)).toEqual({ type: "forbidden" })
    })

    it("announces what the server answered, not what was asked for", () => {
        expect(decidedMessage(membership("ACTIVE"))).toContain("승인했어요")
        expect(decidedMessage(membership("CANCELED"))).not.toMatch(/승인했어요|거절했어요/)
        expect(appliedMessage(membership("PENDING"))).toContain("하늘 트레이너에게 신청했어요")
        expect(appliedMessage(membership("ACTIVE"))).toContain("이미 연결")
    })
})

describe("list", () => {
    const rows = [
        membership("PENDING", { applicationId: "1", partnerAlias: "하늘", createdAt: "2026-12-27T00:00:00.000Z" }),
        membership("PENDING", { applicationId: "2", partnerAlias: "Bada", createdAt: "2026-12-28T00:00:00.000Z" }),
        membership("ACTIVE", { applicationId: "3" }),
        membership("REJECTED", { applicationId: "4" }),
        membership("RELEASED", { applicationId: "5" }),
        membership("CANCELED", { applicationId: "6" }),
    ]
    const ids = (list: Membership[]) => list.map((row) => row.applicationId)

    it("filters by state, newest first, without changing the source", () => {
        expect(ids(filterMemberships(rows, "PENDING"))).toEqual(["2", "1"])
        expect(ids(filterMemberships(rows, "ACTIVE"))).toEqual(["3"])
        expect(ids(filterMemberships(rows, "ENDED")).sort()).toEqual(["4", "5", "6"])
        expect(filterMemberships(rows, "ALL")).toHaveLength(6)
        expect(ids(rows)).toEqual(["1", "2", "3", "4", "5", "6"])
    })

    it("searches nicknames regardless of case, spaces and decomposed Hangul", () => {
        expect(ids(filterMemberships(rows, "PENDING", " bADA "))).toEqual(["2"])
        expect(ids(filterMemberships(rows, "PENDING", "하늘".normalize("NFD")))).toEqual(["1"])
        expect(filterMemberships(rows, "PENDING", "없음")).toEqual([])
    })

    it("keeps one row per application after a repeated approval", () => {
        const approved = membership("ACTIVE", { applicationId: "1" })
        const twice = upsertMembership(upsertMembership(rows, approved), approved)
        expect(twice).toHaveLength(6)
        expect(twice.filter((row) => row.applicationId === "1")).toEqual([approved])
    })

    it("drops the link when a membership ends", () => {
        expect(endMembership(rows, "3", "RELEASED")[2]).toMatchObject({ status: "RELEASED", linkId: null })
    })

    it("blocks approval when the capacity is unset or full, and leaves an unknown one to the server", () => {
        expect(approvalBlock({ maxMembers: null, activeCount: 0, remaining: 0 })).toBe("unset")
        expect(approvalBlock({ maxMembers: 10, activeCount: 10, remaining: 0 })).toBe("full")
        expect(approvalBlock({ maxMembers: 10, activeCount: 9, remaining: 1 })).toBeNull()
        expect(approvalBlock(null)).toBeNull()
    })
})

describe("/trainer/members page", () => {
    it("is a 404 unless the flag is exactly true", () => {
        for (const flag of ["", "1", "TRUE"]) {
            vi.stubEnv("NEXT_PUBLIC_TRAINER_ENABLED", flag)
            expect(() => MembersPage()).toThrow("NOT_FOUND")
        }
        vi.stubEnv("NEXT_PUBLIC_TRAINER_ENABLED", "true")
        expect(() => MembersPage()).not.toThrow()
    })

    it("returns here after login", () => {
        expect(html(<MembersClient />)).toContain('href="/login?next=%2Ftrainer%2Fmembers"')
    })

    it("offers nothing and calls nothing in demo mode, even with an elevated token", () => {
        auth.token = tokenFor({ sub: "demo@example.invalid", demo: true, auth: "ROLE_ADMIN" })
        const markup = html(<MembersClient />)
        expect(markup).toContain("다시 로그인해 주세요")
        expect(markup).toContain('href="/login?next=%2Ftrainer%2Fmembers"')
        expect(markup).not.toMatch(/회원 신청하기|참여 코드 만들기|테스트 모드/)
        expect(axiosMock.get).not.toHaveBeenCalled()
    })

    it("gives each role only its own controls, and an administrator none", () => {
        const view = (role: TrainerRole) => html(<MembersContent me={{ role, applicationStatus: "NONE" }} accountId="a@example.invalid" onForbidden={noop} />)
        expect(view("MEMBER")).toContain("회원 신청하기")
        expect(view("MEMBER")).not.toMatch(/참여 코드 만들기|회원 목록/)
        expect(view("TRAINER")).toContain("참여 코드 만들기")
        expect(view("TRAINER")).not.toContain("회원 신청하기")
        expect(view("ADMIN")).not.toMatch(/회원 신청하기|참여 코드 만들기|<button/)
    })
})

describe("rows", () => {
    const memberRow = (status: MembershipStatus, approvable = true) =>
        html(<MemberRow member={membership(status)} busy={false} approvable={approvable} capacityId="cap" onDecide={noop} />)
    const applicationRow = (status: MembershipStatus) => html(<ApplicationRow application={membership(status)} busy={false} onLeave={noop} />)
    const buttons = (markup: string) => [...markup.matchAll(/<button[^>]*>(.*?)<\/button>/g)].map((match) => match[1])

    it("offers only what the state allows", () => {
        expect(buttons(memberRow("PENDING"))).toEqual(["거절", "승인"])
        expect(buttons(memberRow("ACTIVE"))).toEqual(["연결 끊기"])
        expect(buttons(applicationRow("PENDING"))).toEqual(["신청 취소"])
        expect(buttons(applicationRow("ACTIVE"))).toEqual(["연결 끊기"])
        for (const status of ["REJECTED", "CANCELED", "RELEASED"] as const) {
            expect(buttons(memberRow(status))).toEqual([])
            expect(buttons(applicationRow(status))).toEqual([])
        }
    })

    it("still allows a rejection when no seat is left, and says where the reason is", () => {
        const markup = memberRow("PENDING", false)
        expect(markup.match(/ disabled=""/g)).toHaveLength(1)
        expect(markup).toContain('aria-describedby="cap"')
    })

    it("names the person and the time on every button", () => {
        expect(memberRow("PENDING")).toMatch(/aria-label="하늘, [^"]*28일[^"]* 신청, 승인"/)
    })

    it("states the sharing rule for an approved member, not a sharing state it cannot know", () => {
        expect(applicationRow("ACTIVE")).toContain("승인만으로 기록이 공유되지는 않아요")
        expect(applicationRow("ACTIVE")).not.toContain("공유되지 않은 상태")
    })

    it("escapes a nickname chosen by someone else", () => {
        const member = membership("PENDING", { partnerAlias: "<img src=x onerror=alert(1)>" })
        expect(html(<MemberRow member={member} busy={false} approvable capacityId="cap" onDecide={noop} />)).not.toContain("<img")
    })
})

describe("copy", () => {
    it("shows capacity, active members and remaining seats, or that none is set", () => {
        const set = html(<CapacitySummary capacity={{ maxMembers: 10, activeCount: 7, remaining: 3 }} />)
        for (const text of ["정원", "10명", "활성 회원", "7명", "남은 자리", "3명"]) expect(set).toContain(text)
        expect(html(<CapacitySummary capacity={{ maxMembers: 10, activeCount: 10, remaining: 0 }} />)).toContain("남은 자리가 없어")
        expect(html(<CapacitySummary capacity={{ maxMembers: null, activeCount: 0, remaining: 0 }} />)).toContain("정원이 아직 정해지지 않았어요")
    })

    it("shows a new code once, for one application that still needs approval", () => {
        const markup = html(<ParticipationCodeCard issued={{ code: CODE, expiresAt: CREATED_AT }} busy={false} onClose={noop} onRevoke={noop} />)
        for (const text of [CODE, "지금만 볼 수 있어요", "한 번 신청", "승인하기 전에는 연결되지 않아요", "이 코드 철회"]) expect(markup).toContain(text)
    })

    it("tells members that approval is not sharing and manual records stay free", () => {
        const markup = html(<MembersContent me={{ role: "MEMBER", applicationStatus: "NONE" }} accountId="a@example.invalid" onForbidden={noop} />)
        for (const text of ["승인과 별개예요", "직접 기록은 승인 없이 무료예요", "루틴 초대 코드는 여기에 쓸 수 없어요"]) expect(markup).toContain(text)
    })

    it("does not tie AI to a trainer's approval, only to the daily limit", () => {
        const markup = html(<ManualRecordNotice />).replace(/\s+/g, " ")
        expect(markup).toContain("AI 기능도 회원 승인과 상관없이, 열려 있을 때 하루 한도 안에서 쓸 수 있어요.")
        expect(markup).not.toContain("승인된 회원에게만")
    })

    it("does not promise that saving a routine creates the link", () => {
        const member = html(<MemberPanel accountId="a@example.invalid" onForbidden={noop} />)
        const trainer = html(<TrainerPanel accountId="a@example.invalid" onForbidden={noop} />)
        for (const markup of [member, trainer]) {
            expect(markup).toContain('href="/trainer/members"')
            expect(markup).not.toMatch(/저장하고 연결|저장하면 [^<]*연결/)
        }
        expect(member).toContain("루틴 초대 코드 입력")
        expect(member).toContain("직접 기록은 승인 없이 무료예요")
    })

    it("sends a refused invite to the application screen without guessing the reason", () => {
        const markup = html(<ApprovalNeededNotice />)
        expect(markup).toContain('href="/trainer/members"')
        for (const reason of ["신청하지 않았거나", "승인 대기 중이거나", "연결이 끊겼으면"]) expect(markup).toContain(reason)
    })
})
