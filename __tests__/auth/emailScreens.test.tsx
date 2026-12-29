import { act, type ReactNode } from "react"
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest"
import LoginPage from "@/app/login/page"
import PasswordResetScreen from "@/app/password-reset/PasswordResetScreen"
import SignupScreen from "@/app/signup/SignupScreen"
import { dropInvite, heldInvite, holdInvite } from "@/lib/invite/inviteCode"
import { useAuthStore } from "@/store/authStore"
import { rememberPendingConsent, rememberSignInNotice, takePendingConsent } from "@/store/signupState"
import { button, buttons, held, installDom, local, mount, press, resetServer, sent, session, settle, submit, text, tick, TOKEN, typeInto, unmount } from "../flow-harness"
import { answers, BACKEND, bodiesSentTo, CODE, EMAIL, GRANT, location, LOGIN_CODE, OTHER_CODE, PASSWORD, publicCalls, resetEntry, signedIn, signedOut, traces, type Reply } from "./entryHarness"

/* Login, sign-up and recovery with the real forms, stores and React DOM. Only the network and the router are replaced. */

const nav = vi.hoisted(() => ({ push: vi.fn(), replace: vi.fn() }))
vi.mock("next/navigation", () => ({ useRouter: () => nav, usePathname: () => "/login" }))
vi.mock("next/image", () => ({ default: () => null }))
vi.mock("next/link", () => ({
    default: ({ href, children }: { href: string; children: ReactNode }) => (
        <button aria-label={`${[children].flat().filter((child) => typeof child === "string").join("")} → ${href}`} type="button">
            {children}
        </button>
    ),
}))
vi.mock("sonner", () => ({ toast: { error: vi.fn(), success: vi.fn() } }))

const API = "/api/v1/auth/email"
const PREVIEW = "POST /api/v1/invitations/preview"
const STATUS = `GET ${API}/status`
const START = `POST ${API}/signup/start`
const COMPLETE = `POST ${API}/signup/complete`
const LOGIN = `POST ${API}/login`
const FORGOT = `POST ${API}/password/forgot`
const RESET = `POST ${API}/password/reset`
const TICKET = `POST ${API}/social-signup/google/start`
const MAIL_CODE = "AB12CD34"
const CALLBACK = `/oauth2/redirect#code=${LOGIN_CODE}`
const ALL = "필수 항목 모두 동의"

const id = (digit: string) => digit.repeat(32)
const challenge = (digit = "1", resendAfter = 60): Reply => ({ status: 202, data: { challengeId: id(digit), expiresIn: 600, resendAfter } })
const refusal = (status: number, code?: string): Reply => ({ status, data: code ? { code } : undefined })
const loginCode: Reply = { status: 200, data: { loginCode: LOGIN_CODE } }
const preview = (kind = "MEMBER"): Reply => ({ status: 200, data: { kind, inviterName: "튼튼 코치", expiresAt: "2027-01-05T03:00:00Z" } })
const keys = () => publicCalls.map(({ key }) => key)
/** React sets the name of an input as a property. */
const focused = () => (document.activeElement as HTMLInputElement).name

beforeAll(installDom)
beforeEach(() => {
    resetServer()
    resetEntry("/login")
    signedOut()
    dropInvite()
    nav.replace.mockReset()
    answers[PREVIEW] = preview()
    answers[STATUS] = { status: 200, data: { available: true } }
    answers[START] = challenge()
    answers[COMPLETE] = loginCode
    answers[LOGIN] = loginCode
    answers[FORGOT] = challenge()
    answers[RESET] = { status: 204 }
})
afterEach(async () => {
    // The address the member typed may wait for the code in this tab. Nothing that opens an account may.
    for (const secret of [PASSWORD, MAIL_CODE, CODE, OTHER_CODE, GRANT, LOGIN_CODE]) expect(traces()).not.toContain(secret)
    for (const { init } of publicCalls) expect(JSON.stringify(init.headers)).not.toContain("Authorization")
    // None of these screens talks to the API as the account that is signed in.
    expect(sent).toEqual([])
    await unmount()
    vi.unstubAllEnvs()
})

