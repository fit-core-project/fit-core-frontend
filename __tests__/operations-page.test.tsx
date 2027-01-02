import { act, type ReactNode } from "react"
import { renderToStaticMarkup } from "react-dom/server"
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest"
import OperationsScreen from "@/app/operations/_components/OperationsScreen"
import OperationsPage, { metadata } from "@/app/operations/page"
import * as dom from "./sandbox-pt-dom"

/*
 * The page for the operations metrics alone, from the login to the requests. Page, code form, adapters, session check and
 * React DOM are the real ones. Only the HTTP client, the login store and the clock are replaced. Synthetic data.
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
vi.mock("next/navigation", () => ({
    usePathname: () => "/operations",
    notFound: () => {
        throw new Error("NOT_FOUND")
    },
}))
vi.mock("next/link", () => ({
    default: ({ href, children }: { href: string; children: ReactNode }) => <a href={href}>{children}</a>,
}))

const { storage } = dom.installDom()
const { screen, input, names } = dom

const ME = "/api/trainer/me"
const MODE = "/api/v1/auth/mode"
const METRICS = "/api/trainer/admin/operations"
const CHALLENGE = "/api/v1/auth/delegation/challenge"
const CODE = "인증 코드 6자리"
const VERIFY = "인증하고 지표 보기"
const RECHECK = "인증 상태 다시 확인"
const AGAIN = "다시 확인"
const SHOWN = "모든 지표가 정상이에요"
const CLOSED = "이 계정으로는 볼 수 없어요"
const HOUR = 3_600_000

const refused = (status: number, code?: string) => Object.assign(new Error("http"), { response: { status, data: code ? { code } : "" } })
const lost = () => Object.assign(new Error("timeout"), { code: "ECONNABORTED" })
const encode = (value: unknown) => Buffer.from(JSON.stringify(value)).toString("base64url")
const tokenOf = (claims: object) => `${encode({ alg: "none" })}.${encode(claims)}.sig`

/** Decides on every request like contracts 09 and role.md: the owner, or an operator with the second factor. */
class Server {
    role = "MEMBER"
    owner = false
    grants: string[] = ["OPERATOR"]
    verified = false
    until: string | null = null
    code = "123456"
    generatedAt = "2026-12-29T03:00:00Z"
    /** Answers instead of the server, by path. */
    failing = new Map<string, () => unknown>()

    verify() {
        this.verified = true
        this.until = "2026-12-29T11:00:00Z"
    }
    expire() {
        this.verified = false
        this.until = null
    }
    get(url: string): unknown {
        const failure = this.failing.get(url)
        if (failure) return failure()
        if (url === ME) return { role: this.role, owner: this.owner }
        if (url === MODE) {
            const operator = this.grants.includes("OPERATOR") && this.verified
            return {
                mode: "MEMBER", availableModes: ["MEMBER"], accountRole: this.role, owner: this.owner, grants: this.grants,
                mfa: { required: this.grants.length > 0, verified: this.verified, verifiedUntil: this.until },
                access: { trainer: false, admin: this.role === "ADMIN", operator, research: false },
            }
        }
        if (url === METRICS) {
            if (!this.owner && !(this.grants.includes("OPERATOR") && this.verified)) throw refused(403, "ACCOUNT_ACCESS_DENIED")
            return metrics(this.generatedAt)
        }
        throw new Error(`unexpected GET ${url}`)
    }
    challenge(code: string): unknown {
        const failure = this.failing.get(CHALLENGE)
        if (failure) return failure()
        if (code !== this.code) throw refused(400, "MFA_CODE_INVALID")
        this.verify()
        return { mfaVerifiedUntil: this.until }
    }
}

const metrics = (generatedAt: string) => ({
    generatedAt,
    level: "OK",
    aiUsage: { level: "OK", usedCalls: 120, limitCalls: 1000, usedPercent: 12, warningPercent: 70, criticalPercent: 90 },
    aiSettlement: { level: "OK", overdueCount: 0, oldestOverdueMinutes: null, overdueAfterMinutes: 10, unknownCount: 0 },
    memory: { level: "OK", availableMiB: 949, lowSeconds: 0, lowBelowMiB: 400, criticalAfterSeconds: 300 },
    backup: { level: "OK", lastSucceededAt: "2026-12-28T18:05:00Z", ageHours: 8, maxAgeHours: 26, lastRunFailed: false },
    restoreDrill: { level: "OK", lastPassedAt: "2026-12-20T02:21:00Z", ageDays: 9, maxAgeDays: 30, durationSeconds: 1260, maxDurationSeconds: 3600, lastRunFailed: false },
    membership: { level: "OK", activeTrainers: 3, activeMemberships: 21, trainersAtCapacity: 0, trainersWithoutCapacity: 2, membersWithMultipleLinks: 1 },
    consentRevision: { level: "OK", noticeVersion: "2026-12-29.2", affectedMemberships: 21, outdatedConsents: 0 },
    audit: { level: "OK", windowDays: 30, counts: [{ action: "TRAINER_GRANTED", count: 2 }] },
})

