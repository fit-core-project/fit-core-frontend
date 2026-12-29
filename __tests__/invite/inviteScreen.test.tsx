import { act, type ReactNode } from "react"
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest"
import InviteScreen from "@/app/invite/InviteScreen"
import { dropInvite, heldInvite, holdInvite, rememberInviteVisit } from "@/lib/invite/inviteCode"
import { useAuthStore } from "@/store/authStore"
import { bodiesOf, button, buttons, countOf, held, inTurn, installDom, mount, press, resetServer, sent, server, session, settle, status, submit, text, tick, timeout, typeInto, unmount } from "../flow-harness"
import { answers, bodiesSentTo, CODE, GRANT, location, openHash, OTHER_CODE, publicCalls, resetEntry, signedIn, signedOut, traces, type Reply } from "../auth/entryHarness"

/* The invitation page with the real stores, requests and React DOM. Only the network and the router are replaced. */

const nav = vi.hoisted(() => ({ push: vi.fn(), replace: vi.fn() }))
vi.mock("next/navigation", () => ({ useRouter: () => nav, usePathname: () => "/invite" }))
vi.mock("next/image", () => ({ default: () => null }))
vi.mock("next/link", () => ({
    default: ({ href, children, onClick }: { href: string; children: ReactNode; onClick?: () => void }) => (
        <button aria-label={`${[children].flat().filter((child) => typeof child === "string").join("")} → ${href}`} onClick={onClick} type="button">
            {children}
        </button>
    ),
}))
vi.mock("sonner", () => ({ toast: { error: vi.fn(), success: vi.fn() } }))

const PREVIEW = "/api/v1/invitations/preview"
const CLAIM = "post /api/v1/invitations/claim"
const PENDING = "get /api/v1/invitations/pending"
const CONSENTS = "get /api/trainer/privacy/consents"
const ID = "11111111-1111-4111-8111-111111111111"
const ACCEPT = `post /api/v1/invitations/${ID}/accept`
const AGREE = "위 내용을 확인했고 동의해요."
const ACCEPT_BUTTON = "초대 수락하기"

const preview = (kind = "MEMBER") => ({ kind, inviterName: "튼튼 코치", expiresAt: "2027-01-05T03:00:00Z" })
const reserved = (over: object = {}) => ({ invitationId: ID, inviterName: "튼튼 코치", expiresAt: "2027-01-05T03:00:00Z", ...over })
const linked = { result: "MEMBER_LINKED", reauthenticate: false, membership: { applicationId: ID, status: "ACTIVE", partnerAlias: "튼튼 코치", linkId: ID } }
const consents = (granted: boolean, version = "v1", available = true) => ({
    consents: [
        {
            purpose: "SERVICE",
            granted,
            available,
            reconsentRequired: false,
            version,
            grantedAt: null,
            withdrawnAt: null,
            notice: { title: `트레이너 기능 안내 ${version}`, purpose: "p", items: "i", recipient: "r", retention: "t", refusal: "f", withdrawal: "w" },
        },
    ],
    history: [],
})

const open = async (address: string) => {
    Object.assign(location, { hash: new URL(address, "https://app.example.invalid").hash })
    await mount(<InviteScreen />)
}

beforeAll(installDom)
beforeEach(() => {
    resetServer()
    resetEntry("/invite")
    dropInvite()
    nav.replace.mockReset()
    server[PENDING] = () => []
    server[CONSENTS] = () => consents(true)
    answers[`POST ${PREVIEW}`] = { status: 200, data: preview() }
    server[`post ${PREVIEW}`] = () => preview()
})
afterEach(async () => {
    // Wherever a test went, the code itself was never written down or put into an address.
    for (const secret of [CODE, OTHER_CODE, GRANT]) expect(traces()).not.toContain(secret)
    for (const { url } of sent) expect(`${url}`).not.toContain(CODE)
    await unmount()
    vi.unstubAllEnvs()
})

