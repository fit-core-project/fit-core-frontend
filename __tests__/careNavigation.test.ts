import { expect, it } from "vitest"
import { careHref } from "@/lib/careNavigation"

it("returns to the selected member, date, range and tab only", () => {
    expect(careHref("a", "?linkId=a&show=diet&date=2026-12-29&days=7&name=hidden&returnUrl=unsafe")).toBe(
        "/trainer/members/care?linkId=a&days=7&show=diet&date=2026-12-29",
    )
})
it("does not carry filters to another member or reflect arbitrary untrusted values", () => {
    for (const query of ["?linkId=b&show=diet", "?linkId=a&linkId=b&show=diet", "?linkId=a&date=invalid&days=45&show=unknown"]) {
        expect(careHref("a", query)).toBe("/trainer/members/care?linkId=a")
    }
})
