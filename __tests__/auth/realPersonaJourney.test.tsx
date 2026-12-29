import type { ComponentProps, ReactNode } from "react"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { ACCOUNT_OWNER_KEY } from "@/utils/accountScopedStorage"
import { ACTIVE_ROUTINE_KEY, FAILED_SAVE_KEY, PLAYER_PROGRESS_KEY } from "@/utils/activeWorkout"
import { SUPPLEMENT_CHAT_STORAGE_KEY } from "@/utils/supplementChatStorage"
import {
    BASE,
    claimsOf,
    isPersona,
    LABEL,
    openApp,
    others,
    PERSON,
    PERSONAS,
    run,
    settle,
    workoutsOf,
    type Api,
    type App,
    type Navigation,
    type Persona,
    type Reply,
    type Who,
} from "./realPersonaFixtures"
import { AUTH_KEY, HOUR, MINUTE, sleep, uidOf } from "./sessionHarness"

/*
 * The owner uses the real screens as one of the three synthetic accounts (ROLE-contract.md), from the setup to the way
 * back. Real layout, pages, login store, session renewal and HTTP client. Only the network, the router and the toasts are
 * simulated, and all accounts are synthetic. What is checked is what the server gets, what the screen shows, what stays in
 * the browser and what the other tabs see, never how the app does it.
 */
const next = vi.hoisted(() => ({ current: null as Navigation | null }))
const toast = vi.hoisted(() => ({ error: vi.fn(), success: vi.fn(), info: vi.fn(), message: vi.fn() }))
vi.mock("next/navigation", () => ({
    useRouter: () => next.current!.useRouter(),
    usePathname: () => next.current!.usePathname(),
    useSearchParams: () => next.current!.useSearchParams(),
    notFound: () => {
        throw new Error("NOT_FOUND")
    },
}))
// A press on a link moves the router, as Next does, unless the app has stopped it.
type LinkProps = ComponentProps<"a"> & { href: string; prefetch?: boolean; children?: ReactNode }
vi.mock("next/link", () => ({
    default: function MockLink({ href, children, className, onClick, "aria-label": label }: LinkProps) {
        const router = next.current!.useRouter()
        return (
            <a
                href={href}
                className={className}
                aria-label={label}
                onClick={(event) => {
                    onClick?.(event)
                    if (event.defaultPrevented) return
                    event.preventDefault()
                    router.push(href)
                }}
            >
                {children}
            </a>
        )
    },
}))
vi.mock("next/image", () => ({
    // eslint-disable-next-line @next/next/no-img-element
    default: ({ src, alt }: { src: string; alt: string }) => <img src={src} alt={alt} />,
}))
vi.mock("next/dynamic", () => ({ default: () => () => null }))
vi.mock("sonner", () => ({ toast, Toaster: () => null }))
// Every page load evaluates the modules of the app again, and the first one compiles them as well.
vi.setConfig({ testTimeout: 60_000, hookTimeout: 60_000 })

/* ---------- the controls of the switch: the only place that knows what they are called ---------- */

const PANEL = "/admin/sandbox"
/** On the panel, one for each role. */
const openerOf = (persona: Persona) => new RegExp(`^${LABEL[persona]}$`)
/** On every screen of a role, and on none of the owner's own. */
const LEAVE = "소유자로 돌아가기"
/** All that the screen of a role still offers once the role has ended. */
const BACK = "소유자 화면으로"
/** The banner has the names of all three roles on its buttons, so only this says which one is open. */
const bannerOf = (persona: Persona) => `테스트 역할: ${LABEL[persona]}`

/** Asks for the role on the panel. A good answer leads to a page load, which only `enter` follows. */
async function ask(persona: Persona) {
    await app.load(PANEL)
    await app.press(openerOf(persona))
}
async function enter(persona: Persona) {
    await ask(persona)
    await app.follow()
}
async function leave() {
    await app.press(LEAVE)
    await app.follow()
}
/** From one role to another, on the banner. */
async function change(persona: Persona) {
    await app.press(LABEL[persona])
    await app.follow()
}

/** On the panel, as the owner. */
async function reset() {
    await app.press("테스트 데이터 초기화")
    await app.tick()
    await app.press("초기화")
    expect(app.api.of("POST /api/v1/admin/sandbox/reset").map(({ who, header, body }) => [who, header, body])).toEqual([["OWNER", null, { confirmed: true }]])
}

/* ---------- what is true of a screen ---------- */

const ENTER_CALL = "POST /api/v1/admin/sandbox/enter"
const ME = "GET /api/profile/me"
const SAVE_ME = "PUT /api/profile/me"
const RECENT = "GET /api/workouts/recent"
const MEMBERS = "GET /api/trainer/members"
const CODE = "POST /api/trainer/members/code"
const NEW_CODE = "참여 코드 만들기"

let app: App

const ownerToken = () => app.browser.stored().token ?? null
const mark = () => app.api.sent.length
/**
 * What was asked for since `from`. Left out are the light in the header, which needs no login, and what the owner asks of
 * the sandbox itself, which each test about it checks on its own.
 */
const asked = (from = 0) =>
    app.api.sent.slice(from).filter(({ call, who, header }) => {
        const control = who === "OWNER" && header === null && / \/api\/v1\/admin\/sandbox(\/|$)/.test(call)
        return !control && call !== "GET /api/ai/health"
    })
const enters = (from = 0) => app.api.sent.slice(from).filter(({ call }) => call === ENTER_CALL)
const workoutOf = (who: Who) => `${PERSON[who].nickname}의 운동`

