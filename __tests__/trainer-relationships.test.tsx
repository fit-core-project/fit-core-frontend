import type { ReactNode } from "react"
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest"
import { ContractError } from "@/app/trainer/contract"
import { filterMemberships, settle as settleAction } from "@/app/trainer/members/membersModel"
import MembersClient from "@/app/trainer/members/MembersClient"
import { parseMembership } from "@/app/trainer/members/membersApi"
import { parseRelationships } from "@/app/trainer/members/relationshipsApi"
import { forgetRoster } from "@/app/trainer/members/rosterMemory"
import { parseSettlement } from "@/app/trainer/members/settlementApi"
import { bodiesOf, button, buttons, countOf, installDom, inTurn, mount, press, resetServer, sent, server, settle, status, text, timeout, TOKEN, unmount } from "./flow-harness"

/* Pause, resume, end, transfer and the lessons that are left, on the real member pages. Only the network is replaced. */

const auth = vi.hoisted(() => ({ token: null as string | null, isLoading: false, loginId: 1, user: { email: "me@example.invalid" }, logout: vi.fn() }))
vi.mock("next/navigation", () => ({ useRouter: () => ({ push: () => {}, replace: () => {}, back: () => {} }), notFound: () => {} }))
vi.mock("next/link", () => ({
    default: ({ children, href, "aria-label": label, "aria-current": current }: { children: ReactNode; href: string; "aria-label"?: string; "aria-current"?: "page" }) => (
        <a href={href} aria-label={label} aria-current={current}>
            {children}
        </a>
    ),
}))
vi.mock("sonner", () => ({ toast: Object.assign(vi.fn(), { success: vi.fn(), error: vi.fn(), warning: vi.fn(), info: vi.fn() }) }))
vi.mock("@/store/authStore", () => ({
    useAuthStore: Object.assign((selector: (state: typeof auth) => unknown) => selector(auth), { getState: () => auth }),
}))

const ME_ROLE = "get /api/trainer/me"
const MEMBERS = "get /api/trainer/members"
const CAPACITY = "get /api/trainer/members/capacity"
const APPLICATIONS = "get /api/trainer/members/applications"
const LIST = "get /api/trainer/relationships"
const SETTLEMENTS = "get /api/trainer/links/pt-settlements"
const at = (linkId: string, action: string) => `post /api/trainer/relationships/${linkId}/${action}`

const member = (applicationId: string, linkId: string | null, partnerAlias: string, state = "ACTIVE") => ({
    applicationId,
    status: state,
    partnerAlias,
    linkId,
    createdAt: "2026-12-01T03:00:00Z",
})
const relationship = (linkId: string, partnerAlias: string, state = "ACTIVE", actions = state === "ACTIVE" ? ["PAUSE", "END"] : ["END"], over: object = {}) => ({
    linkId,
    status: state,
    partnerAlias,
    startedAt: "2026-12-01T03:00:00Z",
    pausedAt: state === "PAUSED" ? "2026-12-28T03:00:00Z" : null,
    endedAt: null,
    duplicate: false,
    actions,
    ...over,
})
const relationships = (rows: object[], transfers: object[] = [], resumeNoticeVersion: string | null = null) => ({
    role: resumeNoticeVersion ? "MEMBER" : "TRAINER",
    relationships: rows,
    transfers,
    resumeNoticeVersion,
})
const HANEUL = "하늘, 12월 1일 오후 12:00 신청"

beforeAll(installDom)
afterAll(() => vi.unstubAllGlobals())
beforeEach(() => {
    vi.useFakeTimers({ toFake: ["Date", "setInterval", "clearInterval"], now: Date.UTC(2026, 11, 29, 1, 0) })
    resetServer()
    forgetRoster()
    Object.assign(auth, { token: TOKEN, loginId: 1 })
    server[ME_ROLE] = () => ({ role: "TRAINER", applicationStatus: "APPROVED" })
    server[CAPACITY] = () => ({ maxMembers: 3, activeCount: 2, remaining: 1 })
    server[MEMBERS] = () => [member("a-1", "link-a", "하늘"), member("a-2", "link-b", "바다")]
    server["get /api/trainer/care"] = () => {
        throw status(404)
    }
    server["get /api/v1/invitations"] = () => []
    server[LIST] = () => relationships([relationship("link-a", "하늘"), relationship("link-b", "바다")])
})
afterEach(async () => {
    await unmount()
    for (const config of sent) expect(`${config.url} ${JSON.stringify(config.data ?? null)}`).not.toMatch(/하늘|바다|코치/)
    expect(vi.mocked(console.error).mock.calls).toEqual([])
    vi.useRealTimers()
    vi.unstubAllEnvs()
    vi.restoreAllMocks()
})

