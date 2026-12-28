/** Korean copy of the help screen. No React and no network. */
import { dateLabel } from "@/app/coaching/coachingLogic"
import type { TrainerLink } from "../contract"
import { type TrainerErrorKind, trainerErrorMessage } from "../errors"
import { formatKstDateTime } from "../format"
import { type Guide, type Insight, type InsightTopic, rangeDays } from "./helpContract"
import type { OfferReason } from "./helpQuestion"
import { screenName } from "./helpRoutes"

export const TOPIC_LABEL: Record<InsightTopic, string> = {
    WORKOUT_DATES: "이번 달 공유된 운동한 날",
    PT_NEXT_WEEK: "다음 주 PT 일정",
    ENERGY_DEFICIT: "이번 주 에너지 적자",
}

const NO_GUESS = "추측해서 답하지 않을게요."

export const MISSING_GUIDE_TEXT = `이 안내의 근거를 지금 확인하지 못했어요. ${NO_GUESS}`

export const OFFER_TEXT: Record<OfferReason, string> = {
    member: "아래에 적힌 내용만 확인해요. 누구의 기록인지 직접 골라 주세요. 입력한 이름으로는 회원을 고르지 않아요.",
    choose: "여러 뜻으로 읽을 수 있어요. 궁금한 내용을 골라 주세요.",
    partial: `질문에 꼭 맞는 안내는 찾지 못했어요. ${NO_GUESS} 비슷한 안내만 보여 드려요.`,
    action: "저는 읽기만 해요. 승인, 예약, 변경, 전송은 대신 하지 않아요.",
    period: "그 기간은 확인할 수 없어요. 아래에 적힌 기간만 볼 수 있어요.",
    absence: "운동을 쉰 날은 알 수 없어요. 회원이 공유하지 않은 날일 수도 있어요. 공유된 운동한 날만 볼 수 있어요.",
    goal: "목표와의 차이는 에너지 적자가 아니어서 답할 수 없어요. 섭취량과 총소모 추정치로 계산한 적자만 볼 수 있어요.",
    hypothetical: "가정한 상황은 계산하지 않아요. 공유된 실제 기록만 볼 수 있어요.",
    ptOff: "PT 일정 기능이 꺼져 있어 확인할 수 없어요.",
    none: `등록된 안내에서 근거를 찾지 못했어요. ${NO_GUESS}`,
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
