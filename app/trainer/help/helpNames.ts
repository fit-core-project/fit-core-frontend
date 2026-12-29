/**
 * Member names in a typed question, read on this device from the nicknames of the linked members only. A name never picks a
 * member: it only decides who comes first in the list the trainer chooses from. And it never leaves: every name found here
 * is taken out of the question before it is sent, whichever button sends it.
 *
 * A name that belongs to no linked member is recognized by its shape (a family name and usual given-name syllables, or a
 * title behind it). That is a guess, so it can miss a name, and it can take a word for one. Then the screen asks once more
 * than needed.
 */
import { NEUTRAL_ALIAS, type TrainerLink } from "../contract"

/** What stands in for a name. The server gets the member as a link id, not as a word. */
const SOMEONE = "회원"

/**
 * What questions to the assistant are about. As a nickname, one of these only counts with a title behind it: "운동 기록" is
 * not about the member called 운동.
 */
const TOPICS = new Set(
    `회원 트레이너 코치 선생 강사 관장 고객 대표 담당 사람 누구 누가 여러분 전체 전부 모두 모든 우리 신규 기존 유료 무료 휴면 정지 탈퇴
    이름 오늘 내일 어제 모레 이번 지난 다음 최근 현재 지금 오전 오후 주말 주간 월간 하루
    운동 기록 일정 출석 결석 지각 수업 횟수 잔여 예약 취소 변경 확정 대기 캘린더 벤치 벤치프레스 중량 볼륨 추이 변화 비교 정체 유산소 근육 체중
    체성분 체지방 인바디 지방 칼로리 적자 단백질 목표 식단 섭취 소모 기능 안내 방법 화면 메뉴 설정 사용 이용 신청 승인 거절 초대 코드 연결 해제 공유
    동의 권한 조회 확인 선택 등록 pt ai vip app`.split(/\s+/),
)
/** Also starts like a family name, so it would look like the name of somebody unknown. A linked member can still be called 하나. */
const WORDS = new Set([
    ...TOPICS,
    ...`우수 이달 한달 한주 이전 이후 이하 이상 이정도 정도 한동안 신기록 고강도 강도 유연성 유연 전완근 이두근 오운완 심박수 안정 안정기 안정화 이용자
    전송 방문 상담 문의 문제 문자 전화 전환 전문가 주문 주의 조정 조건 고정 고민 유지 유효 진행 성공 허용 배정 구성 성인 성장 성별 성수기 남자 남성
    나이 장소 정보 정리 정산 정상 원인 차이 이유 이동 이해 이미지 이자리 안전 양호 최대 최소 최초 우선 노하우 한의원
    남은 남은지 안한 안한지 안하신 안온 안온지 안나온 나온 나온지 오신 하신 주신 심한 강한 원한 정한 구한 전한 나은 하나 하지만 하지마 하다가 하기전
    오기전 한가지`.split(/\s+/),
])
const isTopic = (text: string): boolean => TOPICS.has(text.toLowerCase())

const VERB_END = /(?:하는|되는|한|된|할|될|해)$/
const hasFinal = (word: string): boolean => (word.charCodeAt(word.length - 1) - 0xac00) % 28 > 0

/** One of the words, also with an ending. A title follows a word like "신청한", but after "조정은" it makes that a name. */
function isWord(text: string, titled: boolean): boolean {
    const stem = text.slice(0, -1)
    // Which particle follows depends on the last sound: "유지는", so "유지은" is a name.
    const particle = hasFinal(stem) ? /[은이을과의도만에]$/ : /[는가를와의도만에로]$/
    return [text, text.replace(VERB_END, ""), ...(!titled && particle.test(text) ? [stem] : [])].some((word) => WORDS.has(word.toLowerCase()))
}

const FAMILY = "(?:남궁|황보|제갈|선우|독고|사공|서문|[김이박최정강조윤장임한오서신권황안송류유홍전고문손양배백허남심노하곽성차주우구민진나엄채원천방공현])"
const GIVEN =
    "[가강건겸경관광규균근기길나남다단달담대덕도동두라란람래련령리린림마만명모무문미민범별병보복봉빈산상새서석선설섭성세소솔송수숙순승시식신아안애연영예온옥완용우욱운웅원월유윤율은의이익인일자장재전정제조종주준중지진찬창채천철초춘충태택평필하학한해향혁현협형혜호홍화환회효후훈휘희]"
