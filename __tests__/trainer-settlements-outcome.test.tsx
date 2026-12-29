import type { ReactNode } from "react"
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest"
import SettlementsClient from "@/app/trainer/settlements/SettlementsClient"
import { createSettlementStore } from "@/app/trainer/settlements/settlementStore"
import { bodiesOf, button, buttons, countOf, held, installDom, inTurn, local, ME, mount, press, resetServer, server, settle, status, text, timeout, TOKEN, unmount } from "./flow-harness"
import {
    afterLesson1,
    fails,
    focused,
    goTo,
    LABEL_1,
    LABEL_2,
    LESSON_1,
    LESSON_2,
    LESSONS,
    lessonsOf,
    LINK_A,
    LINK_B,
    linkA,
    linkB,
    LIST,
    one,
    OTHER_TOKEN,
    outcomeOf,
    page,
    past,
    resetPage,
    row,
    serveSettlements,
    sheet,
    showsNothing,
    startAt,
    tab,
    writes,
} from "./settlement-fixtures"

/* Recording a result that nobody can correct: confirmed, once, for the right link, and never reported as done without an answer. */

const auth = vi.hoisted(() => ({ token: null as string | null, isLoading: false, logout: vi.fn() }))
vi.mock("next/navigation", () => ({ useRouter: () => ({ push: () => {}, replace: () => {}, back: () => {} }), notFound: () => {} }))
vi.mock("next/link", () => ({ default: ({ href, children }: { href: string; children: ReactNode }) => <a href={href}>{children}</a> }))
vi.mock("sonner", () => ({ toast: Object.assign(vi.fn(), { error: vi.fn() }) }))
vi.mock("@/store/authStore", () => ({
    useAuthStore: Object.assign((selector: (state: typeof auth) => unknown) => selector(auth), { getState: () => auth }),
}))

const POST = outcomeOf(LINK_A, LESSON_1)
const POST_2 = outcomeOf(LINK_A, LESSON_2)
const COMPLETE = `${LABEL_1} 완료로 기록`
const NO_SHOW = `${LABEL_1} 불참으로 기록`
const COMPLETE_2 = `${LABEL_2} 완료로 기록`
const CHECK = "같은 요청으로 결과 확인"
const RETRY = "같은 요청 다시 보내기"
const BUSY = status(409, { code: "TRAINER_PT_BUSY" })
const UUID = /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/

/** From now on the server has the result. */
function serveRecorded(outcome = "COMPLETED", over: object = {}) {
    server[one(LINK_A)] = () => afterLesson1(over)
    server[LIST] = () => page(afterLesson1(over), linkB())
    server[lessonsOf(LINK_A)] = () => past(outcome, null)
}
/** The answer to a POST, after which reads agree with it. */
const recorded = () => {
    serveRecorded()
    return afterLesson1()
}
async function openLink() {
    startAt(`#link=${LINK_A}`)
    await mount(<SettlementsClient />)
}
async function complete(times = 1) {
    await press(COMPLETE)
    await press("완료로 기록", times)
}

beforeAll(installDom)
afterAll(() => vi.unstubAllGlobals())
beforeEach(() => {
    resetServer()
    vi.stubEnv("NEXT_PUBLIC_TRAINER_PT_ENABLED", "true")
    vi.stubEnv("NEXT_PUBLIC_TRAINER_PT_SESSIONS_ENABLED", "true")
    auth.token = TOKEN
    resetPage()
    serveSettlements("TRAINER")
    server[POST] = recorded
})
afterEach(async () => {
    await unmount()
    vi.restoreAllMocks()
    vi.unstubAllEnvs()
})

describe("the confirmation", () => {
    it("names the link and lesson in full and says that it is final, before anything is sent", async () => {
        await openLink()
        await press(COMPLETE)
        expect(sheet()).toMatch(/완료로 기록할까요\?.*하늘 \(비활성\).*연결번호a1b2c3/)
        expect(sheet()).toContain(`수업 일시${LABEL_1}`)
        expect(sheet()).toContain("연결 시작2026년 6월 1일 오전 9:00")
        expect(sheet()).toContain("비활성 전환2026년 12월 29일 오전 9:30")
        expect(sheet()).toContain("고치거나 취소할 수 없어요")
        expect(sheet()).not.toContain("d4e5f6")
        expect(writes()).toEqual([])
    })

    it("tells a link with the same name apart", async () => {
        server[one(LINK_B)] = () => linkB({ unprocessed: [{ ...LESSONS[0], linkId: LINK_B, date: "2025-05-19" }], unprocessedCount: 1 })
        await openLink()
        await goTo(LINK_B)
        await press("2025년 5월 19일 (월) 10:00~11:00 불참으로 기록")
        expect(sheet()).toMatch(/하늘 \(종료\).*연결번호d4e5f6.*2025년 5월 19일.*연결 시작2025년 1월 2일/)
        expect(sheet()).not.toContain("a1b2c3")
    })

    it("sends nothing when it is closed", async () => {
        await openLink()
        await press(COMPLETE)
        // The sheet has two: the cross and the button.
        expect(buttons("닫기")).toHaveLength(2)
        await goTo(LINK_B)
        expect(sheet()).toBeNull()
        expect(writes()).toEqual([])
    })

    it("closes without sending when the figures change under it", async () => {
        const late = held()
        server[one(LINK_A)] = late.answer
        await mount(<SettlementsClient />)
        await goTo(LINK_A)
        // The list already had the figures, so the lesson can be chosen while the link is read again.
        await press(COMPLETE)
        late.resolve(afterLesson1())
        await settle()
        expect(sheet()).toBeNull()
        expect(text()).toContain("확인하는 동안 내역이 바뀌어 보내지 않았어요")
        expect(writes()).toEqual([])
    })
})