let server: Server
/** Timers with a delay. They run only when a test says so. */
let timers: { run: () => void; delay: number }[]
const reloadPage = vi.fn()

beforeAll(() => {
    Object.assign(window, {
        setTimeout: (run: () => void, delay = 0) => {
            if (delay === 0) return setImmediate(run)
            const timer = { run, delay }
            timers.push(timer)
            return timer
        },
        clearTimeout: (id: NodeJS.Immediate | (typeof timers)[number]) => {
            if ("delay" in id) timers = timers.filter((timer) => timer !== id)
            else clearImmediate(id)
        },
    })
    Object.assign(window.location, { reload: reloadPage })
})

beforeEach(() => {
    vi.clearAllMocks()
    storage.clear()
    dom.signIn()
    Object.assign(auth, { token: dom.OWNER.token, isLoading: false })
    Object.assign(document, { visibilityState: "visible" })
    persona.page = false
    server = new Server()
    timers = []
    http.get.mockImplementation(async (url: string) => server.get(url))
    http.post.mockImplementation(async (url: string, body: { code: string }) => {
        if (url !== CHALLENGE) throw new Error(`unexpected POST ${url}`)
        return server.challenge(body.code)
    })
})

afterEach(() => {
    // This page reads three things and sends codes. It never chooses a view mode and never touches an admin route.
    expect(http.put).not.toHaveBeenCalled()
    expect(http.delete).not.toHaveBeenCalled()
    expect(http.get.mock.calls.filter(([url]) => ![ME, MODE, METRICS].includes(url))).toEqual([])
})

async function settle() {
    for (let i = 0; i < 6; i++) await dom.settle()
}
async function open() {
    await dom.mount(<OperationsScreen />)
    await settle()
}
async function press(name: string) {
    await dom.press(name)
    await settle()
}
async function verify(code = server.code) {
    await dom.type(CODE, code)
    await press(VERIFY)
}
const requests = () => http.get.mock.calls.map(([url]) => url as string)
const asked = (path: string) => requests().filter((url) => url === path).length
const sent = () => http.post.mock.calls.map(([, body]) => body)
const hrefs = () => dom.all("A").map((el) => el.getAttribute("href"))

type Listening = { listeners: { type: string; run: (event: object) => void }[] }
const emit = async (target: unknown, event: { type: string } & Record<string, unknown>) => {
    await act(async () => {
        for (const item of [...(target as Listening).listeners]) if (item.type === event.type) item.run(event)
    })
    await settle()
}
const comeBack = () => emit(document, { type: "visibilitychange" })