function expectNothingOf(...people: Who[]) {
    const [text, pictures] = [app.text(), app.pictures()]
    for (const { nickname, email, image } of people.map((who) => PERSON[who])) {
        expect(text).not.toContain(nickname)
        expect(text).not.toContain(email)
        if (image) expect(pictures).not.toContain(image)
    }
}
/** There is something about `who` on the screen, and nothing about anybody else. */
function expectShown(who: Who, what = PERSON[who].nickname) {
    expect(app.text()).toContain(what)
    expectNothingOf(...others(who))
}
/** Requests went out since `from`, each with a good token of `who` and none with the header of the old panel. */
function expectAskedOnlyAs(who: Who, from = 0) {
    expect(asked(from).length).toBeGreaterThan(0)
    expect(asked(from).filter((sent) => sent.who !== who || sent.header !== null).map((sent) => [sent.who, sent.call, sent.header])).toEqual([])
}
/** Whatever this page is, the owner is signed in as before: in the storage all tabs share and on the server. */
function expectOwnerKept() {
    const { token, renewable } = app.browser.stored()
    expect([uidOf(token ?? null), renewable, app.browser.server.owner()]).toEqual([PERSON.OWNER.uid, true, PERSON.OWNER.uid])
    expect(app.browser.server.times("logout")).toBe(0)
}
/** And this page is the owner's. */
function expectOwnerSignedIn() {
    const { login } = app.tab()
    expect([uidOf(login().token), login().renewable]).toEqual([PERSON.OWNER.uid, true])
    expectOwnerKept()
}
/**
 * The role is over since `from`. First on the very screen it was on: nothing of it is left, and nothing was asked for as
 * the owner instead. Then the owner has their own screens again, and no token of a role stays in the browser.
 */
async function expectOver(from: number) {
    const onPanel = () => app.address().startsWith(PANEL)
    if (!onPanel()) expectNothingOf(...PERSONAS)
    expect(asked(from).filter(({ who, token }) => !isPersona(who) && !app.api.isPersonaToken(token)).map(({ who, call }) => [who, call])).toEqual([])
    // The tab leaves by itself. Only a page that was opened after the end waits for a word of the owner.
    if (!(await app.follow())) {
        expectNothingOf("OWNER")
        await app.press(BACK)
        await app.follow()
    }
    if (!onPanel()) expectNothingOf(...PERSONAS)
    const back = mark()
    await app.load("/my")
    expectShown("OWNER")
    expect(app.has(LEAVE)).toBe(false)
    expectAskedOnlyAs("OWNER", back)
    expectOwnerSignedIn()
    expect(app.api.namesPersonaToken(app.kept())).toBe(false)
}

/* ---------- the owner's own things on this device ---------- */

const OWN_ROUTINE = "소유자의 진행 중 루틴"
const OWN_BACKUP = "소유자의 미저장 운동"
/** A half-finished workout, one that could not be saved, and a chat. */
function fillDevice() {
    const { local, tab } = app.browser
    const set = { setIndex: 1, setType: "working", targetReps: 10, targetWeightKg: 20, targetRir: 2, targetRestSec: 60 }
    const block = { order: 1, exerciseId: "e1", exerciseName: "스쿼트", exerciseRationale: "", primaryMuscles: ["quads"], prescription: [set, { ...set, setIndex: 2 }] }
    local.setItem(ACTIVE_ROUTINE_KEY, JSON.stringify({ routineDraftId: "own-draft", summaryTitle: OWN_ROUTINE, routineBlocks: [block], rationaleSummary: [], warnings: [] }))
    local.setItem(PLAYER_PROGRESS_KEY, JSON.stringify({ routineId: "own-draft", checkedSets: ["0-1"], actuals: {}, startedAt: Date.now(), rest: null }))
    const payload = { workoutDate: "2026-12-28", splitLabel: OWN_BACKUP, sets: [{ reps: 10 }] }
    local.setItem(FAILED_SAVE_KEY, JSON.stringify({ payload, reason: "network", routineId: "older", programId: null, failedAt: 1, ownerSub: PERSON.OWNER.uid }))
    tab.setItem(SUPPLEMENT_CHAT_STORAGE_KEY, JSON.stringify([{ id: "1", role: "user", content: "소유자의 질문" }]))
}
const device = () => {
    const { local, tab } = app.browser
    const keys = [AUTH_KEY, ACCOUNT_OWNER_KEY, ACTIVE_ROUTINE_KEY, PLAYER_PROGRESS_KEY, FAILED_SAVE_KEY]
    return [...keys.map((key) => local.getItem(key)), tab.getItem(SUPPLEMENT_CHAT_STORAGE_KEY), app.document.cookies.get("fit-core-role")]
}

beforeEach(async () => {
    vi.useFakeTimers()
    vi.setSystemTime(new Date("2026-12-29T00:00:00Z"))
    vi.stubEnv("NEXT_PUBLIC_TRAINER_ENABLED", "true")
    vi.stubEnv("NEXT_PUBLIC_BASE_URL", BASE)
    vi.stubEnv("NEXT_PUBLIC_API_BASE_URL", "")
    vi.clearAllMocks()
    app = await openApp(next)
    // The owner has signed in with the real sign-in.
    await (await app.browser.openTab()).signIn(PERSON.OWNER.uid)
    await settle()
    app.browser.server.calls = []
})
afterEach(async () => {
    const { strays, api, browser } = app
    await app.end()
    vi.useRealTimers()
    vi.unstubAllGlobals()
    vi.unstubAllEnvs()
    // Whatever happened in the test: nothing went anywhere else or to a path that the simulated API does not have. No screen
    // sent the header of the old panel, which none of them leads to any more, and no token of a role met the session server.
    expect([strays, api.unknown]).toEqual([[], []])
    expect(api.sent.filter(({ header }) => header !== null).map(({ who, call }) => [who, call])).toEqual([])
    expect(browser.server.calls.filter(({ init }) => api.namesPersonaToken(JSON.stringify(init))).map(({ action }) => action)).toEqual([])
})

