import type { TrainerAdminError } from "@/app/admin/accounts/_lib/trainerAdminApi"
import { writeFailureMessage, type Message } from "@/app/admin/accounts/_lib/trainerAdminModel"
import { normalizeInviteCode } from "@/app/trainer/format"
import {
    SESSION_CHANGED,
    createStaffCall,
    malformed,
    orClosed,
    readFlag,
    readInstant,
    readMaskedEmail,
    readOneOf,
    readRecord,
    type StaffApiOptions,
} from "./staffHttp"

/**
 * Role contract (role.md), sections 2 to 4: what an invited person does for themselves. Accepting an invite, the
 * authenticator app, and which grants this login can use right now. The owner's side is in app/admin/delegation.
 */

export const GRANT_TYPES = ["OPERATOR", "RESEARCHER"] as const
export type GrantType = (typeof GRANT_TYPES)[number]

export const GRANT_LABEL: Record<GrantType, string> = { OPERATOR: "위임 관리자", RESEARCHER: "연구원" }

/** Where an invite is opened. The token follows as the fragment, which no server or proxy log ever sees. */
export const ACCEPT_PATH = "/delegation/accept"

export interface InvitePreview {
    grantType: GrantType
    maskedEmail: string | null
    expiresAt: string | null
}

export type Enrollment =
    /** This account already has a working grant and its authenticator app. Only a code is needed. */
    | { enrolled: true }
    | { enrolled: false; secret: string; otpauthUri: string }

export interface Activation {
    grantType: GrantType
    mfaVerifiedUntil: string | null
}

export interface GrantAccess {
    /** Working grants, whether the second factor is passed or not. */
    grants: GrantType[]
    /** The second factor is passed in this login. */
    verified: boolean
    verifiedUntil: string | null
    /** The server accepts this login on the research routes right now. */
    research: boolean
}

const parsePreview = (value: unknown): InvitePreview => {
    const raw = readRecord(value)
    return { grantType: readOneOf(raw.grantType, GRANT_TYPES), maskedEmail: readMaskedEmail(raw.maskedEmail), expiresAt: readInstant(raw.expiresAt) }
}