describe("the answers", () => {
    it("reads a paused member without a link, and leaves it out of the active ones", () => {
        const rows = [parseMembership(member("a-1", "link-a", "하늘")), parseMembership(member("a-2", null, "바다", "PAUSED"))]
        expect(rows[1]).toMatchObject({ status: "PAUSED", linkId: null })
        expect(filterMemberships(rows, "ACTIVE").map(({ applicationId }) => applicationId)).toEqual(["a-1"])
        expect(filterMemberships(rows, "PAUSED").map(({ applicationId }) => applicationId)).toEqual(["a-2"])
    })

    it("offers no action it does not know, and refuses an unknown status", () => {
        const [row] = parseRelationships(relationships([relationship("link-a", "하늘", "ACTIVE", ["END", "ERASE"])])).relationships
        expect(row.actions).toEqual(["END"])
        expect(() => parseRelationships(relationships([relationship("link-a", "하늘", "GONE")]))).toThrow(ContractError)
    })

    it.each([
        ["TRAINER_MEMBER_HAS_TRAINER", "approve", "트레이너 변경에 동의하면"],
        ["TRAINER_CAPACITY_FULL", "resume", "트레이너에게 남은 자리가 없어요"],
        ["TRAINER_RELATIONSHIP_ENDED", "pause", "이미 끊긴 연결이에요"],
        ["TRAINER_NOTICE_CHANGED", "resume", "새 안내를 읽고"],
        ["TRAINER_TRANSFER_CHANGED", "transfer", "연결된 트레이너가 바뀌었어요"],
        ["SOMETHING_NEW", "pause", "다시 확인해 주세요"],
    ] as const)("says what a 409 %s means", async (code, action, words) => {
        const result = await settleAction(action, () => Promise.reject(status(409, { code, message: "server text" })))
        expect(result).toMatchObject({ type: "failed", refresh: true, message: expect.stringContaining(words) })
    })
})

