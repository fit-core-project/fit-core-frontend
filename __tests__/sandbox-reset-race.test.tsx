import { act } from "react"
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest"
import type { SandboxFrame as Frame } from "@/app/admin/sandbox/_components/SandboxFrame"
import type { SandboxHome as Home } from "@/app/admin/sandbox/_components/SandboxHome"
import { openPersonaSession, type OwnerLogin } from "@/app/admin/sandbox/_lib/sandboxSession"
import { BASE, budget, deferred, me, READY, sandboxServer, type Reply, type Sent } from "./admin-sandbox-server"
import { all, button, check, click, dialog, FakeElement, installDom, mount, names, OWNER, press, screen, settle, signIn } from "./sandbox-pt-dom"

/*
 * CONTRACT.md section 6: a request that was already running as a persona can save its result just after a reset. So a reset
 * and a change of role wait for every write of this screen, its checks included. All data is synthetic.
 */
const ME = "GET /api/trainer/me"
const MEMBERS = "GET /api/trainer/members"
const BUDGET = "GET /api/trainer/ai-budget/me"
const CODE = "POST /api/trainer/members/code"
const GENERATE = "POST /api/routines/generate"
const RESET = "POST /api/v1/admin/sandbox/reset"

const ISSUE = "참여 코드 만들기"
const ASK_RESET = "테스트 데이터 초기화"
const TICK = "테스트 데이터만 지우는 것을 확인했어요"
const EXIT_NOTE = "지금 테스트를 종료해도 이미 보낸 요청은 서버에서 계속 처리될 수 있어요."
const WAIT_NOTE = "보낸 요청을 아직 처리하고 있어요. 끝난 뒤 초기화를 눌러 주세요."

const { storage } = installDom()
// Changing the tab asks where the tabs are, which this DOM cannot tell. They are at the top.
Object.assign(FakeElement.prototype, { getBoundingClientRect: () => ({ top: 0 }) })
let SandboxFrame: typeof Frame
let SandboxHome: typeof Home
let server: ReturnType<typeof sandboxServer>

beforeAll(async () => {
    vi.stubEnv("NEXT_PUBLIC_BASE_URL", BASE)
    vi.stubEnv("NEXT_PUBLIC_API_BASE_URL", "")
    SandboxFrame = (await import("@/app/admin/sandbox/_components/SandboxFrame")).SandboxFrame
    SandboxHome = (await import("@/app/admin/sandbox/_components/SandboxHome")).SandboxHome
})
afterAll(() => vi.unstubAllEnvs())
beforeEach(() => {
    server = sandboxServer()
    vi.stubGlobal("fetch", server.fetch)
    signIn()
})
afterEach(() => expect([...storage.keys()]).toEqual(["auth-storage"]))

const open = (owner: OwnerLogin = OWNER) =>
    mount(
        <SandboxFrame>
            <SandboxHome owner={owner} />
        </SandboxFrame>,
    )
async function openTrainer() {
    await open()
    await press("트레이너")
    await press("연결")
}

/** Holds one request until `answer`, and lets go of it when the browser cancels it, as fetch does. */
function hold(call: string) {
    const late = deferred<Reply>()
    server.on(call, ({ init }) =>
        Promise.race([late.promise, new Promise<never>((_, fail) => init.signal!.addEventListener("abort", () => fail(new Error("aborted"))))]),
    )
    return async (reply: Reply) => {
        late.resolve(reply)
        await settle()
    }
}
const count = (call: string) => server.calls().filter((item) => item === call).length
const last = (call: string): Sent => server.sent.filter((item) => item.call === call).at(-1)!
const chips = () => ["트레이너", "회원 1", "회원 2"].map((name) => button(name))
const locks = () => [...chips(), button(ASK_RESET)].map((el) => el.disabled)
const LOCKED = [true, true, true, true]
const OPEN = [false, false, false, false]
const role = () => chips().find((el) => el.getAttribute("aria-pressed") === "true")?.textContent ?? null