function parseEnrollment(value: unknown): Enrollment {
    const { enrolled, secret, otpauthUri } = readRecord(value)
    if (readFlag(enrolled)) return { enrolled: true }
    if (typeof secret !== "string" || !/^[A-Z2-7]{32}$/.test(secret)) malformed()
    // It becomes a link and a QR code, so nothing but an authenticator address may pass.
    if (typeof otpauthUri !== "string" || !/^otpauth:\/\/totp\/[^\s"'<>]+$/.test(otpauthUri)) malformed()
    return { enrolled: false, secret, otpauthUri }
}

const parseActivation = (value: unknown): Activation => {
    const raw = readRecord(value)
    return { grantType: readOneOf(raw.grantType, GRANT_TYPES), mfaVerifiedUntil: readInstant(raw.mfaVerifiedUntil) }
}

/** Without a time the server did not say that the code was accepted. */
const parseChallenge = (value: unknown): string => readInstant(readRecord(value).mfaVerifiedUntil) ?? malformed()

/** A grant type this build does not know opens nothing here, so it is left out. */
function parseAccess(value: unknown): GrantAccess {
    const raw = readRecord(value)
    const mfa = readRecord(raw.mfa)
    if (!Array.isArray(raw.grants)) malformed()
    const granted: unknown[] = raw.grants
    return {
        grants: GRANT_TYPES.filter((type) => granted.includes(type)),
        verified: readFlag(mfa.verified),
        verifiedUntil: readInstant(mfa.verifiedUntil),
        research: readFlag(readRecord(raw.access).research),
    }
}

export function createDelegationAccessApi(options: StaffApiOptions) {
    const call = createStaffCall(options)
    const { http } = options
    return {
        /** Public and changes nothing. The token goes in the body, never in the address. */
        preview: (inviteToken: string, signal?: AbortSignal): Promise<InvitePreview> =>
            call(() => http.post("/auth/delegation/preview", { inviteToken }, { signal }), parsePreview),
        /** Does not use up the invite. Every call makes a new key and ends the one before. */
        enroll: (inviteToken: string): Promise<Enrollment> =>
            call(() => http.post("/api/v1/auth/delegation/enroll", { inviteToken }), parseEnrollment),
        activate: (inviteToken: string, code: string): Promise<Activation> =>
            call(() => http.post("/api/v1/auth/delegation/activate", { inviteToken, code }), parseActivation),
        /** Until when this login counts as verified. */
        challenge: (code: string): Promise<string> => call(() => http.post("/api/v1/auth/delegation/challenge", { code }), parseChallenge),
        /** Null when this server has no delegation yet. */
        getAccess: (signal?: AbortSignal): Promise<GrantAccess | null> =>
            orClosed(call(() => http.get("/api/v1/auth/mode", { signal }), parseAccess)),
    }
}

/* ---------- what a person types or pastes ---------- */

/** The whole link, only its fragment, or the bare token. Null for anything else. */
export function readInviteToken(text: string): string | null {
    const pasted = normalizeInviteCode(text)
    const token = pasted.slice(pasted.lastIndexOf("#") + 1)
    return /^[0-9a-f]{64}$/.test(token) ? token : null
}

/** Digits only: authenticator apps show "123 456". Null until there are exactly six. */
export function readCode(text: string): string | null {
    const digits = text.replace(/\s/g, "")
    return /^\d{6}$/.test(digits) ? digits : null
}

/** In fours, the way authenticator apps ask for it. */
export const spacedSecret = (secret: string): string => secret.match(/.{1,4}/g)?.join(" ") ?? secret

/* ---------- wording ---------- */

const CODE_MESSAGE: Record<string, Message> = {
    MFA_CODE_INVALID: { title: "코드가 맞지 않아요", body: "한 번 쓴 코드는 다시 쓸 수 없어요. 인증 앱의 숫자가 바뀌면 새 숫자를 입력하세요." },
    MFA_LOCKED: { title: "코드를 여러 번 틀려 잠시 막혔어요", body: "길어도 15분 뒤에는 다시 입력할 수 있어요." },
    MFA_NOT_ENROLLED: { title: "인증 앱 등록이 필요해요", body: "인증 앱 등록부터 다시 시작하세요." },
    DELEGATION_REQUIRED: { title: "지금 쓸 수 있는 권한이 없어요", body: "권한이 끝났을 수 있어요. 소유자에게 새 초대를 요청하세요." },
    DELEGATION_BUSY: { title: "잠시 후 다시 시도하세요", body: "다른 요청과 겹쳤어요. 바뀐 내용은 없어요." },
    INVITE_EMAIL_MISMATCH: { title: "초대받은 이메일의 계정이 아니에요", body: "초대받은 주소로 인증한 계정으로 로그인하세요. 소셜로 가입했다면 마이에서 그 주소를 이메일 로그인 수단으로 추가하고 인증한 후 초대 링크를 다시 열어 주세요." },
    INVITE_INVALID: { title: "쓸 수 없는 초대예요", body: "이미 썼거나 취소된 초대일 수 있어요. 소유자에게 새 초대를 요청하세요." },
    INVITE_EXPIRED: { title: "초대가 끝났어요", body: "초대는 24시간 동안만 쓸 수 있어요. 소유자에게 새 초대를 요청하세요." },
    REAUTH_REQUIRED: { title: "다시 로그인해 주세요", body: "로그아웃한 뒤 다시 로그인하고 받은 링크를 다시 여세요." },
    [SESSION_CHANGED]: { title: "다른 계정으로 로그인이 바뀌었어요", body: "화면을 새로고침해 지금 계정을 확인하세요." },
}

/** The invite itself is over, so trying again with it cannot help. */
export const isInviteOver = ({ code }: TrainerAdminError): boolean => code === "INVITE_INVALID" || code === "INVITE_EXPIRED"

export const accessFailureMessage = (error: TrainerAdminError): Message => (error.code && CODE_MESSAGE[error.code]) || writeFailureMessage(error)
