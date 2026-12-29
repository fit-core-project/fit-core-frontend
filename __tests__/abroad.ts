/**
 * Puts this test file's device in New York. The computer that runs the tests may be in Korea, where a day read from the
 * device by mistake is right by accident. Vitest isolates every test file, so nothing has to be put back.
 */
export function goAbroad() {
    process.env.TZ = "America/New_York"
    // In Korea it is already the 29th. Without this check a machine that ignores TZ would prove nothing.
    if (new Date("2026-12-28T15:30:00Z").getDate() !== 28) throw new Error("the time zone did not change")
}