describe("while a persona's write is pending", () => {
    it("locks the roles and the reset from the check before the write until its answer", async () => {
        await openTrainer()
        expect(locks()).toEqual(OPEN)
        expect(screen()).not.toContain(EXIT_NOTE)

        const answerCheck = hold(ME)
        const answerWrite = hold(CODE)
        await press(ISSUE)
        expect(count(CODE)).toBe(0)
        expect(locks()).toEqual(LOCKED)
        expect(screen()).toContain(EXIT_NOTE)

        await answerCheck({ body: me("TRAINER") })
        expect(count(CODE)).toBe(1)
        expect(locks()).toEqual(LOCKED)

        await answerWrite({ body: { code: "SYNTHETIC-CODE", expiresAt: "2026-12-30T03:00:00Z" } })
        expect(screen()).toContain("SYNTHETIC-CODE")
        expect(locks()).toEqual(OPEN)
        expect(screen()).not.toContain(EXIT_NOTE)
    })

    it.each<[string, string, Reply]>([
        ["the check fails", ME, { status: 500 }],
        ["the write is refused", CODE, { status: 409, body: { code: "CONFLICT" } }],
        ["the write is answered with something else", CODE, { body: {} }],
    ])("unlocks when %s", async (_name, call, reply) => {
        await openTrainer()
        const answer = hold(call)
        await press(ISSUE)
        expect(locks()).toEqual(LOCKED)
        await answer(reply)
        expect(locks()).toEqual(OPEN)
        expect(role()).toBe("트레이너")
    })

    it("unlocks when another answer closes the persona during the write", async () => {
        await openTrainer()
        hold(CODE)
        await press(ISSUE)
        server.on(MEMBERS, { status: 403 })
        await press("회원 목록과 정원 새로고침")
        expect(screen()).toContain("서버가 요청을 거절해 닫았어요")
        expect(role()).toBeNull()
        expect(locks()).toEqual(OPEN)
    })

    it("counts the allowance check before an AI routine, which is a read, as part of the write", async () => {
        await open()
        await press("회원 1")
        await press("루틴")
        await press("밀기")
        const answer = hold(BUDGET)
        await press("AI 루틴 만들기")
        expect(locks()).toEqual(LOCKED)
        await answer({ body: budget({ blockReason: "BUDGET_STOP" }) })
        expect(locks()).toEqual(OPEN)
        expect(count(GENERATE)).toBe(0)
    })

    it("does not lock for a read", async () => {
        await openTrainer()
        hold(MEMBERS)
        await press("회원 목록과 정원 새로고침")
        expect(locks()).toEqual(OPEN)
        await press("회원 1")
        expect(role()).toBe("회원 1")
    })
})