describe("logging in with an email", () => {
    const logIn = async (password = PASSWORD, times = 1) => {
        await typeInto("이메일", ` ${EMAIL} `)
        await typeInto("비밀번호", password)
        await submit("이메일로 로그인", times)
    }

    it("hands the one-time code to the same callback as a social login, once", async () => {
        rememberPendingConsent()
        rememberSignInNotice("inviteRequired")
        resetEntry("/login?next=%2Fnutrition")
        answers[LOGIN] = loginCode
        await mount(<LoginPage />)
        await logIn(PASSWORD, 2)
        expect(bodiesSentTo(LOGIN)).toEqual([{ email: EMAIL, password: PASSWORD }])
        expect(location.replace.mock.calls).toEqual([[CALLBACK]])
        expect([session.get("fitcore_auth_return_to"), session.get("fitcore_oauth_intent")]).toEqual(["/nutrition", "login"])
        // Nothing was ticked here, and the old reason says nothing about this login.
        expect([takePendingConsent(), session.has("fitcore_sign_in_notice")]).toEqual([false, false])
        // Still busy: the page is on its way out.
        expect(button("이메일로 로그인").disabled).toBe(true)
        // The callback is what stores a login. This page never does.
        expect(useAuthStore.getState().token).toBeNull()
    })

    it("leaves the login in use alone when the password is wrong", async () => {
        signedIn()
        answers[LOGIN] = refusal(401, "EMAIL_LOGIN_FAILED")
        await mount(<LoginPage />)
        await logIn("wrong")
        expect(text()).toContain("이메일이나 비밀번호가 맞지 않아요")
        expect([useAuthStore.getState().token, local.get("auth-storage")?.includes(TOKEN)]).toEqual([TOKEN, true])
        expect(location.replace).not.toHaveBeenCalled()
        expect(session.has("fitcore_oauth_intent")).toBe(false)
        expect(focused()).toBe("password")
        answers[LOGIN] = loginCode
        await typeInto("비밀번호", PASSWORD)
        await submit("이메일로 로그인")
        expect(location.replace).toHaveBeenCalledTimes(1)
    })

    it("asks for what is missing before it asks the server", async () => {
        await mount(<LoginPage />)
        await submit("이메일로 로그인")
        expect([text().includes("이메일을 입력해 주세요"), focused()]).toEqual([true, "email"])
        await typeInto("이메일", EMAIL)
        await submit("이메일로 로그인")
        expect([text().includes("비밀번호를 입력해 주세요"), focused()]).toEqual([true, "password"])
        expect(publicCalls).toEqual([])
    })

    it.each<[string, Reply, string]>([
        ["has no email accounts", { status: 404 }, "지금은 이메일을 쓸 수 없어요"],
        ["keeps the path closed", { status: 401 }, "지금은 이메일을 쓸 수 없어요"],
        ["is overloaded", { status: 429, data: { code: "RATE_LIMITED" }, headers: { "Retry-After": "90" } }, "2분 뒤에 다시 시도해 주세요"],
        ["does not answer", "offline", "응답을 받지 못했어요"],
        ["answers with something else", { status: 200, data: { loginCode: "x" } }, "응답을 받지 못했어요"],
    ])("signs nobody in when the server %s, and the social logins still work", async (_name, reply, message) => {
        answers[LOGIN] = reply
        await mount(<LoginPage />)
        await logIn()
        expect(text()).toContain(message)
        expect(location.replace).not.toHaveBeenCalled()
        await press("카카오 로그인")
        expect(location.href).toBe(`${BACKEND}/oauth2/authorization/kakao`)
        expect(session.get("fitcore_oauth_intent")).toBe("login")
    })

    it("says why the last try ended and offers the ways to sign up and to recover", async () => {
        rememberSignInNotice("linkRequired")
        await mount(<LoginPage />)
        expect(text()).toContain("이미 가입한 이메일이에요")
        button("비밀번호를 잊었어요 → /password-reset")
        expect(buttons("홈으로 돌아가기 → /")).toEqual([])
    })
})

