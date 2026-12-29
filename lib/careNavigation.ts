// Navigation hints only. Resolve against the signed-in trainer's freshly fetched links before reading any records.
export function requestedCareLink(): string | null {
    if (typeof window === "undefined") return null
    const links = new URLSearchParams(window.location.search).getAll("linkId")
    return links.length === 1 && links[0] ? links[0] : null
}

/**
 * What the pressed link asked for. Next.js 16.2 keeps the hash a page was first opened with and puts the one of a later
 * link behind it: "#member=earlier#member=pressed". An id never holds a "#" of its own, it is encoded.
 */
export const pressedHash = (hash: string): string => hash.slice(hash.lastIndexOf("#"))

/** Restore only public navigation fields and only for the original member. Never accept an arbitrary return URL. */
export function careHref(linkId: string, search = typeof window === "undefined" ? "" : window.location.search) {
    const base = `/trainer/members/care?linkId=${encodeURIComponent(linkId)}`
    const params = new URLSearchParams(search)
    if (params.getAll("linkId").length !== 1 || params.get("linkId") !== linkId) return base
    const days = params.get("days")
    const show = params.get("show")
    const date = params.get("date")
    return [
        base,
        days && ["7", "28", "90"].includes(days) ? `&days=${days}` : "",
        show && ["diet", "workout"].includes(show) ? `&show=${show}` : "",
        date && /^\d{4}-\d{2}-\d{2}$/.test(date) ? `&date=${date}` : "",
    ].join("")
}
