import type { ReactNode } from "react"
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest"
import SupplementChatPage from "@/app/ai_supplement/page"
import NutritionPage from "@/app/nutrition/page"
import HomePage from "@/app/page"
import { clearSupplementChat, SUPPLEMENT_CHAT_STORAGE_KEY, SUPPLEMENT_INPUT_STORAGE_KEY } from "@/utils/supplementChatStorage"
import { bodiesOf, buttons, countOf, fieldValue, held, installDom, mount, press, resetServer, server, session, text, TOKEN, type, unmount } from "./flow-harness"

/* A question being written is not lost by leaving, a conversation is not lost by one press, and neither outlives the account. */

const auth = vi.hoisted(() => ({ token: null as string | null, isLoading: false, user: null, logout: vi.fn() }))
vi.mock("next/navigation", () => ({ useRouter: () => ({ push: vi.fn(), back: vi.fn(), replace: vi.fn() }) }))
vi.mock("next/image", () => ({ default: () => null }))
vi.mock("next/link", () => ({ default: ({ href, children }: { href: string; children: ReactNode }) => <a href={href}>{children}</a> }))
vi.mock("sonner", () => ({ toast: Object.assign(vi.fn(), { success: vi.fn(), error: vi.fn(), warning: vi.fn(), info: vi.fn() }) }))
vi.mock("@/store/authStore", () => ({
    useAuthStore: Object.assign((selector: (state: typeof auth) => unknown) => selector(auth), { getState: () => auth }),
}))

const CHAT = "post /api/ai/supplement-chat"
const INPUT = "supplement-input"
const QUESTION = "마그네슘은 언제 먹어?"
const ERASED = "이전 대화를 지웠어요"

beforeAll(installDom)
afterAll(() => vi.unstubAllGlobals())
beforeEach(() => {
    resetServer()
    auth.token = TOKEN
    server[CHAT] = () => ({ answer: "식후에 드세요." })
})
afterEach(async () => {
    await unmount()
    vi.unstubAllEnvs()
    vi.restoreAllMocks()
})

async function ask(question = QUESTION) {
    await type(INPUT, question)
    await press("질문 보내기")
}

describe("a question being written", () => {
    it("is still there after leaving, and is not sent by coming back", async () => {
        await mount(<SupplementChatPage />)
        await type(INPUT, QUESTION)
        await unmount()
        await mount(<SupplementChatPage />)
        expect(fieldValue(INPUT)).toBe(QUESTION)
        expect(countOf(CHAT)).toBe(0)
    })

    it("is there next to an older conversation", async () => {
        await mount(<SupplementChatPage />)
        await ask()
        await type(INPUT, "공복에는?")
        await unmount()
        await mount(<SupplementChatPage />)
        expect(text()).toContain("식후에 드세요.")
        expect(fieldValue(INPUT)).toBe("공복에는?")
    })

    it("is forgotten once it is sent or taken back", async () => {
        await mount(<SupplementChatPage />)
        await type(INPUT, "비타민")
        expect(session.get(SUPPLEMENT_INPUT_STORAGE_KEY)).toBe("비타민")
        await type(INPUT, "")
        expect(session.has(SUPPLEMENT_INPUT_STORAGE_KEY)).toBe(false)
        await ask()
        expect(session.has(SUPPLEMENT_INPUT_STORAGE_KEY)).toBe(false)
    })

    it("ends with the chat on logout, withdrawal and an account switch", async () => {
        await mount(<SupplementChatPage />)
        await ask()
        await type(INPUT, "공복에는?")
        expect([session.has(SUPPLEMENT_CHAT_STORAGE_KEY), session.has(SUPPLEMENT_INPUT_STORAGE_KEY)]).toEqual([true, true])
        clearSupplementChat()
        await unmount()
        expect([session.has(SUPPLEMENT_CHAT_STORAGE_KEY), session.has(SUPPLEMENT_INPUT_STORAGE_KEY)]).toEqual([false, false])
    })
})

describe("a new conversation", () => {
    it("can be taken back until the next question", async () => {
        await mount(<SupplementChatPage />)
        await ask()
        await type(INPUT, "공복에는?")
        await press("새 대화")
        expect(text()).toContain(ERASED)
        expect(text()).not.toContain("식후에 드세요.")
        // Gone from the device at once, not only from the screen.
        expect([session.has(SUPPLEMENT_CHAT_STORAGE_KEY), session.has(SUPPLEMENT_INPUT_STORAGE_KEY)]).toEqual([false, false])

        await press("되돌리기")
        expect(text()).toContain("식후에 드세요.")
        expect(fieldValue(INPUT)).toBe("공복에는?")
        expect(text()).not.toContain(ERASED)
        expect(session.get(SUPPLEMENT_CHAT_STORAGE_KEY)).toContain("식후에 드세요.")

        await press("새 대화")
        await ask("오메가3는?")
        expect(buttons("되돌리기")).toHaveLength(0)
        // The erased conversation is not sent along either.
        expect(bodiesOf(CHAT).at(-1)).toEqual({ question: "오메가3는?", history: [] })
    })

    it("keeps what was typed since", async () => {
        await mount(<SupplementChatPage />)
        await ask()
        await press("새 대화")
        await type(INPUT, "오메가3는?")
        await press("되돌리기")
        expect(fieldValue(INPUT)).toBe("오메가3는?")
    })

    it("offers a question again whose answer it interrupted, without sending it", async () => {
        server[CHAT] = held().answer
        await mount(<SupplementChatPage />)
        await ask()
        await press("새 대화")
        await press("되돌리기")
        expect(text()).toContain("답변을 받기 전에 새 대화를 시작했어요")
        expect(countOf(CHAT)).toBe(1)
        server[CHAT] = () => ({ answer: "식후에 드세요." })
        await press("다시 보내기")
        expect(countOf(CHAT)).toBe(2)
        expect(text()).toContain("식후에 드세요.")
    })
})

describe("the way in", () => {
    it("is on the diet page and no longer on the home page", async () => {
        await mount(<NutritionPage />)
        expect(text()).toContain("영양제 코치")
        await unmount()
        await mount(<HomePage />)
        expect(text()).toContain("오늘의 운동")
        expect(text()).not.toContain("영양제 코치")
    })
})
