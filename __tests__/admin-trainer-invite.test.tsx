import type { ReactNode } from "react"
import { beforeAll, beforeEach, describe, expect, it, vi } from "vitest"
import AccessGate from "@/app/admin/accounts/_components/AccessGate"
import TrainersPanel from "@/app/admin/accounts/_components/TrainersPanel"
import * as dom from "./sandbox-pt-dom"

/*
 * Inviting a trainer from the admin's trainer screen, from the role check to the request. Gate, screen, the shared issuer,
 * its adapter, the session check and React DOM are the real ones. Only the HTTP client, the login store and the drawing of
 * the QR code are replaced. Synthetic data.
 */
const auth = vi.hoisted(() => {
    process.env.NEXT_PUBLIC_TRAINER_ENABLED = "true"
    return { token: null as string | null, isLoading: false }
})
const persona = vi.hoisted(() => ({ page: false }))
const http = vi.hoisted(() => ({ get: vi.fn(), post: vi.fn(), put: vi.fn(), delete: vi.fn() }))
vi.mock("@/lib/axios/AxiosController", () => ({ default: http }))
vi.mock("@/store/authStore", () => ({ useAuthStore: (select: (state: typeof auth) => unknown) => select(auth) }))
vi.mock("@/lib/persona/page", async (original) => ({
    ...(await original<typeof import("@/lib/persona/page")>()),
    isPersonaPage: () => persona.page,
}))
vi.mock("next/navigation", () => ({ usePathname: () => "/admin/accounts/trainers" }))
vi.mock("next/link", () => ({
    default: ({ href, children }: { href: string; children: ReactNode }) => <a href={href}>{children}</a>,
}))
// Its package is not a dependency of this build yet.
vi.mock("@/app/trainer/invitations/InviteQr", () => ({ default: ({ url, label }: { url: string; label: string }) => <p>{`${label}: ${url}`}</p> }))

const { storage } = dom.installDom()
const { screen, dialog, has, names } = dom

const INVITATIONS = "/api/v1/invitations"
const SEARCH = "/api/admin/accounts/search"
const OPEN = "트레이너 초대"
const FOLD = "트레이너 초대 접기"
const ISSUE = "트레이너 초대 링크 만들기"

const refused = (status: number, code?: string) => Object.assign(new Error("http"), { response: { status, data: code ? { code } : "" } })
const lost = () => Object.assign(new Error("timeout"), { code: "ECONNABORTED" })

class InvitationServer {
    rows: { invitationId: string; kind: string; status: string; createdAt: string; expiresAt: string }[] = []
    code = (index: number) => String(index).padStart(43, "k")
    url = (index: number) => `https://fit.example.invalid/invite#code=${this.code(index)}`
    issue(kind: string) {
        const index = this.rows.length + 1
        const row = {
            invitationId: `invitation-${index}`,
            kind,
            status: "ACTIVE",
            createdAt: `2026-12-29T0${index}:00:00Z`,
            expiresAt: "2099-01-05T03:00:00Z",
        }
        this.rows.unshift(row)
        return { ...row, code: this.code(index), url: this.url(index) }
    }
    revoke(id: string) {
        const row = this.rows.find((item) => item.invitationId === id)
        if (!row) throw refused(404, "INVITATION_NOT_FOUND")
        if (row.status === "COMPLETED") throw refused(409, "INVITATION_ALREADY_USED")
        row.status = "REVOKED"
        return ""
    }
}

let server: InvitationServer
let me: Record<string, unknown>
/** Replaces the answer to the next writes about invitations, before or after the server handled them. */
let intercept: ((handle: () => unknown) => unknown) | null
let listFailure: Error | null
const writeText = vi.fn()

beforeAll(() => {
    // useRemote waits one tick with a timer. An immediate keeps the order without waiting for the clock.
    Object.assign(window, {
        setTimeout: (run: () => void) => setImmediate(run),
        clearTimeout: (id: NodeJS.Immediate) => clearImmediate(id),
    })
    vi.stubGlobal("navigator", { clipboard: { writeText } })
})

