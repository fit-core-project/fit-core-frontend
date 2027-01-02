import type { ReactNode } from "react"
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest"
import { ContractError } from "@/app/trainer/contract"
import { ApplicationQr } from "@/app/trainer/invitations/ApplicationQr"
import { InvitationIssuer } from "@/app/trainer/invitations/InvitationIssuer"
import { inviteUrl, parseInvitations, parseIssued } from "@/app/trainer/invitations/invitationsApi"
import { shareLink, shownStatus } from "@/app/trainer/invitations/invitationsModel"
import { bodiesOf, buttons, countOf, held, inTurn, installDom, local, ME, mount, press, resetServer, sent, server, session, settle, status, text, timeout, TOKEN, unmount } from "./flow-harness"

/* The one component that issues invitations, for a trainer's members and for the owner's trainers. Only the network is replaced. */

const persona = vi.hoisted(() => ({ on: false }))
// The token comes with the harness, which loads the store itself.
const auth = vi.hoisted(() => ({ token: "", isLoading: false, logout: () => {} }))
vi.mock("@/lib/persona/page", async (original) => ({ ...(await original<typeof import("@/lib/persona/page")>()), isPersonaPage: () => persona.on }))
// The library is not installed in this worktree. This is the only file that needs it.
vi.mock("@/app/trainer/invitations/InviteQr", () => ({ default: ({ url, label }: { url: string; label: string }) => <p>{`QR[${label}|${url}]`}</p> }))
vi.mock("next/link", () => ({ default: ({ children, ...rest }: { children: ReactNode; href: string }) => <a {...rest}>{children}</a> }))
vi.mock("sonner", () => ({ toast: Object.assign(vi.fn(), { success: vi.fn(), error: vi.fn() }) }))
vi.mock("@/store/authStore", () => ({
    useAuthStore: Object.assign((selector: (state: typeof auth) => unknown) => selector(auth), { getState: () => auth }),
}))

const LIST = "get /api/v1/invitations"
const ISSUE = "post /api/v1/invitations"
const QR = "get /api/v1/invitations/application-qr"
const NEW_QR = "post /api/v1/invitations/application-qr"

const codeOf = (letter: string) => letter.repeat(43)
const urlOf = (letter: string) => `https://app.example.invalid/invite#code=${codeOf(letter)}`
const issued = (letter: string, kind = "MEMBER") => ({
    invitationId: `inv-${letter}`,
    kind,
    code: codeOf(letter),
    url: urlOf(letter),
    expiresAt: "2027-01-05T03:00:00Z",
})
const listed = (letter: string, state = "ACTIVE", kind = "MEMBER", createdAt = "2026-12-29T00:30:00Z") => ({
    invitationId: `inv-${letter}`,
    kind,
    status: state,
    createdAt,
    expiresAt: "2027-01-05T03:00:00Z",
})

const share = vi.fn()
const writeText = vi.fn()
const phone = (canShare: boolean) => vi.stubGlobal("navigator", { clipboard: { writeText }, ...(canShare && { share }) })

beforeAll(installDom)
afterAll(() => vi.unstubAllGlobals())
beforeEach(() => {
    vi.useFakeTimers({ toFake: ["Date"], now: Date.UTC(2026, 11, 29, 1, 0) })
    resetServer()
    auth.token = TOKEN
    persona.on = false
    share.mockReset().mockResolvedValue(undefined)
    writeText.mockReset().mockResolvedValue(undefined)
    phone(true)
    server[LIST] = () => []
})
afterEach(async () => {
    await unmount()
    // A code is on screen and in the share sheet, and nowhere else.
    const kept = JSON.stringify([[...local], [...session]])
    const asked = JSON.stringify(sent.map(({ url, data, params }) => [url, data, params]))
    const logged = JSON.stringify(vi.mocked(console.error).mock.calls)
    for (const trace of [kept, asked, logged]) expect(trace).not.toMatch(/([A-Z])\1{42}/)
    vi.useRealTimers()
    vi.restoreAllMocks()
    vi.unstubAllEnvs()
})

