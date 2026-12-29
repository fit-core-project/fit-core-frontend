/** /admin/delegation on the real React DOM behind the real AccessGate. */
import type { ReactNode } from "react"
import { beforeAll, beforeEach, describe, expect, it, vi } from "vitest"
import { OWNER, check, dialog, has, installDom, mount, names, press, screen, type } from "./sandbox-pt-dom"
import { answer, completeDom, makeHttp, refusal, rest, sent, shows, type Answers } from "./staff-dom"

const state = vi.hoisted(() => ({ http: null as unknown, auth: { token: null as string | null, isLoading: false, loginId: 1 } }))

vi.mock("@/lib/axios/AxiosController", () => ({
    default: Object.fromEntries((["get", "post", "put", "delete"] as const).map((method) => [method, (...args: unknown[]) => (state.http as Record<string, (...a: unknown[]) => unknown>)[method](...args)])),
}))
vi.mock("@/store/authStore", () => ({ useAuthStore: (select: (auth: typeof state.auth) => unknown) => select(state.auth) }))
vi.mock("@/utils/demoMode", () => ({ isDemoMode: () => false }))
vi.mock("next/navigation", () => ({ usePathname: () => "/admin/delegation", notFound: () => { throw new Error("NOT_FOUND") } }))
vi.mock("next/link", () => ({ default: ({ href, children }: { href: string; children: ReactNode }) => <a href={href}>{children}</a> }))

const { storage } = installDom()
completeDom()

const http = makeHttp()
const TOKEN = "cd".repeat(32)
const ROOT = "/api/v1/admin/delegation"
const KIM = { grantId: "g1", accountId: "a1", nickname: "kim", maskedEmail: "ki***@example.com", grantType: "RESEARCHER", active: true, grantedAt: "2026-12-29T07:41:00Z" }
const LEE = { inviteId: "i1", maskedEmail: "le***@example.com", grantType: "OPERATOR", createdAt: "2026-12-29T07:41:00Z", expiresAt: "2026-12-30T07:41:00Z", expired: false }
const FULL: Answers = {
    "GET /api/trainer/me": { role: "ADMIN", owner: true },
    [`GET ${ROOT}`]: { grants: [KIM], invites: [LEE] },
    [`GET ${ROOT}/audit`]: { content: [], totalElements: 0 },
}

let Page: () => ReactNode

beforeAll(async () => {
    vi.stubEnv("NEXT_PUBLIC_TRAINER_ENABLED", "true")
    Object.assign(window.location, { origin: "https://app.example.invalid" })
    Page = (await import("@/app/admin/delegation/page")).default
})
beforeEach(() => {
    state.http = http
    state.auth.token = OWNER.token
})

const open = async (answers: Answers, text: string) => {
    answer(http, answers)
    await mount(<Page />)
    await shows(text)
}

describe("who may see it", () => {
    it("asks nothing for an admin who is not the owner", async () => {
        await open({ ...FULL, "GET /api/trainer/me": { role: "ADMIN", owner: false } }, "소유자만 열 수 있어요")
        await rest()
        expect(sent(http)).toEqual(["GET /api/trainer/me"])
        expect(names()).toEqual([])
    })

    it("stays closed for a member, also one who holds a grant", async () => {
        await open({ ...FULL, "GET /api/trainer/me": { role: "MEMBER", owner: false } }, "이 계정으로는 볼 수 없어요")
        expect(sent(http)).toEqual(["GET /api/trainer/me"])
    })

    it("closes when the server refuses the owner after all", async () => {
        await open({ ...FULL, [`GET ${ROOT}`]: refusal(403) }, "이 계정으로는 볼 수 없어요")
        expect(screen()).not.toContain("새로 초대하기")
    })

    it("offers no invite while the server has no delegation", async () => {
        await open({ "GET /api/trainer/me": FULL["GET /api/trainer/me"] }, "아직 열리지 않은 기능이에요")
        expect(has("초대 링크 만들기")).toBe(false)
    })
})

