const isProduction = process.env.NODE_ENV === "production" && ["prod", "production"].includes(process.env.NEXT_PUBLIC_APP_ENV ?? "")
export const appName = isProduction ? "Fit Core" : "Fit Core 개발"
