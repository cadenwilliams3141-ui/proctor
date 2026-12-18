import type { Metadata, Viewport } from "next";
import localFont from "next/font/local";

import "react-grid-layout/css/styles.css";
import "./fonts/inter-subsets.css";
import "./globals.css";

import { lookBootScript, lookCss } from "@/lib/proctor/theme";

/* Inter throughout — headings and body are the same family; hierarchy comes
   from size and space, never from a heavier weight.

   The font ships with the app (app/fonts, with its licence) instead of being
   fetched from Google Fonts at build time: on 2026-12-14 Google's stylesheet
   gave next/font a URL it could not read and a production build failed. These are the
   same Inter 4.001 files Google serves, one variable file for every weight.
   This is the Latin one, which nearly every screen needs, so next/font
   preloads it and sizes a fallback to match while it loads; the rarer subsets
   are in fonts/inter-subsets.css. */
const inter = localFont({
  src: "./fonts/inter-latin-wght-normal.woff2",
  weight: "100 900",
  style: "normal",
  variable: "--font-inter",
  display: "swap",
  declarations: [
    {
      prop: "unicode-range",
      // One literal: next/font reads these options at build time, not by running the code.
      value:
        "U+0000-00FF, U+0131, U+0152-0153, U+02BB-02BC, U+02C6, U+02DA, U+02DC, U+0304, U+0308, U+0329, U+2000-206F, U+20AC, U+2122, U+2191, U+2193, U+2212, U+2215, U+FEFF, U+FFFD",
    },
  ],
});

export const metadata: Metadata = {
  title: "Proctor",
  description:
    "iRacing telemetry analysis. Observations, not verdicts — every comparison is you against you.",
};

/* Every route under this layout needs this, and until now only /m had one.
   Without width=device-width a phone lays the page out at a ~980px virtual
   viewport and scales the result down, so the desktop shell arrived on a phone
   as an unreadable thumbnail — and the phone app is reached THROUGH a page
   under this layout, so the one route that got this right was behind a page
   that did not. */
export const viewport: Viewport = {
  width: "device-width",
  initialScale: 1,
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    // suppressHydrationWarning: the look script sets data-theme, data-accent
    // and data-scheme on <html> before React reads it (one level only).
    <html lang="en" className={inter.variable} suppressHydrationWarning>
      <head>
        {/* Every look's colours, and the script that picks the kept one before
            the page paints (lib/proctor/theme.ts). Both are built here from the
            same data the app draws with. */}
        <style id="look-css" dangerouslySetInnerHTML={{ __html: lookCss() }} />
        <script dangerouslySetInnerHTML={{ __html: lookBootScript() }} />
      </head>
      {/* Each app owns all of its own chrome, so the document body is bare. */}
      <body>{children}</body>
    </html>
  );
}
