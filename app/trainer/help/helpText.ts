/** Korean copy of the help screen. No React and no network. */
import { dateLabel } from "@/app/coaching/coachingLogic"
import type { TrainerLink } from "../contract"
import { type TrainerErrorKind, trainerErrorMessage } from "../errors"
import { formatKstDateTime } from "../format"
import {
    type CoachAnswer,
    type CoachContext,
    type CoachMode,
    type CoachPeriod,
    type CoachTopic,
    type Guide,
    guideAnchor,
    type Insight,
    type InsightTopic,
    isCompound,
    rangeDays,
} from "./helpContract"
import type { NamedQuestion } from "./helpNames"
import type { OfferReason } from "./helpQuestion"
import { HELP_PATH, isPtEnabled, screenName } from "./helpRoutes"

export const TOPIC_LABEL: Record<InsightTopic, string> = {
    WORKOUT_DATES: "이번 달 공유된 운동한 날",
    PT_NEXT_WEEK: "다음 주 PT 일정",
    ENERGY_DEFICIT: "이번 주 에너지 적자",
}

const NO_GUESS = "추측해서 답하지 않을게요."

export const MISSING_GUIDE_TEXT = `이 안내의 근거를 지금 확인하지 못했어요. ${NO_GUESS}`

/* ---------- assistant ---------- */

export const COACH_NAME = "코치 AI 비서"

/** Next to every list of members that would end the conversation about the selected one. */
export const SWITCH_TEXT = "다른 회원을 고르면 질문 대상이 바뀌고 지금까지의 대화는 지워져요."

/** Why a question with a name in it waits. It says only what the list shows: not whether that person exists elsewhere. */
export function whoText({ same, similar, several, guesses }: Pick<NamedQuestion, "same" | "similar" | "several" | "guesses">, hasMember: boolean): string[] {
    const found =
        same.length > 0
            ? "질문에 적은 이름과 맞는 회원이에요. 별명은 겹칠 수 있어서 이름만으로 정하지 않아요."
            : similar.length > 0
              ? "똑같은 이름으로 연결된 회원은 없어요. 비슷한 이름은 다른 사람일 수 있어요."
              : guesses.length > 0
                ? `이름처럼 보이는 말이 있어요: ${guesses.map((word) => `‘${word}’`).join(", ")}. 연결된 회원 중에서 찾지 못했어요.`
                : "질문에 적은 이름과 맞는 회원을 연결된 회원 중에서 찾지 못했어요. 다른 별명으로 연결된 회원일 수 있어요."
    return [
        `${found} 누구에 대한 질문인지 골라 주세요.`,
        ...(several ? ["이름이 여럿이에요. 한 번에 한 회원만 물어볼 수 있어요."] : []),
        `아직 보내지 않았어요. 고르면 이름을 빼고 물어봐요.${hasMember ? ` ${SWITCH_TEXT}` : ""}`,
    ]
}
export const STOPPED_TEXT = "연결을 다시 확인하느라 답변을 멈췄어요."
export const STOPPED_BY_TRAINER_TEXT = "답변을 그만 받았어요. 필요하면 다시 물어봐 주세요."
export const CLEARED_TEXT = "연결을 다시 확인하는 동안 회원 기록이 있을 수 있는 대화를 지웠어요. 필요한 내용은 다시 물어봐 주세요."
export const NO_SOURCE_TEXT = "이 답변에는 근거가 함께 오지 않았어요. 해당 화면에서 직접 확인해 주세요."
export const UNANSWERED_TEXT = "회원 기록이나 기능 안내에서 찾은 답이 아니에요."
export const EMPTY_PART_TEXT = "이 항목의 답은 받지 못했어요. 이 내용만 따로 물어봐 주세요."
export const CLARIFY_TEXT = "기간이나 궁금한 내용을 넣어 다시 물어봐 주세요."
export const HIDDEN_TEXT = "회원 기록이 있을 수 있는 내용은 가렸어요. 회원을 고른 뒤 다시 물어봐 주세요."
export const LOST_QUESTION_TEXT = "질문 내용은 지워졌어요. 필요하면 아래에 다시 적어 주세요."

