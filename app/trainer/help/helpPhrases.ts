/**
 * Ordinary Korean that has the shape of a full name: a counter, a noun or a verb with its ending. "장인지" is one after "몇",
 * and "채우나" is one at the end of a question, but both can also be somebody. So the word alone never decides here: each
 * rule needs the words around it, and in any other place it stays a name.
 *
 * None of these are in helpWords.ts, because a word there also changes how the given name of a linked member is found.
 */

const ONES = "(?:한|두|세|네|다섯|여섯|일곱|여덟|아홉)"
/** A number that stands alone or before its counter: "3", "세", "열두". */
const NUMBER = `(?:^|[^\\p{L}\\p{N}])(?:\\d+|열?${ONES}|열|스무)`
const COUNTER = "(?:장|회|건|명|개|번|주|일|분|시간|세트|kg|킬로|퍼센트|%)"

const AFTER_WORD = /[\p{L}\p{N}]\s+$/u
/** Nothing but the end of the sentence follows, also after the polite "요". */
const AT_END = /^요?\s*(?:$|[?!.,~…])/

/** "한건만", "한명도": one of something. Other particles make usual names: "한명은", "한시은". */
const ONE_ONLY = /^한[건명장회시][만도]$/
const COUNTED_THING = /(?:예약|수업|일정|레슨|상담|신청)[이은을]?\s+$/

/** "몇 장인지", "세 주정도": the counters that are also family names, with what can follow a counter. */
const COUNTER_FORM = /^[장주차원권강조](?:인[가지]|이[지나라]|정도)$/
const HOW_MANY = /몇\s+$/
const NUMBERED = new RegExp(`${NUMBER}\\s+$`, "u")

/** "다음 주인지". */
const WEEK_FORM = /^주(?:인[가지]|이[지나라])$/
const WHICH_WEEK = /(?:이번|지난|저번|다음|담)\s+$/

/** "이하인가" in its short form, which only makes sense after an amount: "한 장 이한가". */
const AT_MOST_FORM = /^이한가$/
const AMOUNT = new RegExp(`${NUMBER}\\s*${COUNTER}\\s*$`, "iu")

/** "컨펌 전인가": "before", asked. 전인지 is a usual name, so that one needs a verb: "시작하기 전인지". */
const BEFORE_ASKED = /^전인가$/
const BEFORE_FORM = /^전(?:인지|이[지나라])$/
const DOING = /[하되오가나]기\s+$/

/** "꽉 채우나?": verbs that start like a family name. None with "하나", which is a usual given name: 정하나, 강하나. */
const ASKED_VERB = /^(?:채우|배우|남기|이기|나가|안가|(?:오|하|주)시)나$/

/** `named`: a title or a topic follows, as it does after a name: "전인지 PT". */
export function isPhrase(before: string, word: string, after: string, named: boolean): boolean {
    if (HOW_MANY.test(before) && COUNTER_FORM.test(word)) return true
    // In colloquial questions the time adverb can follow the predicate.
    if (BEFORE_ASKED.test(word) && /(?:확정|컨펌|승인|신청|예약|시작|취소|종료)\s+$/u.test(before) &&
        /^요?\s+(?:아직도?|지금)\s*[?!.,~…]*$/u.test(after)) return true
    if (AT_END.test(after)) {
        if (AT_MOST_FORM.test(word)) return AMOUNT.test(before)
        if (BEFORE_ASKED.test(word) || ASKED_VERB.test(word)) return AFTER_WORD.test(before)
    }
    if (ONE_ONLY.test(word)) return !/^[\p{L}\p{N}]/u.test(after) && (!named || COUNTED_THING.test(before))
    if (named) return false
    return (
        (COUNTER_FORM.test(word) && NUMBERED.test(before)) ||
        (WEEK_FORM.test(word) && WHICH_WEEK.test(before)) ||
        (BEFORE_FORM.test(word) && DOING.test(before))
    )
}
