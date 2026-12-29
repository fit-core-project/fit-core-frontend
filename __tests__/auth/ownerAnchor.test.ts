import { expect, it } from "vitest"
import { linkStateOf, parseStatus } from "@/app/my/profile/ownerLink/ownerLinkApi"

it("protects the owner's anchor even when signed in through another provider", () => {
    const status = { currentProvider: "google", linkedProviders: ["google", "kakao"], providers: ["naver"] }
    expect(linkStateOf(parseStatus({ ...status, owner: true }), "kakao")).toBe("protected")
    expect(linkStateOf(parseStatus({ ...status, owner: false }), "kakao")).toBe("linked")
})