describe("inviting", () => {
    const issued = { inviteId: "i2", inviteToken: TOKEN, maskedEmail: "pa***@example.com", grantType: "RESEARCHER", expiresAt: "2026-12-30T07:41:00Z" }

    it("sends nothing until a role is chosen and the address is whole", async () => {
        await open(FULL, "kim")
        await press("초대 링크 만들기")
        expect(screen()).toContain("맡길 역할을 고르세요.")
        expect(screen()).toContain("이메일 주소 전체를 입력하세요.")
        expect(http.post).not.toHaveBeenCalled()
    })

    it("shows the link once and keeps it nowhere", async () => {
        await open({ ...FULL, [`POST ${ROOT}/invites`]: issued }, "kim")
        await check("연구원")
        await type("초대할 사람의 이메일", "park@example.com")
        await press("초대 링크 만들기")
        await shows(`https://app.example.invalid/delegation/accept#${TOKEN}`)
        expect(http.post).toHaveBeenCalledWith(`${ROOT}/invites`, { email: "park@example.com", grantType: "RESEARCHER" })
        expect(screen()).toContain("메일은 보내지 않아요")
        expect(JSON.stringify([...storage])).not.toContain(TOKEN)

        await press("링크 닫기")
        await rest()
        expect(screen()).not.toContain(TOKEN)
        // The address is not kept for the next invite either.
        await press("초대 링크 만들기")
        expect(screen()).toContain("이메일 주소 전체를 입력하세요.")
    })

    it("does not call a lost answer a failure", async () => {
        await open({ ...FULL, [`POST ${ROOT}/invites`]: refusal(500) }, "kim")
        await check("위임 관리자")
        await type("초대할 사람의 이메일", "park@example.com")
        await press("초대 링크 만들기")
        await shows("처리됐는지 확인하지 못했어요")
        expect(http.post).toHaveBeenCalledTimes(1)
    })

    it("cancels an invite only after a second press", async () => {
        await open({ ...FULL, [`DELETE ${ROOT}/invites/i1`]: "" }, "le***@example.com")
        await press("위임 관리자 초대, le***@example.com, 취소하기")
        expect(http.delete).not.toHaveBeenCalled()
        await press("초대 취소")
        await shows("초대를 취소했어요")
        expect(http.delete).toHaveBeenCalledWith(`${ROOT}/invites/i1`)
    })
})

describe("taking a grant back", () => {
    const REVOKE = "연구원 kim (ki***@example.com), 권한 해제하기"

    it("needs the check mark, then revokes and loads again", async () => {
        let grants = [KIM]
        await open(
            {
                ...FULL,
                [`GET ${ROOT}`]: () => ({ grants, invites: [] }),
                [`DELETE ${ROOT}/grants/g1`]: () => {
                    grants = []
                    return ""
                },
            },
            "kim",
        )
        await press(REVOKE)
        expect(dialog()).toContain("kim (ki***@example.com)")
        await press("권한 해제")
        expect(dialog()).toContain("확인한 뒤 체크해야")
        expect(http.delete).not.toHaveBeenCalled()

        await check("해제할 사람을 확인했어요")
        await press("권한 해제")
        await shows("연구원 권한을 해제했어요")
        await shows("아직 맡긴 사람이 없어요")
        expect(http.delete).toHaveBeenCalledTimes(1)
        expect(dialog()).toBeNull()
    })

    it("says when a grant had already ended", async () => {
        await open({ ...FULL, [`DELETE ${ROOT}/grants/g1`]: refusal(404, "GRANT_NOT_FOUND") }, "kim")
        await press(REVOKE)
        await check("해제할 사람을 확인했어요")
        await press("권한 해제")
        await shows("이미 해제된 권한이에요")
    })

    it("explains a grant that no longer works", async () => {
        await open({ ...FULL, [`GET ${ROOT}`]: { grants: [{ ...KIM, active: false }], invites: [] } }, "작동 안 함")
        expect(screen()).toContain("다시 맡기려면 새로 초대하세요")
        expect(has(REVOKE)).toBe(true)
    })
})

describe("audit", () => {
    it("names the person who still holds a grant", async () => {
        const entry = { auditId: "12", action: "MFA_LOCKED", grantType: "RESEARCHER", inviteId: null, actorId: "a1", targetId: "a1", createdAt: "2026-12-29T07:41:00Z" }
        await open({ ...FULL, [`GET ${ROOT}/audit`]: { content: [entry], totalElements: 1 } }, "추가 인증 잠김")
        expect(screen()).toContain("대상 kim (ki***@example.com)")
    })
})