describe("the owner before any role", () => {
    it("sees their own account, picture and login methods, all asked for without the header", async () => {
        await app.load("/my")
        expectShown("OWNER")
        expect(app.pictures()).toContain(PERSON.OWNER.image)
        expect(app.text()).toContain("카카오 연결 해제")
        expect(app.text()).toContain(`${PERSON.OWNER.email} 주소와 비밀번호로도 로그인할 수 있어요`)
        expectAskedOnlyAs("OWNER")
        expect(app.has(LEAVE)).toBe(false)
    })

    it("creates the accounts only when asked, then gets the three roles, and enters none by that", async () => {
        const CREATE = "POST /api/v1/admin/sandbox"
        app.api.ready = false
        await app.load(PANEL)
        expect(PERSONAS.filter((persona) => app.has(openerOf(persona)))).toEqual([])
        expect(app.api.of(CREATE)).toEqual([])
        await app.press("테스트 계정 준비")
        expect(app.api.of(CREATE).map(({ who, header }) => [who, header])).toEqual([["OWNER", null]])
        expect(PERSONAS.filter((persona) => app.has(openerOf(persona)))).toEqual([...PERSONAS])
        expect(enters()).toEqual([])
        expectOwnerSignedIn()
    })
})

describe("entering a role", () => {
    const OWN_LIST: Record<Persona, string> = { TRAINER: "의 신청자", MEMBER_1: "의 담당", MEMBER_2: "의 담당" }

    it.each(PERSONAS)("%s: asked for once by the owner, then every screen with the token of that account alone", async (persona) => {
        await app.load(PANEL)
        const token = ownerToken()
        await enter(persona)
        expect(enters().map(({ who, token: used, header, body }) => [who, used, header, body])).toEqual([["OWNER", token, null, { persona }]])

        const from = mark()
        await app.go("/my")
        expectShown(persona)
        await app.go("/trainer/members")
        expectShown(persona, `${PERSON[persona].nickname}${OWN_LIST[persona]}`)
        await app.go("/")
        expectShown(persona, workoutOf(persona))
        expectAskedOnlyAs(persona, from)
        expect(new Set(asked(from).map((sent) => sent.token)).size).toBe(1)
        expect(enters()).toHaveLength(1)
    })

    it.each(PERSONAS)("%s: every screen says whose it is and has the way out", async (persona) => {
        await enter(persona)
        for (const path of ["/", "/my", "/trainer/members"]) {
            await app.go(path)
            expect([path, app.has(LEAVE), PERSONAS.filter((one) => app.text().includes(bannerOf(one)))]).toEqual([path, true, [persona]])
        }
    })

    it("changes from role to role on the banner, each asked for by the owner and with a token of its own", async () => {
        await enter("TRAINER")
        const used = new Set<string | null>()
        for (const persona of ["MEMBER_1", "MEMBER_2", "TRAINER"] as const) {
            const from = mark()
            await change(persona)
            expect(enters(from).map(({ who, token, header, body }) => [who, token, header, body])).toEqual([["OWNER", ownerToken(), null, { persona }]])
            await app.go("/my")
            expectShown(persona)
            expect(app.text()).toContain(bannerOf(persona))
            // What the last role still asked for before the page was left is its own.
            const since = app.api.sent.indexOf(enters(from)[0])
            expectAskedOnlyAs(persona, since)
            const tokens = new Set(asked(since).map(({ token }) => token))
            expect(tokens.size).toBe(1)
            for (const token of tokens) {
                expect(used.has(token)).toBe(false)
                used.add(token)
            }
        }
        expectOwnerKept()
        await leave()
        await app.load("/my")
        expectShown("OWNER")
    })

    it("stays with the role it has when the next one is refused", async () => {
        await enter("TRAINER")
        await app.go("/my")
        app.api.on(ENTER_CALL, { status: 409, body: { code: "C409" }, echo: null })
        const from = mark()
        await change("MEMBER_1")
        expect(enters(from)).toHaveLength(1)
        app.api.on(ENTER_CALL, null)
        await app.go("/")
        await app.go("/my")
        expectShown("TRAINER")
        expect(app.text()).toContain(bannerOf("TRAINER"))
        expectAskedOnlyAs("TRAINER", from)
        expectOwnerKept()
    })

    it("shows the picture of the role and never the one of the owner, whose login has one too", async () => {
        await enter("MEMBER_1")
        await app.go("/my")
        expect(app.pictures()).toContain(PERSON.MEMBER_1.image)
        expect(app.pictures()).not.toContain(PERSON.OWNER.image)
        await leave()
        await enter("MEMBER_2")
        await app.go("/my")
        expectShown("MEMBER_2")
    })

    const answers: [string, (api: Api) => Reply][] = [
        ["names another role", (api) => ({ body: { ...api.entered("MEMBER_1").body, persona: "MEMBER_2" } })],
        ["names another account than its token", (api) => ({ body: { ...api.entered("MEMBER_1").body, userId: PERSON.MEMBER_2.uid } })],
        ["has the token of another role", (api) => ({ body: { ...api.entered("MEMBER_2").body, persona: "MEMBER_1", userId: PERSON.MEMBER_1.uid } })],
        ["has the owner's own token", (api) => ({ body: { ...api.entered("MEMBER_1").body, accessToken: ownerToken(), userId: PERSON.OWNER.uid } })],
        ["is over already", (api) => api.entered("MEMBER_1", -MINUTE)],
        ["has no token", (api) => ({ body: { ...api.entered("MEMBER_1").body, accessToken: undefined } })],
        ["has a token that cannot be read", (api) => ({ body: { ...api.entered("MEMBER_1").body, accessToken: "no-token" } })],
        ["is no object", () => ({ body: "ok" })],
        ["is a refusal", () => ({ status: 403, body: { code: "FORBIDDEN" }, echo: null })],
        ["says that there are no accounts", () => ({ status: 409, body: { code: "SANDBOX_NOT_READY" }, echo: null })],
        ["is a server error", () => ({ status: 500, echo: null })],
        ["never arrives", () => ({ lost: true })],
    ]
    it.each(answers)("opens nothing when the answer %s", async (_, answer) => {
        app.api.on(ENTER_CALL, () => answer(app.api))
        const from = mark()
        await enter("MEMBER_1")
        expect(enters(from)).toHaveLength(1)
        await app.go("/")
        expect(app.api.sent.slice(from).filter(({ token }) => app.api.isPersonaToken(token))).toEqual([])
        expectShown("OWNER", workoutOf("OWNER"))
        await app.load("/my")
        expectShown("OWNER")
        expect(app.has(LEAVE)).toBe(false)
        expectOwnerSignedIn()
        expect(app.api.namesPersonaToken(app.kept())).toBe(false)
    })
})