describe("the link", () => {
    it("is taken only with the code behind #, on the invite page", () => {
        expect(inviteUrl(urlOf("A"), codeOf("A"))).toBe(urlOf("A"))
        const code = codeOf("A")
        for (const bad of [
            `https://app.example.invalid/invite?code=${code}`,
            `https://app.example.invalid/invite/${code}`,
            `https://app.example.invalid/invite?ref=1#code=${code}`,
            `https://app.example.invalid/other#code=${code}`,
            `https://me:pw@app.example.invalid/invite#code=${code}`,
            `javascript:alert(1)#code=${code}`,
            urlOf("B"),
            "",
            null,
        ]) {
            expect(() => inviteUrl(bad, code)).toThrow(ContractError)
        }
        expect(() => inviteUrl(urlOf("A"), "short")).toThrow(ContractError)
    })

    it("never names the code in an error", () => {
        try {
            inviteUrl(`https://app.example.invalid/x#code=${codeOf("A")}`, codeOf("A"))
        } catch (cause) {
            expect(String(cause)).not.toContain(codeOf("A"))
            expect((cause as Error).cause).toBeUndefined()
        }
    })

    it("refuses a trainer link in place of a member link, and drops other kinds from the list", () => {
        expect(() => parseIssued(issued("A", "TRAINER"), "MEMBER")).toThrow(ContractError)
        expect(parseInvitations([listed("A"), listed("B", "ACTIVE", "TRAINER"), listed("C", "ACTIVE", "SOMETHING_NEW")], "MEMBER").map(({ invitationId }) => invitationId)).toEqual(["inv-A"])
        expect(() => parseInvitations([listed("A", "UNKNOWN")], "MEMBER")).toThrow(ContractError)
    })

    it("is not called usable after its deadline", () => {
        const row = { status: "ACTIVE" as const, expiresAt: "2026-12-29T01:00:00Z" }
        expect(shownStatus(row, Date.UTC(2026, 11, 29, 0, 59))).toBe("ACTIVE")
        expect(shownStatus(row, Date.UTC(2026, 11, 29, 1, 0))).toBe("EXPIRED")
    })
})