const FULL_NAME = new RegExp(`^(${FAMILY})([가-힣]{2})$`)
const USUAL_NAME = new RegExp(`^${FAMILY}${GIVEN}{1,2}$`)

/** Looks like a name, but is none. */
const NO_NAME = /(?:체질량|체지방|비만|혈당|근육)\s*지수|날씨|글씨|솜씨|말씨|아저씨|아가씨/g

const PARTICLE = "(?:이?(?:는|가|를|의|도|랑|네|만|나|야|한테|하고|에게|에서|에|보다|부터|까지|꺼|거)|은|을|과|와|이|아|께서?)?(?:요|이요|는|은|도|만|의)?"
const EDGE = "(?![\\p{L}\\p{N}])"
/** "회원권" and "회원가입" are words of their own. "회원수업" is not "회원수". */
const MEMBER_TITLE = "\\s*회원(?!권|가입|관리|목록|수(?!업))"
const POLITE_TITLE = `\\s*(?:님|씨)${PARTICLE}(?![가-힣])`
const TITLE = `(?:${MEMBER_TITLE}|${POLITE_TITLE})`

/** A look-behind would not run in Safari before 16.4, so what stands before a name is group 1 and is left where it is. */
const OPEN = "(?:^|[^\\p{L}\\p{N}])"
/** Spaces are often left out: "이번달하늘", "하늘출석". For text that is not in these lists see `attachedIn`. */
const BEFORE = `(${OPEN}(?:(?:(?:이번|지난|저번|다음)\\s*(?:달|주)|오늘|내일|어제|최근|그럼|그러면|그리고|우리|회원|pt|피티)\\s*)*)`
const TOPIC = "(?:pt|피티|출석|운동|벤치|단백질|칼로리|체성분|체중|인바디|기록|일정|수업|식단|횟수|잔여|이번|지난|다음|오늘|몇)"
const AFTER = `(?=${TITLE}|${TOPIC}|${PARTICLE}${EDGE})`
/** One letter is also the start of ordinary words, so it stands alone or has a title or a plain particle behind it. */
const AFTER_LETTER = `(?=${TITLE}|(?:은|는|이|가|을|를|의|도|와|과)?${EDGE})`

const search = (before: string, name: string, after: string) => new RegExp(`${before}(?:${name})${after}`, "giu")
const escape = (text: string): string => text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")
const nfc = (text: string): string => text.normalize("NFC")

/** How well a nickname fits what was typed. Up to `SHORT` it is that name, after that it may well be somebody else's. */
const EXACT = 0
/** "김철수" for the nickname "김철수 2", a shorter nickname inside a longer one, or one that is written onto other text. */
const PART = 1
/** "철수" for 김철수. */
const SHORT = 2
/** "김철수" for the nickname 철수. */
const WITH_FAMILY = 3
/** One syllable differs, or one is a part of the other. */
const SIMILAR = 4
const UNRELATED = 5

/** null: the member has no nickname, only the text that is shown instead, or one that is no name. */
function aliasOf(link: TrainerLink): string | null {
    const alias = nfc(link.partnerAlias).trim()
    return ["", SOMEONE, NEUTRAL_ALIAS].includes(alias) ? null : alias
}

/** The names inside a nickname: itself, or its words if it also has digits, spaces or signs. */
const partsOf = (link: TrainerLink): string[] => (aliasOf(link)?.match(/\p{L}{2,}/gu) ?? []).filter((part) => !isTopic(part))

/** 철수 for 김철수. */
const givenOf = (parts: string[]): string[] => parts.flatMap((part) => FULL_NAME.exec(part)?.[2] ?? []).filter((name) => !isTopic(name))

function patternsOf(link: TrainerLink): { pattern: RegExp; rank: number }[] {
    const alias = aliasOf(link)
    if (alias === null) return []
    const exact = alias.split(/\s+/).map(escape).join("\\s*")
    if ([...alias].length === 1) return [{ pattern: search(`(${OPEN})`, exact, AFTER_LETTER), rank: EXACT }]
    if (isTopic(alias)) return [{ pattern: search(BEFORE, exact, `(?=${TITLE})`), rank: EXACT }]
    const parts = partsOf(link)
    return [
        { pattern: search(BEFORE, exact, AFTER), rank: EXACT },
        ...parts.filter((part) => part !== alias).map((part) => ({ pattern: search(BEFORE, part, AFTER), rank: PART })),
        ...givenOf(parts).map((name) => ({ pattern: search(BEFORE, name, AFTER), rank: SHORT })),
        ...(/^[가-힣]{2,3}$/.test(alias) ? [{ pattern: search(BEFORE, `${FAMILY}${exact}`, AFTER), rank: WITH_FAMILY }] : []),
    ]
}

