/**
 * Conversation history sent with POST /api/ai/supplement-chat as `history`.
 * Contract: docs/ops/golden-examples/supplement-chat.request.golden.json.
 */

/** The AI server keeps at most 12 turns; that is the window sent. */
export const SUPPLEMENT_HISTORY_MAX_TURNS = 12
export const SUPPLEMENT_HISTORY_MAX_CONTENT_CHARS = 500
export const WELCOME_MESSAGE_ID = "welcome"

export interface SupplementHistoryTurn {
    role: "user" | "assistant"
    content: string
}

export interface ChatMessageLike {
    id: string
    role: "user" | "ai"
    content: string
    isError?: boolean
}

function isRealTurn(message: ChatMessageLike): boolean {
    return message.id !== WELCOME_MESSAGE_ID && !message.isError
}

/**
 * Last real turns before the current question: no welcome message or error bubbles.
 * `excludeIds` drops messages the caller is removing in the same update (e.g. the failed question on resend).
 * A user question whose answer failed is kept: it is still something the user asked.
 */
export function buildSupplementHistory(
    messages: readonly ChatMessageLike[],
    excludeIds: readonly (string | undefined)[] = [],
): SupplementHistoryTurn[] {
    const excluded = new Set(excludeIds.filter((id): id is string => Boolean(id)))
    const turns: SupplementHistoryTurn[] = []
    for (const message of messages) {
        if (excluded.has(message.id) || !isRealTurn(message)) continue
        const content = message.content.trim().slice(0, SUPPLEMENT_HISTORY_MAX_CONTENT_CHARS)
        if (!content) continue
        turns.push({ role: message.role === "ai" ? "assistant" : "user", content })
    }
    // Over the window, drop the oldest assistant answers first: the server's follow-up rule reads only
    // user turns, so a long chain of follow-ups ("그럼 언제?", "공복에는?", ...) keeps the ingredient.
    while (turns.length > SUPPLEMENT_HISTORY_MAX_TURNS) {
        const oldestAnswer = turns.findIndex((turn) => turn.role === "assistant")
        turns.splice(oldestAnswer >= 0 ? oldestAnswer : 0, 1)
    }
    return turns
}