describe("inviting members", () => {
    it("makes a link, shares it through the phone and claims no more than that", async () => {
        server[ISSUE] = () => issued("A")
        await mount(<InvitationIssuer accountId={ME} kind="MEMBER" />)
        expect(text()).toContain("아직 보낸 초대가 없어요")
        server[LIST] = () => [listed("A")]
        await press("회원 초대 링크 만들기")
        expect(bodiesOf(ISSUE)).toEqual([{ kind: "MEMBER" }])
        expect(text()).toContain(urlOf("A"))
        expect(text()).toContain("보낸 초대 · 대기 1건")

        await press("카카오톡 등으로 공유")
        expect(share.mock.calls).toEqual([[{ text: expect.stringContaining("회원 초대"), url: urlOf("A") }]])
        expect(text()).toContain("메시지가 갔는지는 그 앱에서 확인해 주세요")
        expect(text()).not.toMatch(/보냈어요|전송했어요/)
    })

    it("says nothing after a closed share sheet, and copies when sharing does not work", async () => {
        server[ISSUE] = () => issued("A")
        await mount(<InvitationIssuer accountId={ME} kind="MEMBER" />)
        await press("회원 초대 링크 만들기")
        share.mockRejectedValueOnce(Object.assign(new Error("closed"), { name: "AbortError" }))
        await press("카카오톡 등으로 공유")
        expect(writeText).not.toHaveBeenCalled()
        expect(text()).not.toMatch(/복사했어요|복사하지 못했어요|넘겼어요/)
        share.mockRejectedValueOnce(Object.assign(new Error("no"), { name: "NotAllowedError" }))
        await press("카카오톡 등으로 공유")
        expect(writeText.mock.calls).toEqual([[urlOf("A")]])
        expect(text()).toContain("링크를 복사했어요")
        writeText.mockRejectedValueOnce(new Error("denied"))
        await press("링크 복사")
        expect(text()).toContain("길게 눌러 직접 복사해 주세요")
    })

    it("offers copying and the QR on a computer without a share sheet", async () => {
        phone(false)
        server[ISSUE] = () => issued("A")
        await mount(<InvitationIssuer accountId={ME} kind="MEMBER" />)
        await press("회원 초대 링크 만들기")
        expect(buttons("카카오톡 등으로 공유")).toHaveLength(0)
        expect(await shareLink(urlOf("A"), "")).toBe("unavailable")
        await press("QR 보기")
        await settle()
        expect(text()).toContain(`QR[회원 초대 링크 QR 코드|${urlOf("A")}]`)
        await press("QR 숨기기")
        expect(text()).not.toContain("QR[")
    })

    it("makes one link per person, and a double press makes one", async () => {
        const answer = held()
        server[ISSUE] = answer.answer
        await mount(<InvitationIssuer accountId={ME} kind="MEMBER" />)
        await press("회원 초대 링크 만들기", 2)
        expect(countOf(ISSUE)).toBe(1)
        answer.resolve(issued("A"))
        await settle()
        server[ISSUE] = () => issued("B")
        await press("한 명 더 초대")
        expect(text()).toContain(urlOf("B"))
        expect(text()).not.toContain(urlOf("A"))
        await press("링크 닫기")
        expect(text()).not.toContain(urlOf("B"))
        expect(buttons("회원 초대 링크 만들기")).toHaveLength(1)
    })

    it("does not send again by itself after a lost answer, and points to the list", async () => {
        server[ISSUE] = () => {
            throw timeout()
        }
        await mount(<InvitationIssuer accountId={ME} kind="MEMBER" />)
        server[LIST] = () => [listed("A")]
        await press("회원 초대 링크 만들기")
        expect(countOf(ISSUE)).toBe(1)
        expect(countOf(LIST)).toBe(2)
        expect(text()).toContain("보낸 초대에 새 초대가 있으면 취소하고 다시 만들어 주세요")
        expect(text()).toContain("대기 1건")
    })

    it("warns when more invitations wait than seats are free", async () => {
        server[LIST] = () => [listed("A"), listed("B"), listed("C", "COMPLETED")]
        await mount(<InvitationIssuer accountId={ME} kind="MEMBER" remaining={1} />)
        expect(text()).toContain("남은 자리는 1개인데 대기 중인 초대는 2건이에요")
        await unmount()
        await mount(<InvitationIssuer accountId={ME} kind="MEMBER" remaining={null} />)
        expect(text()).not.toContain("남은 자리")
    })

    it("takes an invitation back only after a confirmation, and drops its link from the screen", async () => {
        server[ISSUE] = () => issued("A")
        server["delete /api/v1/invitations/inv-A"] = () => ""
        await mount(<InvitationIssuer accountId={ME} kind="MEMBER" />)
        server[LIST] = inTurn([listed("A")], [listed("A", "REVOKED")])
        await press("회원 초대 링크 만들기")
        const [row] = buttons("12월 29일 오전 9:30에 만듦, 초대 취소")
        expect(row).toBeDefined()
        await press("12월 29일 오전 9:30에 만듦, 초대 취소")
        expect(countOf("delete /api/v1/invitations/inv-A")).toBe(0)
        await press("초대 취소")
        expect(countOf("delete /api/v1/invitations/inv-A")).toBe(1)
        expect(text()).toContain("초대를 취소했어요")
        expect(text()).not.toContain(urlOf("A"))
        expect(text()).toContain("끝난 초대 1건")
    })

    it("explains an invitation that was used in the meantime", async () => {
        server[LIST] = inTurn([listed("A")], [listed("A", "COMPLETED")])
        server["delete /api/v1/invitations/inv-A"] = () => {
            throw status(409, { code: "INVITATION_ALREADY_USED" })
        }
        await mount(<InvitationIssuer accountId={ME} kind="MEMBER" />)
        await press("12월 29일 오전 9:30에 만듦, 초대 취소")
        await press("초대 취소")
        expect(text()).toContain("이미 사용된 초대라 취소할 수 없어요")
        expect(text()).toContain("사용됨")
    })

    it("offers nothing on a server without invitations", async () => {
        server[LIST] = () => {
            throw status(404)
        }
        await mount(<InvitationIssuer accountId={ME} kind="MEMBER" />)
        expect(text()).toContain("지금 서버에서는 초대 링크를 만들 수 없어요")
        expect(buttons("회원 초대 링크 만들기")).toHaveLength(0)
        expect(buttons("다시 불러오기")).toHaveLength(0)
    })
})