describe("who sees the metrics", () => {
    it("shows them to the owner without a code", async () => {
        Object.assign(server, { role: "ADMIN", owner: true, grants: [] })
        await open()
        expect(screen()).toContain(SHOWN)
        expect(requests()).toEqual([ME, METRICS])
        expect(timers).toEqual([])
    })

    it("asks the owner for no code because of a grant they gave themselves", async () => {
        Object.assign(server, { role: "ADMIN", owner: true })
        await open()
        expect(screen()).toContain(SHOWN)
        expect(names("INPUT")).toEqual([])
    })

    it.each(["MEMBER", "TRAINER", "ADMIN"])("shows them to a verified operator whose account is a %s, and until when", async (role) => {
        server.role = role
        server.verify()
        await open()
        expect(screen()).toContain(SHOWN)
        expect(screen()).toMatch(/이 로그인의 인증은 .+까지예요/)
        expect(requests()).toEqual([ME, MODE, METRICS])
    })

    it.each([true, false])("leads nowhere else, for the owner (%j) neither", async (owner) => {
        if (owner) Object.assign(server, { role: "ADMIN", owner })
        else server.verify()
        await open()
        expect(screen()).toContain("트레이너가 둘 이상인 회원")
        expect(hrefs()).toEqual([])
        expect(names()).toEqual(["새로고침"])
    })

    it.each([
        ["an ordinary admin", { role: "ADMIN", grants: [] }],
        ["a trainer", { role: "TRAINER", grants: [] }],
        ["a member", { role: "MEMBER", grants: [] }],
        ["a verified researcher", { role: "MEMBER", grants: ["RESEARCHER"], verified: true }],
        ["an admin who is a researcher", { role: "ADMIN", grants: ["RESEARCHER"], verified: true }],
        ["a grant this build does not know", { role: "ADMIN", grants: ["SUPERVISOR"], verified: true }],
        ["a member the server calls owner", { role: "MEMBER", owner: true, grants: [] }],
    ])("asks for none of them for %s", async (_who, state) => {
        Object.assign(server, state)
        await open()
        expect(screen()).toContain(CLOSED)
        expect(asked(METRICS)).toBe(0)
        expect(names("INPUT")).toEqual([])
    })

    it("lets a new grant in after checking again", async () => {
        server.grants = []
        await open()
        server.grants = ["OPERATOR"]
        await press(AGAIN)
        expect(names("INPUT")).toEqual([CODE])
    })

    it("stays closed to everybody but the owner on a server without delegation", async () => {
        server.failing.set(MODE, () => {
            throw refused(404)
        })
        await open()
        expect(screen()).toContain(CLOSED)
        expect(asked(METRICS)).toBe(0)
    })

    it("does not need the trainer feature for an operator", async () => {
        server.failing.set(ME, () => {
            throw refused(404, "FEATURE_DISABLED")
        })
        server.verify()
        await open()
        expect(screen()).toContain(SHOWN)
    })
})

describe("a trial or no login", () => {
    const nothingSent = () => {
        expect(http.get).not.toHaveBeenCalled()
        expect(http.post).not.toHaveBeenCalled()
    }
    beforeEach(() => {
        Object.assign(server, { role: "ADMIN", owner: true })
    })

    it("asks for nothing on the page of a test role", async () => {
        persona.page = true
        await open()
        expect(screen()).toContain("이전 화면에서는 볼 수 없어요")
        nothingSent()
    })

    it("asks for nothing in the old demo", async () => {
        storage.set("fitcore_demo_mode", "true")
        await open()
        expect(screen()).toContain("이전 화면에서는 볼 수 없어요")
        nothingSent()
    })

    it("asks for nothing with a demo login", async () => {
        auth.token = tokenOf({ sub: dom.OWNER.accountId, demo: true })
        dom.signIn(auth.token)
        await open()
        expect(screen()).toContain("이전 화면에서는 볼 수 없어요")
        nothingSent()
    })

    it("leads to the login and back here", async () => {
        auth.token = null
        storage.clear()
        await open()
        expect(hrefs()).toEqual(["/login?next=%2Foperations"])
        nothingSent()
    })

    it("waits for the login to be read", async () => {
        auth.isLoading = true
        await open()
        expect(screen()).toContain("권한을 확인하고 있어요")
        nothingSent()
    })
})

