import { isAccountManagement } from "@/app/trainer/flag"
import { hasAdminRole } from "@/utils/roleHint"
import { NextResponse } from "next/server"
import type { NextRequest } from "next/server"

export function proxy(request: NextRequest) {
    const role = request.cookies.get("fit-core-role")?.value ?? ""
    // The new account area has a separate server role. Its layout checks /api/trainer/me
    // before mounting any account UI. The legacy exercise admin still requires its own role.
    if (isAccountManagement(request.nextUrl.pathname)) return NextResponse.next()
    if (hasAdminRole(role)) return NextResponse.next()

    // No role cookie (e.g. browser restart): send through /login with a return path.
    // A still-valid persisted token re-sets the cookie on rehydrate and login returns here.
    if (!role) {
        const loginUrl = new URL("/login", request.url)
        loginUrl.searchParams.set("next", `${request.nextUrl.pathname}${request.nextUrl.search}`)
        return NextResponse.redirect(loginUrl)
    }

    return NextResponse.redirect(new URL("/", request.url))
}

export const config = {
    matcher: ["/admin/:path*"],
}
