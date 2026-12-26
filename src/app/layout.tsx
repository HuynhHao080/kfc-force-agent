import type { Metadata } from "next";
import { Geist, Geist_Mono } from "next/font/google";
import { THESIS_SEARCH_DESCRIPTION } from "@/lib/thesis-notice";
import "./globals.css";

const geistSans = Geist({
  variable: "--font-geist-sans",
  subsets: ["latin", "vietnamese"],
});

const geistMono = Geist_Mono({
  variable: "--font-geist-mono",
  subsets: ["latin", "vietnamese"],
});

export const metadata: Metadata = {
  title: "Force Agent Demo",
  description: THESIS_SEARCH_DESCRIPTION,
  // Bản demo cho hội đồng và người thử được mời, không để người lạ tìm thấy qua công cụ tìm kiếm.
  robots: { index: false, follow: false },
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html
      lang="vi"
      className={`${geistSans.variable} ${geistMono.variable} h-full antialiased`}
    >
      <body className="min-h-full flex flex-col">{children}</body>
    </html>
  );
}