describe("the code", () => {
    it("opens the metrics after the server has confirmed it, and nothing before", async () => {
        await open()
        expect(names("INPUT")).toEqual([CODE])
        expect(asked(METRICS)).toBe(0)
        // The way authenticator apps show it.
        await verify("123 456")
        expect(sent()).toEqual([{ code: "123456" }])
        expect(screen()).toContain(SHOWN)
        expect(requests()).toEqual([ME, MODE, ME, MODE, METRICS])
        expect(dom.focused()).toBe("운영 지표")
    })

    it.each(["", "12345", "12a456"])("is not sent as %j", async (code) => {
        await open()
        await verify(code)
        expect(screen()).toContain("숫자 6자리를 입력하세요.")
        expect(sent()).toEqual([])
    })

    it("may be wrong once, and the next one works", async () => {
        await open()
        await verify("000000")
        expect(screen()).toContain("코드가 맞지 않아요")
        expect(input(CODE).value).toBe("")
        expect(asked(METRICS)).toBe(0)
        await verify()
        expect(sent()).toEqual([{ code: "000000" }, { code: "123456" }])
        expect(screen()).toContain(SHOWN)
    })

    it.each([
        [429, "MFA_LOCKED", "코드를 여러 번 틀려 잠시 막혔어요"],
        [503, "DELEGATION_BUSY", "잠시 후 다시 시도하세요"],
    ])("can be entered again after %d %s, and is never sent on its own", async (status, code, words) => {
        server.failing.set(CHALLENGE, () => {
            throw refused(status, code)
        })
        await open()
        await verify()
        expect(screen()).toContain(words)
        expect(sent()).toHaveLength(1)
        server.failing.clear()
        await verify()
        expect(sent()).toHaveLength(2)
        expect(screen()).toContain(SHOWN)
    })

    it("is not sent again when its answer was lost: checking again shows that it was accepted", async () => {
        server.failing.set(CHALLENGE, () => {
            server.verify()
            throw lost()
        })
        await open()
        await verify()
        expect(screen()).toContain("처리됐는지 확인하지 못했어요")
        expect(asked(METRICS)).toBe(0)
        await press(RECHECK)
        expect(sent()).toHaveLength(1)
        expect(screen()).toContain(SHOWN)
    })

    it("opens nothing by itself when the server does not confirm it afterwards", async () => {
        server.failing.set(CHALLENGE, () => ({ mfaVerifiedUntil: "2026-12-29T11:00:00Z" }))
        await open()
        await verify()
        expect(names("INPUT")).toEqual([CODE])
        expect(asked(METRICS)).toBe(0)
    })

    it.each([
        [403, "DELEGATION_REQUIRED", "지금 쓸 수 있는 권한이 없어요", AGAIN],
        [409, "MFA_NOT_ENROLLED", "등록된 인증 앱이 없어요", AGAIN],
        [403, "REAUTH_REQUIRED", "마이페이지에서 로그아웃한 뒤 다시 로그인하고", "/my"],
        [401, undefined, "로그인이 필요해요", "/login?next=%2Foperations"],
    ])("takes the form away after %d %s, because no other code can help", async (status, code, words, way) => {
        server.failing.set(CHALLENGE, () => {
            throw refused(status, code)
        })
        await open()
        await verify()
        expect(screen()).toContain(words)
        expect(names("INPUT")).toEqual([])
        expect([...names(), ...hrefs()]).toEqual([way])
        expect(asked(METRICS)).toBe(0)
    })

    it("asks the server again after such an end, without a code", async () => {
        server.failing.set(CHALLENGE, () => {
            server.grants = []
            throw refused(403, "DELEGATION_REQUIRED")
        })
        await open()
        await verify()
        await press(AGAIN)
        expect(screen()).toContain(CLOSED)
        expect(sent()).toHaveLength(1)
    })

    it("is not sent after another tab signed in as someone else", async () => {
        await open()
        dom.signIn(tokenOf({ sub: "other@example.invalid" }))
        await verify()
        expect(sent()).toEqual([])
        expect(screen()).toContain("다른 계정으로 로그인이 바뀌었어요")
        await press("새로고침")
        expect(reloadPage).toHaveBeenCalledTimes(1)
    })

    it("may be fetched from another app: coming back keeps the form and asks nothing", async () => {
        await open()
        await dom.type(CODE, "123")
        const before = requests().length
        await comeBack()
        expect(input(CODE).value).toBe("123")
        expect(requests()).toHaveLength(before)
    })
})

