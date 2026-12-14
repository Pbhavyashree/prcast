import type { Metadata, Viewport } from "next";
import Link from "next/link";
import "./globals.css";

export const metadata: Metadata = {
  title: "PRcast",
  description: "Listen to a pull request: a spoken walkthrough with the code highlighted as it's explained.",
};
export const viewport: Viewport = { width: "device-width", initialScale: 1 };

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en">
      <head>
        <link rel="preconnect" href="https://fonts.googleapis.com" />
        <link rel="preconnect" href="https://fonts.gstatic.com" crossOrigin="" />
        <link rel="stylesheet" href="https://fonts.googleapis.com/css2?family=IBM+Plex+Mono:wght@400;500&family=IBM+Plex+Sans:wght@400;600&display=swap" />
      </head>
      <body>
        <div className="wrap">
          <header className="topbar">
            <Link href="/" className="brand" aria-label="PRcast home">
              <svg viewBox="0 0 26 26" aria-hidden="true">
                <rect x="1" y="1" width="24" height="24" rx="7" fill="var(--ink)" />
                <rect x="6" y="11" width="2.4" height="4" rx="1.2" fill="var(--voice)" />
                <rect x="10" y="7.5" width="2.4" height="11" rx="1.2" fill="var(--bg)" />
                <rect x="14" y="9.5" width="2.4" height="7" rx="1.2" fill="var(--bg)" />
                <rect x="18" y="12" width="2.4" height="2" rx="1" fill="var(--voice)" />
              </svg>
              PRcast
            </Link>
            <nav aria-label="Main">
              <Link href="/#how">How it works</Link>
              <a href="https://github.com/Pbhavyashree/prcast">GitHub</a>
            </nav>
          </header>
          <main>{children}</main>
        </div>
      </body>
    </html>
  );
}