describe("a recorded result", () => {
    it("is sent once for a double press, with exactly the agreed body", async () => {
        await openLink()
        await complete(2)
        expect(bodiesOf(POST)).toEqual([{ version: 4, requestId: expect.stringMatching(UUID), appointmentVersion: 2, outcome: "COMPLETED" }])
        expect(writes()).toHaveLength(1)
    })

    it("shows what the server answered: the notice, the link, its row and the lessons", async () => {
        await openLink()
        await complete()
        expect(sheet()).toBeNull()
        expect(focused().textContent).toBe(`하늘, 연결번호 a1b2c3${LABEL_1} 수업을 완료로 기록했어요. 남은 횟수는 6회예요.`)
        expect(text()).toContain("남음6회")
        expect(row(LINK_A)).toMatch(/결과 미입력 1건.*남은 횟수6회/)
        expect(text()).toContain(`지난 수업${LABEL_1}완료`)
        expect(buttons(COMPLETE)).toEqual([])
        expect(button(COMPLETE_2).disabled).toBe(false)
    })

    it("uses the new version and a new request id for the next lesson", async () => {
        server[POST_2] = () => afterLesson1({ version: 6, unprocessed: [], unprocessedCount: 0 })
        await openLink()
        await complete()
        await press(`${LABEL_2} 불참으로 기록`)
        await press("불참으로 기록")
        const [first] = bodiesOf(POST) as { requestId: string }[]
        const [second] = bodiesOf(POST_2) as { requestId: string }[]
        expect(second).toMatchObject({ version: 5, appointmentVersion: 5, outcome: "NO_SHOW" })
        expect(second.requestId).not.toBe(first.requestId)
    })

    it("is not undone by a read that started before it", async () => {
        const late = held()
        server[one(LINK_A)] = late.answer
        await mount(<SettlementsClient />)
        await goTo(LINK_A)
        await complete()
        late.resolve(linkA())
        await settle()
        expect(text()).toContain("남음6회")
    })
})

describe("the remaining count", () => {
    it("closes 완료 at zero with the reason, and leaves 불참", async () => {
        serveRecorded("COMPLETED", { version: 4, remaining: 0, unprocessed: LESSONS, unprocessedCount: 2 })
        server[POST] = () => afterLesson1({ remaining: 0 })
        await openLink()
        expect([button(COMPLETE).disabled, button(NO_SHOW).disabled]).toEqual([true, false])
        expect(button(COMPLETE).getAttribute("aria-describedby")).toBe("settlement-empty")
        expect(text()).toContain("남은 횟수가 없어 완료로 기록할 수 없어요")
        await press(NO_SHOW)
        expect(sheet()).toContain("남은 횟수는 그대로예요")
        await press("불참으로 기록")
        expect(bodiesOf(POST)).toMatchObject([{ outcome: "NO_SHOW" }])
    })

    it("allows 완료 without a registration and says that nothing is deducted", async () => {
        server[one(LINK_A)] = () => linkA({ registered: null, remaining: null, deducted: 0 })
        server[POST] = () => afterLesson1({ registered: null, remaining: null, deducted: 0 })
        await openLink()
        expect(text()).toContain("남음미등록등록미등록")
        await press(COMPLETE)
        expect(sheet()).toContain("차감 없이 완료 기록만 남아요")
        await press("완료로 기록")
        expect(text()).toContain(`${LABEL_1} 수업을 완료로 기록했어요.`)
        expect(text()).not.toContain("남은 횟수는 0회")
    })
})