describe("when the permission ends", () => {
    beforeEach(() => server.verify())

    it("wants the next code when the time is up, by the server's clock", async () => {
        await open()
        expect(timers.map((timer) => timer.delay)).toEqual([8 * HOUR])
        server.expire()
        await act(async () => timers[0].run())
        await settle()
        expect(screen()).not.toContain(SHOWN)
        expect(names("INPUT")).toEqual([CODE])
        expect(asked(METRICS)).toBe(1)

        await verify()
        expect(screen()).toContain(SHOWN)
        expect(asked(METRICS)).toBe(2)
    })

    it.each([
        ["is already over", "2026-12-29T02:00:00Z"],
        ["is not named", null],
    ])("waits for nothing when the end %s but the server still agrees", async (_when, until) => {
        server.until = until
        await open()
        expect(screen()).toContain(SHOWN)
        expect(timers).toEqual([])
        expect(asked(METRICS)).toBe(1)
    })

    it("checks the permission before every refresh", async () => {
        await open()
        await press("새로고침")
        expect(requests()).toEqual([ME, MODE, METRICS, ME, MODE, METRICS])
        expect(timers).toHaveLength(1)
        server.expire()
        await press("새로고침")
        expect(names("INPUT")).toEqual([CODE])
        expect(asked(METRICS)).toBe(2)
    })

    it("takes the metrics away on coming back after the grant was revoked", async () => {
        await open()
        server.grants = []
        await comeBack()
        expect(screen()).toContain(CLOSED)
        expect(screen()).not.toContain(SHOWN)
        expect(asked(METRICS)).toBe(1)
    })

    it("leaves everything as it is on coming back while the permission holds", async () => {
        await open()
        await comeBack()
        expect(screen()).toContain(SHOWN)
        expect(requests()).toEqual([ME, MODE, METRICS, ME, MODE])
    })

    it("asks nothing while the page is going away", async () => {
        await open()
        Object.assign(document, { visibilityState: "hidden" })
        await comeBack()
        expect(asked(MODE)).toBe(1)
    })

    it("shows no old metrics when the check on coming back fails", async () => {
        await open()
        server.failing.set(MODE, () => {
            throw lost()
        })
        await comeBack()
        expect(screen()).not.toContain(SHOWN)
        expect(screen()).toContain("서버에 연결하지 못했어요")
        server.failing.clear()
        await press(AGAIN)
        expect(screen()).toContain(SHOWN)
    })

    it("asks for the code when it ran out between the two requests", async () => {
        server.failing.set(METRICS, () => {
            server.expire()
            throw refused(403, "ACCOUNT_ACCESS_DENIED")
        })
        await open()
        expect(names("INPUT")).toEqual([CODE])
    })

    it("stays closed, without asking on and on, when the server says yes and refuses the metrics", async () => {
        server.failing.set(METRICS, () => {
            throw refused(403, "ACCOUNT_ACCESS_DENIED")
        })
        await open()
        await settle()
        expect(screen()).toContain(CLOSED)
        expect(requests()).toEqual([ME, MODE, METRICS, ME, MODE])
        server.failing.clear()
        await press(AGAIN)
        expect(screen()).toContain(SHOWN)
    })
})

describe("another tab", () => {
    const login = (token: string) => JSON.stringify({ state: { token } })
    beforeEach(() => server.verify())

    it("takes the metrics away when somebody else signs in there", async () => {
        await open()
        const other = tokenOf({ sub: "other@example.invalid" })
        const oldValue = storage.get("auth-storage")
        dom.signIn(other)
        const before = requests().length
        await emit(window, { type: "storage", key: "auth-storage", oldValue, newValue: login(other) })
        expect(screen()).not.toContain(SHOWN)
        expect(screen()).toContain("다른 계정으로 로그인이 바뀌었어요")
        expect(requests()).toHaveLength(before)
    })

    it("changes nothing when it only renewed this login, or stored something else", async () => {
        await open()
        const renewed = tokenOf({ sub: dom.OWNER.accountId, iat: 2 })
        const before = requests().length
        await emit(window, { type: "storage", key: "auth-storage", oldValue: login(dom.OWNER.token), newValue: login(renewed) })
        await emit(window, { type: "storage", key: "other", oldValue: null, newValue: "1" })
        expect(screen()).toContain(SHOWN)
        expect(requests()).toHaveLength(before)
    })
})

describe("the metrics themselves", () => {
    beforeEach(() => server.verify())

    it("says that the server does not have them yet", async () => {
        server.failing.set(METRICS, () => {
            throw refused(404)
        })
        await open()
        expect(screen()).toContain("아직 운영 지표를 볼 수 없어요")
        server.failing.clear()
        await press(AGAIN)
        expect(screen()).toContain(SHOWN)
    })

    it.each([ME, MODE, METRICS])("can be tried again after %s failed", async (path) => {
        server.failing.set(path, () => {
            throw refused(502)
        })
        await open()
        expect(screen()).toContain("서버에서 문제가 생겼어요")
        expect(screen()).not.toContain(SHOWN)
        server.failing.clear()
        await press(AGAIN)
        expect(screen()).toContain(SHOWN)
    })

    it("opens nothing on an answer that cannot be read", async () => {
        server.failing.set(MODE, () => ({ grants: ["OPERATOR"], mfa: { verified: "true" }, access: { research: false } }))
        await open()
        expect(screen()).toContain("응답을 확인할 수 없어요")
        expect(asked(METRICS)).toBe(0)
    })
})

describe("the route", () => {
    afterEach(() => vi.unstubAllEnvs())

    it("exists only with the feature and is not for search engines", () => {
        expect(renderToStaticMarkup(<OperationsPage />)).toContain("운영 지표")
        expect(metadata.robots).toEqual({ index: false, follow: false })
        vi.stubEnv("NEXT_PUBLIC_TRAINER_ENABLED", "")
        expect(() => OperationsPage()).toThrow("NOT_FOUND")
    })
})
