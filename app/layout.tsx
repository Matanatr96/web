import type { Metadata } from "next";
import Link from "next/link";
import { isAdmin } from "@/lib/auth";
import { getSiteUrl } from "@/lib/site-url";
import { Analytics } from "@vercel/analytics/next";
import "./globals.css";

export const metadata: Metadata = {
  metadataBase: new URL(getSiteUrl()),
  title: "Anush Mattapalli",
  description: "Software engineer, food enthusiast, and photographer based in SF.",
  appleWebApp: {
    capable: true,
    title: "SF Radar",
    statusBarStyle: "default",
  },
};

export default async function RootLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  const admin = await isAdmin();

  return (
    <html lang="en">
      <body className="min-h-screen">
        <header className="border-b border-stone-200 dark:border-stone-800">
          <div className="mx-auto max-w-6xl px-4 py-4 flex items-baseline justify-between">
            <Link href="/" className="text-lg font-semibold tracking-tight">
              Anush Mattapalli
            </Link>
            <nav className="flex items-center gap-6 text-sm text-stone-500">
              <Link
                href="/sf"
                className="hover:text-stone-900 dark:hover:text-stone-100 transition"
              >
                SF
              </Link>
              <Link
                href="/restaurants"
                className="hover:text-stone-900 dark:hover:text-stone-100 transition"
              >
                Restaurants
              </Link>
              <Link
                href="/stonks"
                className="hover:text-stone-900 dark:hover:text-stone-100 transition"
              >
                Stonks
              </Link>
              <Link
                href="/fantasy"
                className="hover:text-stone-900 dark:hover:text-stone-100 transition"
              >
                Fantasy
              </Link>
              {admin && (
                <Link
                  href="/admin"
                  className="hover:text-stone-900 dark:hover:text-stone-100 transition"
                >
                  Admin
                </Link>
              )}
            </nav>
          </div>
        </header>
        <main className="mx-auto max-w-6xl px-4 py-8">{children}</main>
        <footer className="mx-auto max-w-6xl px-4 py-8 text-xs text-stone-400">
          Built with Next.js + Supabase.
        </footer>
        <Analytics />
      </body>
    </html>
  );
}
