import type { ReactNode } from "react"

/**
 * These screens take the member from `?linkId=`, so none of them may be prerendered. Next.js 16.2 keeps the route of a
 * prerendered page under an empty query, together with the first address it was opened with, and later opens that address
 * for every other query: the records of one member instead of another's. Rendered per request, each query is a route of
 * its own. `npm run test:navigation` shows it in a browser.
 */
export const dynamic = "force-dynamic"

export default function TrainerLayout({ children }: { children: ReactNode }) {
    return children
}
