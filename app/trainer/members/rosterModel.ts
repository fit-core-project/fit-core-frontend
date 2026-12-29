import { ATTENTION, type Attention, type CareMember, type CarePt, type CareRoster, type CareSlot } from "./careApi"
import { MEMBERS_PATH, searchable } from "./membersModel"

/** One member's own page. The id is opaque and is the only thing about the member in the address. */
export const careHref = (linkId: string): string => `${MEMBERS_PATH}/care?linkId=${encodeURIComponent(linkId)}`

export const CARE_FILTERS = ["ALL", "ATTENTION", "TODAY", "SHARING"] as const
export type CareFilter = (typeof CARE_FILTERS)[number]

export const CARE_FILTER_LABEL: Record<CareFilter, string> = {
    ALL: "활성 회원",
    ATTENTION: "확인 필요",
    TODAY: "오늘 수업",
    SHARING: "기록 공유",
}

const MATCHES: Record<CareFilter, (member: CareMember) => boolean> = {
    ALL: () => true,
    ATTENTION: ({ attention }) => attention.length > 0,
    TODAY: ({ pt }) => pt !== null && pt.today.length > 0,
    SHARING: ({ sharing }) => sharing,
}

/** A member without care data belongs only to the whole list. */
export const matchesCare = (member: CareMember | undefined, filter: CareFilter): boolean =>
    filter === "ALL" || (member !== undefined && MATCHES[filter](member))

export const matchesName = (name: string, query: string): boolean => searchable(name).includes(searchable(query))

/** A more urgent reason outweighs all of the less urgent ones together. */
const urgency = ({ attention }: CareMember): number =>
    ATTENTION.reduce((sum, code, index) => sum + (attention.includes(code) ? 2 ** (ATTENTION.length - index) : 0), 0)

const nextStart = ({ pt }: CareMember): string => (pt?.nextConfirmed ? `${pt.nextConfirmed.date} ${pt.nextConfirmed.startTime}` : "9999")

/** The same order wherever members are listed: what needs a look, then the next lesson, then the name. */
export function byPriority(a: CareMember, b: CareMember): number {
    return urgency(b) - urgency(a) || nextStart(a).localeCompare(nextStart(b)) || a.name.localeCompare(b.name, "ko") || a.linkId.localeCompare(b.linkId)
}

export interface Lesson {
    member: CareMember
    slot: CareSlot
}

/** Today's lessons of all members on one timeline. */
export const lessonsToday = ({ members }: CareRoster): Lesson[] =>
    members
        .flatMap((member) => (member.pt?.today ?? []).map((slot) => ({ member, slot })))
        .sort((a, b) => a.slot.startTime.localeCompare(b.slot.startTime) || byPriority(a.member, b.member))

/* ---------- wording ---------- */

const DAY_MS = 86_400_000
const at = (date: string): number => Date.parse(`${date}T00:00:00Z`)
const weekday = (date: string): string => "일월화수목금토"[new Date(at(date)).getUTCDay()]

const NEAR: Record<number, string | undefined> = { [-1]: "어제", 0: "오늘", 1: "내일" }
const nearLabel = (date: string, today: string) => NEAR[(at(date) - at(today)) / DAY_MS]

/** The year appears as soon as it is not this one, so 1월 6일 in December is never taken for the past. */
function calendarLabel(date: string, today: string): string {
    const [year, month, day] = date.split("-").map(Number)
    return `${date.slice(0, 4) === today.slice(0, 4) ? "" : `${year}년 `}${month}월 ${day}일`
}

export const dayLabel = (date: string, today: string): string => nearLabel(date, today) ?? calendarLabel(date, today)

export const weekdayLabel = (date: string, today: string): string => `${calendarLabel(date, today)}(${weekday(date)})`

export const slotLabel = ({ date, startTime }: CareSlot, today: string): string =>
    `${nearLabel(date, today) ?? weekdayLabel(date, today)} ${startTime}`

export const SLOT_STATUS_LABEL: Record<CareSlot["status"], string> = { CONFIRMED: "확정", PENDING: "수락 대기" }

const ATTENTION_LABEL: Record<Attention, (member: CareMember) => string> = {
    LOW_PT: ({ pt }) => (typeof pt?.remaining === "number" ? `PT ${pt.remaining}회 남음` : "PT 얼마 남지 않음"),
    PENDING_PT: ({ pt }) => (pt && pt.pendingCount > 0 ? `수락 대기 ${pt.pendingCount}건` : "수락 대기"),
    // About what was shared, not about whether the member trained.
    NO_SHARED_WORKOUT_7D: () => "최근 7일 공유된 운동 없음",
}

export const attentionLabels = (member: CareMember): string[] => member.attention.map((code) => ATTENTION_LABEL[code](member))

/** Says what was received. Whether there is more that is not shared is neither known nor hinted at. */
export const NOTHING_SHARED = "공유받은 기록이 없어요"

/** Counts what was shared: 0 does not say that the member did nothing. */
export function recordText(last: string | null, recent: number | null, unit: "회" | "일", today: string): string {
    if (last === null) return NOTHING_SHARED
    return [dayLabel(last, today), recent === null ? null : `최근 7일 공유 ${recent}${unit}`].filter(Boolean).join(" · ")
}

/** Confirmed and waiting lessons are never joined into one "next lesson". */
export function ptText({ remaining, nextConfirmed, nextPending, pendingCount }: CarePt, today: string): string {
    if (remaining === null && !nextConfirmed && !nextPending && pendingCount === 0) return "수업 정보 없음"
    const waiting = pendingCount > 0 || nextPending
    return [
        remaining === null ? "잔여 횟수 정보 없음" : `잔여 ${remaining}회`,
        nextConfirmed ? `다음 확정 ${slotLabel(nextConfirmed, today)}` : "다음 확정 없음",
        waiting && `수락 대기 ${Math.max(pendingCount, 1)}건${nextPending ? `, ${slotLabel(nextPending, today)}` : ""}`,
    ]
        .filter(Boolean)
        .join(" · ")
}
