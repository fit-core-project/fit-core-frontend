import {
    CREDIT_KINDS,
    CREDIT_MAX,
    REASON_MAX,
    type CreditBalance,
    type CreditKind,
    type CreditRequest,
    type CreditResult,
} from "./creditAdminApi"
import { LEVELS, type Health, type Level, type Operations } from "./operationsApi"
import { AUDIT_ACTIONS, isOutcomeUnknown, type AccountLink, type TrainerAdminError } from "./trainerAdminApi"
import { AUDIT_ACTION_LABEL, formatDateTime, type Message } from "./trainerAdminModel"

/** Wording and rules for the operations and credit screens. No React and no requests. */

export const ACCOUNTS_PAGE = "/admin/accounts"
export const TRAINERS_PATH = "/admin/accounts/trainers"
/** For the owner. Everyone else the metrics are open to has no place in the admin screens and uses OPERATOR_PAGE. */
export const OPERATIONS_PAGE = "/admin/accounts/operations"
/** The metrics and nothing else, for an invited operator whose account may be an ordinary member's. */
export const OPERATOR_PAGE = "/operations"
export const AUDIT_PAGE = "/admin/accounts/audit"
/** Owned by the delegation screens. This build only links to it. */
export const DELEGATION_PATH = "/admin/delegation"
/** Needs the old ROLE_ADMIN of the login token. */
export const EXERCISES_PAGE = "/admin/exercises"

export const LEVEL_LABEL: Record<Level, string> = { OK: "정상", UNKNOWN: "확인 불가", WARNING: "주의", CRITICAL: "위험" }

const NUMBER = new Intl.NumberFormat("ko-KR")
export const formatCount = (value: number): string => NUMBER.format(value)

/** Whole minutes, never rounded down to nothing. */
const minutes = (seconds: number): string => `${Math.max(1, Math.round(seconds / 60))}분`

// ---- Operations ----

export type MetricKey = "aiUsage" | "aiSettlement" | "memory" | "backup" | "restoreDrill"

export interface Metric {
    key: MetricKey
    title: string
    level: Level
    /** The number that matters, or why there is none. */
    value: string
    /** What it means and from when it is a problem, always with the server's own thresholds. */
    details: string[]
}

const NO_VALUE = "확인 불가"

function metric<T>(key: MetricKey, title: string, { level, data }: Health<T>, read: (data: T) => { value: string; details: string[] }): Metric {
    if (!data) return { key, title, level, value: NO_VALUE, details: ["서버가 이 항목을 읽지 못했어요. 문제가 없다는 뜻은 아니에요."] }
    return { key, title, level, ...read(data) }
}

export function healthMetrics(operations: Operations): Metric[] {
    return [
        metric("aiUsage", "오늘 AI 사용", operations.aiUsage, (data) =>
            data.limitCalls === 0
                ? { value: "닫힘", details: ["하루 한도가 0회라 유료 AI를 쓰지 않는 상태예요."] }
                : {
                      value: `${data.usedPercent}%`,
                      details: [
                          `하루 ${formatCount(data.limitCalls)}회 중 ${formatCount(data.usedCalls)}회를 썼어요.`,
                          `${data.warningPercent}%부터 주의, ${data.criticalPercent}%부터 위험이에요.`,
                      ],
                  },
        ),
        metric("aiSettlement", "정산이 늦은 AI 호출", operations.aiSettlement, (data) => ({
            value: `${formatCount(data.overdueCount)}건`,
            details: [
                data.overdueCount === 0
                    ? `${data.overdueAfterMinutes}분 넘게 정산되지 않은 호출이 없어요.`
                    : `${data.overdueAfterMinutes}분 넘게 정산되지 않았어요.${
                          data.oldestOverdueMinutes === null ? "" : ` 가장 오래된 호출은 ${formatCount(data.oldestOverdueMinutes)}분 지났어요.`
                      }`,
                ...(data.unknownCount > 0
                    ? [`실제 비용을 확인하지 못한 호출 ${formatCount(data.unknownCount)}건은 전액 사용한 것으로 계산해요.`]
                    : []),
            ],
        })),
        metric("memory", "서버 여유 메모리", operations.memory, (data) => ({
            value: `${formatCount(data.availableMiB)}MiB`,
            details: [
                `${formatCount(data.lowBelowMiB)}MiB 미만이 ${minutes(data.criticalAfterSeconds)} 동안 이어지면 위험이에요.`,
                ...(data.lowSeconds > 0 ? [`지금 ${minutes(data.lowSeconds)}째 기준보다 낮아요.`] : []),
            ],
        })),
        metric("backup", "마지막 백업", operations.backup, (data) => ({
            value: data.lastSucceededAt === null ? "기록 없음" : data.ageHours === null ? NO_VALUE : `${formatCount(data.ageHours)}시간 전`,
            details: [
                `${data.maxAgeHours}시간 안에 성공한 백업이 있어야 해요.`,
                ...(data.lastSucceededAt ? [`성공한 시각: ${formatDateTime(data.lastSucceededAt)}`] : []),
                ...(data.lastRunFailed ? ["가장 최근 백업은 실패했어요."] : []),
            ],
        })),
        metric("restoreDrill", "마지막 복원 연습", operations.restoreDrill, (data) => ({
            value: data.lastPassedAt === null ? "기록 없음" : data.ageDays === null ? NO_VALUE : `${formatCount(data.ageDays)}일 전`,
            details: [
                `${data.maxAgeDays}일마다 한 번, ${minutes(data.maxDurationSeconds)} 안에 끝나야 해요.`,
                ...(data.durationSeconds === null ? [] : [`지난 연습은 ${minutes(data.durationSeconds)} 걸렸어요.`]),
                ...(data.lastRunFailed ? ["가장 최근 연습은 실패했어요."] : []),
            ],
        })),
    ]
}

