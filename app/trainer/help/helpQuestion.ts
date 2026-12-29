/**
 * Reads a typed question on this device, for when the assistant did not answer. The words decide only which guides and
 * records are offered as buttons, and they never pick a member. When in doubt this returns an offer to choose from, not
 * an answer.
 */
import type { Guide, InsightTopic } from "./helpContract"

export type OfferReason =
    /** A member question. The trainer still has to say who. */
    | "member"
    /** More than one reading. */
    | "choose"
    /** Some words occur in a guide and others do not, so the guide may not answer the question. */
    | "partial"
    /** Asks the helper to do something. It only reads. */
    | "action"
    | "period"
    | "absence"
    | "goal"
    | "hypothetical"
    | "ptOff"
    | "none"

export type Reading = { type: "guide"; guide: Guide } | { type: "offer"; reason: OfferReason; topics: InsightTopic[]; guides: Guide[] }

const MAX_CHOICES = 3

/** NFC: Hangul pasted from macOS arrives decomposed and would match nothing. */
const plain = (text: string): string => text.normalize("NFC").toLowerCase()
/** Korean spacing varies ("이번 달", "이번달"), so patterns run on text without spaces or punctuation. */
const squash = (text: string): string => plain(text).replace(/[^\p{L}\p{N}]+/gu, "")

/** "어떻게 돼?" asks how something stands, not how to do it. */
const HOW_TO = /방법|어떻게(?!돼|되|됐|됩)|어디|하려면|순서|절차|사용법/

/** The group in "잡아 줄 수 있어?" is the end of the verb, which belongs to what is asked for. */
const REQUEST = /([아어여해려와워내꿔겨켜])(?:줄|주실)(?:수|래)|줘(?!야|도)|주세요|줄래|부탁/
/** Requests that only read: "알려 줘", "계산해 줘". */
const READS = /(알려|보여|가르쳐|찾아|세어|말해|답해|(설명|안내|확인|계산|조회)(해|을|를)?)$/
const COMMAND = /((승인|거절|취소|삭제|변경|수정|등록|예약|추가|제안|확정|수락|철회|초대|전송|해제|공유)(해|하자|시켜|해라)|잡아|보내|바꿔|지워|끊어|만들어|옮겨)$/

function asksForAction(text: string): boolean {
    const request = REQUEST.exec(text)
    if (request) return !READS.test(text.slice(0, request.index + (request[1]?.length ?? 0)))
    return COMMAND.test(text) && !HOW_TO.test(text)
}

const PERIODS = { month: /이번달|이달|금월/, week: /이번주|금주/, nextWeek: /다음주|차주|담주/ }
const OTHER_PERIOD = /지난|저번|어제|그제|오늘|내일|모레|올해|작년|내년|다음달|담달|최근|평균|매일|매주|\d(월|일|주|년|개월)|[월화수목금토일]요일|주말/
/** Asks for a fact, not for an explanation. */
const FACT = /어떻게(돼|되|됐|됩)|며칠|몇|언제|얼마|날짜|일수|횟수|했|있어|있나|남았|알려|보여|계산|조회|확인/

const TOPICS: Record<InsightTopic, { period: keyof typeof PERIODS; subject: RegExp; not?: RegExp }> = {
    // Sets, weights, minutes and kinds of exercise are other questions. A count of days would look like an answer to
    // them. The list cannot be complete, so the offer and the answer also say what is counted.
    WORKOUT_DATES: {
        period: "month",
        subject: /운동|출석/,
        not: /세트|무게|중량|kg|볼륨|시간|몇분|칼로리|소모|루틴|종목|부위|하체|상체|가슴|어깨|복근|허벅지|엉덩이|등운동|팔운동|유산소|근력|웨이트|스쿼트|벤치|데드|필라테스|요가|러닝|달리기/,
    },
    PT_NEXT_WEEK: { period: "nextWeek", subject: /(^|[^a-z])pt([^a-z]|$)|피티/ },
    // "How much did they eat" is not a deficit, so calories alone do not match.
    ENERGY_DEFICIT: { period: "week", subject: /적자|흑자|잉여|덜먹|더먹|섭취.*소모|소모.*섭취|목표.*(칼로리|섭취)|(칼로리|섭취).*목표/ },
}
const TOPIC_ORDER = Object.keys(TOPICS) as InsightTopic[]

/** Days without a shared workout may simply not be shared, so they cannot be called rest days. */
const ABSENCE = /(안|못)(한|했|하는|간|갔|온|왔|나온|나왔)|빠진|빠졌|빠지|쉰|쉬었|쉬는|빼먹|결석/
/** Without spaces "이번 달 동안 한 운동" contains "안 한", and "운동 안 한 날" contains "동안". Only the first is not an absence. */
const asksAbsence = (text: string): boolean => ABSENCE.test(text.replace(/(^|[^운활])동안/g, "$1"))
const HYPOTHETICAL = /만약|만일|가정|다면|라면|예측|예상/
const GOAL = /목표|권장/

function asksOtherPeriod(text: string, topic: InsightTopic): boolean {
    // "이번 달 오늘까지" is exactly the period that is covered.
    if (OTHER_PERIOD.test(text.replace("오늘까지", ""))) return true
    return Object.entries(PERIODS).some(([name, pattern]) => name !== TOPICS[topic].period && pattern.test(text))
}