describe("a trainer", () => {
    it("pauses a member after a question, frees the seat and keeps them under 비활성", async () => {
        server[at("link-a", "pause")] = () => relationship("link-a", "하늘", "PAUSED")
        await mount(<MembersClient />)
        expect(buttons("비활성 1")).toHaveLength(0)
        await press(`${HANEUL}, 비활성으로 바꾸기`)
        expect(countOf(at("link-a", "pause"))).toBe(0)
        expect(text()).toContain("바로 정원에서 빠지고 한 자리가 비어요")
        expect(text()).toContain("다시 활성으로 바꾸는 건 회원만 할 수 있고")

        server[MEMBERS] = () => [member("a-1", null, "하늘", "PAUSED"), member("a-2", "link-b", "바다")]
        server[CAPACITY] = () => ({ maxMembers: 3, activeCount: 1, remaining: 2 })
        server[LIST] = () => relationships([relationship("link-b", "바다"), relationship("link-a", "하늘", "PAUSED")])
        await press("비활성으로 바꾸기", 2)
        expect(countOf(at("link-a", "pause"))).toBe(1)
        expect(text()).toContain("비활성으로 바꿨어요. 정원에서 한 자리가 비었어요")
        expect(text()).toContain("비활성 회원 1명은 정원에 들지 않아요")

        await press("비활성 1")
        expect(text()).toContain("12월 28일부터 비활성")
        // Coming back is the member's own decision.
        expect(buttons("다시 활성으로 바꾸기")).toHaveLength(0)
        server[at("link-a", "end")] = () => relationship("link-a", "회원", "ENDED", [])
        await press("하늘, 2026년 12월 28일부터 비활성, 연결 끊기")
        await press("연결 끊기")
        expect(countOf(at("link-a", "end"))).toBe(1)
        expect(text()).toContain("연결을 끊었어요")
    })

    it("offers pausing only where the server does, and still releases when that look fails", async () => {
        server[LIST] = () => {
            throw status(500)
        }
        server["delete /api/trainer/links/link-a"] = () => ""
        await mount(<MembersClient />)
        expect(text()).toContain("비활성으로 바꿀 수 있는지 확인하지 못했어요")
        expect(buttons(`${HANEUL}, 비활성으로 바꾸기`)).toHaveLength(0)
        await press(`${HANEUL}, 연결 끊기`)
        await press("연결 끊기")
        expect(countOf("delete /api/trainer/links/link-a")).toBe(1)
        expect(text()).toContain("연결을 끊었어요")
    })

    it("says nothing about pausing on a server without it", async () => {
        server[LIST] = () => {
            throw status(404)
        }
        await mount(<MembersClient />)
        expect(text()).toContain("하늘")
        expect(text()).not.toContain("비활성")
    })

    it("releases a member although the lesson count cannot be read", async () => {
        vi.stubEnv("NEXT_PUBLIC_TRAINER_PT_ENABLED", "true")
        vi.stubEnv("NEXT_PUBLIC_TRAINER_PT_SESSIONS_ENABLED", "true")
        server[SETTLEMENTS] = () => ({ items: [], hasNext: false })
        server["get /api/trainer/pt/links/link-a/sessions/summary"] = () => {
            throw status(500)
        }
        server["delete /api/trainer/links/link-a"] = () => ""
        await mount(<MembersClient />)
        await press(`${HANEUL}, 연결 끊기`)
        expect(text()).toContain("PT 잔여 횟수와 일정을 확인하지 못했어요")
        expect(button("연결 끊기").disabled).toBe(false)
        await press("연결 끊기")
        expect(countOf("delete /api/trainer/links/link-a")).toBe(1)
    })

    it("learns that a member still has another trainer, without learning who", async () => {
        server[MEMBERS] = () => [member("a-9", null, "신입", "PENDING")]
        server["post /api/trainer/members/a-9/approve"] = () => {
            throw status(409, { code: "TRAINER_MEMBER_HAS_TRAINER" })
        }
        await mount(<MembersClient />)
        await press("신입, 12월 1일 오후 12:00 신청, 승인")
        await press("승인")
        expect(text()).toContain("이 회원은 지금 다른 트레이너와 연결돼 있어 승인하지 못했어요")
        expect(text()).toContain("승인 대기")
    })
})

