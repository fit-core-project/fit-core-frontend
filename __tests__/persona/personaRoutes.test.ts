import { existsSync, readdirSync, readFileSync } from "node:fs"
import { dirname, relative, resolve } from "node:path"
import ts from "typescript"
import { expect, it } from "vitest"

/* What the live routes load. The older panel with its own copies of the role screens may only be loaded by its tests. */

const ROOT = resolve(__dirname, "../..")
const name = (file: string) => relative(ROOT, file).replace(/\\/g, "/")
const compilerOptions = { target: ts.ScriptTarget.ESNext, module: ts.ModuleKind.ESNext, jsx: ts.JsxEmit.Preserve }

/** Static and dynamic imports that are left once TypeScript has erased the types. */
function importsOf(file: string): string[] {
    const { outputText } = ts.transpileModule(readFileSync(file, "utf8"), { compilerOptions, fileName: file })
    return ts.preProcessFile(outputText, true, true).importedFiles.map(({ fileName }) => fileName)
}
function locate(from: string, wanted: string): string | null {
    if (!/^(?:@\/|\.)/.test(wanted)) return null
    const base = wanted.startsWith("@/") ? resolve(ROOT, wanted.slice(2)) : resolve(dirname(from), wanted)
    return [base, `${base}.ts`, `${base}.tsx`, `${base}/index.ts`, `${base}/index.tsx`].find((path) => /\.tsx?$/.test(path) && existsSync(path)) ?? null
}
function reachedFrom(files: string[]): string[] {
    const seen = new Set<string>()
    const visit = (file: string) => {
        if (seen.has(file)) return
        seen.add(file)
        for (const wanted of importsOf(file)) {
            const next = locate(file, wanted)
            if (next) visit(next)
        }
    }
    files.forEach(visit)
    return [...seen].map(name)
}

const ROUTE_FILE = /(?:^|[\\/])(?:page|layout|template|error|global-error|loading|not-found|default|route)\.tsx?$/
const routes = readdirSync(resolve(ROOT, "app"), { recursive: true, encoding: "utf8" })
    .filter((file) => ROUTE_FILE.test(file))
    .map((file) => resolve(ROOT, "app", file))
const live = reachedFrom([...routes, resolve(ROOT, "proxy.ts")])

const PANEL = "app/admin/sandbox/"
/** What the owner's start page itself is made of, and lists of paths without a screen. Everything else is the retired panel. */
const CONTROLS = [
    "pt/allow.ts", "routines/allow.ts", "weight/allow.ts",
    "page.tsx", "layout.tsx", "error.tsx",
    "_components/OwnerGate.tsx", "_components/RoleSwitch.tsx", "_components/SandboxControls.tsx", "_components/SandboxFrame.tsx",
    "_lib/sandboxContract.ts", "_lib/sandboxSession.ts", "_lib/sandboxTransport.ts", "_lib/paidRequest.ts", "_lib/useOwnerLogin.ts",
]

it("no live route loads a screen of the retired panel", () => {
    expect(routes.length).toBeGreaterThan(30)
    const loaded = live.filter((file) => file.startsWith(PANEL)).map((file) => file.slice(PANEL.length))
    expect(loaded.filter((file) => !CONTROLS.includes(file))).toEqual([])
    // The walk would see them: the retired entry still loads them all.
    const retired = reachedFrom([resolve(ROOT, PANEL, "_components/SandboxGate.tsx")])
    for (const file of ["_components/SandboxHome.tsx", "_components/PersonaScreen.tsx", "pt/index.tsx", "routines/index.tsx"]) {
        expect([file, retired.includes(PANEL + file), live.includes(PANEL + file)]).toEqual([file, true, false])
    }
})

it("the roles use the screens of the app itself, the help screen among them", () => {
    const sources = live.map((file) => [file, readFileSync(resolve(ROOT, file), "utf8")] as const)
    for (const file of ["app/trainer/page.tsx", "app/trainer/help/page.tsx", "app/page.tsx", "app/my/page.tsx"]) expect(live).toContain(file)
    // Only the control calls name a role in a request. No page may send that header for a role.
    const callers = sources.filter(([, text]) => /\bopenPersonaSession\s*\(|sendPersonaRequest\s*\(/.test(text)).map(([file]) => file)
    expect(callers.filter((file) => !file.startsWith(`${PANEL}_lib/`))).toEqual([])
})

it("the banner and the boundary are around every page", () => {
    const layout = readFileSync(resolve(ROOT, "app/layout.tsx"), "utf8")
    expect(layout.indexOf("<PersonaBanner />")).toBeGreaterThan(0)
    expect(layout.indexOf("<PersonaBoundary>")).toBeGreaterThan(layout.indexOf("<PersonaBanner />"))
    expect(readFileSync(resolve(ROOT, "app/global-error.tsx"), "utf8")).toContain("<PersonaBanner />")
})
