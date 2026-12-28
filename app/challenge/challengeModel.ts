/** Contract types and pure rules for /challenge. No React and no network, so they are unit-testable. */

export const CHALLENGE_COLORS = ["BLUE", "GREEN", "ORANGE", "PURPLE"] as const
export const CHALLENGE_AVATARS = ["DUMBBELL", "MOUNTAIN", "LEAF", "STAR", "BIKE", "WAVES"] as const
export type ChallengeColor = (typeof CHALLENGE_COLORS)[number]
export type ChallengeAvatar = (typeof CHALLENGE_AVATARS)[number]
export type ChallengeVisibility = "GROUP" | "PRIVATE"

/** GET /api/trainer/links (link module contract). partnerAlias is the only trainer label we show. */
export interface ChallengeGroup {
    linkId: string
    partnerAlias: string
    createdAt: string
}

export interface ChallengeMe {
    alias: string
    color: ChallengeColor
    avatar: ChallengeAvatar
    intro: string | null
    visibility: ChallengeVisibility
    /** Null in the first week: the goal starts next Monday. */
    weeklyGoal: number | null
    nextWeeklyGoal: number
    completedDays: number
    achievementPercent: number | null
    profileHidden: boolean
}

export interface ChallengeEntry {
    entryId: string
    rank: number | null
    alias: string
    color: ChallengeColor
    avatar: ChallengeAvatar
    intro: string | null
    achievementPercent: number
    mine: boolean
    hidden: boolean
}

export interface ChallengeDeltaEntry {
    alias: string
    color: ChallengeColor
    avatar: ChallengeAvatar
    delta: number
    mine: boolean
}

export interface ChallengeDelta {
    status: "OFF" | "NO_DATA" | "NOT_SHARED" | "SUPPRESSED" | "OPEN"
    minimumMembers: number
    myDelta: number | null
    myFrom: string | null
    myTo: string | null
    entries: ChallengeDeltaEntry[]
}

export interface ChallengeBoard {
    weekStart: string
    weekEnd: string
    countedThrough: string
    status: "NOT_JOINED" | "PRIVATE" | "SUPPRESSED" | "OPEN"
    minimumMembers: number
    me: ChallengeMe | null
    entries: ChallengeEntry[]
    delta: ChallengeDelta | null
}

export interface ChallengeProfile {
    alias: string
    color: ChallengeColor
    avatar: ChallengeAvatar
    intro: string | null
    weeklyGoal: number
    visibility: ChallengeVisibility
}

/**
 * Versions of the notices rendered by this build. They are sent with the consent, never copied from the
 * server: the server answers 409 when it expects a different text. Bump together with ChallengeService.
 */
export const JOIN_NOTICE_VERSION = "challenge-join-2026-12-28"
export const DELTA_NOTICE_VERSION = "challenge-delta-2026-12-28"

export function isTrainerEnabled(): boolean {
    return process.env.NEXT_PUBLIC_TRAINER_ENABLED === "true"
}

/** Private by default: showing progress to the group is always the member's own choice. */
export const EMPTY_PROFILE: ChallengeProfile = {
    alias: "",
    color: "BLUE",
    avatar: "DUMBBELL",
    intro: null,
    weeklyGoal: 3,
    visibility: "PRIVATE",
}

export function profileFrom(me: ChallengeMe): ChallengeProfile {
    return {
        alias: me.alias,
        color: me.color,
        avatar: me.avatar,
        intro: me.intro,
        weeklyGoal: me.nextWeeklyGoal,
        visibility: me.visibility,
    }
}

const ALIAS_RE = /^[가-힣A-Za-z0-9]+(?:[ _-][가-힣A-Za-z0-9]+)*$/
const CONTACT_RE = /@|https?:|www\.|(?:\d[\s._-]*){7,}/i

export interface ProfileErrors {
    alias?: string
    intro?: string
    confirmed?: string
}

/** Early feedback only. The server applies the same rules plus duplicate and real-name checks. */
export function validateProfile(profile: ChallengeProfile, confirmed: boolean): ProfileErrors {
    const errors: ProfileErrors = {}
    const alias = profile.alias.normalize("NFKC").trim().replace(/\s+/g, " ")
    if (alias.length < 2 || alias.length > 12 || !ALIAS_RE.test(alias) || CONTACT_RE.test(alias)) {
        errors.alias = "연락처 없이 한글, 영문, 숫자 2~12자로 정하세요."
    }
    const intro = (profile.intro ?? "").trim()
    if ([...intro].length > 40 || CONTACT_RE.test(intro.normalize("NFKC"))) {
        errors.intro = "연락처와 링크 없이 40자 안으로 적으세요."
    }
    if (!confirmed) errors.confirmed = "내용을 확인하고 동의해야 참가할 수 있어요."
    return errors
}

export function formatDelta(delta: number): string {
    if (delta === 0) return "변화 없음"
    return `${delta > 0 ? "+" : "−"}${Math.abs(delta)}점`
}

/** "2026-12-28" → "12/28". Splits the string because new Date() would shift it by the local time zone. */
export function formatDay(ymd: string): string {
    const [, month, day] = ymd.split("-")
    return `${Number(month)}/${Number(day)}`
}

const CODE_MESSAGES: Record<string, string> = {
    CHALLENGE_ALIAS_TAKEN: "이 그룹에서 이미 쓰는 별칭이에요. 다른 별칭을 정하세요.",
    CHALLENGE_ALIAS_INVALID: "연락처 없이 한글, 영문, 숫자 2~12자로 정하세요.",
    CHALLENGE_INTRO_INVALID: "소개는 연락처와 링크 없이 40자 안으로 적으세요.",
    CHALLENGE_REAL_NAME: "별칭과 소개에 본명을 넣을 수 없어요.",
    CHALLENGE_ALREADY_JOINED: "이미 참가한 챌린지예요. 화면을 새로고침하세요.",
    CHALLENGE_NOTICE_CHANGED: "안내 내용이 바뀌었어요. 화면을 새로고침한 뒤 다시 확인하세요.",
    CHALLENGE_PRIVATE: "그룹에 공개로 바꾼 뒤에 변화량을 공유할 수 있어요.",
    CHALLENGE_DELTA_NOT_READY: "비교할 수 있는 측정이 두 번 있어야 공유할 수 있어요.",
    CHALLENGE_DELTA_DISABLED: "변화량 공유는 아직 쓸 수 없어요.",
    CHALLENGE_UNAVAILABLE: "챌린지를 아직 쓸 수 없어요.",
}

const STATUS_MESSAGES: Record<number, string> = {
    403: "트레이너와 연결된 회원 계정에서만 쓸 수 있어요.",
    404: "연결이 끊겼거나 찾을 수 없는 챌린지예요.",
    429: "요청이 많았어요. 잠시 후 다시 시도하세요.",
}

type HttpError = { response?: { status?: number; data?: { code?: unknown } } } | null | undefined

export function challengeErrorMessage(error: unknown): string {
    const response = (error as HttpError)?.response
    const code = response?.data?.code
    if (typeof code === "string" && Object.hasOwn(CODE_MESSAGES, code)) return CODE_MESSAGES[code]
    return STATUS_MESSAGES[response?.status ?? 0] ?? "처리하지 못했어요. 연결 상태를 확인하고 다시 시도하세요."
}