describe("without a login", () => {
    beforeEach(signedOut)

    it("says who invites to what, uses nothing up and offers both ways on", async () => {
        await open(`/invite#code=${CODE}`)
        expect(text()).toContain("튼튼 코치 트레이너가 초대했어요")
        expect(text()).toContain("까지 쓸 수 있어요")
        expect([location.hash, heldInvite()]).toEqual(["", CODE])
        expect(publicCalls.map(({ key }) => key)).toEqual([`POST ${PREVIEW}`])
        expect(sent).toEqual([])
        button("가입하고 초대 받기 → /signup")
        // The trip to a login loses the code, and the page says so before it happens.
        expect(text()).toContain("로그인한 뒤 이 초대 링크를 한 번 더 열어 주세요")
        await press("이미 계정이 있어요 → /login?next=%2Finvite")
        expect(session.get("fitcore_invite_visit")).toBe("login:MEMBER")
    })

    it("offers only a new code for one that cannot be used, and says no reason the server did not give", async () => {
        answers[`POST ${PREVIEW}`] = { status: 404, data: { code: "INVITATION_INVALID" } }
        await open(`/invite#code=${CODE}`)
        expect(text()).toContain("쓸 수 없는 초대예요")
        expect(buttons("가입하고 초대 받기 → /signup")).toEqual([])
        answers[`POST ${PREVIEW}`] = { status: 200, data: preview("TRAINER") }
        await typeInto("초대 링크 또는 코드", `https://app.example.invalid/invite#code=${OTHER_CODE}`)
        await submit("다른 초대 확인")
        expect(text()).toContain("트레이너로 초대받았어요")
    })

    it.each(["pasted", "opened"])("asks about the same invitation again when it is %s once more", async (how) => {
        answers[`POST ${PREVIEW}`] = { status: 404, data: { code: "INVITATION_INVALID" } }
        await open(`/invite#code=${CODE}`)
        answers[`POST ${PREVIEW}`] = { status: 200, data: preview() }
        if (how === "opened") {
            await act(async () => openHash(`#code=${CODE}`))
            await settle()
        } else {
            await typeInto("초대 링크 또는 코드", CODE)
            await submit("다른 초대 확인")
        }
        expect(bodiesSentTo(`POST ${PREVIEW}`)).toEqual([{ code: CODE }, { code: CODE }])
        button("가입하고 초대 받기 → /signup")
    })

    it.each<[string, Reply]>([
        ["is offline", "offline"],
        ["has no invitations", { status: 404 }],
        ["is overloaded", { status: 429, data: { code: "TRAINER_RATE_LIMIT" }, headers: { "Retry-After": "30" } }],
    ])("does not go on when the server %s, and can ask again", async (_name, answer) => {
        answers[`POST ${PREVIEW}`] = answer
        await open(`/invite#code=${CODE}`)
        expect(buttons("가입하고 초대 받기 → /signup")).toEqual([])
        answers[`POST ${PREVIEW}`] = { status: 200, data: preview() }
        await press("다시 확인")
        button("가입하고 초대 받기 → /signup")
    })

    it("goes on without a preview when this server gives it only to members", async () => {
        answers[`POST ${PREVIEW}`] = { status: 401 }
        await open(`/invite#code=${CODE}`)
        expect(text()).toContain("초대를 받았어요")
        button("가입하고 초대 받기 → /signup")
    })

    it("does not send a grant for the administration to the invitation server", async () => {
        await open(`/invite#code=${GRANT}`)
        expect(text()).toContain("관리 권한 초대를 받았어요")
        expect(publicCalls).toEqual([])
    })

    it("says that a link was cut off, and drops the one from before", async () => {
        await open(`/invite#code=${CODE}`)
        await act(async () => openHash(`#code=${CODE.slice(4)}`))
        await settle()
        expect(text()).toContain("초대 링크가 잘렸거나 바뀌었어요")
        expect(heldInvite()).toBeNull()
        await act(async () => openHash(`#code=${OTHER_CODE}`))
        await settle()
        expect(text()).toContain("튼튼 코치 트레이너가 초대했어요")
        expect(bodiesSentTo(`POST ${PREVIEW}`)).toEqual([{ code: CODE }, { code: OTHER_CODE }])
    })

    it("asks for the code when there is none", async () => {
        await open("/invite")
        await submit("초대 확인")
        expect(text()).toContain("받은 초대 링크나 코드를 붙여 넣어 주세요")
        await typeInto("초대 링크 또는 코드", "안녕하세요")
        await submit("초대 확인")
        expect(text()).toContain("초대 코드를 찾지 못했어요")
        expect(publicCalls).toEqual([])
    })
})