it("invites trainers with the same component, and asks for exactly that kind", async () => {
    server[LIST] = () => [listed("M", "ACTIVE", "MEMBER"), listed("T", "ACTIVE", "TRAINER")]
    server[ISSUE] = () => issued("T", "TRAINER")
    await mount(<InvitationIssuer accountId={ME} kind="TRAINER" />)
    expect(text()).toContain("대기 1건")
    await press("트레이너 초대 링크 만들기")
    expect(bodiesOf(ISSUE)).toEqual([{ kind: "TRAINER" }])
    expect(text()).toContain(urlOf("T"))
})

it("sends nothing from a test role", async () => {
    persona.on = true
    await mount(
        <>
            <InvitationIssuer accountId={ME} kind="MEMBER" />
            <ApplicationQr accountId={ME} />
        </>,
    )
    expect(text()).toContain("이전 화면에서는 초대를 보낼 수 없어요")
    expect(sent).toHaveLength(0)
})

describe("the application QR", () => {
    const qr = (letter: string) => ({ invitationId: `qr-${letter}`, code: codeOf(letter), url: urlOf(letter), createdAt: "2026-12-28T03:00:00Z" })

    it("is read only when it is opened, and is made when there is none", async () => {
        server[QR] = () => {
            throw status(404, { code: "INVITATION_NOT_FOUND" })
        }
        server[NEW_QR] = () => qr("Q")
        await mount(<ApplicationQr accountId={ME} />)
        expect(sent).toHaveLength(0)
        await press("신청 QR 열기")
        expect(text()).toContain("아직 신청 QR이 없어요")
        await press("신청 QR 만들기")
        await settle()
        expect(text()).toContain(`QR[회원 신청 QR 코드|${urlOf("Q")}]`)
        expect(text()).toContain("연결은 내가 승인해야 돼요")
    })

    it("does not take a missing path for a missing QR", async () => {
        server[QR] = () => {
            throw status(404)
        }
        await mount(<ApplicationQr accountId={ME} />)
        await press("신청 QR 열기")
        expect(text()).toContain("지금 서버에서는 초대 링크를 만들 수 없어요")
        expect(buttons("신청 QR 만들기")).toHaveLength(0)
    })

    it("asks before the printed QR stops working, and hides it when the change is unknown", async () => {
        server[QR] = () => qr("Q")
        server[NEW_QR] = () => {
            throw timeout()
        }
        await mount(<ApplicationQr accountId={ME} />)
        await press("신청 QR 열기")
        await settle()
        await press("새 QR로 바꾸기")
        expect(countOf(NEW_QR)).toBe(0)
        expect(text()).toContain("지금 QR은 바로 못 쓰게 돼요")
        await press("바꾸기")
        expect(countOf(NEW_QR)).toBe(1)
        // The old one may be dead already, so nobody should print it.
        expect(text()).not.toContain(urlOf("Q"))
        expect(text()).toContain("이전 QR은 이미 바뀌었을 수 있으니 다시 열어 확인해 주세요")
        expect(buttons("신청 QR 열기")).toHaveLength(1)
    })

    it("is gone after it was removed, and can be made again", async () => {
        server[QR] = () => qr("Q")
        server["delete /api/v1/invitations/application-qr"] = () => ""
        await mount(<ApplicationQr accountId={ME} />)
        await press("신청 QR 열기")
        await press("QR 없애기")
        await press("없애기")
        expect(countOf("delete /api/v1/invitations/application-qr")).toBe(1)
        expect(text()).not.toContain(urlOf("Q"))
        expect(buttons("신청 QR 만들기")).toHaveLength(1)
    })
})