/** 403 and 404 have several causes, and the server does not say which. Without a member, 400 may mean that one is needed. */
export function coachErrorText(error: TrainerErrorKind | "unsent", hasMember: boolean): string {
    switch (error) {
        case "unsent":
            return "회원 목록을 확인하지 못해 질문을 보내지 않았어요. 목록을 다시 확인한 뒤 물어봐 주세요."
        case "forbidden":
        case "notFound":
            return "지금은 답을 받을 수 없어요. 연결, 동의, 공유나 이용 권한이 바뀌었을 수 있어요."
        case "badRequest":
            return hasMember
                ? "이 질문은 처리하지 못했어요. 짧게 바꿔서 다시 물어봐 주세요."
                : "이 질문은 처리하지 못했어요. 한 회원의 기록을 묻는 질문이면 회원을 먼저 골라 주세요. 아니면 짧게 바꿔서 다시 물어봐 주세요."
        default:
            return trainerErrorMessage("load", error)
    }
}

/** "AI" means that a model chose which record to look up, "LOCAL" that none was asked. The figures come from the records either way. */
export const MODE_LABEL: Record<CoachMode, string> = {
    LOCAL: "AI 없이 기록 조회",
    AI: "AI가 고른 기록 조회",
    GUIDE: "기능 안내",
    CLARIFY: "추가 확인",
}

const COACH_TOPIC_LABEL: Record<Exclude<CoachTopic, "GUIDE" | "UNKNOWN">, string> = {
    PT_BALANCE: "PT 잔여 횟수",
    PT_UNSCHEDULED: "PT 일정이 없는 회원",
    INACTIVE: "운동 기록이 뜸한 회원",
    LOW_ATTENDANCE: "PT 출석률이 가장 낮은 회원",
    ROSTER_PLATEAU: "중량 정체가 의심되는 회원",
    AGENDA: "PT 일정",
    ATTENDANCE: "출석",
    WORKOUT_DATES: "운동한 날",
    BENCH_TREND: "벤치프레스 추이",
    PLATEAU: "기록 정체 여부",
    CALORIE_DEFICIT: "칼로리 적자",
    PROTEIN_GOAL: "단백질 목표",
    BODY_TREND: "체성분 변화",
}

const PERIOD_LABEL: Record<CoachPeriod, string> = {
    TODAY: "오늘",
    THIS_WEEK: "이번 주",
    NEXT_WEEK: "다음 주",
    THIS_MONTH: "이번 달",
    LAST_MONTH: "지난달",
    LAST_14_DAYS: "최근 14일",
    LAST_3_MONTHS: "최근 3개월",
    THIS_WEEK_MON: "이번 주 월요일",
    THIS_WEEK_TUE: "이번 주 화요일",
    THIS_WEEK_WED: "이번 주 수요일",
    THIS_WEEK_THU: "이번 주 목요일",
    THIS_WEEK_FRI: "이번 주 금요일",
    THIS_WEEK_SAT: "이번 주 토요일",
    THIS_WEEK_SUN: "이번 주 일요일",
    NEXT_WEEK_MON: "다음 주 월요일",
    NEXT_WEEK_TUE: "다음 주 화요일",
    NEXT_WEEK_WED: "다음 주 수요일",
    NEXT_WEEK_THU: "다음 주 목요일",
    NEXT_WEEK_FRI: "다음 주 금요일",
    NEXT_WEEK_SAT: "다음 주 토요일",
    NEXT_WEEK_SUN: "다음 주 일요일",
}

/** What was looked up, and for when. A remaining count has no period. null: nothing was looked up. */
export function coachBasis({ topic, period }: Pick<CoachAnswer, "topic" | "period">): string | null {
    if (topic === "GUIDE" || topic === "UNKNOWN") return null
    const label = COACH_TOPIC_LABEL[topic]
    return period === null || topic === "PT_BALANCE" ? label : `${label} · ${PERIOD_LABEL[period]}`
}

/** What a question like "그럼 지난달은?" goes on with. */
export const followUpText = (context: CoachContext): string | null => (context.topic === "UNKNOWN" ? null : (coachBasis(context) ?? MODE_LABEL.GUIDE))

/** Lists of all members, also when one is selected. Under that one's name it would look like a list about them. */
export const isRoster = (topic: CoachTopic): boolean =>
    topic === "PT_UNSCHEDULED" || topic === "INACTIVE" || topic === "LOW_ATTENDANCE" || topic === "ROSTER_PLATEAU"

/** The question was sent without a member and may need one. Then the answer comes with the list to pick from. */
export const mayNeedMember = ({ mode, topic }: Pick<CoachAnswer, "mode" | "topic">): boolean =>
    !isRoster(topic) && topic !== "GUIDE" && topic !== "AGENDA" && (mode === "CLARIFY" || topic !== "UNKNOWN")

/* ---------- an answer to several things ---------- */

/** One result: a whole answer, or one of the parts it came in. A part has the same fields, but no parts of its own. */
export type CoachPart = Omit<CoachAnswer, "parts">

