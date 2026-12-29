/** Korean copy and small rules of the settlement screen. No React and no network. */
import { dateLabel } from "@/app/coaching/coachingLogic"
import type { PtRole } from "@/app/pt-calendar/contract"
import type { PtErrorKind } from "@/app/pt-calendar/errors"
import { trainerErrorMessage } from "@/app/trainer/errors"
import { formatKstDate } from "@/app/trainer/format"
import { pressedHash } from "@/lib/careNavigation"
import type { Appointment, LessonOutcome, Partner, PastLesson, Settlement } from "./settlementContract"

/* ---------- which link ---------- */

const LINK_HASH = /^#link=([0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12})$/i

/** After "#", which browsers do not send, so an id never reaches the web server log. The back button works with it. */
export const linkHref = (linkId: string): string => `#link=${linkId}`
export const linkIdOfHash = (hash: string): string | null => LINK_HASH.exec(pressedHash(hash))?.[1].toLowerCase() ?? null

const TAIL = 6
const tailOf = (linkId: string) => linkId.replace(/-/g, "").slice(-TAIL)

/** The end of the id tells two links with the same person apart. Should two ends ever be equal, both are shown in full. */
export function linkNumber(linkId: string, others: Iterable<string>): string {
    const tail = tailOf(linkId)
    for (const other of others) if (other !== linkId && tailOf(other) === tail) return linkId
    return tail
}

/** Without a name, or with one the server no longer shows, only the role is known. */
export const partnerName = (role: PtRole, partner: Partner | undefined): string => partner?.alias ?? (role === "TRAINER" ? "회원" : "트레이너")

export const STATE_LABEL: Record<Settlement["state"], string> = { PAUSED: "비활성", ENDED: "종료" }

/* ---------- when. Always with the year: these links can be old, and a day without one could be either. ---------- */

const KST_MOMENT = new Intl.DateTimeFormat("ko-KR", {
    timeZone: "Asia/Seoul",
    year: "numeric",
    month: "long",
    day: "numeric",
    hour: "numeric",
    minute: "2-digit",
})

export const momentLabel = (iso: string): string => KST_MOMENT.format(new Date(iso))

/** An ended link that was paused first carries the time of the pause, so its label must allow for both. */
export const STOP_LABEL: Record<Settlement["state"], string> = { PAUSED: "비활성 전환", ENDED: "종료·비활성 전환" }

/** The day of the application is named as what it is. It is not when the link started. */
export function startLabel({ linkedAt }: Settlement, partner: Partner | undefined): string {
    if (linkedAt) return momentLabel(linkedAt)
    return partner?.appliedAt ? `확인 안 됨 (${formatKstDate(partner.appliedAt)} 신청)` : "확인 안 됨"
}

/** KST wall clock from the server, shown as it is. No browser time zone is involved. */
export const lessonLabel = ({ date, startTime, endTime }: Appointment): string =>
    `${Number(date.slice(0, 4))}년 ${dateLabel(date)} ${startTime}~${endTime}`

/* ---------- results ---------- */

export const OUTCOME_LABEL: Record<LessonOutcome, string> = { COMPLETED: "완료", NO_SHOW: "불참" }

export function resultLabel({ lesson, outcome }: PastLesson): string {
    if (outcome) return OUTCOME_LABEL[outcome]
    return lesson.status === "CONFIRMED" ? "결과 없음" : "확정 안 됨"
}

/** Nothing can be registered on a stopped link, so the server refuses this until the end. */
export const cannotComplete = ({ remaining }: Pick<Settlement, "remaining">): boolean => remaining === 0

export const NO_SESSIONS_LEFT =
    "남은 횟수가 없어 완료로 기록할 수 없어요. 비활성이거나 종료된 연결에는 횟수를 더 등록할 수 없어요. 불참은 회원이 실제로 오지 않은 수업에만 기록해 주세요."

/** What the press does. The server alone knows whether the lesson ended before the first registration. */
export function outcomeNotes(outcome: LessonOutcome, remaining: number | null): string[] {
    const effect =
        outcome === "NO_SHOW"
            ? "남은 횟수는 그대로예요."
            : remaining === null
              ? "등록된 횟수가 없어 차감 없이 완료 기록만 남아요."
              : `남은 ${remaining}회에서 1회를 차감해요. 횟수를 처음 등록하기 전에 끝난 수업이면 차감하지 않아요.`
    return [effect, "수업마다 한 번만 기록할 수 있어요. 기록한 뒤에는 고치거나 취소할 수 없어요."]
}

