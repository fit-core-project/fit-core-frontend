import { appName } from "@/utils/appName"
import type { Metadata, Viewport } from "next"
import "./globals.css"
import Header from "@/app/components/Header"
import AppShell from "@/app/components/AppShell"
import AuthInitializer from "@/app/components/AuthInitializer"
import AgreementGate from "@/components/AgreementGate"
import { ProtectedContent } from "@/components/AuthProvider"
import MainLayout from "@/app/components/MainLayout"
import PersonaBanner from "@/components/persona/PersonaBanner"
import PersonaBoundary from "@/components/persona/PersonaBoundary"
import Providers from "@/components/Providers"
import { Toaster } from "sonner"

export const metadata: Metadata = {
    title: appName,
    applicationName: appName,
    referrer: "no-referrer",
    appleWebApp: { capable: true, title: appName, statusBarStyle: "default" },
    icons: {
        icon: "/icons/fit-core-192.png",
        apple: "/icons/fit-core-180.png",
    },
}

export const viewport: Viewport = { width: "device-width", initialScale: 1, viewportFit: "cover", themeColor: "#ffffff" }

// NODE_ENV guard prevents MSW from activating in production even if
// NEXT_PUBLIC_API_MODE is accidentally set to "mock" in deploy config.
const isMockMode =
    process.env.NODE_ENV !== "production" && process.env.NEXT_PUBLIC_API_MODE === "mock"

// Required only inside the constant-false branch so production bundles never reference
// MSWProvider or the msw chunk it loads (scripts/check-prod-bundle.js enforces this).
const MSWProvider: React.ComponentType<{ children: React.ReactNode }> | null =
    process.env.NODE_ENV !== "production" && process.env.NEXT_PUBLIC_API_MODE === "mock"
        ? // eslint-disable-next-line @typescript-eslint/no-require-imports
          require("@/app/components/MSWProvider").default
        : null

export default function RootLayout({ children }: Readonly<{ children: React.ReactNode }>) {
    const content = (
        <Providers>
            <AuthInitializer />
            <a href="#content" className="sr-only z-[100] bg-ground focus:not-sr-only focus:absolute focus:p-3">본문 바로가기</a>
            <Header />
            <AppShell>
                <ProtectedContent>
                    <AgreementGate>{children}</AgreementGate>
                </ProtectedContent>
            </AppShell>
        </Providers>
    )

    return (
        <html lang="ko" className="h-[100dvh]">
            <body className="h-[100dvh] bg-surface antialiased">
                <MainLayout>
                    <div className="relative flex h-full min-w-0 flex-1 flex-col overflow-hidden bg-ground">
                        {/* Outside of everything that can fail or be replaced, so a test role is never shown without its name. */}
                        <PersonaBanner />
                        <PersonaBoundary>{isMockMode && MSWProvider ? <MSWProvider>{content}</MSWProvider> : content}</PersonaBoundary>
                    </div>
                </MainLayout>
                <Toaster richColors position="top-center" />
            </body>
        </html>
    )
}
