import type { Metadata, Viewport } from "next";
import { headers } from "next/headers";
import { Geist, Bricolage_Grotesque, Figtree, DM_Mono } from "next/font/google";
import { SpeedInsights } from "@vercel/speed-insights/next";
import "./globals.css";
import AppHeader from "@/components/AppHeader";
import LegalGate from "@/components/LegalGate";
import BetaAgreementGate from "@/components/BetaAgreementGate";
import NativeAppBridge from "@/components/NativeAppBridge";
import NavigationProgress from "@/components/nav/NavigationProgress";
import PullToRefresh from "@/components/PullToRefresh";
import PlusFlairProvider from "@/components/billing/PlusFlairProvider";
import CheckoutNotice from "@/components/billing/CheckoutNotice";
import BackOriginTracker from "@/components/marketplace/BackOriginTracker";

// Geist stays loaded because the campaign map page (excluded from the UI rework) still uses it.
const geist = Geist({ variable: "--font-geist", subsets: ["latin"] });
const figtree = Figtree({ variable: "--font-body", subsets: ["latin"] });
const bricolage = Bricolage_Grotesque({ variable: "--font-display-face", subsets: ["latin"] });
const dmMono = DM_Mono({ variable: "--font-mono-ui", subsets: ["latin"], weight: ["400", "500"] });

const SITE_URL = "https://www.frontlinemaps.com";
const SITE_DESCRIPTION =
  "Join campaigns, log cleanups, and earn points for real action in your neighborhood with Frontline.";

export const metadata: Metadata = {
  metadataBase: new URL(SITE_URL),
  title: {
    default: "Frontline: Collective Action on the Map",
    template: "%s | Frontline",
  },
  description: SITE_DESCRIPTION,
  openGraph: {
    siteName: "Frontline",
    title: "Frontline: Collective Action on the Map",
    description: SITE_DESCRIPTION,
    url: "/",
    type: "website",
    images: ["/icon.png"],
  },
  twitter: {
    card: "summary",
    title: "Frontline: Collective Action on the Map",
    description: SITE_DESCRIPTION,
    images: ["/icon.png"],
  },
};

// Pinch-zoom is disabled only inside the native app (see capacitor.config.ts's
// appendUserAgent) — the app's own layout already handles zoom levels via
// native gestures/safe areas, so browser pinch-zoom there just breaks layout.
// Real mobile-web visitors keep normal pinch-zoom; disabling it site-wide
// would be an accessibility regression on the production website.
export async function generateViewport(): Promise<Viewport> {
  const userAgent = (await headers()).get("user-agent") ?? "";
  const isNativeApp = userAgent.includes("FrontlineNativeApp");

  return {
    width: "device-width",
    initialScale: 1,
    ...(isNativeApp && { maximumScale: 1, userScalable: false }),
    viewportFit: "cover",
    themeColor: [
      { media: "(prefers-color-scheme: dark)", color: "#0a0a0b" },
      { media: "(prefers-color-scheme: light)", color: "#fafafa" },
    ],
  };
}

// Applies a saved light/dark choice before first paint. Saved "system" (Auto) = follow the device.
// No saved choice: signed-out visitors (no Supabase auth cookie) get dark; signed-in users follow the device.
const THEME_INIT = `try{var t=localStorage.getItem("frontline:theme");if(t==="light"||t==="dark")document.documentElement.dataset.theme=t;else if(t!=="system"&&!/(^|; )sb-[^=]*-auth-token/.test(document.cookie))document.documentElement.dataset.theme="dark"}catch(e){}`;

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en" suppressHydrationWarning className={`${geist.variable} ${figtree.variable} ${bricolage.variable} ${dmMono.variable} h-full antialiased`}>
      <head>
        <script dangerouslySetInnerHTML={{ __html: THEME_INIT }} />
      </head>
      <body className="h-full bg-zinc-950 text-zinc-100 flex flex-col">
        <NativeAppBridge />
        <NavigationProgress />
        <CheckoutNotice />
        <AppHeader />
        <div
          id="app-scroll-container"
          className="flex flex-col flex-1 min-h-0 overflow-y-auto pb-[calc(5rem+env(safe-area-inset-bottom))] sm:pb-0"
          style={{ WebkitOverflowScrolling: "touch" }}
        >
          <PullToRefresh />
          <BackOriginTracker />
          <PlusFlairProvider>{children}</PlusFlairProvider>
        </div>
        <BetaAgreementGate />
        <LegalGate />
        <SpeedInsights />
      </body>
    </html>
  );
}