describe("the owner's own login", () => {
    it("is after a role what it was before, with the workout, the backup and the chat on this device", async () => {
        fillDevice()
        await app.load("/")
        for (const own of [OWN_ROUTINE, OWN_BACKUP]) expect(app.text()).toContain(own)
        const before = device()

        await enter("MEMBER_1")
        await app.go("/")
        expectShown("MEMBER_1", workoutOf("MEMBER_1"))
        for (const own of [OWN_ROUTINE, OWN_BACKUP]) expect(app.text()).not.toContain(own)

        await leave()
        expect(device()).toEqual(before)
        expect(app.browser.server.actions()).toEqual([])
        expectOwnerSignedIn()
        await app.load("/")
        for (const own of [OWN_ROUTINE, OWN_BACKUP]) expect(app.text()).toContain(own)
    })

    it("is what the other tabs keep seeing while a role is open", async () => {
        await enter("TRAINER")
        await app.go("/my")
        expectShown("TRAINER")
        const seen = await app.inOtherTab(async (other) => [other.login().user?.id, other.login().renewable, await other.tokenForRequest()])
        expect(seen).toEqual([PERSON.OWNER.uid, true, ownerToken()])
        expect(uidOf(ownerToken())).toBe(PERSON.OWNER.uid)
        expect(app.browser.server.times("logout")).toBe(0)
    })
})