describe("an answer that never came", () => {
    it("is not called a success, blocks other results and is settled by the same request", async () => {
        server[POST] = inTurn(timeout(), afterLesson1())
        await openLink()
        await complete()
        expect(text()).toContain("이미 기록됐을 수 있으니")
        expect(text()).not.toContain("기록했어요")
        expect([COMPLETE, NO_SHOW, COMPLETE_2].map((label) => button(label).disabled)).toEqual([true, true, true])
        // Somebody else raised the version in the meantime. The replay must not take it over.
        server[one(LINK_A)] = () => linkA({ version: 8 })
        await press("PT 정산 새로고침")
        serveRecorded("COMPLETED", { version: 9 })
        await press(CHECK, 2)
        const bodies = bodiesOf(POST)
        expect(bodies).toHaveLength(2)
        expect(bodies[1]).toEqual(bodies[0])
        expect(text()).toContain("완료로 기록했어요")
        expect(buttons(CHECK)).toEqual([])
    })

    it("stays on screen, with its link, for another link and after a hidden tab", async () => {
        server[POST] = fails(timeout())
        await openLink()
        await complete()
        await goTo(LINK_B)
        expect(text()).toContain(`하늘, 연결번호 a1b2c3${LABEL_1} 수업을 완료로 기록`)
        await tab("hidden")
        expect(text()).toContain(`회원, 연결번호 a1b2c3${LABEL_1}`)
        await tab("visible")
        await goTo(null)
        expect(button(CHECK).disabled).toBe(false)
        expect(buttons("기록하지 않기")).toEqual([])
    })

    it.each([
        ["COMPLETED", "완료로 기록된 것을 확인했어요"],
        ["NO_SHOW", "이미 불참으로 기록돼 있어요. 이번 요청은 반영되지 않았어요"],
    ])("is settled without another request when the lessons show %s", async (outcome, message) => {
        server[POST] = () => {
            serveRecorded(outcome)
            throw timeout()
        }
        await openLink()
        await complete()
        expect(text()).toContain(message)
        expect(buttons(CHECK)).toEqual([])
        expect(countOf(POST)).toBe(1)
        expect(button(COMPLETE_2).disabled).toBe(false)
    })

    it("reads the figures again when only the lessons already show the result", async () => {
        server[POST] = () => {
            serveRecorded()
            // The server recorded it between the two reads that follow.
            server[one(LINK_A)] = inTurn(linkA(), afterLesson1())
            throw timeout()
        }
        await openLink()
        await complete()
        expect(text()).toContain("완료로 기록된 것을 확인했어요")
        expect(text()).toContain("남음6회")
        expect(buttons(COMPLETE)).toEqual([])
    })

    it("counts an answer that still waits for the result, or is about somebody else, as no answer", async () => {
        server[POST] = inTurn(linkA({ version: 5 }), { ...afterLesson1(), applicationId: linkB().applicationId }, linkB())
        await openLink()
        await complete()
        await press(CHECK)
        await press(CHECK)
        expect(text()).not.toContain("기록했어요")
        expect(button(CHECK).disabled).toBe(false)
        expect(new Set(bodiesOf(POST).map((body) => JSON.stringify(body))).size).toBe(1)
    })

    it("does not claim that a refused replay saved nothing", async () => {
        server[POST] = inTurn(timeout(), status(409))
        await openLink()
        await complete()
        await press(CHECK)
        expect(text()).toContain("이미 기록됐는지 지난 수업에서 먼저 확인해 주세요")
        expect(buttons(CHECK)).toEqual([])
    })

    it.each([
        ["busy", BUSY],
        ["rate limit", status(429)],
    ])("is still open after a %s", async (_, error) => {
        server[POST] = inTurn(timeout(), error)
        await openLink()
        await complete()
        await press(CHECK)
        expect(text()).toContain("결과는 아직 확인하지 못했어요")
        // It may be saved, so it cannot be given up.
        expect([buttons(CHECK).length, buttons("기록하지 않기").length]).toEqual([1, 0])
    })

    it("says so when the link can no longer be read", async () => {
        server[POST] = fails(timeout())
        await openLink()
        await complete()
        server[one(LINK_A)] = fails(status(404))
        server[LIST] = () => page(linkB())
        await press("PT 정산 새로고침")
        expect(text()).toContain("앞서 보낸 기록이 저장됐는지 확인하지 못했어요")
        expect(buttons(CHECK)).toEqual([])
    })
})

describe("a busy server", () => {
    it("saved nothing, and gets the same request again", async () => {
        server[POST] = inTurn(BUSY, BUSY, afterLesson1())
        await openLink()
        await complete()
        expect(text()).toContain("아직 기록하지 않았어요")
        await press(RETRY)
        await press(RETRY)
        const bodies = bodiesOf(POST)
        expect([bodies.length, new Set(bodies.map((body) => JSON.stringify(body))).size]).toEqual([3, 1])
        expect(text()).toContain("완료로 기록했어요")
    })

    it("lets the trainer give up, and a later press is a new request", async () => {
        server[POST] = inTurn(BUSY, afterLesson1())
        await openLink()
        await complete()
        await press("기록하지 않기")
        expect(buttons(RETRY)).toEqual([])
        await complete()
        const [first, second] = bodiesOf(POST) as { requestId: string }[]
        expect(second.requestId).not.toBe(first.requestId)
    })
})

