import { existsSync, readFileSync } from "node:fs"
import { resolve } from "node:path"
import { describe, expect, it } from "vitest"
import {
    buildSupplementHistory,
    SUPPLEMENT_HISTORY_MAX_CONTENT_CHARS,
    SUPPLEMENT_HISTORY_MAX_TURNS,
    WELCOME_MESSAGE_ID,
    type ChatMessageLike,
    type SupplementHistoryTurn,
} from "@/utils/supplementHistory"

const welcome: ChatMessageLike = { id: WELCOME_MESSAGE_ID, role: "ai", content: "복용 정보와 주의사항을 참고용으로 정리해 줘요." }

describe("buildSupplementHistory", () => {
    it("returns an empty history for a fresh chat", () => {
        expect(buildSupplementHistory([welcome])).toEqual([])
        expect(buildSupplementHistory([])).toEqual([])
    })

    it("maps roles and keeps real turns in order", () => {
        const history = buildSupplementHistory([
            welcome,
            { id: "1", role: "user", content: "  마그네슘 먹어도 돼?  " },
            { id: "2", role: "ai", content: "저녁에 먹는 경우가 많아요." },
        ])
        expect(history).toEqual([
            { role: "user", content: "마그네슘 먹어도 돼?" },
            { role: "assistant", content: "저녁에 먹는 경우가 많아요." },
        ])
    })

    it("drops error bubbles but keeps the question that failed", () => {
        const history = buildSupplementHistory([
            { id: "1", role: "user", content: "철분 언제 먹어요?" },
            { id: "2", role: "ai", content: "응답이 늦어요. 다시 보내 주세요.", isError: true },
            { id: "3", role: "user", content: "크레아틴은요?" },
        ])
        expect(history).toEqual([
            { role: "user", content: "철분 언제 먹어요?" },
            { role: "user", content: "크레아틴은요?" },
        ])
    })

    it("excludes the resent question and its error bubble on 다시 보내기", () => {
        const messages: ChatMessageLike[] = [
            welcome,
            { id: "1", role: "user", content: "마그네슘 먹어도 돼?" },
            { id: "2", role: "ai", content: "네, 저녁에 많이 먹어요." },
            { id: "3", role: "user", content: "그럼 몇 시에 먹어요?" },
            { id: "4", role: "ai", content: "연결이 끊겼어요.", isError: true },
        ]
        expect(buildSupplementHistory(messages, ["4", "3"])).toEqual([
            { role: "user", content: "마그네슘 먹어도 돼?" },
            { role: "assistant", content: "네, 저녁에 많이 먹어요." },
        ])
    })

    it("keeps at most 12 turns, each trimmed to 500 chars, and skips empty ones", () => {
        const messages: ChatMessageLike[] = Array.from({ length: 16 }, (_, i) => ({
            id: String(i),
            role: i % 2 === 0 ? "user" : "ai",
            content: i === 15 ? "가".repeat(900) : `turn ${i}`,
        }))
        messages.push({ id: "blank", role: "user", content: "   " })
        const history = buildSupplementHistory(messages)
        expect(history).toHaveLength(SUPPLEMENT_HISTORY_MAX_TURNS)
        // the 4 oldest assistant answers go first, so every user turn is still there
        expect(history.filter((t) => t.role === "user")).toHaveLength(8)
        expect(history[0]).toEqual({ role: "user", content: "turn 0" })
        expect(history.at(-1)?.content).toHaveLength(SUPPLEMENT_HISTORY_MAX_CONTENT_CHARS)
    })

    it("keeps the first ingredient question through a long chain of follow-ups", () => {
        const messages: ChatMessageLike[] = [
            { id: "u0", role: "user", content: "마그네슘 먹어도 돼?" },
            { id: "a0", role: "ai", content: "답변 0" },
        ]
        for (let i = 1; i <= 7; i++) {
            messages.push({ id: `u${i}`, role: "user", content: `후속 질문 ${i}?` })
            messages.push({ id: `a${i}`, role: "ai", content: `답변 ${i}` })
        }
        const history = buildSupplementHistory(messages)
        expect(history.length).toBeLessThanOrEqual(SUPPLEMENT_HISTORY_MAX_TURNS)
        expect(history[0]).toEqual({ role: "user", content: "마그네슘 먹어도 돼?" })
    })
})

describe("supplement-chat golden request", () => {
    const local = readFileSync(resolve(__dirname, "../../docs/ops/golden-examples/supplement-chat.request.golden.json"), "utf8")
    const rootPath = resolve(__dirname, "../../../docs/ops/golden-examples/supplement-chat.request.golden.json")

    // Skipped when the frontend is checked out without the root workspace.
    it.skipIf(!existsSync(rootPath))("frontend-local copy matches the root pack", () => {
        expect(local).toBe(readFileSync(rootPath, "utf8"))
    })

    it("uses the request shape the page sends", () => {
        const golden = JSON.parse(local) as { question: unknown; history: SupplementHistoryTurn[] }
        expect(typeof golden.question).toBe("string")
        expect(golden.history.length).toBeLessThanOrEqual(SUPPLEMENT_HISTORY_MAX_TURNS)
        for (const turn of golden.history) {
            expect(["user", "assistant"]).toContain(turn.role)
            expect(turn.content.length).toBeLessThanOrEqual(SUPPLEMENT_HISTORY_MAX_CONTENT_CHARS)
        }
    })
})