beforeEach(() => {
    vi.clearAllMocks()
    storage.clear()
    dom.signIn()
    auth.token = dom.OWNER.token
    persona.page = false
    server = new InvitationServer()
    me = { role: "ADMIN", owner: true }
    intercept = null
    listFailure = null
    writeText.mockResolvedValue(undefined)
    const answer = (handle: () => unknown) => (intercept ? intercept(handle) : handle())
    http.get.mockImplementation(async (url: string) => {
        if (url === "/api/trainer/me") return me
        if (url === INVITATIONS) {
            if (listFailure) throw listFailure
            return structuredClone(server.rows)
        }
        if (url.endsWith("/capacity")) return { maxMembers: 10, activeCount: 3, remaining: 7 }
        if (url.startsWith("/api/trainer/admin/credits/")) throw refused(404)
        throw new Error(`unexpected GET ${url}`)
    })
    http.post.mockImplementation(async (url: string, body: { kind: string; page: number }) => {
        if (url === SEARCH) {
            const trainer = {
                accountId: `trainer-${body.page}`, nickname: `코치${body.page + 1}`, maskedEmail: null, status: "ACTIVE", role: "TRAINER",
                trainerStatus: "APPROVED", owner: false, createdAt: "2026-12-29T00:00:00Z",
            }
            return { content: [trainer], number: body.page, totalPages: 2, totalElements: 2 }
        }
        if (url === INVITATIONS) return answer(() => server.issue(body.kind))
        throw new Error(`unexpected POST ${url}`)
    })
    http.delete.mockImplementation(async (url: string) => answer(() => server.revoke(url.slice(INVITATIONS.length + 1))))
})

async function settle() {
    for (let i = 0; i < 5; i++) await dom.settle()
}
async function open() {
    await dom.mount(
        <AccessGate requireAdmin>
            <TrainersPanel />
        </AccessGate>,
    )
    await settle()
}
async function press(name: string, nth?: number) {
    await dom.press(name, nth)
    await settle()
}
async function openInvitations() {
    await open()
    await press(OPEN)
}
const issued = () => http.post.mock.calls.filter(([url]) => url === INVITATIONS)
const listed = () => http.get.mock.calls.filter(([url]) => url === INVITATIONS).length
const cancelButton = () => names().find((name) => name.endsWith("에 만듦, 초대 취소"))!

describe("who gets to invite", () => {
    it("lets the owner open it, and asks for nothing before that", async () => {
        await open()
        expect(has(OPEN)).toBe(true)
        expect(listed()).toBe(0)
        await press(OPEN)
        expect(listed()).toBe(1)
        expect(has(ISSUE)).toBe(true)
        expect(screen()).toContain("받은 사람이 로그인하면 바로 트레이너 계정이 되니")
        await press(FOLD)
        expect(has(ISSUE)).toBe(false)
        expect(issued()).toEqual([])
    })

    it.each([false, undefined, "true", 1])("has nothing of it for an admin with owner %j", async (owner) => {
        me = { role: "ADMIN", owner }
        await open()
        expect(screen()).toContain("코치1")
        expect(names().filter((name) => name.includes("초대"))).toEqual([])
        expect(screen()).not.toContain("초대")
        expect(listed()).toBe(0)
    })

    it.each(["MEMBER", "TRAINER"])("shows a %s nothing, whatever the owner field says", async (role) => {
        me = { role, owner: true }
        await open()
        expect(screen()).toContain("이 계정으로는 볼 수 없어요")
        expect(has(OPEN)).toBe(false)
        expect(listed()).toBe(0)
    })

    it("asks for nothing at all in the old demo", async () => {
        storage.set("fitcore_demo_mode", "true")
        await open()
        expect(has(OPEN)).toBe(false)
        expect(http.get).not.toHaveBeenCalled()
        expect(http.post).not.toHaveBeenCalled()
    })

    it("sends nothing about invitations from the page of a test role", async () => {
        await open()
        persona.page = true
        await press(OPEN)
        expect(screen()).toContain("이전 화면에서는 초대를 보낼 수 없어요")
        expect(has(ISSUE)).toBe(false)
        expect(listed()).toBe(0)
        expect(issued()).toEqual([])
    })
})

