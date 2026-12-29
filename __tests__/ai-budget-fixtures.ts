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
