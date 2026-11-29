import type { Metadata, Viewport } from "next";
import { Inter, Playfair_Display } from "next/font/google";
import { ClerkProvider } from "@clerk/nextjs";
import { ThemeProvider } from "@/components/theme-provider";
import { Toaster } from "@/components/ui/sonner";
import { CookieConsent } from "@/components/cookie-consent";
import { AccountTerminationWatcher } from "@/components/auth/account-termination-watcher";
import { QueryProvider } from "@/components/providers/query-provider";
import { PwaProvider } from "@/components/pwa/pwa-provider";
import { BannerPriorityProvider } from "@/components/banner-priority";
import "./globals.css";

const inter = Inter({
  subsets: ["latin"],
  variable: "--font-inter",
});

const playfair = Playfair_Display({
  subsets: ["latin"],
  style: ["normal", "italic"],
  variable: "--font-playfair",
});

export const viewport: Viewport = {
  themeColor: "#059669",
  width: "device-width",
  initialScale: 1,
  maximumScale: 5,
};

export const metadata: Metadata = {
  title: "SyncVet — Smarter Pet Care, Connected | Veterinary Platform",
  description: "Keep your pet’s health information, appointments, vaccinations, and veterinary care organized in one simple and connected platform.",
  metadataBase: new URL("https://syncvet-ui.vercel.app"),
  manifest: "/manifest.json",
  appleWebApp: {
    capable: true,
    statusBarStyle: "default",
    title: "SyncVet",
  },
  formatDetection: {
    telephone: false,
  },
  keywords: [
    "veterinary care",
    "pet health records",
    "pet digital passport",
    "vaccination tracker",
    "veterinary appointments",
    "pet care management",
    "SyncVet",
  ],
  openGraph: {
    title: "SyncVet — Smarter Pet Care, Connected",
    description: "Keep your pet’s health information, appointments, vaccinations, and veterinary care organized in one simple and connected platform.",
    url: "https://syncvet-ui.vercel.app",
    siteName: "SyncVet",
    images: [
      {
        url: "https://syncvet-ui.vercel.app/og-syncvet.png",
        width: 1200,
        height: 630,
        alt: "SyncVet Veterinary Platform",
      },
    ],
    locale: "en_PH",
    type: "website",
  },
  twitter: {
    card: "summary_large_image",
    title: "SyncVet — Smarter Pet Care, Connected",
    description: "Keep your pet’s health information, appointments, vaccinations, and veterinary care organized in one simple and connected platform.",
    images: ["https://syncvet-ui.vercel.app/og-syncvet.png"],
  },
  icons: {
    icon: [
      { url: "/icons/icon-192.png", sizes: "192x192", type: "image/png" },
      { url: "/icons/icon-512.png", sizes: "512x512", type: "image/png" },
      { url: "/icon.png" },
    ],
    shortcut: "/favicon.ico",
    apple: [
      { url: "/icons/apple-touch-icon.png", sizes: "180x180", type: "image/png" },
    ],
  },
};

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    <ClerkProvider>
      <html lang="en" suppressHydrationWarning>
        <body
          className={`${inter.variable} ${playfair.variable} font-sans antialiased`}
          style={{ fontFamily: "var(--font-inter), system-ui, sans-serif" }}
        >
          <ThemeProvider
            attribute="class"
            defaultTheme="light"
            enableSystem={false}
            storageKey="syncvet-theme"
            disableTransitionOnChange
          >
            {/* Required by Clerk for Smart CAPTCHA / Bot Sign-up Protection */}
            <div id="clerk-captcha" className="empty:hidden" />
            <AccountTerminationWatcher />
            <script
              dangerouslySetInnerHTML={{
                __html: `
                  (function() {
                    if (typeof window !== 'undefined') {
                      var _err = console.error;
                      console.error = function() {
                        if (arguments[0] && typeof arguments[0] === 'string' && arguments[0].indexOf('clerk-captcha') !== -1) {
                          console.warn('[Clerk Bot Protection]:', arguments[0]);
                          return;
                        }
                        return _err.apply(console, arguments);
                      };
                    }
                  })();
                `,
              }}
            />
            <BannerPriorityProvider>
              <QueryProvider>
                <PwaProvider>
                  {children}
                </PwaProvider>
              </QueryProvider>
              <CookieConsent />
              <Toaster position="bottom-right" expand={true} />
            </BannerPriorityProvider>
          </ThemeProvider>
        </body>
      </html>
    </ClerkProvider>
  );
}