describe("what a role must not reach", () => {
    it("asks for nothing outside of the contract on its own screens and at the owner's addresses", async () => {
        await app.load("/my")
        expect(app.api.calls("OWNER")).toEqual(expect.arrayContaining(["GET /api/v1/auth/owner-link/providers", "GET /api/v1/auth/email/link"]))
        await enter("MEMBER_1")
        const from = mark()
        for (const path of ["/", "/my", "/my?tab=settings", "/trainer/members", "/admin/accounts"]) {
            await app.go(path)
            expectNothingOf("OWNER")
        }
        expectAskedOnlyAs("MEMBER_1", from)
        expect(app.api.blocked).toEqual([])
        expectOwnerKept()
    })

    it("cannot sign out, unlink or withdraw anybody, whatever the screens still offer", async () => {
        const ACCOUNT = /로그아웃|연결 해제|연동하기|연결하기|회원 탈퇴|탈퇴하기/
        // These are the names of the controls: the owner has them.
        await app.load("/my")
        expect(app.names().filter((name) => ACCOUNT.test(name))).toEqual(expect.arrayContaining(["로그아웃", "카카오 연결 해제"]))
        await app.go("/my?tab=settings")
        expect(app.has("회원 탈퇴")).toBe(true)

        for (const path of ["/my", "/my?tab=settings"]) {
            await enter("MEMBER_1")
            await app.go(path)
            const offered = app.all("BUTTON").filter((el) => ACCOUNT.test(app.nameOf(el)) && !el.disabled).map(app.nameOf)
            await leave()
            for (const name of offered) {
                await enter("MEMBER_1")
                await app.go(path)
                await app.press(name)
                // The last word of a dialog, if one has opened.
                if (app.has("탈퇴하기")) await app.press("탈퇴하기")
                await app.follow()
                // 로그아웃 has led back to the owner already.
                if (app.has(LEAVE)) await leave()
                expectOwnerSignedIn()
            }
        }
        const account = app.api.sent.filter(({ call }) => call.startsWith("DELETE ") || (/\/api\/v1\/auth\//.test(call) && !call.startsWith("GET ")))
        expect(account.map(({ who, call }) => [who, call])).toEqual([])
        expect(app.api.blocked).toEqual([])
        expect(app.browser.server.times("logout")).toBe(0)
        expect([uidOf(ownerToken()), app.browser.server.owner()]).toEqual([PERSON.OWNER.uid, PERSON.OWNER.uid])
    })

    it.each([
        ["get", "/api/v1/auth/agreements"],
        ["get", "/api/v1/auth/owner-link/providers"],
        ["get", "/api/v1/auth/email/link"],
        ["delete", "/api/v1/auth/email/link"],
        ["post", "/api/v1/auth/logout"],
        ["delete", "/api/profile/me"],
        ["post", "/api/admin/accounts/search"],
        ["get", "/api/v1/admin/sandbox"],
        ["post", "/api/v1/admin/sandbox/reset"],
        ["post", "/api/users/me"],
        ["get", "/api/something-new"],
        ["get", "/api/trainer/../v1/admin/sandbox"],
        ["get", "https://other.example.invalid/api/trainer/me"],
    ] as const)("sends no %s %s, neither as the role nor as the owner, and goes on", async (method, url) => {
        await enter("MEMBER_1")
        await app.go("/my")
        const { default: http } = await import("@/lib/axios/AxiosController")
        const from = mark()
        const outcome = await http.request({ method, url }).then(() => "answered", () => "refused")
        await settle()
        expect([outcome, asked(from).map(({ call }) => call), app.api.blocked]).toEqual(["refused", [], []])
        expect(app.api.sent.slice(from).filter(({ who }) => who === "OWNER")).toEqual([])
        expectShown("MEMBER_1")
        expect(app.has(LEAVE)).toBe(true)
        expectOwnerKept()
    })

    it("may change its own profile, which leaves the owner's alone", async () => {
        await enter("MEMBER_1")
        await app.go("/my")
        const from = mark()
        const { default: profile } = await import("@/lib/api/profile/profileApiClient")
        await profile.updateMe({ nickname: "역할이바꾼닉" })
        await settle()
        expect(app.api.of(SAVE_ME).map(({ who, header, body }) => [who, header, body])).toEqual([["MEMBER_1", null, { nickname: "역할이바꾼닉" }]])
        expectAskedOnlyAs("MEMBER_1", from)
        await app.go("/")
        await app.go("/my")
        expect(app.text()).toContain("역할이바꾼닉")
        await leave()
        await app.load("/my")
        expectShown("OWNER")
        expect(app.text()).not.toContain("역할이바꾼닉")
    })

    it("goes on after a refused request, which says nothing about the role", async () => {
        await enter("MEMBER_1")
        await app.go("/my")
        const from = mark()
        app.api.on(RECENT, { status: 403, body: { code: "SANDBOX_ROUTE_BLOCKED" }, echo: null }, "MEMBER_1")
        await app.go("/")
        expect(asked(from).map(({ call }) => call)).toContain(RECENT)
        await app.go("/my")
        expectShown("MEMBER_1")
        expect(app.has(LEAVE)).toBe(true)
        expectAskedOnlyAs("MEMBER_1", from)
        expectOwnerKept()
    })
})

describe("an answer that is not certainly from the role", () => {
    const echoes: [string, string | null][] = [
        ["without a role", null],
        ["for another role", "MEMBER_2"],
        ["for a role that does not exist", "OWNER"],
    ]

    it.each(echoes)("ends the role when a screen gets an answer %s", async (_, echo) => {
        await enter("MEMBER_1")
        await app.go("/my")
        expectShown("MEMBER_1")
        const from = mark()
        // What it says is somebody else's as well.
        app.api.on(RECENT, { body: workoutsOf("MEMBER_2"), echo }, "MEMBER_1")
        await app.go("/")
        expect(asked(from).map(({ call }) => call)).toContain(RECENT)
        await expectOver(from)
    })

    it.each(["MEMBER_2", "OWNER", "STRANGER"] as const)("ends the role when an answer has its name but is the profile of %s", async (other) => {
        const { uid, nickname, email, image } = PERSON[other]
        await enter("MEMBER_1")
        await app.go("/")
        expectShown("MEMBER_1", workoutOf("MEMBER_1"))
        const from = mark()
        app.api.on(ME, { body: { userId: uid, nickname, email, name: nickname, profileImageUrl: image }, echo: "MEMBER_1" }, "MEMBER_1")
        await app.go("/my")
        expect(asked(from).map(({ call }) => call)).toContain(ME)
        expectNothingOf(other)
        app.api.on(ME, null, "MEMBER_1")
        await expectOver(from)
    })

    it.each(echoes)("ends the role after a change that is answered %s, and never sends the change again", async (_, echo) => {
        await enter("TRAINER")
        await app.go("/trainer/members")
        expectShown("TRAINER", "합성코치닉의 신청자")
        const from = mark()
        app.api.on(CODE, { body: { code: "CODE-UNSURE", expiresAt: "2026-12-30T03:00:00Z" }, echo }, "TRAINER")
        await app.press(NEW_CODE)
        expect(app.text()).not.toContain("CODE-UNSURE")
        await expectOver(from)
        await run(5 * MINUTE)
        expect(app.api.of(CODE).map(({ who }) => who)).toEqual(["TRAINER"])
    })
})

describe("the end of a role's token", () => {
    it("asks the owner's login for a new one, once for the whole screen, when its time is up", async () => {
        await enter("MEMBER_1")
        await app.go("/my")
        expectShown("MEMBER_1")
        const old = asked().at(-1)!.token
        const from = mark()
        sleep(16 * MINUTE)
        await app.go("/")
        expectShown("MEMBER_1", workoutOf("MEMBER_1"))
        expect(enters(from).map(({ who, token, header, body }) => [who, token, header, body])).toEqual([["OWNER", ownerToken(), null, { persona: "MEMBER_1" }]])
        // Everything after that has the new one, and nothing went out as the owner.
        const since = app.api.sent.indexOf(enters(from)[0])
        expectAskedOnlyAs("MEMBER_1", since)
        expect(asked(since).filter(({ token }) => token === old)).toEqual([])
        expect(asked(from).filter(({ who }) => who === "OWNER")).toEqual([])
        expectOwnerKept()
    })

    it("renews the owner's login before entering when that is about to end, so that the role gets its whole time", async () => {
        await app.load(PANEL)
        // Two minutes are left. The page has not noticed, because the device was asleep.
        sleep(58 * MINUTE)
        const before = ownerToken()
        await app.press(openerOf("MEMBER_1"))
        await app.follow()
        expect(app.browser.server.times("refresh")).toBe(1)
        expect(ownerToken()).not.toBe(before)
        expect(enters().map(({ who, token }) => [who, token])).toEqual([["OWNER", ownerToken()]])
        await app.go("/my")
        expectShown("MEMBER_1")
        const { exp, iat } = claimsOf(asked().at(-1)!.token!) as { exp: number; iat: number }
        expect(exp - iat).toBe(15 * 60)
        expectOwnerKept()
    })

    it("renews the owner's login first when that has run out as well", async () => {
        await enter("MEMBER_1")
        await app.go("/my")
        const before = ownerToken()
        const from = mark()
        sleep(2 * HOUR)
        await app.go("/")
        expectShown("MEMBER_1", workoutOf("MEMBER_1"))
        expect(app.browser.server.times("refresh")).toBe(1)
        expect(ownerToken()).not.toBe(before)
        expect(enters(from).map(({ who, token }) => [who, token])).toEqual([["OWNER", ownerToken()]])
        expect(asked(from).filter(({ who }) => who === "OWNER")).toEqual([])
        expectOwnerKept()
    })

    /** Sent in good time, but the token has run out when the server looks at it. */
    const REFUSED: Reply = { status: 401, body: { code: "SANDBOX_TOKEN_INVALID" }, echo: null }

    it("asks again for what was refused because the time ran out on the way, with the new token", async () => {
        await enter("MEMBER_1")
        await app.go("/my")
        const release = app.api.hold(RECENT, "MEMBER_1")
        sleep(13 * MINUTE)
        const from = mark()
        await app.go("/")
        expect(asked(from).map(({ call }) => call)).toContain(RECENT)
        expect(enters(from)).toEqual([])
        sleep(2 * MINUTE)
        release(REFUSED)
        await settle()
        expectShown("MEMBER_1", workoutOf("MEMBER_1"))
        expect(enters(from).map(({ who, token }) => [who, token])).toEqual([["OWNER", ownerToken()]])
        const since = app.api.sent.indexOf(enters(from)[0])
        expectAskedOnlyAs("MEMBER_1", since)
        expect(asked(from).filter(({ who }) => who === "OWNER")).toEqual([])
        expectOwnerKept()
    })

    it("never does that with a change, and goes on", async () => {
        await enter("TRAINER")
        await app.go("/trainer/members")
        const release = app.api.hold(CODE, "TRAINER")
        sleep(13 * MINUTE)
        const from = mark()
        await app.press(NEW_CODE)
        sleep(2 * MINUTE)
        release(REFUSED)
        await settle()
        expect(enters(from)).toHaveLength(1)
        await run(5 * MINUTE)
        await app.go("/my")
        expectShown("TRAINER")
        expect(app.has(LEAVE)).toBe(true)
        expect(app.api.of(CODE).map(({ who }) => who)).toEqual(["TRAINER"])
        expect(asked(from).filter(({ who }) => who === "OWNER")).toEqual([])
        expectOwnerKept()
    })

    it("ends the role when the server no longer takes a token before its time, and asks for no other", async () => {
        await enter("MEMBER_1")
        await app.go("/my")
        expectShown("MEMBER_1")
        const from = mark()
        app.api.revokePersonas()
        await app.go("/")
        await expectOver(from)
        expect(enters(from)).toEqual([])
    })

    it("ends the role when that happens to a change, which is not sent again", async () => {
        await enter("TRAINER")
        await app.go("/trainer/members")
        expectShown("TRAINER", "합성코치닉의 신청자")
        const from = mark()
        app.api.revokePersonas()
        await app.press(NEW_CODE)
        await expectOver(from)
        await run(5 * MINUTE)
        expect(app.api.of(CODE)).toHaveLength(1)
        expect(enters(from)).toEqual([])
    })

    it("ends the role when its account is another one by now, before the new token is used", async () => {
        await enter("MEMBER_1")
        await app.go("/my")
        expectShown("MEMBER_1")
        const from = mark()
        sleep(16 * MINUTE)
        app.api.uid.MEMBER_1 = "11111111-0000-4000-8000-0000000000ff"
        await app.go("/")
        expect(enters(from)).toHaveLength(1)
        const since = app.api.sent.indexOf(enters(from)[0])
        expect(app.api.sent.slice(since).filter(({ token }) => app.api.isPersonaToken(token)).map(({ call }) => call)).toEqual([])
        await expectOver(from)
    })

    it("ends the role when the owner may not enter any more", async () => {
        await enter("MEMBER_1")
        await app.go("/my")
        const from = mark()
        sleep(16 * MINUTE)
        app.api.on(ENTER_CALL, { status: 403, body: { code: "FORBIDDEN" }, echo: null })
        await app.go("/")
        expect(enters(from)).toHaveLength(1)
        await expectOver(from)
    })

    it.each<[string, Reply]>([
        ["never arrives", { lost: true }],
        ["is a server error", { status: 503, echo: null }],
    ])("shows nothing of the owner while the answer about a new token %s, and goes on with the next one", async (_, reply) => {
        await enter("MEMBER_1")
        await app.go("/my")
        const from = mark()
        sleep(16 * MINUTE)
        app.api.on(ENTER_CALL, reply)
        await app.go("/")
        expectNothingOf(...others("MEMBER_1"))
        expect(asked(from).filter(({ who }) => who !== "MEMBER_1").map(({ who, call }) => [who, call])).toEqual([])
        app.api.on(ENTER_CALL, null)
        await app.go("/my")
        await app.go("/")
        expectShown("MEMBER_1", workoutOf("MEMBER_1"))
        expect(app.has(LEAVE)).toBe(true)
        expect(asked(from).filter(({ who }) => who === "OWNER")).toEqual([])
        expectOwnerKept()
    })

    it("shows nobody's data when the owner's login turns out to be another account's", async () => {
        await enter("MEMBER_1")
        await app.go("/my")
        expectShown("MEMBER_1")
        const from = mark()
        app.browser.server.plantCookie(PERSON.STRANGER.uid)
        sleep(2 * HOUR)
        await app.go("/")
        expectNothingOf("OWNER", "STRANGER", ...PERSONAS)
        await app.calm()
        expectNothingOf("OWNER", "STRANGER", ...PERSONAS)
        expect(enters(from)).toEqual([])
        expect(app.api.sent.slice(from).filter(({ who }) => who !== null).map(({ who, call }) => [who, call])).toEqual([])
        expect(ownerToken()).toBeNull()
        expect(app.api.namesPersonaToken(app.kept())).toBe(false)
    })

    it("closes the role when the owner's session is over on the server", async () => {
        await enter("MEMBER_1")
        await app.go("/my")
        const from = mark()
        app.browser.server.revoke(PERSON.OWNER.uid)
        sleep(2 * HOUR)
        await app.go("/")
        expectNothingOf("OWNER", "STRANGER", ...PERSONAS)
        await app.calm()
        expectNothingOf("OWNER", "STRANGER", ...PERSONAS)
        expect(enters(from).filter(({ who }) => who !== null)).toEqual([])
        expect(app.api.namesPersonaToken(app.kept())).toBe(false)
    })
})

describe("tabs and reloading", () => {
    it("keeps the role on all tabs of the account page", async () => {
        await enter("MEMBER_1")
        await app.go("/my")
        const from = mark()
        for (const tab of ["통계", "운동", "영양", "설정", "프로필"]) {
            await app.press(app.all("BUTTON").find((el) => el.getAttribute("role") === "tab" && app.nameOf(el) === tab)!)
            expectNothingOf(...others("MEMBER_1"))
            expect([tab, app.has(LEAVE)]).toEqual([tab, true])
        }
        expectShown("MEMBER_1")
        expectAskedOnlyAs("MEMBER_1", from)
        expect(app.api.blocked).toEqual([])
    })

    it.each(["/my", "/"])("goes on with the role, in the banner, the data and the requests, after %s is loaded again", async (path) => {
        await enter("MEMBER_1")
        await app.go(path)
        expectShown("MEMBER_1")
        const from = mark()
        await app.reload()
        expectShown("MEMBER_1")
        expect(app.text()).toContain(bannerOf("MEMBER_1"))
        expectAskedOnlyAs("MEMBER_1", from)
        expect(enters(from)).toEqual([])
        expectOwnerKept()
    })

    it("shows nothing at all, not even the owner, after loading again a screen whose role has ended", async () => {
        await enter("MEMBER_1")
        await app.go("/my")
        expectShown("MEMBER_1")
        await app.press(LEAVE)
        // Loaded again by hand before the way out was followed.
        const from = mark()
        await app.reload()
        expectNothingOf("OWNER", ...PERSONAS)
        expect(asked(from).map(({ who, call }) => [who, call])).toEqual([])
        await expectOver(from)
    })

    it("keeps two tabs with two roles apart", async () => {
        await enter("TRAINER")
        await app.go("/my")
        expectShown("TRAINER")
        await app.inSecondWindow(async () => {
            await enter("MEMBER_1")
            const from = mark()
            await app.go("/my")
            expectShown("MEMBER_1")
            expectAskedOnlyAs("MEMBER_1", from)
        })
        const from = mark()
        await app.load("/my")
        expectShown("TRAINER")
        expect(app.text()).toContain(bannerOf("TRAINER"))
        expectAskedOnlyAs("TRAINER", from)
        expectOwnerKept()
    })

    it("does not go on with a role that was reset in another tab, and does not show the owner in its place", async () => {
        await enter("MEMBER_1")
        await app.go("/my")
        expectShown("MEMBER_1")
        await app.inSecondWindow(async () => {
            await app.load(PANEL)
            await reset()
        })
        const from = mark()
        await app.load("/my")
        expectNothingOf("OWNER", ...PERSONAS)
        expect(asked(from).map(({ who, call }) => [who, call])).toEqual([])
        await expectOver(from)
    })

    it("stays open when another tab renews the owner's login", async () => {
        await enter("MEMBER_1")
        await app.go("/my")
        const [before, from] = [ownerToken()!, mark()]
        expect(await app.inOtherTab((other) => other.renewSession(before))).toBe("renewed")
        expect(ownerToken()).not.toBe(before)
        await app.go("/")
        expectShown("MEMBER_1", workoutOf("MEMBER_1"))
        expect(app.has(LEAVE)).toBe(true)
        expectAskedOnlyAs("MEMBER_1", from)
    })

    it("closes when the owner signs out in another tab", async () => {
        await enter("MEMBER_1")
        await app.go("/my")
        expectShown("MEMBER_1")
        const from = mark()
        await app.inOtherTab((other) => other.login().logout())
        await app.follow()
        expectNothingOf("OWNER", ...PERSONAS)
        await app.go("/")
        expect(app.api.sent.slice(from).filter(({ who }) => who !== null).map(({ who, call }) => [who, call])).toEqual([])
        expect(app.api.namesPersonaToken(app.kept())).toBe(false)
        expect(ownerToken()).toBeNull()
    })

    it("closes when another account signs in in another tab, and leaves that login alone", async () => {
        await enter("MEMBER_1")
        await app.go("/my")
        expectShown("MEMBER_1")
        const from = mark()
        await app.inOtherTab((other) => other.signIn(PERSON.STRANGER.uid))
        await app.follow()
        expectNothingOf("OWNER", ...PERSONAS)
        app.api.revokePersonas()
        await app.go("/")
        expectNothingOf("OWNER", ...PERSONAS)
        expect(asked(from).filter(({ who }) => isPersona(who)).map(({ call }) => call)).toEqual([])
        expect(enters(from)).toEqual([])
        expect([uidOf(ownerToken()), app.browser.server.owner(), app.browser.server.times("logout")]).toEqual([PERSON.STRANGER.uid, PERSON.STRANGER.uid, 0])
    })
})

describe("leaving, changing and resetting", () => {
    it("gives the owner their own screens back at once and forgets the token", async () => {
        await enter("TRAINER")
        await app.go("/my")
        expectShown("TRAINER")
        const from = mark()
        await app.press(LEAVE)
        await expectOver(from)
        await run(20 * MINUTE)
        expect(enters(from)).toEqual([])
        expect(app.api.sent.slice(from).filter(({ token }) => app.api.isPersonaToken(token)).map(({ call }) => call)).toEqual([])
    })

    /** Answers that were still on their way when the role was left. */
    const late: [string, Reply | null][] = [
        ["the data", null],
        ["a refusal of the token", { status: 401, body: { code: "UNAUTHORIZED" }, echo: null }],
        ["an answer without a role", { body: [], echo: null }],
    ]
    it.each(late)("keeps the owner's screens as they are when %s of the role arrives later", async (_, reply) => {
        const release = app.api.hold(MEMBERS, "TRAINER")
        await enter("TRAINER")
        await app.go("/trainer/members")
        expect(app.api.of(MEMBERS).map(({ who }) => who)).toContain("TRAINER")
        await leave()
        await app.go("/my")
        expectShown("OWNER")
        const from = mark()
        release(reply)
        await settle()
        await run(5_000)
        expect(app.leaving).toEqual([])
        expectShown("OWNER")
        expect(enters(from)).toEqual([])
        expectOwnerSignedIn()
    })

    it.each(late)("keeps the next role as it is when %s of the last one arrives later", async (_, reply) => {
        const release = app.api.hold(ME, "TRAINER")
        await enter("TRAINER")
        await app.go("/my")
        expect(app.api.of(ME).map(({ who }) => who)).toContain("TRAINER")
        await leave()
        await enter("MEMBER_1")
        await app.go("/my")
        expectShown("MEMBER_1")
        const from = mark()
        release(reply)
        await settle()
        await run(5_000)
        expect(app.leaving).toEqual([])
        expectShown("MEMBER_1")
        expect(app.has(LEAVE)).toBe(true)
        expect(enters(from)).toEqual([])
        await app.go("/")
        expectShown("MEMBER_1", workoutOf("MEMBER_1"))
        expectAskedOnlyAs("MEMBER_1", from)
        expectOwnerKept()
    })

    it.each(late)("keeps the next role as it is when %s arrives after a change on the banner", async (_, reply) => {
        const release = app.api.hold(ME, "TRAINER")
        await enter("TRAINER")
        await app.go("/my")
        expect(app.api.of(ME).map(({ who }) => who)).toContain("TRAINER")
        await app.press(LABEL.MEMBER_1)
        // The old page is still there when its answer comes, and the next one is already on its way.
        const from = mark()
        release(reply)
        await settle()
        expectNothingOf("OWNER", "MEMBER_2")
        expect(asked(from).filter(({ who }) => who === "OWNER")).toEqual([])
        await app.follow()
        await app.go("/my")
        expectShown("MEMBER_1")
        expect(app.text()).toContain(bannerOf("MEMBER_1"))
        expectOwnerKept()
    })

    it("lets a change that is on its way come to its end before the role can be left, and sends it once", async () => {
        const release = app.api.hold(CODE, "TRAINER")
        await enter("TRAINER")
        await app.go("/trainer/members")
        await app.press(NEW_CODE)
        expect(app.api.of(CODE)).toHaveLength(1)
        expect(app.control(LEAVE).disabled).toBe(true)
        expect(app.control(LABEL.MEMBER_1).disabled).toBe(true)
        release()
        await settle()
        expect(app.control(LEAVE).disabled).toBe(false)
        const from = mark()
        await app.press(LEAVE)
        await expectOver(from)
        expect(app.api.of(CODE).map(({ who }) => who)).toEqual(["TRAINER"])
    })

    it("opens nothing when the owner has signed out before the answer to the entering arrives", async () => {
        const release = app.api.hold(ENTER_CALL)
        await ask("MEMBER_1")
        expect(enters()).toHaveLength(1)
        await app.inOtherTab((other) => other.login().logout())
        const from = mark()
        release()
        await settle()
        await app.follow()
        await app.go("/my")
        expectNothingOf("OWNER", ...PERSONAS)
        expect(app.api.sent.slice(from).filter(({ who }) => who !== null).map(({ who, call }) => [who, call])).toEqual([])
        expect(app.api.namesPersonaToken(app.kept())).toBe(false)
        expect(ownerToken()).toBeNull()
    })

    it("does not open the role again when a new token arrives after leaving", async () => {
        await enter("MEMBER_1")
        await app.go("/my")
        sleep(16 * MINUTE)
        const release = app.api.hold(ENTER_CALL)
        const from = mark()
        await app.go("/")
        expect(enters(from)).toHaveLength(1)
        await leave()
        release()
        await settle()
        await run(5_000)
        expect(app.api.sent.slice(app.api.sent.indexOf(enters(from)[0])).filter(({ token }) => app.api.isPersonaToken(token))).toEqual([])
        await app.load("/my")
        expectShown("OWNER")
        expect(app.has(LEAVE)).toBe(false)
        expectOwnerSignedIn()
        expect(app.api.namesPersonaToken(app.kept())).toBe(false)
    })

    it("resets as the owner, then enters with a new token and none of the old data", async () => {
        await enter("MEMBER_1")
        await app.go("/my")
        const old = asked().at(-1)!.token
        const { default: profile } = await import("@/lib/api/profile/profileApiClient")
        await profile.updateMe({ nickname: "초기화전닉" })
        await app.go("/")
        await app.go("/my")
        expect(app.text()).toContain("초기화전닉")
        await leave()

        await app.load(PANEL)
        await reset()
        expectOwnerSignedIn()

        const from = mark()
        await enter("MEMBER_1")
        await app.go("/my")
        expectShown("MEMBER_1")
        expect(app.text()).not.toContain("초기화전닉")
        expect(app.api.sent.slice(from).filter(({ token }) => token === old)).toEqual([])
    })
})
