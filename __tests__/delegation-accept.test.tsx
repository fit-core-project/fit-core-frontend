/** /delegation/accept on the real React DOM. qrcode.react comes with the integration, so the QR drawing is replaced. */
import type { ReactNode } from "react"
import { beforeAll, beforeEach, describe, expect, it, vi } from "vitest"
import { OWNER, all, has, installDom, mount, press, screen, type } from "./sandbox-pt-dom"
import { answer, completeDom, makeHttp, refusal, rest, sent, shows, type Answers } from "./staff-dom"

const state = vi.hoisted(() => ({ http: null as unknown, persona: false, auth: { token: null as string | null, isLoading: false, loginId: 1 } }))

vi.mock("@/lib/axios/AxiosController", () => ({
    default: Object.fromEntries((["get", "post", "put", "delete"] as const).map((method) => [method, (...args: unknown[]) => (state.http as Record<string, (...a: unknown[]) => unknown>)[method](...args)])),
}))
vi.mock("@/lib/persona/page", async (original) => ({ ...(await original<object>()), isPersonaPage: () => state.persona }))
vi.mock("@/store/authStore", () => ({ useAuthStore: (select: (auth: typeof state.auth) => unknown) => select(state.auth) }))
vi.mock("@/utils/demoMode", () => ({ isDemoMode: () => false }))
vi.mock("@/components/mfa/OtpQr", () => ({ OtpQr: ({ otpauthUri }: { otpauthUri: string }) => <p>QR {otpauthUri}</p> }))
vi.mock("next/navigation", () => ({ usePathname: () => "/delegation/accept", notFound: () => { throw new Error("NOT_FOUND") } }))
vi.mock("next/link", () => ({ default: ({ href, children }: { href: string; children: ReactNode }) => <a href={href}>{children}</a> }))

const { storage } = installDom()
completeDom()

const http = makeHttp()
const TOKEN = "ef".repeat(32)
const SECRET = "ABCD".repeat(8)
const URI = `otpauth://totp/FitCore:lee?secret=${SECRET}`
const PREVIEW = "POST /auth/delegation/preview"
const ENROLL = "POST /api/v1/auth/delegation/enroll"
const ACTIVATE = "POST /api/v1/auth/delegation/activate"
const FULL: Answers = {
    [PREVIEW]: { grantType: "RESEARCHER", maskedEmail: "le***@example.com", expiresAt: "2026-12-30T07:41:00Z" },
    [ENROLL]: { enrolled: false, secret: SECRET, otpauthUri: URI, issuer: "FitCore" },
    [ACTIVATE]: { grantType: "RESEARCHER", mfaVerifiedUntil: "2026-12-29T15:41:00Z" },
}

const replaceState = vi.fn()
let AcceptInvite: () => ReactNode

beforeAll(async () => {
    vi.stubEnv("NEXT_PUBLIC_TRAINER_ENABLED", "true")
    Object.assign(window, { history: { state: { tree: 1 }, replaceState } })
    AcceptInvite = (await import("@/app/delegation/accept/AcceptInvite")).default
})
beforeEach(() => {
    state.http = http
    state.persona = false
    state.auth.token = OWNER.token
    replaceState.mockReset().mockImplementation(() => void (window.location.hash = ""))
})

const open = async (answers: Answers, text: string, hash = `#${TOKEN}`) => {
    answer(http, answers)
    Object.assign(window.location, { hash, pathname: "/delegation/accept", search: "" })
    await mount(<AcceptInvite />)
    await shows(text)
}
const links = () => all("A").map((el) => el.getAttribute("href"))

describe("the link", () => {
    it("takes the token out of the address and keeps it nowhere", async () => {
        await open(FULL, "le***@example.com")
        expect(replaceState).toHaveBeenCalledWith({ tree: 1 }, "", "/delegation/accept")
        expect(window.location.hash).toBe("")
        expect(JSON.stringify([...storage])).not.toContain(TOKEN)
        expect(sent(http)).toEqual([PREVIEW])
        expect(screen()).not.toContain(TOKEN)
    })

    it("asks for the link when there is none or it is cut off", async () => {
        await open(FULL, "초대 열기", "")
        expect(screen()).not.toContain("온전하지 않아요")
        await open(FULL, "초대 링크가 온전하지 않아요", `#${TOKEN.slice(4)}`)
        expect(sent(http)).toEqual([])
        await type("초대 링크", "hello")
        await press("초대 열기")
        expect(screen()).toContain("받은 초대 링크 전체를")
        await type("초대 링크", `https://app.example.invalid/delegation/accept#${TOKEN}`)
        await press("초대 열기")
        await shows("le***@example.com")
    })

    it("ends at once when the invite is over", async () => {
        await open({ ...FULL, [PREVIEW]: refusal(410, "INVITE_EXPIRED") }, "초대가 끝났어요")
        expect(has("인증 앱 등록하기")).toBe(false)
        await open({ ...FULL, [PREVIEW]: refusal(404, "INVITE_INVALID") }, "쓸 수 없는 초대예요")
    })

    it("goes on without the preview, which is optional", async () => {
        await open({ ...FULL, [PREVIEW]: refusal(404) }, "초대 내용을 미리 보지 못했어요")
        await press("인증 앱 등록하기")
        await shows("인증 앱에 등록하세요")
    })
})

