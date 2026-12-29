// Navigation hints only. Resolve against the signed-in trainer’s freshly fetched links before reading any records.
export function requestedCareLink(): string | null {
    if (typeof window === "undefined") return null
    const links = new URLSearchParams(window.location.search).getAll("linkId")
    return links.length === 1 && links[0] ? links[0] : null
}

export const careHref = (linkId: string) => `/trainer/members/care?linkId=${encodeURIComponent(linkId)}`
