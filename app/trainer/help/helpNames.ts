/**
 * Member names in a typed question. A name neither picks a member nor leaves this device: the screen asks who is meant,
 * and the name is replaced before the question is sent. Only the nicknames of linked members are known here, so any other
 * name a trainer types cannot be recognized.
 */
import { NEUTRAL_ALIAS, type TrainerLink } from "../contract"

/** What stands in for a name. The server gets the member as a link id, not as a word. */
const SOMEONE = "회원"

/** A look-behind would not run in Safari before 16.4, so what stands before a name is group 1 and is put back. */
const BEFORE = "(^|[^\\p{L}\\p{N}])"
/** A name of one letter is also the start of ordinary words, so it only counts with a title or a particle behind it. */
const SHORT_END = "(?=(?:님|씨|회원)|(?:은|는|이|가|을|를|의|도|와|과)?(?:[^\\p{L}\\p{N}]|$))"

interface Name {
    alias: string
    /** The nickname as it is. */
    exact: string
    /** "김하늘" for 하늘, and "하늘" for 김하늘: people type the family name or leave it out. */
    family: string | null
    given: string | null
    end: string
    short: boolean
}

const escape = (text: string): string => text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")

/** The longest first, or "하늘" would be found in "하늘별". The stand-in itself is no name, also not as the short form of 김회원. */
function namesOf(links: readonly TrainerLink[]): Name[] {
    const aliases = [...new Set(links.map((link) => link.partnerAlias))].filter((alias) => !["", SOMEONE, NEUTRAL_ALIAS].includes(alias.trim()))
    return aliases
        .sort((a, b) => b.length - a.length)
        .map((alias) => {
            const name = alias.normalize("NFC").trim()
            const exact = name.split(/\s+/).map(escape).join("\\s*")
            const short = [...name].length === 1
            return {
                alias,
                exact,
                family: /^[가-힣]{2,}/.test(name) ? `[가-힣]${exact}` : null,
                given: /^[가-힣]{3}$/.test(name) && !name.endsWith(SOMEONE) ? name.slice(1) : null,
                // "회원 1" is not in "회원 10명", nor "sky" in "skyline".
                end: short ? SHORT_END : /\d$/.test(name) ? "(?!\\d)" : /[a-z]$/i.test(name) ? "(?![a-z])" : "",
                short,
            }
        })
}

type Forms = (string | null)[]
const pattern = (before: string, forms: Forms, end: string) => new RegExp(`${before}(?:${forms.filter((form) => form !== null).join("|")})${end}`, "giu")
/** The name at the start of a word. */
const asWord = ({ end }: Name, forms: Forms) => pattern(BEFORE, forms, end)
/** Also inside a word: spaces are often left out ("이번달하늘"). One letter would be found everywhere. */
const anywhere = ({ end, short }: Name, forms: Forms) => pattern(short ? BEFORE : "()", forms, end)

/**
 * True when the trainer has to say who is meant: the question may name somebody other than the selected member, or it has
 * the selected one's name inside another word. It can be wrong, so the screen also lets them say that it is no name.
 */
export function mayNameAnother(question: string, links: readonly TrainerLink[], selected: TrainerLink | undefined): boolean {
    const names = namesOf(links)
    const own = names.find((name) => name.alias === selected?.partnerAlias)
    let rest = question.normalize("NFC")
    // Whole nicknames first: "하늘" is the member of that name, not a short form of 김하늘.
    for (const name of names) {
        if (name === own) rest = rest.replace(asWord(name, [name.exact]), "$1 ")
        else if (anywhere(name, [name.exact]).test(rest)) return true
    }
    if (names.some((name) => name !== own && name.given !== null && anywhere(name, [name.given]).test(rest))) return true
    if (!own) return false
    return anywhere(own, [own.exact, own.given]).test(rest.replace(asWord(own, [own.family, own.exact, own.given]), "$1 "))
}

/** Replaces the selected member's name where it stands as a word. */
export function withoutName(question: string, selected: TrainerLink | undefined): string {
    const plain = question.normalize("NFC")
    return namesOf(selected ? [selected] : []).reduce((rest, own) => rest.replace(asWord(own, [own.family, own.exact, own.given]), `$1${SOMEONE}`), plain)
}

/** Replaces every name of a linked member, also inside words. For a question that was said to name one. */
export function withoutNames(question: string, links: readonly TrainerLink[]): string {
    return namesOf(links).reduce(
        (rest, name) =>
            rest
                .replace(asWord(name, [name.family, name.exact, name.given]), `$1${SOMEONE}`)
                .replace(anywhere(name, [name.exact, name.given]), `$1${SOMEONE}`),
        question.normalize("NFC"),
    )
}