function askedTopics(text: string): InsightTopic[] {
    if (HOW_TO.test(text)) return []
    const dated = OTHER_PERIOD.test(text) || Object.values(PERIODS).some((pattern) => pattern.test(text))
    if (!dated && !FACT.test(text)) return []
    return TOPIC_ORDER.filter((topic) => TOPICS[topic].subject.test(text) && !TOPICS[topic].not?.test(text))
}

const ENDING = /(으려면|려면|하려면|하는|하나요|하기|하면|하고|해요|했어|해|할|한|는)$/
const PARTICLE = /(으로|에서|에게|한테|까지|부터|이랑|은|는|이|가|을|를|의|에|로|도|만|와|과|랑)$/
const FILLER = new Set(["방법", "어떻게", "어디", "어디서", "알려", "알려줘", "알려주세요", "보여줘", "설명", "설명해줘", "뭐야", "무엇", "순서", "절차", "사용법"])

function words(text: string): string[] {
    const cut = (word: string, tail: RegExp) => (word.replace(tail, "").length >= 2 ? word.replace(tail, "") : word)
    const found = plain(text)
        .split(/[^\p{L}\p{N}]+/u)
        .filter((word) => !FILLER.has(word))
        // Twice for the particles: "회원에게는".
        .map((word) => cut(cut(cut(word, ENDING), PARTICLE), PARTICLE))
        .filter((word) => word.length >= 2 && !FILLER.has(word))
    return [...new Set(found)]
}

/** These fit any question, so two that share only them have nothing in common: "그럼 이번 달은 어때?". */
const GENERAL = /^(?:회원|그럼|그러면|그리고|그래서|그런데|근데|그거|그건|그게|혹시|이번|다음|아직|다시|어때|어떤|얼마|정도|있어|있나|있는|없어|없나|맞아|부탁|궁금)/

/** What a question is about, without the time: another month is another question. */
const subjectsOf = (text: string): string[] =>
    words(text).filter((word) => !GENERAL.test(word) && !OTHER_PERIOD.test(word) && !Object.values(PERIODS).some((pattern) => pattern.test(word)))

/** The same question in other words, and not the next one: at least half of what the first is about is still in it. */
export function isRewrite(first: string, second: string): boolean {
    const before = subjectsOf(first)
    const after = new Set(subjectsOf(second))
    const shared = before.filter((word) => after.has(word)).length
    return shared > 0 && shared * 2 >= before.length
}

/** `complete`: every word of the question occurs in the guides returned. Otherwise they are only suggestions. */
function findGuides(text: string, guides: readonly Guide[]): { guides: Guide[]; complete: boolean; inTitle: boolean } {
    const wanted = words(text)
    const scored = guides
        .map((guide) => {
            const title = squash(guide.title)
            const body = squash([guide.conditions, ...guide.steps, guide.limitations].join(" "))
            const titleHits = wanted.filter((word) => title.includes(word)).length
            const bodyHits = wanted.filter((word) => !title.includes(word) && body.includes(word)).length
            return { guide, titleHits, score: titleHits * 3 + bodyHits, complete: titleHits + bodyHits === wanted.length }
        })
        .filter((entry) => entry.score > 0)
        .sort((a, b) => b.score - a.score)
    const complete = scored.filter((entry) => entry.complete)
    const pool = complete.length > 0 ? complete : scored
    const best = pool.filter((entry) => entry.score === pool[0].score)
    return {
        guides: best.slice(0, MAX_CHOICES).map((entry) => entry.guide),
        complete: complete.length > 0,
        inTitle: best.length > 0 && best[0].titleHits > 0,
    }
}

export function readQuestion(text: string, guides: readonly Guide[], topics: readonly InsightTopic[]): Reading {
    const question = squash(text)
    const found = findGuides(text, guides)
    const offer = (reason: OfferReason, offered: InsightTopic[] = [], suggested: Guide[] = []): Reading => ({
        type: "offer",
        reason,
        topics: offered,
        guides: suggested,
    })

    if (asksForAction(question)) return offer("action", [], found.guides)

    const asked = askedTopics(question)
    if (asked.length === 0) {
        if (found.guides.length === 0) return offer("none")
        if (found.complete && found.guides.length > 1) return offer("choose", [], found.guides)
        return found.complete && found.inTitle ? { type: "guide", guide: found.guides[0] } : offer("partial", [], found.guides)
    }

    const open = asked.filter((topic) => topics.includes(topic))
    if (open.length === 0) return offer("ptOff")
    if (asked.length > 1) return offer("choose", open)

    const [topic] = asked
    if (topic === "WORKOUT_DATES" && asksAbsence(question)) return offer("absence", asked)
    if (HYPOTHETICAL.test(question)) return offer("hypothetical", asked)
    if (topic === "ENERGY_DEFICIT" && GOAL.test(question)) return offer("goal", asked)
    if (asksOtherPeriod(question, topic)) return offer("period", asked)
    return found.complete ? offer("choose", asked, found.guides) : offer("member", asked)
}