describe("signing up", () => {
    const start = async (over: typeof answers = {}, code: string | null = CODE) => {
        Object.assign(answers, over)
        if (code) holdInvite(code)
        await mount(<SignupScreen />)
    }
    const toProof = async () => {
        await tick(ALL)
        await press("이메일로 가입")
        await typeInto("이메일", EMAIL)
        await submit("확인 코드 받기")
    }
    const prove = async (times = 1) => {
        await typeInto("메일로 받은 코드", " ab12-cd34 ")
        await typeInto("비밀번호", PASSWORD)
        await submit("가입하기", times)
    }

    it("asks for an invitation first, and for nothing else", async () => {
        await start({}, null)
        expect(text()).toContain("핏코어는 초대받은 분만 가입할 수 있어요")
        expect([buttons("이메일로 가입"), buttons("구글 계정으로 가입"), publicCalls]).toEqual([[], [], []])
        await typeInto("초대 링크 또는 코드", `초대해요! https://app.example.invalid/invite#code=${CODE} 눌러 주세요`)
        await submit("초대 확인하고 가입")
        expect(text()).toContain("튼튼 코치 트레이너가 초대했어요")
        button("구글 계정으로 가입")
    })

    it.each<[string, Reply]>([
        ["cannot be used", refusal(404, "INVITATION_INVALID")],
        ["cannot be checked", "offline"],
    ])("does not ask for consent or an address while the invitation %s", async (_name, reply) => {
        await start({ [PREVIEW]: reply })
        expect([buttons("이메일로 가입"), text().includes("동의")]).toEqual([[], false])
    })

    it("does nothing before both required boxes are ticked, and says where", async () => {
        await start()
        await press("이메일로 가입")
        await press("구글 계정으로 가입")
        expect(text()).toContain("필수 항목에 모두 동의해야 가입할 수 있어요")
        await tick("이용약관에 동의해요")
        await press("이메일로 가입")
        expect(keys()).toEqual([PREVIEW])
        expect(takePendingConsent()).toBe(false)
    })

    it("makes one account from the mail code and goes on at the invitation with it", async () => {
        await start()
        await toProof()
        // The server does not say whether the address can get a code, so the page does not claim it.
        expect(text()).toContain(`${EMAIL} 메일함을 확인해 주세요`)
        await prove(2)
        expect(bodiesSentTo(START)).toEqual([{ email: EMAIL }])
        expect(bodiesSentTo(COMPLETE)).toEqual([{ challengeId: id("1"), code: MAIL_CODE, password: PASSWORD, invitationCode: CODE }])
        expect(location.replace.mock.calls).toEqual([[CALLBACK]])
        expect([session.get("fitcore_auth_return_to"), session.get("fitcore_oauth_intent"), session.get("fitcore_invite_visit")]).toEqual(["/invite", "login", "signup:MEMBER"])
        expect([session.has("fitcore_email_challenge"), takePendingConsent()]).toEqual([false, true])
        expect(useAuthStore.getState().token).toBeNull()
    })

    it("keeps the invitation and the password when the mail code is wrong", async () => {
        await start({ [COMPLETE]: refusal(400, "CODE_INVALID") })
        await toProof()
        await prove()
        expect(text()).toContain("코드가 맞지 않거나 시간이 지났어요")
        expect([heldInvite(), location.replace.mock.calls]).toEqual([CODE, []])
        answers[COMPLETE] = loginCode
        await submit("가입하기")
        expect(bodiesSentTo(COMPLETE)).toHaveLength(2)
        expect(location.replace).toHaveBeenCalledTimes(1)
    })

    it("checks the password against the rules of the server first", async () => {
        await start()
        await toProof()
        await typeInto("메일로 받은 코드", MAIL_CODE)
        await typeInto("비밀번호", "short")
        await submit("가입하기")
        expect(text()).toContain("비밀번호는 10자 이상이어야 해요")
        expect([bodiesSentTo(COMPLETE), focused()]).toEqual([[], "new-password"])
    })

    it("uses the newest request after a new code, and keeps the password", async () => {
        let asked = 0
        await start({ [START]: () => challenge(String(++asked), 0) })
        await toProof()
        await typeInto("메일로 받은 코드", "OLD0OLD0")
        await typeInto("비밀번호", PASSWORD)
        await press("새 코드 받기", 2)
        expect(text()).toContain("새 코드를 요청했어요")
        await typeInto("메일로 받은 코드", MAIL_CODE)
        await submit("가입하기")
        expect(bodiesSentTo(START)).toHaveLength(2)
        expect(bodiesSentTo(COMPLETE)).toMatchObject([{ challengeId: id("2"), code: MAIL_CODE, password: PASSWORD }])
    })

    it("does not say that a new code was asked for while the first tap waits, nor when it failed", async () => {
        await start({ [START]: challenge("1", 0) })
        await toProof()
        const answer = held()
        answers[START] = () => answer.answer() as Promise<Reply>
        await press("새 코드 받기", 2)
        expect(text()).not.toContain("새 코드를 요청했어요")
        await act(async () => answer.resolve("offline"))
        await settle()
        expect([text().includes("응답을 받지 못했어요"), text().includes("새 코드를 요청했어요")]).toEqual([true, false])
        expect(bodiesSentTo(START)).toHaveLength(2)
    })

    it("does not ask for another code before the server allows it", async () => {
        await start()
        await toProof()
        expect(text()).toMatch(/새 코드 받기 \((60|59)초 뒤\)/)
        expect(buttons("새 코드 받기")).toEqual([])
    })

    it("goes on after the browser threw the page away, once the invitation is back, and asks for the ticks again", async () => {
        await start()
        await toProof()
        await unmount()
        dropInvite()
        await mount(<SignupScreen />)
        expect(text()).toContain("가입을 이어서 할 수 있어요")
        await typeInto("초대 링크 또는 코드", CODE)
        await submit("초대 확인하고 가입")
        await prove()
        expect([bodiesSentTo(COMPLETE), text().includes("필수 항목에 모두 동의해야")]).toEqual([[], true])
        await tick(ALL)
        await submit("가입하기")
        expect(bodiesSentTo(COMPLETE)).toMatchObject([{ challengeId: id("1"), invitationCode: CODE }])
    })

    it("takes another invitation when the server refuses this one at the end, with the same mail code", async () => {
        await start({ [COMPLETE]: refusal(403, "INVITATION_INVALID") })
        await toProof()
        await prove()
        expect(text()).toContain("이 초대로 가입하지 못했어요")
        expect(location.replace).not.toHaveBeenCalled()
        answers[COMPLETE] = loginCode
        await typeInto("초대 링크 또는 코드", OTHER_CODE)
        await submit("초대 다시 확인")
        await tick(ALL)
        await prove()
        expect(bodiesSentTo(COMPLETE).at(-1)).toMatchObject({ challengeId: id("1"), invitationCode: OTHER_CODE })
    })

    it("takes the same invitation again after that, because a trainer without a free seat refuses in the same way", async () => {
        await start({ [COMPLETE]: refusal(403, "INVITATION_INVALID") })
        await toProof()
        await prove()
        expect(text()).toContain("트레이너의 정원이 찼을 수 있어요")
        answers[COMPLETE] = loginCode
        await typeInto("초대 링크 또는 코드", CODE)
        await submit("초대 다시 확인")
        expect(bodiesSentTo(PREVIEW)).toEqual([{ code: CODE }, { code: CODE }])
        await tick(ALL)
        await prove()
        expect(bodiesSentTo(COMPLETE)).toMatchObject([{ invitationCode: CODE }, { invitationCode: CODE }])
        expect(location.replace.mock.calls).toEqual([[CALLBACK]])
    })

    it("lets somebody with a grant change the address after a refusal, with the same grant", async () => {
        await start({ [COMPLETE]: refusal(403, "INVITATION_INVALID") }, GRANT)
        await toProof()
        await prove()
        expect(text()).toContain("초대받은 이메일이 아니거나")
        await typeInto("초대 링크 또는 코드", GRANT)
        await submit("초대 다시 확인")
        await press("주소 바꾸기")
        button("확인 코드 받기")
        expect(keys()).not.toContain(PREVIEW)
    })

    it("asks about the same invitation again when it could not be used before", async () => {
        await start({ [PREVIEW]: refusal(404, "INVITATION_INVALID") })
        answers[PREVIEW] = preview()
        await typeInto("초대 링크 또는 코드", CODE)
        await submit("다른 초대 확인")
        button("구글 계정으로 가입")
    })

    it.each<[string, Reply, string]>([
        ["there is an account", refusal(409, "EMAIL_ALREADY_REGISTERED"), "이미 가입한 이메일이에요"],
        ["nobody knows whether one was made", "offline", "응답을 받지 못했어요"],
    ])("shows the way to the login when %s", async (_name, reply, message) => {
        await start({ [COMPLETE]: reply })
        await toProof()
        await prove()
        expect(text()).toContain(message)
        button("로그인하기 → /login")
        button("비밀번호 다시 정하기 → /password-reset")
        expect([location.replace.mock.calls, takePendingConsent()]).toEqual([[], false])
    })

    it("does not let anybody start with an email while mail is off", async () => {
        await start({ [STATUS]: { status: 200, data: { available: false } } })
        await tick(ALL)
        await press("이메일로 가입")
        expect(text()).toContain("지금은 메일을 보낼 수 없어요")
        expect(keys()).toEqual([PREVIEW, STATUS])
    })

    it("lets the first request decide when the server does not know the question", async () => {
        await start({ [STATUS]: { status: 404 }, [START]: { status: 404 } })
        await toProof()
        expect(text()).toContain("지금은 이메일을 쓸 수 없어요")
        expect(text()).not.toContain("메일함을 확인해 주세요")
        expect(session.has("fitcore_email_challenge")).toBe(false)
    })

    it("offers a grant for the administration only with an email, and does not ask the invitation server about it", async () => {
        await start({}, GRANT)
        expect(["카카오", "네이버", "구글"].flatMap((name) => buttons(`${name} 계정으로 가입`))).toEqual([])
        await toProof()
        await prove()
        expect(bodiesSentTo(COMPLETE)).toMatchObject([{ invitationCode: GRANT }])
        expect([keys().includes(PREVIEW), session.get("fitcore_invite_visit")]).toEqual([false, "signup:DELEGATION"])
    })

    it("does not make a second account for somebody who is signed in", async () => {
        signedIn()
        await start()
        expect(text()).toContain("이미 로그인했어요")
        button("지금 계정으로 초대 받기 → /invite")
        expect(publicCalls).toEqual([])
    })

    describe("with a social account", () => {
        const TICKET_VALUE = "Ticket_".padEnd(43, "x")
        interface Sent {
            action: string
            method: string
            fields: Record<string, string>
            policy: string[]
        }
        let forms: Sent[]
        let restore: () => void

        beforeEach(() => {
            forms = []
            const policy: string[] = []
            type Made = Record<string, unknown> & { childNodes: { name: string; value: string }[]; parentNode: { removeChild: (child: unknown) => void } | null }
            const page = document as unknown as { createElement: (tag: string) => Made; head?: object }
            const create = page.createElement
            page.createElement = function (this: unknown, tag: string) {
                const made = create.call(page, tag)
                if (tag !== "form") return made
                return Object.assign(made, {
                    submit: () =>
                        void forms.push({
                            action: made.action as string,
                            method: made.method as string,
                            fields: Object.fromEntries(made.childNodes.map(({ name, value }) => [name, value])),
                            policy: [...policy],
                        }),
                    remove: () => made.parentNode?.removeChild(made),
                })
            }
            page.head = { appendChild: ({ name, content }: { name: string; content: string }) => void policy.push(`${name}=${content}`) }
            restore = () => {
                page.createElement = create
                delete page.head
            }
        })
        afterEach(() => restore())

        it("takes the invitation to the server first and leaves with a ticket in a form, once", async () => {
            await start({ [TICKET]: { status: 200, data: { ticket: TICKET_VALUE } } })
            await tick(ALL)
            await press("구글 계정으로 가입", 2)
            expect(bodiesSentTo(TICKET)).toEqual([{ invitationCode: CODE }])
            // `Origin: null` would be refused, so the page names itself for this one request.
            expect(forms).toEqual([{ action: `${BACKEND}${API}/social-signup/open`, method: "post", fields: { ticket: TICKET_VALUE }, policy: ["referrer=strict-origin"] }])
            expect(traces()).not.toContain(TICKET_VALUE)
            expect([session.get("fitcore_auth_return_to"), session.get("fitcore_oauth_intent"), takePendingConsent()]).toEqual(["/invite", "login", true])
            expect(button("구글 계정으로 가입").disabled).toBe(true)
        })

        it.each<[string, Reply, string]>([
            ["refuses the invitation", refusal(403, "INVITATION_INVALID"), "이 초대로 가입하지 못했어요"],
            ["cannot check it", refusal(503, "INVITATION_UNAVAILABLE"), "지금은 가입할 수 없어요"],
            ["does not know this way", { status: 404 }, "카카오·네이버·구글"],
            ["sends no ticket", { status: 200, data: {} }, "응답을 받지 못했어요"],
        ])("stays when the server %s", async (_name, reply, message) => {
            await start({ [TICKET]: reply })
            await tick(ALL)
            await press("구글 계정으로 가입")
            expect(text()).toContain(message)
            expect([forms, takePendingConsent(), session.has("fitcore_oauth_intent")]).toEqual([[], false, false])
        })

        it("does not pull somebody away who has left the page", async () => {
            const answer = held()
            await start({ [TICKET]: () => answer.answer() as Promise<Reply> })
            await tick(ALL)
            await press("구글 계정으로 가입")
            await unmount()
            await act(async () => answer.resolve({ status: 200, data: { ticket: TICKET_VALUE } }))
            await settle()
            expect([forms, takePendingConsent()]).toEqual([[], false])
        })
    })
})