describe("who opens it", () => {
    it("sends a visitor to the login or to the invited signup, and enrolls nobody", async () => {
        state.auth.token = null
        await open(FULL, "초대받은 이메일로 로그인하세요")
        expect(links()).toEqual(["/login?next=%2Fdelegation%2Faccept", `/invite#code=${TOKEN}`])
        await shows("le***@example.com")
        expect(sent(http)).toEqual([PREVIEW])
    })

    it("sends nothing from the page of a test role", async () => {
        state.persona = true
        await open(FULL, "이전 화면에서는 초대를 받을 수 없어요")
        await rest()
        expect(sent(http)).toEqual([])
    })

    it("says when the login has another email", async () => {
        await open({ ...FULL, [ENROLL]: refusal(403, "INVITE_EMAIL_MISMATCH") }, "le***@example.com")
        await press("인증 앱 등록하기")
        await shows("초대받은 이메일의 계정이 아니에요")
    })
})

describe("authenticator and activation", () => {
    const enrolled = async (answers: Answers) => {
        await open(answers, "le***@example.com")
        await press("인증 앱 등록하기")
        await shows("인증 코드 6자리")
    }

    it("shows the key, activates with a code and forgets both", async () => {
        await enrolled(FULL)
        expect(screen()).toContain(`QR ${URI}`)
        expect(screen()).toContain("ABCD ABCD")
        expect(links()).toContain(URI)
        expect(JSON.stringify([...storage])).not.toContain(SECRET)

        await type("인증 코드 6자리", "123 456")
        await press("권한 시작하기")
        await shows("연구원 권한이 시작됐어요")
        expect(http.post).toHaveBeenLastCalledWith("/api/v1/auth/delegation/activate", { inviteToken: TOKEN, code: "123456" })
        expect(links()).toEqual(["/research"])
        expect(screen()).not.toContain("ABCD")
    })

    // Otherwise the profile would hide the new screen for minutes, because it had just heard "no grants".
    it.each([
        ["started", FULL[ACTIVATE], "연구원 권한이 시작됐어요"],
        ["may have started", refusal(502), "처리됐는지 확인하지 못했어요"],
    ])("makes the profile ask for the grants again once one %s", async (login, result, text) => {
        const { askOwnGrants, ownGrants } = await import("@/lib/api/staff/ownGrants")
        const mode = (grants: string[]) => ({ grants, mfa: { required: false, verified: false, verifiedUntil: null }, access: { research: false } })
        let grants: string[] = []
        await enrolled({ ...FULL, [ACTIVATE]: result, "GET /api/v1/auth/mode": () => mode(grants) })
        await askOwnGrants(OWNER.accountId, login)
        expect(ownGrants(login)).toEqual([])
        await type("인증 코드 6자리", "123456")
        await press("권한 시작하기")
        await shows(text)
        expect(ownGrants(login)).toBeNull()
        grants = ["RESEARCHER"]
        await askOwnGrants(OWNER.accountId, login)
        expect(ownGrants(login)).toEqual(["RESEARCHER"])
    })

    it("asks only for a code when an app is registered already", async () => {
        await enrolled({ ...FULL, [ENROLL]: { enrolled: true, secret: null, otpauthUri: null, issuer: "FitCore" } })
        expect(screen()).toContain("이미 등록한 인증 앱이 있어요")
        expect(screen()).not.toContain("QR")
    })

    it("keeps the key for another try after a wrong code, and sends no half code", async () => {
        await enrolled({ ...FULL, [ACTIVATE]: refusal(400, "MFA_CODE_INVALID") })
        await type("인증 코드 6자리", "12345")
        await press("권한 시작하기")
        expect(screen()).toContain("숫자 6자리를 입력하세요.")
        expect(sent(http)).not.toContain(ACTIVATE)
        await type("인증 코드 6자리", "123456")
        await press("권한 시작하기")
        await shows("코드가 맞지 않아요")
        expect(screen()).toContain("ABCD ABCD")
    })

    it("says how long a lock can last", async () => {
        await enrolled({ ...FULL, [ACTIVATE]: refusal(429, "MFA_LOCKED") })
        await type("인증 코드 6자리", "123456")
        await press("권한 시작하기")
        await shows("길어도 15분 뒤에는")
    })

    it("only asks to press again when registering the app got no answer, because that starts no grant", async () => {
        await open({ ...FULL, [ENROLL]: refusal(502) }, "le***@example.com")
        await press("인증 앱 등록하기")
        await shows("인증 앱을 준비하지 못했어요")
        expect(links()).toEqual([])
        answer(http, FULL)
        await press("인증 앱 등록하기")
        await shows("ABCD ABCD")
    })

    it("points to the research screen when the answer was lost, because the invite may be used", async () => {
        await enrolled({ ...FULL, [ACTIVATE]: refusal(502) })
        await type("인증 코드 6자리", "123456")
        await press("권한 시작하기")
        await shows("처리됐는지 확인하지 못했어요")
        expect(links()).toEqual(["/research"])
    })
})