interface Span {
    start: number
    end: number
}

function spansOf(text: string, pattern: RegExp): (Span & { word: string })[] {
    return [...text.matchAll(pattern)].map((match) => {
        const start = match.index + match[1].length
        const end = match.index + match[0].length
        return { start, end, word: text.slice(start, end) }
    })
}

/** "쉬는 회원", "안 나온 회원", "이렇게 회원을": what ends like this describes a member or a verb and is no name. */
const describes = (word: string): boolean => [4, 8].includes((word.charCodeAt(word.length - 1) - 0xac00) % 28) || /[에게서로고면히씩이가도만지]$/.test(word)

/** Names that are no linked member's nickname. */
function strangersIn(text: string): Span[] {
    const beforeMember = spansOf(text, search(BEFORE, `${FAMILY}[가-힣]{1,2}|[a-z]{2,20}`, `(?=${MEMBER_TITLE})`)).filter(
        ({ word }) => USUAL_NAME.test(word) || /^[a-z]/i.test(word) || (word.length > 2 && !describes(word)),
    )
    const beforePolite = spansOf(text, search(BEFORE, "[가-힣]{2,4}|[a-z]{2,20}", `(?=${POLITE_TITLE})`))
    const bare = spansOf(text, search(BEFORE, `${FAMILY}${GIVEN}{2}`, AFTER))
    return [...[...beforeMember, ...beforePolite].filter(({ word }) => !isWord(word, true)), ...bare.filter(({ word }) => !isWord(word, false))]
}

const hangulPartsOf = (link: TrainerLink): string[] => partsOf(link).filter((part) => /^[가-힣]+$/.test(part))

/** "하늘별" while only 하늘 is linked: may be somebody else with a longer name. */
function longerIn(text: string, links: readonly TrainerLink[]): Span[] {
    const parts = new Set(links.flatMap(hangulPartsOf))
    return [...parts].flatMap((part) => spansOf(text, search(BEFORE, `${part}[가-힣]`, AFTER))).filter(({ word }) => !isWord(word, false))
}

/**
 * A nickname on text that no pattern knows: "김철수상태는", "요새김철수". Three syllables are a name wherever they stand. Two
 * are also a part of many words, so they only count at the start of one: 지수 is not in "체질량지수".
 */
function attachedIn(text: string, links: readonly TrainerLink[]): (Span & { link: TrainerLink; rank: number })[] {
    const found = links.flatMap((link) => {
        const parts = hangulPartsOf(link)
        return [
            ...parts.flatMap((part) => spansOf(text, search(part.length > 2 ? "()" : BEFORE, part, "")).map((span) => ({ ...span, link, rank: PART }))),
            ...givenOf(parts).flatMap((name) => spansOf(text, search(BEFORE, name, "")).map((span) => ({ ...span, link, rank: SHORT }))),
        ]
    })
    if (found.length === 0) return []
    // 유산 is not in "유산소" either.
    const words = [...WORDS].flatMap((word) => spansOf(text, search("()", word, "")))
    return found.filter(({ start, end }) => !words.some((word) => word.start <= start && end <= word.end && word.end - word.start > end - start))
}

/** Close enough to be mistaken for the other one. */
function isSimilar(typed: string, name: string): boolean {
    const [a, b] = [typed.toLowerCase(), name.toLowerCase()]
    if (a.length < 2 || b.length < 2) return false
    if (a.includes(b) || b.includes(a)) return true
    return a.length === b.length && a.length > 2 && [...a].filter((letter, index) => letter !== b[index]).length === 1
}

/**
 * The members whose nickname, or a part of it, is anywhere in the text. No pattern above can fit any other member, and trying
 * them all takes seconds with a long question and a few hundred members.
 */
function mentionedIn(text: string, links: readonly TrainerLink[]): TrainerLink[] {
    const joined = (words: string) => words.replace(/\s+/g, "").toLowerCase()
    const typed = joined(text)
    return links.filter((link) => {
        const parts = partsOf(link)
        return [aliasOf(link) ?? [], parts, givenOf(parts)].flat().some((name) => typed.includes(joined(name)))
    })
}

interface Name extends Span {
    word: string
    /** The best rank per member. */
    ranks: Map<TrainerLink, number>
}