describe("making a link", () => {
    it("asks for one trainer invitation and shows the link", async () => {
        await openInvitations()
        await press(ISSUE)
        expect(issued()).toEqual([[INVITATIONS, { kind: "TRAINER" }]])
        expect(screen()).toContain(server.url(1))
        expect(screen()).toContain("보낸 초대 · 대기 1건")
    })

    it("copies the link, draws it as a QR code and puts it away", async () => {
        await openInvitations()
        await press(ISSUE)
        await press("링크 복사")
        expect(writeText.mock.calls).toEqual([[server.url(1)]])
        expect(screen()).toContain("링크를 복사했어요")

        await press("QR 보기")
        expect(screen()).toContain(`트레이너 초대 링크 QR 코드: ${server.url(1)}`)
        await press("QR 숨기기")
        expect(screen()).not.toContain("QR 코드:")

        await press("링크 닫기")
        expect(screen()).not.toContain(server.url(1))
        expect(has(ISSUE)).toBe(true)
        expect(issued()).toHaveLength(1)
    })

    it("makes another one for the next trainer", async () => {
        await openInvitations()
        await press(ISSUE)
        await press("한 명 더 초대")
        expect(issued()).toHaveLength(2)
        expect(screen()).toContain(server.url(2))
        expect(screen()).not.toContain(server.url(1))
        expect(screen()).toContain("대기 2건")
    })

    it("keeps a link on screen while the list of trainers changes, because it is shown only once", async () => {
        await openInvitations()
        await press(ISSUE)
        await press("다음")
        expect(screen()).toContain("코치2")
        expect(screen()).toContain(server.url(1))
    })

    it("still has the link after folding and opening again", async () => {
        await openInvitations()
        await press(ISSUE)
        await press(FOLD)
        expect(screen()).not.toContain(server.url(1))
        await press(OPEN)
        expect(screen()).toContain(server.url(1))
        expect(issued()).toHaveLength(1)
    })

    it("leaves no code behind in the browser", async () => {
        await openInvitations()
        await press(ISSUE)
        expect(JSON.stringify([...storage])).not.toContain(server.code(1))
    })

    it("does not ask twice when the answer was lost, and says what to do with the one that may exist", async () => {
        intercept = (handle) => {
            handle()
            throw lost()
        }
        await openInvitations()
        await press(ISSUE)
        expect(issued()).toHaveLength(1)
        expect(screen()).toContain("링크를 받지 못했어요. 보낸 초대에 새 초대가 있으면 취소하고 다시 만들어 주세요.")
        expect(screen()).toContain("대기 1건")
    })

    it("never shows a link of another kind", async () => {
        intercept = () => ({ ...server.issue("TRAINER"), kind: "MEMBER" })
        await openInvitations()
        await press(ISSUE)
        expect(screen()).not.toContain("invite#code=")
    })

    it.each([
        [403, "이 계정으로는 초대를 만들 수 없어요."],
        [429, "요청이 너무 많아요. 잠시 뒤 다시 시도해 주세요."],
    ])("explains a %d once", async (status, words) => {
        intercept = () => {
            throw refused(status)
        }
        await openInvitations()
        await press(ISSUE)
        expect(issued()).toHaveLength(1)
        expect(screen()).toContain(words)
        // The rest of the screen is still the owner's.
        expect(screen()).toContain("코치1")
    })

    it("sends nothing after another tab signed in as someone else", async () => {
        await openInvitations()
        const encode = (value: unknown) => Buffer.from(JSON.stringify(value)).toString("base64url")
        dom.signIn(`${encode({ alg: "none" })}.${encode({ sub: "other@example.invalid" })}.sig`)
        await press(ISSUE)
        expect(issued()).toEqual([])
        expect(screen()).not.toContain("invite#code=")
    })
})

describe("taking an invitation back", () => {
    it("asks first and then ends the link", async () => {
        await openInvitations()
        await press(ISSUE)
        await press(cancelButton())
        expect(dialog()).toContain("이 초대를 취소할까요?")
        expect(http.delete).not.toHaveBeenCalled()
        await press("초대 취소")
        expect(http.delete.mock.calls).toEqual([[`${INVITATIONS}/invitation-1`]])
        expect(dialog()).toBeNull()
        expect(screen()).toContain("초대를 취소했어요. 이 링크로는 더 들어올 수 없어요.")
        expect(screen()).not.toContain(server.url(1))
        expect(screen()).toMatch(/끝난 초대 1 ?건 .+에 만듦 취소됨/)
    })

    it("does nothing when the question is closed", async () => {
        await openInvitations()
        await press(ISSUE)
        await press(cancelButton())
        // The first one is the icon in the corner of the sheet.
        await press("닫기", 1)
        expect(dialog()).toBeNull()
        expect(http.delete).not.toHaveBeenCalled()
        expect(screen()).toContain(server.url(1))
    })

    it("says so when somebody has used it in the meantime", async () => {
        await openInvitations()
        await press(ISSUE)
        server.rows[0].status = "COMPLETED"
        await press(cancelButton())
        await press("초대 취소")
        expect(http.delete).toHaveBeenCalledTimes(1)
        expect(screen()).toContain("이미 사용된 초대라 취소할 수 없어요.")
        expect(screen()).toContain("사용됨")
    })
})

describe("the list of invitations", () => {
    it("offers no link on a server that has none yet", async () => {
        listFailure = refused(404)
        await openInvitations()
        expect(screen()).toContain("지금 서버에서는 초대 링크를 만들 수 없어요.")
        expect(has(ISSUE)).toBe(false)
        expect(screen()).toContain("코치1")
    })

    it("loads again on request after a failure and when refreshed", async () => {
        listFailure = lost()
        await openInvitations()
        expect(has(ISSUE)).toBe(false)
        listFailure = null
        await press("다시 불러오기")
        expect(screen()).toContain("아직 보낸 초대가 없어요")
        server.issue("TRAINER")
        await press("보낸 초대 새로고침")
        expect(screen()).toContain("대기 1건")
    })
})
