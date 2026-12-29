import { act } from "react"
import { AxiosError, type InternalAxiosRequestConfig } from "axios"
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest"
import EmailLink from "@/app/my/profile/emailLink/EmailLink"
import { linkStateOf, parseStatus } from "@/app/my/profile/ownerLink/ownerLinkApi"
import AxiosController from "@/lib/axios/AxiosController"
import { useAuthStore } from "@/store/authStore"
import { bodiesOf, button, buttons, countOf, held, inTurn, installDom, mount, press, resetServer, server, session, settle, status, submit, text, timeout, TOKEN, typeInto, unmount } from "../flow-harness"
import { EMAIL, location, PASSWORD, resetEntry, signedIn, signedOut, traces } from "./entryHarness"

/* The email login in the profile, with the real store, HTTP client and React DOM. Only the network is replaced. */

const persona = vi.hoisted(() => ({ mode: "owner" }))
const toast = vi.hoisted(() => ({ error: vi.fn(), success: vi.fn() }))
vi.mock("@/components/persona/usePersonaPage", () => ({ usePersonaPage: () => persona }))
vi.mock("sonner", () => ({ toast }))

const API = "/api/v1/auth/email/link"
const GET = `get ${API}`
const START = `post ${API}/start`
const CONFIRM = `post ${API}/confirm`
const REMOVE = `delete ${API}`
const MAIL_CODE = "AB12CD34"
const CHALLENGE = "1".repeat(32)
const challenge = { challengeId: CHALLENGE, expiresIn: 600, resendAfter: 60 }
const OTHER = `${TOKEN.split(".")[0]}.${Buffer.from(JSON.stringify({ sub: "other@example.invalid", auth: "ROLE_USER" })).toString("base64url")}.sig`

/** What a 204 looks like here. flow-harness answers everything else with 200, and does not check what the caller accepts. */
const DONE = { done: true }
const onChanged = vi.fn()

beforeAll(installDom)
beforeEach(() => {
    resetServer()
    resetEntry("/my")
    signedIn()
    vi.clearAllMocks()
    persona.mode = "owner"
    const network = AxiosController.defaults.adapter as (config: InternalAxiosRequestConfig) => Promise<{ data: unknown; status: number }>
    AxiosController.defaults.adapter = async (config) => {
        const answer = await network(config)
        const response = { ...answer, status: answer.data === DONE ? 204 : 200, statusText: "", headers: {}, config }
        if (config.validateStatus && !config.validateStatus(response.status)) throw new AxiosError("odd status", "ERR_BAD_RESPONSE", config, null, response)
        return response
    }
    server[GET] = () => ({ email: null })
    server[START] = () => challenge
    server[CONFIRM] = () => DONE
    server[REMOVE] = () => DONE
})
afterEach(async () => {
    for (const secret of [PASSWORD, MAIL_CODE]) expect(traces()).not.toContain(secret)
    await unmount()
    vi.unstubAllEnvs()
})

const open = () => mount(<EmailLink onChanged={onChanged} />)
const toProof = async () => {
    await press("이메일 로그인 추가")
    await typeInto("이메일", EMAIL)
    await submit("코드 받기")
}
const prove = async (times = 1) => {
    await typeInto("메일로 받은 코드", "ab12-cd34")
    await typeInto("비밀번호", PASSWORD)
    await submit("이메일 로그인 추가", times)
}

describe("adding an email login", () => {
    it("proves the address, adds it once and shows what the server has now", async () => {
        await open()
        await toProof()
        expect(text()).toContain("기록이 있는 계정끼리는 합치지 않아요")
        server[GET] = () => ({ email: EMAIL })
        await prove(2)
        expect(bodiesOf(START)).toEqual([{ email: EMAIL }])
        expect(bodiesOf(CONFIRM)).toEqual([{ challengeId: CHALLENGE, code: MAIL_CODE, password: PASSWORD }])
        expect(text()).toContain(`${EMAIL} 주소와 비밀번호로도 로그인할 수 있어요`)
        expect([toast.success.mock.calls, onChanged.mock.calls.length]).toEqual([[["이메일 로그인을 추가했어요"]], 1])
        expect(useAuthStore.getState().token).toBe(TOKEN)
    })

    it("sends to the login page, and back here, when the login is too old", async () => {
        server[START] = () => {
            throw status(403, { code: "REAUTH_REQUIRED" })
        }
        await open()
        await toProof()
        expect(text()).toContain("안전을 위해 다시 로그인해 주세요")
        await press("로그인 화면으로 가기")
        expect([location.assign.mock.calls, session.get("fitcore_auth_return_to"), useAuthStore.getState().token]).toEqual([[["/login"]], "/my", TOKEN])
    })

    it.each([
        ["REVERSE_REQUIRED", "반대 방향으로 연결해야 해요", ["로그인 화면으로 가기"]],
        // Nothing to press: two accounts with records are never put together.
        ["LINK_CONFLICT", "두 계정을 연결할 수 없어요", []],
        ["EMAIL_ALREADY_LINKED", "이미 이메일 로그인이 있어요", ["지금 상태 확인"]],
        ["INVALID_STATE", "계정 상태가 바뀌었어요", ["지금 상태 확인"]],
    ])("explains %s and offers only what helps", async (code, message, actions) => {
        server[CONFIRM] = () => {
            throw status(409, { code })
        }
        await open()
        await toProof()
        await prove()
        expect(text()).toContain(message)
        expect(["로그인 화면으로 가기", "지금 상태 확인"].filter((name) => buttons(name).length > 0)).toEqual(actions)
        expect([toast.success.mock.calls, onChanged.mock.calls]).toEqual([[], []])
    })

    it.each<[string, (typeof server)[string]]>([
        ["is lost", inTurn(timeout())],
        ["is a page from a proxy", () => "<html>ok</html>"],
    ])("does not claim success when the answer %s, and looks again", async (_name, answer) => {
        server[CONFIRM] = answer
        await open()
        await toProof()
        await prove()
        expect([text().includes("응답을 받지 못했어요"), toast.success.mock.calls]).toEqual([true, []])
        server[GET] = () => ({ email: EMAIL })
        await press("지금 상태 확인")
        expect([text().includes(`${EMAIL} 주소와 비밀번호로도`), onChanged.mock.calls.length]).toEqual([true, 1])
    })

    it("keeps the form when the code is wrong", async () => {
        server[CONFIRM] = inTurn(status(400, { code: "CODE_INVALID" }), DONE)
        await open()
        await toProof()
        await prove()
        expect(text()).toContain("코드가 맞지 않거나 시간이 지났어요")
        await submit("이메일 로그인 추가")
        expect([countOf(CONFIRM), toast.success.mock.calls.length]).toEqual([2, 1])
    })
})

