import { setTypeLabel } from "@/utils/displayLabels"
import type { PreviewSet } from "./contract"

/**
 * Drops whitespace and zero-width characters picked up when a code is pasted from a chat app.
 * Case is kept: the code format belongs to the server and may be case-sensitive.
 */
export function normalizeInviteCode(raw: string): string {
    return raw.replace(/[\s\u200B-\u200D\u2060\uFEFF]/g, "")
}

export const INVITE_CODE_MAX_LENGTH = 200

const KST_DATE_TIME = new Intl.DateTimeFormat("ko-KR", {
    timeZone: "Asia/Seoul",
    month: "long",
    day: "numeric",
    hour: "numeric",
    minute: "2-digit",
})
const KST_DATE = new Intl.DateTimeFormat("ko-KR", { timeZone: "Asia/Seoul", year: "numeric", month: "long", day: "numeric" })

export const formatKstDateTime = (iso: string): string => KST_DATE_TIME.format(new Date(iso))
export const formatKstDate = (iso: string): string => KST_DATE.format(new Date(iso))

const describeSet = (set: PreviewSet): string =>
    [`${set.targetReps}회`, set.targetRestSec > 0 ? `휴식 ${set.targetRestSec}초` : "휴식 없음"].join(" · ")

/** One line when every set is the same, otherwise one line per set so no difference is hidden. */
export function describeSets(sets: readonly PreviewSet[]): string[] {
    if (sets.length === 0) return ["세트 없음"]
    const lines = sets.map((set) => `${setTypeLabel(set.setType)} ${describeSet(set)}`)
    if (new Set(lines).size === 1) {
        const [first] = sets
        const type = setTypeLabel(first.setType)
        return [`${type === "본세트" ? "" : `${type} `}${sets.length}세트 · ${describeSet(first)}`]
    }
    return lines.map((line, index) => `${index + 1}세트 · ${line}`)
}

/** False when the clipboard is unavailable (plain HTTP, denied permission): the user copies by hand. */
export async function copyText(text: string): Promise<boolean> {
    try {
        await navigator.clipboard.writeText(text)
        return true
    } catch {
        return false
    }
}