/** The separate results of an answer. Empty when it is only one, and for a server that does not send parts. */
export function partsOf(answer: CoachAnswer): CoachPart[] {
    const { parts } = answer
    return parts && parts.length > 1 ? [...parts] : []
}

const linesOf = (text: string): string[] => text.split("\n").map((line) => line.trim()).filter(Boolean)

/**
 * What the answer says besides its parts, such as how two periods compare. The rest of its text is that of the parts put
 * together, and is not said twice.
 */
export function leadOf({ text }: Pick<CoachAnswer, "text">, parts: readonly Pick<CoachPart, "text">[]): string {
    const told = new Set(parts.flatMap((part) => linesOf(part.text)))
    return linesOf(text)
        .filter((line) => !told.has(line) && !told.has(line.replace(/^•\s+/u, "")))
        .join("\n")
}

/** What stands above one of several results, so that two periods or topics are never read as one. */
export function partTitle({ topic, period, mode }: Pick<CoachPart, "topic" | "period" | "mode">): string {
    if (topic === "GUIDE") return MODE_LABEL.GUIDE
    if (topic === "UNKNOWN") return "확인하지 못한 질문"
    // Nothing was looked up, so there is no period to name either.
    if (mode === "CLARIFY" || topic === "PT_BALANCE") return COACH_TOPIC_LABEL[topic]
    return `${COACH_TOPIC_LABEL[topic]} · ${period === null ? "기간은 답변에서 확인" : PERIOD_LABEL[period]}`
}

/**
 * Not related, not safe to answer, or not understood: the server looked at nothing and does not say which of them it is.
 * So the words are no finding, and nothing here may promise that asking more exactly would help.
 */
export const isUnanswered = ({ topic, rows, sources }: Pick<CoachPart, "topic" | "rows" | "sources">): boolean =>
    topic === "UNKNOWN" && rows.length === 0 && sources.length === 0

/** Who found it. An answer without a lookup must not be called one. */
export function modeLabel(part: Pick<CoachPart, "mode" | "topic" | "rows" | "sources">): string {
    if (isUnanswered(part)) return part.mode === "AI" ? "AI 응답 · 기록 조회 안 함" : "기록 조회 안 함"
    if (part.topic === "GUIDE" && part.rows.length === 0 && part.mode !== "CLARIFY") return part.mode === "AI" ? "AI가 고른 기능 안내" : MODE_LABEL.GUIDE
    return MODE_LABEL[part.mode]
}

/** Whose records are in a result. null: there are none in it. `asked`: the question was about a member. */
export function scopeOf({ mode, topic, rows }: Pick<CoachPart, "mode" | "topic" | "rows">, asked: boolean): "member" | "everyone" | "nobody" | null {
    if (rows.length === 0 && (mode === "CLARIFY" || topic === "GUIDE" || topic === "UNKNOWN")) return null
    if (isRoster(topic)) return "everyone"
    return asked ? "member" : "nobody"
}

/** From the guide documents only. Everything else may hold a name or a figure, also in its text. */
export const isPlainGuide = (part: Pick<CoachPart, "topic" | "rows" | "text">): boolean => part.topic === "GUIDE" && part.rows.length === 0 && !isCompound(part)

/**
 * What can be asked next with one press. `follows`: it goes on with the topic of the answer. The parts have topics of
 * their own, and the server is only told that of the whole answer, so what they suggest has to go out without one.
 */
export function nextQuestions(answer: CoachAnswer): { texts: string[]; follows: boolean } {
    if (answer.suggestions.length > 0) return { texts: answer.suggestions, follows: true }
    return { texts: [...new Set(partsOf(answer).flatMap(({ suggestions }) => suggestions))].slice(0, 4), follows: false }
}

/** No address at all, a screen of this app, or this page and its guides, also while those are not loaded. */
const isTrusted = (path: string): boolean =>
    path === "" || path === HELP_PATH || path.startsWith(`${HELP_PATH}#${guideAnchor("")}`) || screenName(path) !== null

/** Where an answer comes from. A guide or a screen of this app becomes a link. What names any other address is only counted. */
export function coachSources(
    sources: CoachAnswer["sources"],
    guides: readonly Guide[],
): { cited: { title: string; guide: Guide | null }[]; screens: string[]; withheld: number } {
    const guideAt = (path: string) => guides.find((guide) => guide.source === path) ?? null
    const trusted = sources.filter(({ path }) => isTrusted(path))
    const cited = trusted.map(({ title, path }) => ({ title, guide: guideAt(path) }))
    const paths = trusted.map(({ path }) => guideAt(path)?.path ?? path)
    return {
        withheld: sources.length - trusted.length,
        cited: cited.filter((item, index) => cited.findIndex((other) => other.title === item.title && other.guide === item.guide) === index),
        // This very screen is no place to go to.
        screens: [...new Set(paths)].filter((path) => path !== HELP_PATH && screenName(path) !== null),
    }
}

