import type { ReceivedShare, ShareItemType, ShareSet } from "./sharesApi"

export const ITEM_LABEL: Record<ShareItemType, string> = {
    ROUTINE: "루틴",
    WORKOUT: "운동 기록",
    DIET: "식단",
}

type HttpError = { response?: { status?: number; data?: { code?: unknown } } } | null | undefined

export function shareErrorStatus(error: unknown): number | null {
    return (error as HttpError)?.response?.status ?? null
}

export function shareErrorCode(error: unknown): string | null {
    const code = (error as HttpError)?.response?.data?.code
    return typeof code === "string" ? code : null
}

const ERROR_TEXT: Record<string, string> = {
    SHARE_SENSITIVE_CONSENT_REQUIRED: "민감정보 처리 동의가 먼저 필요해요. 동의한 뒤 다시 시도하세요.",
    SHARE_CONSENT_REQUIRED: "이 트레이너에게 제공하는 동의가 끝났어요. 고지를 확인하고 다시 동의하세요.",
    SHARE_NOTICE_CHANGED: "고지 내용이 바뀌었어요. 새 내용을 확인하고 다시 동의하세요.",
    SHARE_PREVIEW_CHANGED: "미리보기를 연 뒤 기록이 바뀌었어요. 미리보기를 다시 열어 확인하세요.",
    SHARE_LIMIT: "이 트레이너와 공유 중인 항목이 50개예요. 일부를 멈춘 뒤 다시 시도하세요.",
}

/** Server messages are not shown as they are: an unknown code gets a generic line. */
export function shareErrorText(error: unknown): string {
    const known = ERROR_TEXT[shareErrorCode(error) ?? ""]
    if (known) return known
    const status = shareErrorStatus(error)
    if (status === 404) return "연결이나 공유가 끝났어요. 새로고침해서 확인하세요."
    if (status === 403) return "이 화면을 쓸 수 있는 계정이 아니에요."
    if (status === 401) return "로그인이 만료됐어요. 다시 로그인해 주세요."
    return "처리하지 못했어요. 연결 상태를 확인하고 다시 시도하세요."
}

/** These mean the consent on screen is out of date, so it has to be loaded again. */
export function needsConsentReload(error: unknown): boolean {
    return ["SHARE_SENSITIVE_CONSENT_REQUIRED", "SHARE_CONSENT_REQUIRED", "SHARE_NOTICE_CHANGED"].includes(
        shareErrorCode(error) ?? "",
    )
}

/** "12월 1일" from a calendar date. Not parsed as a Date, which would shift it by timezone. */
export function dayText(ymd: string | null): string | null {
    const match = /^(\d{4})-(\d{2})-(\d{2})/.exec(ymd ?? "")
    return match ? `${Number(match[2])}월 ${Number(match[3])}일` : null
}

/** A UTC instant as a Korean calendar day. */
export function instantDayText(iso: string): string {
    return new Intl.DateTimeFormat("ko-KR", { timeZone: "Asia/Seoul", month: "long", day: "numeric" }).format(new Date(iso))
}

/** Reject mismatched details, missing dates and expired grants even if a response arrived late. */
export function isLiveShare(item: Pick<ReceivedShare, "shareId" | "expiresAt">, shareId: string, now = Date.now()): boolean {
    return item.shareId === shareId && Date.parse(item.expiresAt) > now
}

export function setText(set: ShareSet): string {
    return [
        set.weightKg != null ? `${set.weightKg}kg` : null,
        `${set.reps}회`,
        set.restSec ? `휴식 ${set.restSec}초` : null,
    ]
        .filter(Boolean)
        .join(" · ")
}