describe("a member who is signed in", () => {
    beforeEach(() => signedIn())

    it("accepts with one tap, once, and nothing before it", async () => {
        const answer = held()
        server[CLAIM] = answer.answer
        await open(`/invite#code=${CODE}`)
        expect(countOf(CLAIM)).toBe(0)
        await press(ACCEPT_BUTTON, 2)
        expect(bodiesOf(CLAIM)).toEqual([{ code: CODE }])
        await act(async () => answer.resolve(linked))
        await settle()
        expect(text()).toContain("튼튼 코치 트레이너와 연결됐어요")
        expect([heldInvite(), session.has("fitcore_invite_visit")]).toEqual([null, false])
        button("트레이너 연결 보기 → /trainer/members")
    })

    it("asks for the trainer notice first and sends the version that was read", async () => {
        server[CONSENTS] = () => consents(false)
        server[CLAIM] = () => linked
        await open(`/invite#code=${CODE}`)
        expect(text()).toContain("트레이너 기능 안내 v1")
        expect(button(ACCEPT_BUTTON).disabled).toBe(true)
        await tick(AGREE)
        await press(ACCEPT_BUTTON)
        expect(bodiesOf(CLAIM)).toEqual([{ code: CODE, serviceConsentVersion: "v1" }])
    })

    it("shows a notice that changed in the meantime again, with an empty box and the invitation still there", async () => {
        server[CONSENTS] = inTurn(consents(false, "v1"), consents(false, "v2"))
        server[CLAIM] = inTurn(status(409, { code: "HTTP_409" }), linked)
        await open(`/invite#code=${CODE}`)
        await tick(AGREE)
        await press(ACCEPT_BUTTON)
        expect(text()).toContain("안내 내용이 바뀌었어요")
        expect(text()).toContain("트레이너 기능 안내 v2")
        expect([button(ACCEPT_BUTTON).disabled, heldInvite()]).toEqual([true, CODE])
        await tick(AGREE)
        await press(ACCEPT_BUTTON)
        expect(bodiesOf(CLAIM)[1]).toEqual({ code: CODE, serviceConsentVersion: "v2" })
        expect(text()).toContain("연결됐어요")
    })

    it("does not accept while new consent is closed", async () => {
        server[CONSENTS] = () => consents(false, "v1", false)
        await open(`/invite#code=${CODE}`)
        expect(text()).toContain("지금은 트레이너와 연결할 수 없어요")
        expect(buttons(ACCEPT_BUTTON)).toEqual([])
    })

    it.each([
        ["TRAINER_CAPACITY_FULL", "트레이너의 정원이 찼어요", false],
        ["TRAINER_MEMBER_HAS_TRAINER", "이미 연결된 트레이너가 있어요", true],
    ])("keeps the invitation after %s, changes no other connection and can try again", async (code, title, showsLink) => {
        server[CLAIM] = inTurn(status(409, { code }), linked)
        await open(`/invite#code=${CODE}`)
        await press(ACCEPT_BUTTON)
        expect(text()).toContain(title)
        expect(buttons("트레이너 연결 보기 → /trainer/members")).toHaveLength(showsLink ? 1 : 0)
        expect(heldInvite()).toBe(CODE)
        expect(sent.every(({ method }) => method === "get" || method === "post")).toBe(true)
        await press(ACCEPT_BUTTON)
        expect(text()).toContain("연결됐어요")
    })

    it("does not call a lost answer a failure", async () => {
        server[CLAIM] = inTurn(timeout(), linked)
        await open(`/invite#code=${CODE}`)
        await press(ACCEPT_BUTTON)
        expect(text()).toContain("이미 처리됐을 수도 있어요")
        await press(ACCEPT_BUTTON)
        expect(text()).toContain("연결됐어요")
    })

    it.each([
        [403, "U004", "이 계정으로는 받을 수 없어요"],
        [404, "INVITATION_INVALID", "쓸 수 없는 초대예요"],
    ])("ends with %s %s and offers another code", async (code, name, title) => {
        server[CLAIM] = () => {
            throw status(code, { code: name })
        }
        await open(`/invite#code=${CODE}`)
        await press(ACCEPT_BUTTON)
        expect(text()).toContain(title)
        expect(buttons(ACCEPT_BUTTON)).toEqual([])
        // The same invitation starts over as well. It is still not accepted without a tap.
        server[CLAIM] = () => linked
        await typeInto("초대 링크 또는 코드", CODE)
        await submit("다른 초대 확인")
        expect(countOf(CLAIM)).toBe(1)
        await press(ACCEPT_BUTTON)
        expect(text()).toContain("연결됐어요")
    })

    it("asks nothing about reservations before it has read the link, and shows a link opened during a request instead of its result", async () => {
        const answer = held()
        server[CLAIM] = answer.answer
        await open(`/invite#code=${CODE}`)
        await press(ACCEPT_BUTTON)
        server[`post ${PREVIEW}`] = () => ({ ...preview(), inviterName: "다음 코치" })
        await act(async () => openHash(`#code=${OTHER_CODE}`))
        await act(async () => answer.resolve(linked))
        await settle()
        expect(text()).toContain("다음 코치 트레이너가 초대했어요")
        expect(heldInvite()).toBe(OTHER_CODE)
    })

    it("sends an application, which is no connection yet", async () => {
        server[`post ${PREVIEW}`] = () => preview("APPLICATION")
        server[CLAIM] = () => ({ result: "APPLICATION_PENDING", membership: { status: "PENDING", partnerAlias: "튼튼 코치" } })
        await open(`/invite#code=${CODE}`)
        await press("신청 보내기")
        expect(text()).toContain("신청을 보냈어요")
        expect(text()).not.toContain("연결됐어요")
    })

    it("becomes a trainer without the notice for members, and has to sign in again", async () => {
        server[`post ${PREVIEW}`] = () => preview("TRAINER")
        server[CLAIM] = () => ({ result: "TRAINER_GRANTED", reauthenticate: true, membership: null })
        await open(`/invite#code=${CODE}`)
        expect(text()).toContain("모든 기기에서 로그아웃돼요")
        expect(countOf(CONSENTS)).toBe(0)
        await press(ACCEPT_BUTTON)
        expect(bodiesOf(CLAIM)).toEqual([{ code: CODE }])
        expect(useAuthStore.getState().token).toBeNull()
        // The result stays, although the login it was for has ended.
        expect(text()).toContain("이제 트레이너예요")
        button("다시 로그인하기 → /login?next=%2Ftrainer")
    })

    it("goes through the terms first and keeps the invitation for afterwards", async () => {
        signedIn("required")
        await open(`/invite#code=${CODE}`)
        expect(nav.replace.mock.calls).toEqual([["/onboarding"]])
        expect([heldInvite(), session.get("fitcore_auth_return_to"), sent.length]).toEqual([CODE, "/invite", 0])
    })

    it("sends a grant for the administration back to its own page", async () => {
        await open(`/invite#code=${GRANT}`)
        expect(text()).toContain("관리 권한 초대예요")
        expect(sent).toEqual([])
    })
})