describe("a refused result", () => {
    it("reads everything again after a conflict and keeps no request", async () => {
        server[POST] = () => {
            serveRecorded("NO_SHOW")
            throw status(409)
        }
        await openLink()
        await complete()
        expect(text()).toContain("기록하지 않았어요. 최신 내용을 확인해 주세요")
        expect(text()).toContain(`${LABEL_1}불참`)
        expect([buttons(CHECK).length, buttons(RETRY).length, countOf(POST)]).toEqual([0, 0, 1])
    })

    it("drops the link on a 404 and keeps the others", async () => {
        server[POST] = fails(status(404))
        server[LIST] = inTurn(page(linkA(), linkB()), page(linkB()))
        await openLink()
        await complete()
        expect(text()).toContain("이 연결의 정산은 볼 수 없어요")
        expect(text()).not.toContain("남음")
        expect(row(LINK_B)).toContain("하늘")
    })

    it("drops everything on a 403", async () => {
        server[POST] = fails(status(403))
        await openLink()
        await complete()
        expect(text()).toContain("PT 정산을 닫았어요")
        expect(showsNothing()).toBe(true)
    })

    it.each([
        ["somebody else signed in", OTHER_TOKEN],
        ["the account signed out", null],
    ])("tells nobody about a result when %s on the way", async (_, token) => {
        const late = held()
        server[POST] = late.answer
        await openLink()
        await complete()
        local.set("auth-storage", JSON.stringify({ state: { token } }))
        late.resolve(afterLesson1())
        await settle()
        expect(text()).toContain("로그인한 계정이 바뀌었어요")
        expect(text()).not.toContain("완료로 기록했어요")
        expect(showsNothing()).toBe(true)
    })
})

describe("while a result is on its way", () => {
    it("reads nothing, and catches up with the link that was opened meanwhile", async () => {
        const late = held()
        server[POST] = late.answer
        await openLink()
        await complete()
        await goTo(LINK_B)
        expect(countOf(one(LINK_B))).toBe(0)
        late.resolve(recorded())
        await settle()
        expect(text()).toContain("하늘, 연결번호 a1b2c3")
        expect(text()).toContain("남음1회")
        expect(row(LINK_A)).toContain("남은 횟수6회")
        expect(countOf(one(LINK_B))).toBe(1)
    })

    it("reports it after the tab was hidden, without showing figures there", async () => {
        const late = held()
        server[POST] = late.answer
        await openLink()
        await complete()
        await tab("hidden")
        late.resolve(recorded())
        await settle()
        expect(text()).not.toContain("남음")
        await tab("visible")
        expect(text()).toContain("완료로 기록했어요")
        expect(text()).toContain("남음6회")
        expect(countOf(POST)).toBe(1)
    })
})

describe("the store itself", () => {
    const start = async (role: "MEMBER" | "TRAINER") => {
        const store = createSettlementStore(ME, role)
        const stop = store.start()
        store.open(LINK_A)
        await settle()
        return { store, stop }
    }

    it("has no way for a member to record", async () => {
        const { store, stop } = await start("MEMBER")
        expect(store.getState().detail?.settlement?.remaining).toBe(7)
        store.ask(LESSON_1, "COMPLETED")
        expect(store.getState().confirm).toBeNull()
        await store.confirm()
        await store.resolve()
        expect(writes()).toEqual([])
        stop()
    })

    it("asks only about lessons that wait for a result, and never for 완료 without sessions", async () => {
        server[one(LINK_A)] = () => linkA({ remaining: 0 })
        const { store, stop } = await start("TRAINER")
        store.ask("0b8f2f60-9d8e-4c33-8f0e-5a1c7e2d0c09", "NO_SHOW")
        store.ask(LESSON_1, "COMPLETED")
        expect(store.getState().confirm).toBeNull()
        store.ask(LESSON_1, "NO_SHOW")
        expect(store.getState().confirm).toMatchObject({ lesson: { id: LESSON_1 }, outcome: "NO_SHOW" })
        stop()
    })

    it("reports to nobody after the screen is gone", async () => {
        const late = held()
        server[POST] = late.answer
        const { store, stop } = await start("TRAINER")
        store.ask(LESSON_1, "COMPLETED")
        const done = store.confirm()
        await settle()
        stop()
        late.resolve(afterLesson1())
        await done
        expect(store.getState().notice).toBeNull()
    })
})
