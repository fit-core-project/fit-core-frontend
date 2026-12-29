import { tabStorage } from "@/lib/persona/storage"
import type { RequestOutcome } from "@/utils/requestOutcome"

/** Per-tab supplement chat history (sessionStorage): survives a refresh, not a new tab. */
export const SUPPLEMENT_CHAT_STORAGE_KEY = "fitcore_supplement_chat_v1"
/** The question being written. It can name a medicine too, so it lives and ends with the chat. */
export const SUPPLEMENT_INPUT_STORAGE_KEY = "fitcore_supplement_input_v1"
const MAX_STORED_MESSAGES = 60

export const MEDICAL_DISCLAIMER = "의료 조언이 아니며, 복용 전 의사·약사와 상담하세요"

export interface StoredChatMessage {
    id: string
    role: "user" | "ai"
    content: string
    caution?: string | null
    sources?: unknown[]
    mode?: "full" | "degraded" | "fallback"
    fallbackReason?: string
    /** Set on an error bubble: the question to resend. */
    retryText?: string
    isError?: boolean
    /** Set on an error bubble: whether its question may have been counted. Missing on older chats. */
    outcome?: RequestOutcome
}

function isStoredMessage(value: unknown): value is StoredChatMessage {
    if (!value || typeof value !== "object") return false
    const m = value as Record<string, unknown>
    return typeof m.id === "string" && (m.role === "user" || m.role === "ai") && typeof m.content === "string"
}

export function parseStoredChat(raw: string | null): StoredChatMessage[] | null {
    if (!raw) return null
    try {
        const parsed: unknown = JSON.parse(raw)
        if (!Array.isArray(parsed)) return null
        const messages = parsed.filter(isStoredMessage)
        return messages.length > 0 ? messages : null
    } catch {
        return null
    }
}

export function loadSupplementChat(): StoredChatMessage[] | null {
    if (typeof window === "undefined") return null
    try {
        return parseStoredChat(tabStorage().getItem(SUPPLEMENT_CHAT_STORAGE_KEY))
    } catch {
        return null
    }
}

/** An empty chat leaves nothing behind. The question being written is kept separately. */
export function saveSupplementChat(messages: StoredChatMessage[]): void {
    if (typeof window === "undefined") return
    try {
        if (messages.length === 0) tabStorage().removeItem(SUPPLEMENT_CHAT_STORAGE_KEY)
        else tabStorage().setItem(SUPPLEMENT_CHAT_STORAGE_KEY, JSON.stringify(messages.slice(-MAX_STORED_MESSAGES)))
    } catch {
        // storage full or blocked: history just won't survive a refresh
    }
}

export function loadSupplementInput(): string {
    if (typeof window === "undefined") return ""
    try {
        return tabStorage().getItem(SUPPLEMENT_INPUT_STORAGE_KEY) ?? ""
    } catch {
        return ""
    }
}

export function saveSupplementInput(text: string): void {
    if (typeof window === "undefined") return
    try {
        if (text.trim()) tabStorage().setItem(SUPPLEMENT_INPUT_STORAGE_KEY, text)
        else tabStorage().removeItem(SUPPLEMENT_INPUT_STORAGE_KEY)
    } catch {
        // storage full or blocked: the question just won't survive leaving the page
    }
}

/**
 * Removes the stored chat and the question being written. Besides "새 대화", the auth store calls this on
 * logout, withdrawal and account switch: both can hold health information (medication questions).
 */
export function clearSupplementChat(storage?: Pick<Storage, "removeItem">): void {
    let target = storage
    if (!target) {
        if (typeof window === "undefined") return
        try {
            target = tabStorage()
        } catch {
            return
        }
    }
    try {
        target.removeItem(SUPPLEMENT_CHAT_STORAGE_KEY)
        target.removeItem(SUPPLEMENT_INPUT_STORAGE_KEY)
    } catch {
        // ignore
    }
}
