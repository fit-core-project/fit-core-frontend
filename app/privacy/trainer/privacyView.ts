import type { ConsentNotice, ConsentPurpose, ConsentState } from "./privacyApi"

/** Off unless the build sets the flag to exactly "true". */
export function isTrainerEnabled(): boolean {
    return process.env.NEXT_PUBLIC_TRAINER_ENABLED === "true"
}

export const NOTICE_ROWS: [keyof ConsentNotice, string][] = [
    ["purpose", "목적"],
    ["items", "항목"],
    ["recipient", "받는 곳"],
    ["retention", "기간"],
    ["refusal", "거부할 권리"],
    ["withdrawal", "철회"],
]

export const PURPOSE_LABEL: Record<ConsentPurpose, string> = {
    SERVICE: "트레이너 기능 이용",
    SENSITIVE: "민감정보 공유",
    QUALITY: "AI 품질 개선 참여",
}

/** What the member can do with one purpose. "blocked" needs the service consent first. */
export type GrantStatus = "granted" | "open" | "blocked" | "closed"

export function grantStatus(state: ConsentState, all: ConsentState[]): GrantStatus {
    if (state.granted) return "granted"
    if (!state.available) return "closed"
    const service = all.find((item) => item.purpose === "SERVICE")
    if (state.purpose === "SENSITIVE" && !service?.granted) return "blocked"
    return "open"
}

export function statusLabel(state: ConsentState): string {
    if (state.granted) return "동의함"
    if (state.reconsentRequired) return state.available ? "다시 동의 필요" : "효력 없음"
    return "동의 안 함"
}

/** Changes whenever the notice or the choices change, so a box ticked for an earlier state never carries over. */
export function cardKey(state: ConsentState, all: ConsentState[]): string {
    return [state.purpose, state.version, grantStatus(state, all), state.reconsentRequired].join(":")
}

export function httpStatus(error: unknown): number | undefined {
    return (error as { response?: { status?: number } } | null)?.response?.status
}

export function consentErrorMessage(error: unknown): string {
    switch (httpStatus(error)) {
        case 403:
            return "일반 회원 계정에서만 동의할 수 있어요."
        case 409:
            return "안내 내용이나 동의 상태가 바뀌었어요. 아래 내용을 다시 확인해 주세요."
        case 429:
            return "동의를 너무 자주 바꿨어요. 하루 뒤에 다시 시도해 주세요."
        default:
            return "변경하지 못했어요. 잠시 후 다시 시도해 주세요."
    }
}

export function formatKst(iso: string): string {
    return new Intl.DateTimeFormat("ko-KR", { timeZone: "Asia/Seoul", dateStyle: "medium", timeStyle: "short" }).format(
        new Date(iso),
    )
}