/** The label of a counted action. One this build does not know keeps the server's name, as the contract asks. */
export function auditActionLabel(action: string): string {
    const known = AUDIT_ACTIONS.find((item) => item === action)
    if (known) return AUDIT_ACTION_LABEL[known]
    return action === "CAPACITY_CHANGED" ? "회원 정원 변경" : action
}

export interface Todo {
    key: string
    /** Null for something to look at that is no fault. */
    level: Exclude<Level, "OK"> | null
    text: string
    href: string
    action: string
}

/** What an admin should look at now, the worst first. Counts only: names stay on the screens behind the links. */
export function todosOf(operations: Operations): Todo[] {
    const health = healthMetrics(operations)
        .filter((item) => item.level !== "OK")
        .sort((a, b) => LEVELS.indexOf(b.level) - LEVELS.indexOf(a.level))
        .map(({ key, title, level, value }): Todo => {
            const text = value === NO_VALUE ? `${title}: 확인할 수 없어요` : `${title}: ${value}`
            return { key, level: level as Exclude<Level, "OK">, text, href: OPERATIONS_PAGE, action: "지표 보기" }
        })
    const { level, data } = operations.membership
    if (!data) return [...health, { key: "membership", level: level === "OK" ? "UNKNOWN" : level, text: "회원 연결과 정원을 확인할 수 없어요", href: OPERATIONS_PAGE, action: "지표 보기" }]
    const counted = (key: string, count: number, text: string, href: string, action: string): Todo[] =>
        count > 0 ? [{ key, level: null, text, href, action }] : []
    return [
        ...health,
        ...counted("noCapacity", data.trainersWithoutCapacity, `정원을 정하지 않은 트레이너 ${formatCount(data.trainersWithoutCapacity)}명`, TRAINERS_PATH, "정원 정하기"),
        ...counted("full", data.trainersAtCapacity, `정원이 찬 트레이너 ${formatCount(data.trainersAtCapacity)}명`, TRAINERS_PATH, "정원 보기"),
        ...counted("multiple", data.membersWithMultipleLinks, `트레이너가 둘 이상인 회원 ${formatCount(data.membersWithMultipleLinks)}명`, OPERATIONS_PAGE, "지표 보기"),
    ]
}

// ---- Credits ----

/** What the form starts with, and goes back to after every request. No amount is ever suggested. */
export const DEFAULT_CREDITS = "0"

export const CREDIT_KIND_LABEL: Record<CreditKind, string> = { GRANT: "지급", REVOKE: "회수" }

/** What the server would accept now: credits are given only to an active trainer, and only unused ones can be taken back. */
export const creditKinds = ({ active, available }: CreditBalance): CreditKind[] =>
    CREDIT_KINDS.filter((kind) => (kind === "GRANT" ? active : available > 0))

/** Reads what the owner typed. 0 is valid text but nothing to send. */
export function readCreditAmount(text: string, kind: CreditKind, available: number): { amount: number } | { error: string } {
    const digits = text.trim()
    if (!digits) return { error: `${CREDIT_KIND_LABEL[kind]}할 크레딧을 입력하세요.` }
    if (!/^\d+$/.test(digits)) return { error: "소수점, 쉼표, 기호 없이 숫자만 입력하세요." }
    const amount = Number(digits)
    if (amount > CREDIT_MAX) return { error: `한 번에 ${formatCount(CREDIT_MAX)}크레딧까지 ${CREDIT_KIND_LABEL[kind]}할 수 있어요.` }
    if (kind === "REVOKE" && amount > available) return { error: `지금은 ${formatCount(available)}크레딧까지 회수할 수 있어요.` }
    return { amount }
}