describe("a member", () => {
    const NOTICE = { title: "트레이너 기능 이용", purpose: "연결", items: "닉네임", recipient: "트레이너", retention: "끊을 때까지", refusal: "거부 가능", withdrawal: "언제든지" }
    const consents = (version: string) => ({
        consents: [{ purpose: "SERVICE", granted: true, available: true, reconsentRequired: false, version, grantedAt: null, withdrawnAt: null, notice: NOTICE }],
        history: [],
    })
    const paused = () => relationships([relationship("link-t", "코치A", "PAUSED", ["RESUME", "END"])], [], "v2")

    beforeEach(() => {
        server[ME_ROLE] = () => ({ role: "MEMBER", applicationStatus: "NONE" })
        server[APPLICATIONS] = () => [member("a-1", "link-t", "코치A")]
        server[LIST] = () => relationships([relationship("link-t", "코치A")], [], "v2")
    })

    it("pauses and ends their own connection, each after a question", async () => {
        server[at("link-t", "pause")] = () => relationship("link-t", "코치A", "PAUSED", ["RESUME", "END"])
        await mount(<MembersClient />)
        await press("코치A, 비활성으로 바꾸기")
        expect(text()).toContain("다시 활성으로 바꿔도 돌아오지 않아요")
        server[LIST] = paused
        await press("비활성으로 바꾸기")
        expect(countOf(at("link-t", "pause"))).toBe(1)
        expect(text()).toContain("여기에서 언제든지 다시 활성으로 바꿀 수 있어요")

        server[at("link-t", "end")] = () => relationship("link-t", "코치A", "ENDED", [])
        await press("코치A, 연결 끊기")
        expect(countOf(at("link-t", "end"))).toBe(0)
        await press("연결 끊기")
        expect(countOf(at("link-t", "end"))).toBe(1)
    })

    it("comes back only after reading the notice of the version the server wants", async () => {
        server[LIST] = paused
        server["get /api/trainer/privacy/consents"] = inTurn(consents("v1"), consents("v2"))
        server[at("link-t", "resume")] = () => relationship("link-t", "코치A")
        await mount(<MembersClient />)
        await press("코치A, 다시 활성으로 바꾸기")
        expect(text()).toContain("안내 내용이 바뀌었어요")
        expect(button("동의하고 활성으로").disabled).toBe(true)
        await press("새 안내 불러오기")
        expect(text()).toContain("기록 공유는 꺼진 채로 돌아와요")
        await press("동의하고 활성으로")
        expect(bodiesOf(at("link-t", "resume"))).toEqual([{ confirmed: true, noticeVersion: "v2" }])
        expect(text()).toContain("다시 활성으로 바꿨어요. 기록 공유는 꺼져 있으니")
    })

    it("cannot come back into a full trainer, and stays paused", async () => {
        server[LIST] = paused
        server["get /api/trainer/privacy/consents"] = () => consents("v2")
        server[at("link-t", "resume")] = () => {
            throw status(409, { code: "TRAINER_CAPACITY_FULL" })
        }
        await mount(<MembersClient />)
        await press("코치A, 다시 활성으로 바꾸기")
        await press("동의하고 활성으로")
        expect(text()).toContain("트레이너에게 남은 자리가 없어요")
        expect(buttons("코치A, 다시 활성으로 바꾸기")).toHaveLength(1)
    })

    it("changes trainers only by their own consent, and can take it back until then", async () => {
        const transfer = (state: string) => ({ applicationId: "a-2", partnerAlias: "코치B", fromLinkId: "link-t", fromAlias: "코치A", status: state })
        const withTransfer = (state: string) => relationships([relationship("link-t", "코치A")], [transfer(state)], "v2")
        server[LIST] = () => withTransfer("APPROVAL_REQUIRED")
        server["post /api/trainer/relationships/transfers"] = () => transfer("APPROVED")
        server["delete /api/trainer/relationships/transfers/a-2"] = () => ""
        await mount(<MembersClient />)
        expect(text()).toContain("코치A → 코치B")
        await press("변경 내용 확인하기")
        expect(countOf("post /api/trainer/relationships/transfers")).toBe(0)
        expect(text()).toContain("코치B 트레이너가 승인하는 순간 코치A 트레이너와 연결이 끊겨요")
        server[LIST] = () => withTransfer("APPROVED")
        await press("변경에 동의하기")
        expect(bodiesOf("post /api/trainer/relationships/transfers")).toEqual([{ applicationId: "a-2", fromLinkId: "link-t", confirmed: true }])
        expect(text()).toContain("승인되기 전까지 코치A 트레이너와 그대로 연결돼 있어요")
        server[LIST] = () => withTransfer("APPROVAL_REQUIRED")
        await press("변경 동의 취소")
        expect(countOf("delete /api/trainer/relationships/transfers/a-2")).toBe(1)
        expect(text()).toContain("변경 동의를 취소했어요")
    })

    it("has to end the extra trainers of old before a change", async () => {
        server[LIST] = () =>
            relationships(
                [relationship("link-t", "코치A", "ACTIVE", ["PAUSE", "END"], { duplicate: true }), relationship("link-u", "코치C", "ACTIVE", ["PAUSE", "END"], { duplicate: true })],
                [{ applicationId: "a-2", partnerAlias: "코치B", fromLinkId: null, fromAlias: null, status: "APPROVAL_REQUIRED" }],
                "v2",
            )
        await mount(<MembersClient />)
        expect(text()).toContain("트레이너는 한 명만 연결할 수 있어요")
        expect(text()).toContain("한 명만 남기고 연결을 끊으면 변경에 동의할 수 있어요")
        expect(buttons("변경 내용 확인하기")).toHaveLength(0)
    })
})

