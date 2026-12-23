import { HOSTED } from "@/lib/hosted";
import type { Metadata, Viewport } from "next";
import "@fontsource-variable/inter/index.css";
import "@fontsource-variable/jetbrains-mono/index.css";
import "@fontsource-variable/space-grotesk/index.css";
import "./globals.css";
import { Footer } from "@/components/footer";
import { Nav } from "@/components/nav";
import { QueueProvider } from "@/lib/queue";

export const metadata: Metadata = {
  title: { default: "drop. Media downloader and converter", template: "%s · drop." },
  description: HOSTED ? "Download and convert video, audio and images." : "Download and convert video, audio and images. Runs on your own computer.",
  robots: { index: false },
};

export const viewport: Viewport = { themeColor: "#0C0D0E", colorScheme: "dark" };

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en">
      <body className="flex min-h-dvh flex-col font-sans">
        <QueueProvider>
          <a href="#main" className="sr-only z-20 rounded-lg bg-accent px-4 py-2 text-night focus:not-sr-only focus:fixed focus:left-4 focus:top-4">
            Skip to content
          </a>
          <Nav />
          <main id="main" className="flex-1">{children}</main>
          <Footer />
        </QueueProvider>
      </body>
    </html>
  );
}