function namesIn(text: string, links: readonly TrainerLink[]): Name[] {
    // Same length, so that the positions stay.
    const readable = text.replace(NO_NAME, (word) => "·".repeat(word.length))
    const mentioned = mentionedIn(readable, links)
    const members = mentioned.flatMap((link) => patternsOf(link).flatMap(({ pattern, rank }) => spansOf(readable, pattern).map(({ start, end }) => ({ start, end, link, rank }))))
    const apartFrom = (taken: Span[]) => (span: Span) => !taken.some(({ start, end }) => start < span.end && span.start < end)
    // "하늘은" is 하늘 with a particle, not a longer name.
    const others = [...strangersIn(readable), ...longerIn(readable, mentioned).filter(apartFrom(members))]
    const attached = attachedIn(readable, mentioned).filter(apartFrom([...members, ...others]))
    const found: (Span & { link: TrainerLink | null; rank: number })[] = [
        ...members,
        ...attached,
        ...others.map(({ start, end }) => ({ start, end, link: null, rank: SIMILAR })),
    ].sort((a, b) => a.start - b.start)

    // What overlaps is one name that can be read in more than one way.
    const groups: (Span & { readings: typeof found })[] = []
    for (const reading of found) {
        const last = groups.at(-1)
        if (last && reading.start < last.end) {
            last.end = Math.max(last.end, reading.end)
            last.readings.push(reading)
        } else groups.push({ start: reading.start, end: reading.end, readings: [reading] })
    }
    return groups.map(({ start, end, readings }) => {
        const word = text.slice(start, end)
        const ranks = new Map<TrainerLink, number>()
        const add = (link: TrainerLink, rank: number) => ranks.set(link, Math.min(rank, ranks.get(link) ?? rank))
        for (const reading of readings) {
            if (reading.link) add(reading.link, reading.rank === EXACT && reading.end - reading.start < end - start ? PART : reading.rank)
        }
        for (const link of links) if (partsOf(link).some((part) => isSimilar(word, part))) add(link, SIMILAR)
        return { start, end, word, ranks }
    })
}

export interface NamedQuestion {
    /** The question without any of the names. The only form that may be sent. */
    text: string
    /** Has a name in it, so the trainer has to say who is meant, unless `isOnly`. */
    named: boolean
    /** More than one person. A question is about one member. */
    several: boolean
    /** Certainly about a linked member, so it cannot be asked about nobody. */
    certain: boolean
    /** Members with that name, the best fit first. The order of the list decides between equals. */
    same: TrainerLink[]
    /** Members whose name is only close to it. */
    similar: TrainerLink[]
    /** Every name is exactly this member's nickname, and no one else has the same. */
    isOnly: (member: TrainerLink | undefined) => boolean
}

export function readNames(question: string, links: readonly TrainerLink[]): NamedQuestion {
    const plain = nfc(question)
    const names = namesIn(plain, links)
    const best = (link: TrainerLink) => Math.min(UNRELATED, ...names.map(({ ranks }) => ranks.get(link) ?? UNRELATED))
    const ranked = links.map((link) => ({ link, rank: best(link) })).sort((a, b) => a.rank - b.rank)
    const isMember = ({ ranks }: Name) => [...ranks.values()].some((rank) => rank <= SHORT)
    const hasTitle = ({ end }: Name) => new RegExp(`^${TITLE}`, "iu").test(plain.slice(end))

    let text = ""
    let from = 0
    for (const { start, end } of names) {
        text += plain.slice(from, start) + SOMEONE
        // "김철수 회원" becomes "회원", not "회원 회원".
        from = end + (new RegExp(`^${MEMBER_TITLE}`, "u").exec(plain.slice(end))?.[0].length ?? 0)
    }
    return {
        text: text + plain.slice(from),
        named: names.length > 0,
        several: new Set(names.map(({ word }) => word)).size > 1 && !links.some((link) => names.every(({ ranks }) => (ranks.get(link) ?? SIMILAR) <= SHORT)),
        certain: names.some((name) => isMember(name) && (hasTitle(name) || FULL_NAME.test(name.word))),
        same: ranked.filter(({ rank }) => rank <= SHORT).map(({ link }) => link),
        similar: ranked.filter(({ rank }) => rank === WITH_FAMILY || rank === SIMILAR).map(({ link }) => link),
        isOnly: (member) =>
            member !== undefined && names.every(({ ranks }) => ranks.get(member) === EXACT && [...ranks.values()].filter((rank) => rank === EXACT).length === 1),
    }
}