describe("lessons that were left when a link stopped", () => {
    const OUTCOME = "post /api/trainer/links/link-z/pt-settlement/lessons/les-1/outcome"
    const lesson = (id = "les-1") => ({ id, linkId: "link-z", date: "2026-12-27", startTime: "10:00", endTime: "11:00", version: 4 })
    const settlement = (over: object = {}) => ({
        linkId: "link-z",
        applicationId: "a-7",
        state: "ENDED",
        version: 9,
        remaining: 3,
        unprocessed: [lesson()],
        unprocessedCount: 1,
        ...over,
    })
    const LESSON = "연결이 끝난 회원, 2026년 12월 27일 (일) 10:00~11:00"

    beforeEach(() => {
        vi.stubEnv("NEXT_PUBLIC_TRAINER_PT_ENABLED", "true")
        vi.stubEnv("NEXT_PUBLIC_TRAINER_PT_SESSIONS_ENABLED", "true")
        server[SETTLEMENTS] = () => ({ items: [settlement(), settlement({ linkId: "link-y", unprocessed: [], unprocessedCount: 0 })], hasNext: false })
    })

    it("refuses an answer about somebody else, and a count below its own list", () => {
        expect(() => parseSettlement(settlement(), "link-a")).toThrow(ContractError)
        expect(() => parseSettlement(settlement({ unprocessed: [{ ...lesson(), linkId: "link-a" }] }))).toThrow(ContractError)
        expect(() => parseSettlement(settlement({ unprocessedCount: 0 }))).toThrow(ContractError)
        expect(parseSettlement(settlement({ remaining: null })).remaining).toBeNull()
    })

    it("records a result once, and finds out about a lost answer with the same request", async () => {
        server[OUTCOME] = inTurn(timeout(), status(409, { code: "TRAINER_PT_BUSY" }), settlement({ remaining: 2, unprocessed: [], unprocessedCount: 0 }))
        await mount(<MembersClient />)
        expect(text()).toContain("끝난 연결의 결과 미입력 1건")
        await press(`${LESSON} 완료로 기록`)
        expect(countOf(OUTCOME)).toBe(0)
        expect(text()).toContain("남은 3회에서 1회 차감해요")
        await press("완료로 기록하기")
        expect(text()).toContain("다시 눌러도 두 번 기록되지 않아요")
        await press("완료로 기록하기")
        await press("완료로 기록하기")
        const bodies = bodiesOf(OUTCOME) as { requestId: string }[]
        expect(bodies).toHaveLength(3)
        expect(new Set(bodies.map(({ requestId }) => requestId)).size).toBe(1)
        expect(bodies[0]).toMatchObject({ version: 9, appointmentVersion: 4, outcome: "COMPLETED" })
        expect(text()).toContain("수업을 완료로 기록했어요")
        expect(text()).not.toContain("끝난 연결의 결과 미입력")
    })

    it("takes only a no-show without sessions left", async () => {
        server[SETTLEMENTS] = () => ({ items: [settlement({ remaining: 0 })], hasNext: false })
        await mount(<MembersClient />)
        expect(button(`${LESSON} 완료로 기록`).disabled).toBe(true)
        await press(`${LESSON} 불참으로 기록`)
        expect(text()).toContain("남은 횟수는 차감하지 않아요")
    })

    it("reads every page, and shows nothing on a server without it or with lessons switched off", async () => {
        server[SETTLEMENTS] = inTurn({ items: [], hasNext: true }, { items: [settlement()], hasNext: false })
        await mount(<MembersClient />)
        expect(countOf(SETTLEMENTS)).toBe(2)
        expect(text()).toContain("끝난 연결의 결과 미입력 1건")
        await unmount()
        server[SETTLEMENTS] = () => {
            throw status(404)
        }
        await mount(<MembersClient />)
        expect(text()).not.toContain("끝난 연결")
        await unmount()
        vi.stubEnv("NEXT_PUBLIC_TRAINER_PT_SESSIONS_ENABLED", "false")
        const asked = countOf(SETTLEMENTS)
        await mount(<MembersClient />)
        await settle()
        expect(countOf(SETTLEMENTS)).toBe(asked)
        expect(text()).not.toContain("끝난 연결")
    })
})