describe("the handlers check for themselves, because a press can come before the buttons are drawn as disabled", () => {
    it("keeps the role and the write when a role is pressed right after the write", async () => {
        await openTrainer()
        const answer = hold(CODE)
        const [issue, member] = [button(ISSUE), button("회원 1")]
        await act(async () => {
            click(issue)
            click(member)
        })
        await settle()
        expect(role()).toBe("트레이너")
        expect(last(CODE).init.signal!.aborted).toBe(false)
        await answer({ body: { code: "SYNTHETIC-CODE", expiresAt: "2026-12-30T03:00:00Z" } })
        expect(screen()).toContain("SYNTHETIC-CODE")
    })

    it("sends no reset when it is confirmed right after a write started, says why, and sends one afterwards", async () => {
        await openTrainer()
        const issue = button(ISSUE)
        await press(ASK_RESET)
        await check(TICK)
        const answer = hold(CODE)
        const confirm = button("초기화")
        await act(async () => {
            click(issue)
            click(confirm)
        })
        await settle()
        expect(count(CODE)).toBe(1)
        expect(count(RESET)).toBe(0)
        expect(dialog()).toContain(WAIT_NOTE)
        await press("초기화")
        expect(count(RESET)).toBe(0)

        await answer({ body: { code: "SYNTHETIC-CODE", expiresAt: "2026-12-30T03:00:00Z" } })
        expect(dialog()).not.toContain(WAIT_NOTE)
        await press("초기화")
        expect(count(RESET)).toBe(1)
        expect(screen()).toContain("처음 상태로 되돌렸어요")
    })

    it("opens no role during a reset, and closes the persona before the reset is sent", async () => {
        await openTrainer()
        hold(MEMBERS)
        await press("회원 목록과 정원 새로고침")
        const member = button("회원 1")
        await press(ASK_RESET)
        await check(TICK)
        const late = deferred<Reply>()
        let closedFirst: boolean | null = null
        server.on(RESET, () => {
            closedFirst = last(MEMBERS).init.signal!.aborted
            return late.promise
        })
        const confirm = button("초기화")
        await act(async () => {
            click(confirm)
            click(member)
        })
        await settle()
        expect(closedFirst).toBe(true)
        expect(server.asPersona().filter(({ persona }) => persona === "MEMBER_1")).toEqual([])
        late.resolve({ body: READY })
        await settle()
        expect(count(RESET)).toBe(1)
        expect(role()).toBeNull()
        expect(locks()).toEqual(OPEN)
    })
})

describe("what stays possible", () => {
    it("can always be left: the exit works during a write, and a write still in its check is never sent", async () => {
        await openTrainer()
        const answer = hold(ME)
        await press(ISSUE)
        expect(screen()).toContain(EXIT_NOTE)
        const [exit] = all("A")
        expect([exit.textContent, exit.getAttribute("href")]).toEqual(["테스트 종료", "/admin/accounts"])
        await act(async () => click(exit))
        await settle()
        expect(screen()).toContain("테스트를 끝냈어요")
        await answer({ body: me("TRAINER") })
        expect(count(CODE)).toBe(0)
    })

    it("asks to finish other tabs first, and says that a late result needs another reset", async () => {
        await open()
        await press(ASK_RESET)
        expect(dialog()).toContain("다른 탭에서도 테스트하고 있다면 저장이나 삭제가 끝난 뒤에 초기화해 주세요.")
        expect(dialog()).toContain("그런 내용이 남으면 한 번 더 초기화해 주세요.")
    })

    it("leaves no lock to the next login", async () => {
        await openTrainer()
        server.on(CODE, () => new Promise<Reply>(() => {}))
        await press(ISSUE)
        expect(locks()).toEqual(LOCKED)

        const accountId = "other@example.invalid"
        const encode = (value: unknown) => Buffer.from(JSON.stringify(value)).toString("base64url")
        const token = `${encode({ alg: "none" })}.${encode({ sub: accountId })}.sig`
        signIn(token)
        await open({ accountId, token })
        expect(names()).toContain(ASK_RESET)
        expect(locks()).toEqual(OPEN)
    })
})

describe("the session", () => {
    it("reports a write before its first request, and once when it settled, but no plain read and no refused path", async () => {
        const changes: number[] = []
        const late = deferred<unknown>()
        const send = vi.fn(() => late.promise)
        const session = openPersonaSession({ owner: OWNER, persona: "TRAINER", onClosed: () => {}, onWrite: (change) => changes.push(change), send })
        await expect(session.revokeLink("a/b")).rejects.toThrow("not allowed")
        const reads = Promise.allSettled([session.listMembers(), session.call("GET", "/api/trainer/links", (data) => data)])
        expect(changes).toEqual([])

        const write = session.revokeCode()
        expect(changes).toEqual([1])
        session.close()
        late.resolve(me("TRAINER"))
        await expect(write).rejects.toMatchObject({ name: "SandboxClosedError" })
        await reads
        expect(changes).toEqual([1, -1])
        // The list and one shared check. Neither the write nor the other read went out after the close.
        expect(send).toHaveBeenCalledTimes(2)
    })
})