/** An address, a link or a phone number. The reason is kept for good, so nobody's contact data may get into it. */
const CONTACT = /@|https?:|www\.|(?<!\d)(?:\+?82|0)[\s.-]*\d{1,2}[\s.-]*\d{3,4}[\s.-]*\d{4}(?!\d)/i

/** Null when it can be sent. */
export function creditReasonError(reason: string): string | null {
    const text = reason.trim()
    if (!text) return "사유를 입력하세요."
    if (text.length > REASON_MAX) return `사유는 ${REASON_MAX}자까지 쓸 수 있어요.`
    return CONTACT.test(text.normalize("NFKC")) ? "사유에 이메일, 전화번호, 링크를 넣지 마세요." : null
}

/** Everything that was granted and not taken back. */
export const creditTotal = ({ available, held, spent }: CreditBalance): number => available + held + spent

export function creditLabel(balance: CreditBalance): string {
    if (creditTotal(balance) === 0) return "크레딧 없음"
    return balance.available === 0 ? "크레딧 모두 사용" : `크레딧 ${formatCount(balance.available)}`
}

/** From a fifth of the total downwards it is worth saying. Without credits the trainer and the members cannot use AI. */
export function creditNotice(balance: CreditBalance): string | null {
    const total = creditTotal(balance)
    if (total === 0) return "아직 지급한 크레딧이 없어 이 트레이너와 회원은 AI를 쓸 수 없어요."
    if (balance.available === 0) return "남은 크레딧이 없어 이 트레이너와 회원은 AI를 쓸 수 없어요."
    return balance.available * 5 <= total ? "남은 크레딧이 지급량의 20% 이하예요." : null
}

export function creditDoneMessage({ kind, amount }: CreditRequest, { changed, balance }: CreditResult): Message {
    const what = `${formatCount(amount)}크레딧`
    const now = `지금 사용할 수 있는 크레딧은 ${formatCount(balance.available)}이에요.`
    return changed
        ? { title: `${what}을 ${CREDIT_KIND_LABEL[kind]}했어요`, body: now }
        : { title: `${what}은 이미 ${CREDIT_KIND_LABEL[kind]}됐어요`, body: `같은 요청이라 한 번만 처리했어요. ${now}` }
}

const CREDIT_REFUSED: Record<string, string> = {
    CREDIT_INPUT_INVALID: "금액이나 사유를 서버가 받지 않았어요. 고친 뒤 다시 입력하세요.",
    CREDIT_TRAINER_NOT_FOUND: "크레딧을 줄 수 있는 트레이너 계정이 아니에요.",
    CREDIT_TRAINER_INACTIVE: "지금 이용 중인 트레이너가 아니라서 지급할 수 없어요. 회수는 할 수 있어요.",
    CREDIT_INSUFFICIENT: "회수할 수 있는 크레딧보다 많아요. 사용했거나 처리 중인 크레딧은 회수할 수 없어요.",
}

/** The server refused it, so nothing was changed. */
export const creditRefusedMessage = (kind: CreditKind, { code }: TrainerAdminError): Message => ({
    title: `크레딧을 ${CREDIT_KIND_LABEL[kind]}하지 못했어요`,
    body: (code && CREDIT_REFUSED[code]) || "그사이 잔액이나 계정 상태가 바뀌었을 수 있어요. 아래 잔액을 확인한 뒤 다시 입력하세요.",
})

/** For a request that can be sent again unchanged (canRepeat). The server applies it once, however often it arrives. */
export function creditRepeatMessage({ kind, amount }: CreditRequest, error: TrainerAdminError): Message {
    const label = CREDIT_KIND_LABEL[kind]
    const again = "같은 요청을 다시 보내도 한 번만 처리돼요."
    return isOutcomeUnknown(error)
        ? { title: `${formatCount(amount)}크레딧이 ${label}됐는지 확인하지 못했어요`, body: `이미 처리됐을 수 있어요. ${again}` }
        : { title: `아직 ${formatCount(amount)}크레딧을 ${label}하지 못했어요`, body: `서버가 다른 요청을 처리하고 있어요. ${again}` }
}

// ---- Links that a decision ends ----

/** How many open connections a suspension or a role change ends, paused ones too. Null when the detail could not be loaded. */
export function endingLinks(links: AccountLink[] | null): number | null {
    if (!links || links.some((link) => link.status === "UNKNOWN")) return null
    return links.filter((link) => link.status !== "ENDED").length
}
