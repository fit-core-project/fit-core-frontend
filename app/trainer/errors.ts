import { httpStatusOf } from "@/utils/activeWorkout"
import { ContractError } from "./contract"
import { SessionChangedError } from "./session"

export type TrainerErrorKind =
    | "session"
    | "unauthorized"
    | "forbidden"
    | "notFound"
    | "badRequest"
    | "rateLimited"
    | "malformed"
    | "unavailable"

export function classifyTrainerError(error: unknown): TrainerErrorKind {
    if (error instanceof SessionChangedError) return "session"
    if (error instanceof ContractError) return "malformed"
    switch (httpStatusOf(error)) {
        case 400:
            return "badRequest"
        case 401:
            return "unauthorized"
        case 403:
            return "forbidden"
        case 404:
            return "notFound"
        case 429:
            return "rateLimited"
        default:
            return "unavailable"
    }
}

/** `code` of the shared error body. It tells apart what the status alone does not. */
export function errorCodeOf(error: unknown): string | null {
    const code = (error as { response?: { data?: { code?: unknown } | null } } | null)?.response?.data?.code
    return typeof code === "string" ? code : null
}

const COMMON: Record<TrainerErrorKind, string> = {
    session: "로그인한 계정이 바뀌었어요. 화면을 새로고침해 주세요.",
    unauthorized: "로그인이 만료됐어요. 다시 로그인해 주세요.",
    forbidden: "이 계정으로는 이용할 수 없어요.",
    notFound: "이미 없어졌거나 찾을 수 없어요.",
    badRequest: "요청을 처리하지 못했어요. 입력을 확인해 주세요.",
    rateLimited: "요청이 너무 많아요. 잠시 뒤 다시 시도해 주세요.",
    malformed: "응답을 확인하지 못했어요. 잠시 뒤 다시 시도해 주세요.",
    unavailable: "연결하지 못했어요. 잠시 뒤 다시 시도해 주세요.",
}

/**
 * The server answers 404 for wrong, expired, revoked and already used codes alike. The copy must not guess
 * which one it was, and 400 (malformed code) says the same.
 */
export const INVALID_CODE_MESSAGE = "사용할 수 없는 코드예요. 다시 확인하거나 트레이너에게 새 코드를 받아 주세요."

const BY_ACTION = {
    load: {},
    createInvite: {
        notFound: "이 루틴으로는 코드를 만들 수 없어요. 루틴 목록을 새로고침해 주세요.",
        badRequest: "이 루틴으로는 코드를 만들 수 없어요. 다른 루틴을 골라 주세요.",
        // The invite may exist although its code never arrived, and a code is never shown twice.
        malformed: "코드를 확인하지 못했어요. 보낸 초대 목록에 새 초대가 있으면 취소하고 다시 만들어 주세요.",
        unavailable: "응답을 받지 못했어요. 보낸 초대 목록에 새 초대가 있으면 취소하고 다시 만들어 주세요.",
    },
    preview: { notFound: INVALID_CODE_MESSAGE, badRequest: INVALID_CODE_MESSAGE },
    accept: {
        notFound: INVALID_CODE_MESSAGE,
        badRequest: INVALID_CODE_MESSAGE,
        unavailable: "응답을 받지 못했어요. 다시 눌러도 루틴이 두 번 저장되지 않아요.",
    },
    revoke: {},
    start: {},
} satisfies Record<string, Partial<Record<TrainerErrorKind, string>>>

export type TrainerAction = keyof typeof BY_ACTION

export function trainerErrorMessage(action: TrainerAction, kind: TrainerErrorKind): string {
    const specific: Partial<Record<TrainerErrorKind, string>> = BY_ACTION[action]
    return specific[kind] ?? COMMON[kind]
}