/** First questions, all of them about topics the server knows. */
export function starters(aboutMember: boolean): string[] {
    const pt = isPtEnabled()
    return aboutMember
        ? [
              ...(pt ? ["PT 횟수가 얼마나 남았어?", "이번 달 출석은 어때?"] : []),
              "이번 달에 운동한 날은 언제야?",
              "최근 3개월 벤치프레스 추이는 어때?",
              "이번 주 칼로리 적자는 얼마야?",
              "이번 주 단백질 목표는 채웠어?",
          ]
        : [
              ...(pt ? ["오늘 PT 일정 알려 줘", "다음 주 PT 일정이 없는 회원은 누구야?"] : []),
              "최근 14일 동안 운동 기록이 없는 회원은 누구야?",
              "회원 신청은 어디에서 승인해?",
          ]
}

/* ---------- what this device offers without the assistant ---------- */

export const OFFER_TEXT: Record<Exclude<OfferReason, "none"> | "guide", string> = {
    guide: "그동안 이 안내에서 방법을 볼 수 있어요.",
    member: "아래에 적힌 내용만 확인해요. 누구의 기록인지 직접 골라 주세요. 입력한 이름으로는 회원을 고르지 않아요.",
    choose: "여러 뜻으로 읽을 수 있어요. 궁금한 내용을 골라 주세요.",
    partial: `질문에 꼭 맞는 안내는 찾지 못했어요. ${NO_GUESS} 비슷한 안내만 보여 드려요.`,
    action: "저는 읽기만 해요. 승인, 예약, 변경, 전송은 대신 하지 않아요.",
    period: "그 기간은 확인할 수 없어요. 아래에 적힌 기간만 볼 수 있어요.",
    absence: "운동을 쉰 날은 알 수 없어요. 회원이 공유하지 않은 날일 수도 있어요. 공유된 운동한 날만 볼 수 있어요.",
    goal: "목표와의 차이는 에너지 적자가 아니어서 답할 수 없어요. 섭취량과 총소모 추정치로 계산한 적자만 볼 수 있어요.",
    hypothetical: "가정한 상황은 계산하지 않아요. 공유된 실제 기록만 볼 수 있어요.",
    ptOff: "PT 일정 기능이 꺼져 있어 확인할 수 없어요.",
}

/** 403 and 404 have several causes, and the server does not say which. */
export function insightErrorText(error: TrainerErrorKind): string {
    if (error === "forbidden" || error === "notFound") return "지금은 볼 수 없어요. 연결, 동의, 공유 가운데 하나가 끝났을 수 있어요."
    return trainerErrorMessage("load", error)
}

/**
 * Nicknames repeat, so the connection time is always part of the name. Two in the same minute get the seconds: a
 * number would move to the next member when the first one leaves. It is only for links made in the same second, and it
 * follows the link id, because the server may list the same two in another order next time.
 */
export function memberLabels(links: readonly TrainerLink[]): Map<string, string> {
    const minute = (link: TrainerLink) => `${link.partnerAlias} · ${formatKstDateTime(link.createdAt)}`
    const second = (link: TrainerLink) => `${minute(link)} ${Number(link.createdAt.slice(17, 19))}초`
    const same = (link: TrainerLink, name: (link: TrainerLink) => string) => links.filter((other) => name(other) === name(link))
    return new Map(
        links.map((link) => {
            if (same(link, minute).length === 1) return [link.linkId, `${minute(link)} 연결`]
            const twins = same(link, second).sort((a, b) => (a.linkId < b.linkId ? -1 : 1))
            return [link.linkId, `${second(link)} 연결${twins.length > 1 ? ` (${twins.indexOf(link) + 1})` : ""}`]
        }),
    )
}

export function rangeLabel(from: string, to: string): string {
    const year = (ymd: string) => `${ymd.slice(0, 4)}년 `
    return `${year(from)}${dateLabel(from)} ~ ${from.slice(0, 4) === to.slice(0, 4) ? "" : year(to)}${dateLabel(to)}`
}