/** The button that records it, and the start of every sentence about it. */
export const RECORD_AS: Record<LessonOutcome, string> = { COMPLETED: "완료로 기록", NO_SHOW: "불참으로 기록" }

export function doneMessage(lesson: Appointment, outcome: LessonOutcome, { remaining }: Settlement): string {
    const left = remaining === null ? "" : ` 남은 횟수는 ${remaining}회예요.`
    return `${lessonLabel(lesson)} 수업을 ${RECORD_AS[outcome]}했어요.${left}`
}

/** The answer was lost, and the list of lessons says what the server has. */
export function foundMessage(lesson: Appointment, sent: LessonOutcome, found: LessonOutcome): string {
    return sent === found
        ? `${lessonLabel(lesson)} 수업이 ${RECORD_AS[found]}된 것을 확인했어요.`
        : `${lessonLabel(lesson)} 수업은 이미 ${RECORD_AS[found]}돼 있어요. 이번 요청은 반영되지 않았어요.`
}

/* ---------- failures ---------- */

export const CHANGED_WHILE_CONFIRMING = "확인하는 동안 내역이 바뀌어 보내지 않았어요. 최신 내용을 보고 다시 진행해 주세요."
export const LIST_UNAVAILABLE = "지금은 PT 정산을 이용할 수 없어요. 잠시 뒤 다시 확인해 주세요."

/** Why one link can no longer be read. A 404 has several reasons and the server does not say which. */
export const CLOSED_LINK = {
    gone: {
        title: "이 연결의 정산은 볼 수 없어요",
        body: "동의가 철회됐거나 계정 상태가 바뀌었을 수 있어요. 다른 연결은 목록에서 볼 수 있어요.",
    },
    changed: {
        title: "이 연결은 지금 정산 대상이 아니에요",
        body: "다시 활성으로 바뀌었을 수 있어요. 활성 연결의 수업과 횟수는 PT 캘린더에서 확인해 주세요.",
    },
} as const

export const LOST_WITH_LINK = "이 연결을 더 볼 수 없어서, 앞서 보낸 기록이 저장됐는지 확인하지 못했어요."

export const readErrorMessage = (kind: PtErrorKind): string =>
    kind === "busy" || kind === "conflict" ? "지금 다른 요청을 처리하고 있어요. 잠시 뒤 다시 시도해 주세요." : trainerErrorMessage("load", kind)

/** Settlement needs no second factor. A server that asks for one all the same gets a clear answer instead of "no access". */
export function closedMessage(kind: PtErrorKind, code: unknown): string {
    if (kind === "session") return trainerErrorMessage("load", kind)
    if (code === "MFA_REQUIRED") return "이 계정은 추가 인증이 필요해요. 인증 앱의 코드로 인증한 뒤 다시 확인해 주세요."
    if (code === "REAUTH_REQUIRED") return "다시 로그인해야 볼 수 있어요. 로그아웃한 뒤 다시 로그인해 주세요."
    return "이용 권한이 바뀌었을 수 있어요. 지금 계정의 권한을 다시 확인해 주세요."
}

export const UNKNOWN_RESULT = "응답을 받지 못했어요. 이미 기록됐을 수 있으니 아래에서 결과를 먼저 확인해 주세요."
export const BUSY_RESULT = "다른 요청을 처리하는 중이라 아직 기록하지 않았어요. 아래에서 다시 시도해 주세요."

/** The check was answered, but not about the first attempt. */
export const unsettledMessage = (kind: PtErrorKind): string =>
    kind === "busy" || kind === "rateLimited" || kind === "unauthorized"
        ? `${readErrorMessage(kind)} 앞서 보낸 기록의 결과는 아직 확인하지 못했어요.`
        : UNKNOWN_RESULT

/** A refused replay does not prove that the first, unanswered attempt failed. */
export function refusedMessage(kind: PtErrorKind, replay: boolean): string {
    if (replay) return "같은 요청이 받아들여지지 않았어요. 이미 기록됐는지 지난 수업에서 먼저 확인해 주세요."
    if (kind === "conflict") return "그 사이 연결이나 수업 상태가 바뀌었거나 남은 횟수가 없어 기록하지 않았어요. 최신 내용을 확인해 주세요."
    if (kind === "badRequest") return "요청이 맞지 않아 기록하지 않았어요. 최신 내용을 확인한 뒤 다시 진행해 주세요."
    return readErrorMessage(kind)
}
