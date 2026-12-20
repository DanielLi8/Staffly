import type { Metadata } from "next";
import { Inter, DM_Serif_Display } from "next/font/google";
import "./globals.css";
import { Providers } from "./providers";
import { Theme } from "@astryxdesign/core/theme";
import { stafflyTheme } from "@/astryx-theme";

const inter = Inter({
  subsets: ["latin"],
  variable: "--font-inter",
  display: "swap",
});

const dmSerif = DM_Serif_Display({
  weight: "400",
  subsets: ["latin"],
  variable: "--font-dm-serif",
  display: "swap",
});

export const metadata: Metadata = {
  title: "Staffly – Clinical Staffing",
  description: "Secure internal staffing for clinical operations.",
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en" className={`${inter.variable} ${dmSerif.variable}`}>
      <body className="min-h-screen">
        {/* Astryx theme for Astryx components; light-only, like the rest of Staffly. */}
        <Theme theme={stafflyTheme} mode="light">
          {children}
        </Theme>
      </body>
    </html>
  );
}