describe("taking it away", () => {
    beforeEach(() => {
        server[GET] = () => ({ email: EMAIL })
    })

    it("asks first and does it once", async () => {
        await open()
        await press("이메일 연결 해제")
        expect(countOf(REMOVE)).toBe(0)
        await press("취소")
        await press("이메일 연결 해제")
        const answer = held()
        server[REMOVE] = answer.answer
        await press("확인했어요, 해제하기", 2)
        // The second tap must not say that it is done while the first one is still on its way.
        expect([countOf(REMOVE), toast.success.mock.calls, onChanged.mock.calls.length]).toEqual([1, [], 0])
        server[GET] = () => ({ email: null })
        await act(async () => answer.resolve(DONE))
        await settle()
        expect([countOf(REMOVE), toast.success.mock.calls, onChanged.mock.calls.length]).toEqual([1, [["이메일 로그인을 해제했어요"]], 1])
        button("이메일 로그인 추가")
        expect(useAuthStore.getState().token).toBe(TOKEN)
    })

    it("keeps it when it is the login in use", async () => {
        server[REMOVE] = () => {
            throw status(409, { code: "UNLINK_FORBIDDEN" })
        }
        await open()
        await press("이메일 연결 해제")
        await press("확인했어요, 해제하기")
        expect(text()).toContain("지금 쓰는 로그인은 해제할 수 없어요")
        expect([text().includes(`${EMAIL} 주소와 비밀번호로도`), toast.success.mock.calls, onChanged.mock.calls]).toEqual([true, [], []])
        button("로그인 화면으로 가기")
    })
})

describe("when it cannot be offered", () => {
    it("says so on a server without email accounts, and offers nothing that would fail", async () => {
        server[GET] = () => {
            throw status(404)
        }
        await open()
        expect(text()).toContain("지금은 이메일을 쓸 수 없어요")
        expect([buttons("이메일 로그인 추가"), buttons("다시 확인")]).toEqual([[], []])
    })

    it("does not take an odd answer for an account without an email", async () => {
        server[GET] = inTurn("<html>", { email: null })
        await open()
        expect(buttons("이메일 로그인 추가")).toEqual([])
        await press("다시 확인")
        button("이메일 로그인 추가")
    })

    it.each<[string, () => void]>([
        ["on the page of a test role", () => void (persona.mode = "test")],
        ["without a login", signedOut],
    ])("is not there %s, and asks nothing", async (_name, arrange) => {
        arrange()
        await open()
        expect([text(), countOf(GET)]).toEqual(["", 0])
    })

    it("shows nothing of the account from before when another one signs in", async () => {
        const late = held()
        server[GET] = inTurn({ email: "first@example.invalid" })
        await open()
        expect(text()).toContain("first@example.invalid")
        server[GET] = late.answer
        await act(async () => signedIn("accepted", OTHER))
        await settle()
        expect(text()).not.toContain("first@example.invalid")
        await act(async () => late.resolve({ email: null }))
        await settle()
        button("이메일 로그인 추가")
    })
})

describe("the social logins next to it", () => {
    const social = (linkedProviders: string[], currentProvider: string | null) => ({ providers: ["naver", "google"], linkedProviders, currentProvider })

    it("may be unlinked when the email login is there and in use", () => {
        const parsed = parseStatus(social(["kakao", "email"], "email"))
        expect([parsed.linkedProviders, parsed.currentProvider, linkStateOf(parsed, "kakao")]).toEqual([["kakao", "email"], "email", "linked"])
        expect(linkStateOf(parsed, "naver")).toBe("available")
    })

    it("stay when they are the last or the current login", () => {
        expect(linkStateOf(parseStatus(social(["kakao"], "kakao")), "kakao")).toBe("current")
        // Signed in with an email login that was removed on another device.
        expect(linkStateOf(parseStatus(social(["kakao"], "email")), "kakao")).toBe("only")
    })

    it("never offers the email as something the social API could link", () => {
        expect(() => parseStatus({ providers: ["email"], linkedProviders: ["kakao"], currentProvider: "kakao" })).toThrow()
        expect(() => parseStatus(social(["kakao", "phone"], "kakao"))).toThrow()
    })
})