describe("after signing up", () => {
    beforeEach(() => {
        signedIn()
        rememberInviteVisit({ via: "signup", kind: "MEMBER" })
    })

    it.each([
        [undefined, ACCEPT_BUTTON],
        ["APPLICATION", "신청 보내기"],
    ])("finds the reservation (%s) without the link and finishes it with the consent", async (kind, label) => {
        server[PENDING] = () => [reserved(kind ? { kind } : {})]
        server[CONSENTS] = () => consents(false)
        server[ACCEPT] = () => linked
        await open("/invite")
        await tick(AGREE)
        await press(label)
        expect(bodiesOf(ACCEPT)).toEqual([{ serviceConsentVersion: "v1" }])
        expect(text()).toContain("연결됐어요")
        expect(session.has("fitcore_invite_visit")).toBe(false)
    })

    it("finds it as well when the used link is opened once more", async () => {
        server[PENDING] = () => [reserved()]
        server[`post ${PREVIEW}`] = () => {
            throw status(404, { code: "INVITATION_INVALID" })
        }
        server[ACCEPT] = () => linked
        await open(`/invite#code=${CODE}`)
        expect(text()).not.toContain("쓸 수 없는 초대예요")
        await press(ACCEPT_BUTTON)
        expect([countOf(ACCEPT), countOf(CLAIM)]).toEqual([1, 0])
        expect(text()).toContain("연결됐어요")
    })

    it("shows the link just opened before the reservation, and can change to it", async () => {
        server[PENDING] = () => [reserved({ inviterName: "먼저 코치" })]
        await open(`/invite#code=${CODE}`)
        expect(text()).toContain("튼튼 코치 트레이너가 초대했어요")
        await press("받아 둔 다른 초대 보기")
        expect(text()).toContain("먼저 코치 트레이너가 초대했어요")
        expect(heldInvite()).toBeNull()
    })

    it("asks to open the link again when the server reserved nothing", async () => {
        await open("/invite")
        expect(text()).toContain("받은 초대 링크를 한 번 더 열거나")
        await typeInto("초대 링크 또는 코드", CODE)
        await submit("초대 확인")
        button(ACCEPT_BUTTON)
    })

    it("does not call a failed look at the reservations nothing", async () => {
        server[PENDING] = inTurn(status(500), [reserved()])
        await open("/invite")
        expect(text()).toContain("받아 둔 초대를 확인하지 못했어요")
        await press("다시 확인")
        button(ACCEPT_BUTTON)
    })

    it.each([
        ["TRAINER", "트레이너로 가입했어요"],
        ["MEMBER", "받은 초대 링크를 한 번 더 열거나"],
    ])("asks the server whether the account is a trainer's (%s)", async (role, expected) => {
        rememberInviteVisit({ via: "signup", kind: "TRAINER" })
        server["get /api/trainer/me"] = () => ({ role, applicationStatus: "NONE" })
        await open("/invite")
        expect(text()).toContain(expected)
    })

    it.each([
        ["login" as const, "MEMBER" as const, "이제 받은 초대 링크를 한 번 더 열거나"],
        ["signup" as const, "DELEGATION" as const, "받은 권한 초대 링크를 다시 열면"],
    ])("says how to go on after %s with %s", async (via, kind, expected) => {
        rememberInviteVisit({ via, kind })
        await open("/invite")
        expect(text()).toContain(expected)
    })
})

it("accepts nothing when another tab has signed in as someone else", async () => {
    signedIn()
    server[CLAIM] = () => linked
    holdInvite(CODE)
    await open("/invite")
    const encode = (value: unknown) => Buffer.from(JSON.stringify(value)).toString("base64url")
    const other = `${encode({ alg: "none" })}.${encode({ sub: "other@example.invalid", auth: "ROLE_USER" })}.sig`
    window.localStorage.setItem("auth-storage", JSON.stringify({ state: { token: other } }))
    await press(ACCEPT_BUTTON)
    expect(countOf(CLAIM)).toBe(0)
    expect(text()).toContain("로그인한 계정이 바뀌었어요")
})
