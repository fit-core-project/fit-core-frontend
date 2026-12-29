/**
 * High-confidence identifiers only. Never store the matched substring or guess a member from it.
 * The backend must still validate scope and only pass its approved vocabulary to the planner.
 */
export function hasPrivateIdentifier(text: string): boolean {
    const value = text.normalize("NFKC").replace(/\p{Cf}/gu, "")
    return (
        /[^\s@]+@[^\s@]+\.[^\s@]+/u.test(value) ||
        /(?:^|\D)(?:0|\+82[\s.-]?)1[016789][\s.-]?\d{3,4}[\s.-]?\d{4}(?!\d)/u.test(value) ||
        /(?:^|\D)\d{6}[-\s]?[1-8]\d{6}(?!\d)/u.test(value)
    )
}
