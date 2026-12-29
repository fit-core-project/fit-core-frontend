import { existsSync, readdirSync, readFileSync } from "node:fs"
import path from "node:path"
import ts from "typescript"
import { describe, expect, it } from "vitest"

/* The PT screen must have no way to the network but `session.call`: the app's clients send as the real account. */

const ROOT = path.resolve(__dirname, "..")
const PT = path.join(ROOT, "app/admin/sandbox/pt")
const files = readdirSync(PT).map((name) => path.join(PT, name))
const relative = (file: string) => path.relative(ROOT, file).replaceAll("\\", "/")
const sourceOf = (file: string) => ts.createSourceFile(file, readFileSync(file, "utf8"), ts.ScriptTarget.Latest, true)

/** The imports that are left after the types are erased. */
function runtimeImports(file: string): string[] {
    const found: string[] = []
    const visit = (node: ts.Node) => {
        if (ts.isImportDeclaration(node)) {
            const clause = node.importClause
            const named = clause?.namedBindings
            const onlyTypes =
                clause?.isTypeOnly ||
                (clause && !clause.name && named && ts.isNamedImports(named) && named.elements.every((item) => item.isTypeOnly))
            if (!onlyTypes) found.push((node.moduleSpecifier as ts.StringLiteral).text)
        } else if (ts.isExportDeclaration(node) && node.moduleSpecifier && !node.isTypeOnly) {
            found.push((node.moduleSpecifier as ts.StringLiteral).text)
        } else if (ts.isCallExpression(node) && node.expression.kind === ts.SyntaxKind.ImportKeyword) {
            found.push((node.arguments[0] as ts.StringLiteral).text)
        }
        ts.forEachChild(node, visit)
    }
    visit(sourceOf(file))
    return found
}

function resolve(from: string, specifier: string): string | null {
    if (!specifier.startsWith("@/") && !specifier.startsWith(".")) return null
    const base = specifier.startsWith("@/") ? path.join(ROOT, specifier.slice(2)) : path.resolve(path.dirname(from), specifier)
    const file = [".ts", ".tsx", "/index.ts", "/index.tsx"].map((end) => base + end).find(existsSync)
    if (!file) throw new Error(`${relative(from)} imports ${specifier}, which does not exist`)
    return file
}

function reachable(): { files: Set<string>; packages: Set<string> } {
    const seen = new Set<string>()
    const packages = new Set<string>()
    const queue = [...files]
    while (queue.length) {
        const file = queue.pop()!
        if (seen.has(file)) continue
        seen.add(file)
        for (const specifier of runtimeImports(file)) {
            const next = resolve(file, specifier)
            if (next) queue.push(next)
            else packages.add(specifier)
        }
    }
    return { files: new Set([...seen].map(relative)), packages }
}

describe("boundary of the PT folder", () => {
    const graph = reachable()

    it("reaches no HTTP client, API client or store, not even through another module", () => {
        // Proof that the walk works: these are reached.
        expect(graph.files).toContain("app/trainer/shares/ApprovalForm.tsx")
        expect(graph.files).toContain("app/pt-sessions/ptSessionText.ts")
        const forbidden = /AxiosController|lib\/api\/|(^|\/)store\/|Api\.ts$|sandboxTransport|sandboxSession/
        expect([...graph.files].filter((file) => forbidden.test(file))).toEqual([])
        expect([...graph.packages].filter((name) => /axios|react-query|zustand|qs|msw/.test(name))).toEqual([])
    })

    it("uses nothing global to send, store or leave", () => {
        const forbidden = new Set([
            "fetch",
            "XMLHttpRequest",
            "WebSocket",
            "EventSource",
            "navigator",
            "window",
            "globalThis",
            "document",
            "location",
            "localStorage",
            "sessionStorage",
            "indexedDB",
            "caches",
            "process",
            "eval",
        ])
        for (const file of files) {
            const used: string[] = []
            const visit = (node: ts.Node) => {
                if (ts.isIdentifier(node) && forbidden.has(node.text)) used.push(node.text)
                ts.forEachChild(node, visit)
            }
            visit(sourceOf(file))
            expect(used, relative(file)).toEqual([])
        }
    })

    it("keeps no state outside its components", () => {
        for (const file of files) {
            const loose = sourceOf(file)
                .statements.filter(ts.isVariableStatement)
                .filter(({ declarationList }) => !(declarationList.flags & ts.NodeFlags.Const))
            expect(loose.length, relative(file)).toBe(0)
        }
    })

    it("has no link of its own, because a link would open the real account", () => {
        for (const file of files) expect(readFileSync(file, "utf8"), relative(file)).not.toMatch(/<a[\s>]|ButtonLink|next\/|href=/)
    })

    it("asks through `call` only in api.ts", () => {
        for (const file of files) {
            const asks = /\bcall\(/.test(readFileSync(file, "utf8"))
            expect(asks, relative(file)).toBe(file.endsWith("api.ts"))
        }
    })
})
