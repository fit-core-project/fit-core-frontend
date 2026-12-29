import { readdirSync, readFileSync } from "node:fs"
import { join, relative, resolve } from "node:path"
import { describe, expect, it } from "vitest"

const ROOT = resolve(__dirname, "../..")
const PRODUCTION_DIRS = ["app", "components", "hooks", "lib", "services", "store", "utils"]

function sources(dir: string): string[] {
    return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
        const path = join(dir, entry.name)
        if (entry.isDirectory()) return sources(path)
        return /\.tsx?$/.test(entry.name) && !/\.test\.tsx?$/.test(entry.name) ? [path] : []
    })
}

const files = PRODUCTION_DIRS.flatMap((dir) => sources(join(ROOT, dir))).map((path) => ({
    path: relative(ROOT, path).replace(/\\/g, "/"),
    text: readFileSync(path, "utf8"),
}))
const matching = (pattern: RegExp) => files.filter(({ text }) => pattern.test(text)).map(({ path }) => path)

describe("production source carries no demo data", () => {
    it("scans the real source tree", () => {
        expect(files.length).toBeGreaterThan(100)
        expect(files.map(({ path }) => path)).toContain("utils/demoMode.ts")
    })

    it("never imports test fixtures or the removed demo modules", () => {
        expect(matching(/from\s+["'][^"']*__tests__/)).toEqual([])
        expect(matching(/["'][^"']*\/demo(?:Ai|HttpError|ProgramStore|RoutineStore|Seed|SupplementAi|WorkoutStats)["']/)).toEqual([])
    })

    it("has no builders of made-up members, workouts, meals or AI answers", () => {
        expect(matching(/\b(?:buildDemo\w+|demoParseDiet|demoSupplementAnswer|demoProfile|getMock(?:User|Exercise|Recent)\w+)\b/)).toEqual([])
        expect(matching(/NEXT_PUBLIC_DATA_SOURCE/)).toEqual([])
    })
})