describe("a forgotten password", () => {
    const toProof = async () => {
        await typeInto("이메일", EMAIL)
        await submit("확인 코드 받기")
    }
    const prove = async () => {
        await typeInto("메일로 받은 코드", MAIL_CODE)
        await typeInto("새 비밀번호", PASSWORD)
        await submit("비밀번호 바꾸기")
    }

    it("is replaced with the mail code, and signs nobody in by itself", async () => {
        await mount(<PasswordResetScreen />)
        await toProof()
        await prove()
        expect(bodiesSentTo(FORGOT)).toEqual([{ email: EMAIL }])
        expect(bodiesSentTo(RESET)).toEqual([{ challengeId: id("1"), code: MAIL_CODE, password: PASSWORD }])
        expect(text()).toContain("비밀번호를 바꿨어요")
        button("새 비밀번호로 로그인 → /login")
        expect([session.has("fitcore_email_challenge"), useAuthStore.getState().token, location.replace.mock.calls]).toEqual([false, null, []])
    })

    it("goes on after the browser threw the page away", async () => {
        await mount(<PasswordResetScreen />)
        await toProof()
        await unmount()
        await mount(<PasswordResetScreen />)
        expect(text()).toContain("새 비밀번호 정하기")
        await prove()
        expect(bodiesSentTo(RESET)).toMatchObject([{ challengeId: id("1") }])
    })

    it("stays on the form when the code or the password is refused, and starts over with another address", async () => {
        answers[RESET] = refusal(400, "PASSWORD_INVALID")
        await mount(<PasswordResetScreen />)
        await toProof()
        await prove()
        expect([text().includes("이 비밀번호는 쓸 수 없어요"), focused()]).toEqual([true, "new-password"])
        answers[RESET] = refusal(400, "CODE_INVALID")
        await submit("비밀번호 바꾸기")
        expect(text()).toContain("코드가 맞지 않거나 시간이 지났어요")
        await press("주소 바꾸기")
        expect([text().includes("비밀번호를 잊었나요?"), session.has("fitcore_email_challenge")]).toEqual([true, false])
    })

    it.each<[string, Reply, string]>([
        ["has no email accounts", { status: 404 }, "지금은 이메일을 쓸 수 없어요"],
        ["cannot send mail", refusal(503, "EMAIL_UNAVAILABLE"), "지금은 메일을 보낼 수 없어요"],
        ["does not answer", "offline", "응답을 받지 못했어요"],
    ])("does not claim that a code is on its way when the server %s", async (_name, reply, message) => {
        answers[FORGOT] = reply
        await mount(<PasswordResetScreen />)
        await toProof()
        expect(text()).toContain(message)
        expect([text().includes("메일함을 확인해 주세요"), session.has("fitcore_email_challenge")]).toEqual([false, false])
    })
})
