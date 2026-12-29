/** Synthetic answers in the shape of trainer-cost-contract.md. The amounts are made up and are not a real balance. */

export const NOW = Date.parse("2026-12-28T15:00:00Z")

const limit = (feature: string, max: number, used: number) => ({ feature, limit: max, used, remaining: max - used })

export const memberAnswer = (patch: object = {}) => ({
    approved: true,
    enabled: true,
    dayKst: "2026-12-29",
    limits: [
        limit("ROUTINE", 5, 2),
        limit("DIET", 10, 1),
        limit("WORKOUT", 15, 15),
        limit("SUPPLEMENT", 10, 0),
        limit("IMAGE", 3, 0),
    ],
    blockReason: null,
    ...patch,
})

/** The verified owner after more requests than the standard limits. `remaining` equals `limit`, as in CONTRACT.md. */
export const masterAnswer = (patch: object = {}) =>
    memberAnswer({
        limits: [
            { feature: "ROUTINE", limit: 5, used: 6, remaining: 5 },
            { feature: "DIET", limit: 10, used: 10, remaining: 10 },
            { feature: "WORKOUT", limit: 15, used: 15, remaining: 15 },
            { feature: "SUPPLEMENT", limit: 10, used: 0, remaining: 10 },
            { feature: "IMAGE", limit: 3, used: 0, remaining: 3 },
        ],
        unlimited: true,
        quotaScope: "MASTER",
        ...patch,
    })

/** One sandbox persona, with its own standard counts. */
export const sandboxAnswer = (patch: object = {}) => memberAnswer({ unlimited: false, quotaScope: "SANDBOX", ...patch })

export const pool = (name: string, patch: object = {}) => ({
    pool: name,
    limitUsd: name === "MEMBER" ? "60.00" : "10.00",
    committedUsd: name === "MEMBER" ? "18.001" : "2",
    heldUsd: name === "MEMBER" ? "1.5" : "0",
    remainingUsd: name === "MEMBER" ? "40.499" : "8",
    ...patch,
})

export const adminAnswer = (patch: object = {}) => ({
    enabled: true,
    cycleId: "cycle-test-1",
    expiresAt: "2027-01-27T00:00:00Z",
    grantUsd: "100.00",
    externalUsd: "3.00",
    qaHeldUsd: "15.00",
    reserveUsd: "10.00",
    committedUsd: "20.001",
    heldUsd: "1.5",
    remainingUsd: "50.499",
    usedPercent: 39.6,
    state: "OK",
    pools: [pool("MEMBER"), pool("TRAINER")],
    blockReason: null,
    ...patch,
})

/** One shared budget: both pools repeat its limit and remainder, and their costs need not add up to the whole. */
export const prepaidAnswer = (patch: object = {}) =>
    adminAnswer({
        mode: "PREPAID",
        grantUsd: "44.08",
        externalUsd: "0",
        qaHeldUsd: "0",
        reserveUsd: "2.20",
        committedUsd: "6.30",
        heldUsd: "0.50",
        remainingUsd: "35.08",
        usedPercent: 15.43,
        pools: [
            pool("MEMBER", { limitUsd: "44.08", committedUsd: "4.21", heldUsd: "0.31", remainingUsd: "35.08" }),
            pool("TRAINER", { limitUsd: "44.08", committedUsd: "1.62", heldUsd: "0.12", remainingUsd: "35.08" }),
        ],
        ...patch,
    })

/**
 * The example in the external test reservation contract: 44.08 approved, 1.00 held, 5.00 reserved. The reservation is
 * already inside `externalUsd` and `usedPercent`, and already deducted from every `remainingUsd`.
 */
export const reservedAnswer = (patch: object = {}) =>
    prepaidAnswer({
        externalUsd: "5.00",
        externalTestReservationUsd: "5.00",
        reserveUsd: "0",
        committedUsd: "0",
        heldUsd: "1.00",
        remainingUsd: "38.08",
        usedPercent: 13.61,
        pools: [
            pool("MEMBER", { limitUsd: "44.08", committedUsd: "0", heldUsd: "1.00", remainingUsd: "38.08" }),
            pool("TRAINER", { limitUsd: "44.08", committedUsd: "0", heldUsd: "0", remainingUsd: "38.08" }),
        ],
        ...patch,
    })