/** Text goes through as it is. Anything that looks like an address becomes a link only when this app knows it. */
export function sourceView(source: string, guides: readonly Guide[]): { text: string; href: string | null } {
    const screen = screenName(source)
    if (screen !== null) return { text: `${screen} 화면`, href: source }
    const guide = guides.find((item) => item.source === source)
    if (guide) return { text: `안내: ${guide.title}`, href: source }
    const address = /^[/\\#]|^[a-z][a-z0-9+.-]*:|:\/\//i.test(source)
    return { text: address ? "확인되지 않은 주소라서 연결하지 않았어요" : source, href: null }
}

/** Appointments come from the PT calendar. The member did not share them as records. */
export const basisLabel = (insight: Insight): string =>
    !insight.available ? "확인 불가" : insight.topic === "PT_NEXT_WEEK" ? "PT 일정 기준" : "공유 기록 기준"

export interface InsightView {
    unavailable: boolean
    figures: { label: string; value: string }[]
    notes: string[]
}

/** The server's reason is for people when it is Korean text. A code is not shown. */
const readable = (reason: string | null): string => (reason && /[가-힣]/.test(reason) && reason.length <= 200 ? reason : "이유는 전달받지 못했어요.")

const NO_DATES = "근거 날짜는 전달받지 못했어요."

export function describeInsight(insight: Insight): InsightView {
    if (!insight.available) {
        const verb = insight.topic === "ENERGY_DEFICIT" ? "계산할 수 없어요" : "확인할 수 없어요"
        return {
            unavailable: true,
            figures: [{ label: TOPIC_LABEL[insight.topic], value: verb }],
            notes: [
                readable(insight.reason),
                "0이라는 뜻이 아니에요.",
                ...(insight.topic === "PT_NEXT_WEEK" ? [] : [`근거가 확인된 날은 ${insight.evidenceDays}일이에요.`]),
            ],
        }
    }
    switch (insight.topic) {
        case "WORKOUT_DATES":
            return {
                unavailable: false,
                figures: [{ label: "공유된 운동한 날", value: `${insight.evidenceDays}일` }],
                notes:
                    insight.evidenceDays === 0
                        ? ["공유된 완료 운동이 없어요. 공유하지 않은 운동은 알 수 없어서, 쉬었다는 뜻은 아니에요."]
                        : ["완료한 운동 가운데 회원이 공유한 것만, 같은 날은 한 번만 셌어요. 운동 종류나 부위는 나누지 않았어요."],
            }
        case "PT_NEXT_WEEK":
            return {
                unavailable: false,
                figures: [
                    { label: "확정", value: `${insight.confirmed}건` },
                    { label: "대기", value: `${insight.pending}건` },
                ],
                notes: [
                    "대기는 회원이 아직 수락하지 않은 제안이에요. 확정에 더하지 않았어요.",
                    // Without its dates a number of days cannot be checked, so it is not repeated here.
                    ...(insight.dates.length > 0
                        ? [`일정이 있는 날은 ${insight.evidenceDays}일이에요. 같은 날 여러 건은 하루로 셌어요.`]
                        : insight.confirmed + insight.pending > 0
                          ? [NO_DATES]
                          : []),
                    // The server sends one list for both, so a pending day would otherwise look confirmed.
                    ...(insight.dates.length > 0 && insight.pending > 0
                        ? [
                              insight.confirmed > 0
                                  ? "날짜에는 확정과 대기가 함께 들어 있어요. 날짜별 상태는 PT 캘린더에서 확인해 주세요."
                                  : "날짜는 모두 대기 중인 제안이에요.",
                          ]
                        : []),
                ],
            }
        case "ENERGY_DEFICIT": {
            const amount = Math.round(insight.deficitKcal)
            const value = `${Math.abs(amount).toLocaleString("ko-KR")}kcal`
            const days = rangeDays(insight.from, insight.to)
            const left = days - insight.evidenceDays
            return {
                unavailable: false,
                figures: [{ label: amount < 0 ? "소모보다 더 먹은 양" : "에너지 적자", value }],
                notes: [
                    ...(amount < 0 ? ["적자가 아니라 섭취가 소모 추정치보다 많았어요."] : []),
                    `${days}일 중 ${insight.evidenceDays}일${left > 0 ? "만" : "을 모두"} 계산했어요. 하루 섭취량 전체가 공유되고 총소모 추정치도 있는 날이에요.`,
                    ...(left > 0 ? [`나머지 ${left}일은 근거가 부족해서 뺐어요. 0으로 채우지 않았어요.`] : []),
                    ...(insight.dates.length === 0 ? [NO_DATES] : []),
                    "총소모는 추정치예요. 목표 섭취량과의 차이가 아니에요.",
                ],
            }
        }
    }
}
