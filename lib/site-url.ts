/**
 * Resolve the canonical public origin for the site, used for `metadataBase`,
 * Open Graph image URLs, and branding on generated share cards.
 *
 * Resolution order:
 * 1. `NEXT_PUBLIC_SITE_URL` — explicit custom domain override if set
 * 2. `VERCEL_PROJECT_PRODUCTION_URL` — auto-injected by Vercel for production domain
 * 3. `VERCEL_URL` — auto-injected by Vercel for preview deployments
 * 4. `http://localhost:3000` — local development fallback
 */
export function normalizeSiteUrl(raw: string): string {
  const trimmed = raw.trim().replace(/\/+$/, "");
  if (!trimmed) return "http://localhost:3000";
  if (/^https?:\/\//i.test(trimmed)) return trimmed;
  if (/^(localhost|127\.0\.0\.1)(:\d+)?$/i.test(trimmed)) {
    return `http://${trimmed}`;
  }
  return `https://${trimmed}`;
}

export function getSiteUrl(
  env: Record<string, string | undefined> = process.env,
): string {
  const candidate =
    env.NEXT_PUBLIC_SITE_URL ||
    env.VERCEL_PROJECT_PRODUCTION_URL ||
    env.VERCEL_URL ||
    "http://localhost:3000";
  return normalizeSiteUrl(candidate);
}

/**
 * Human-friendly host label for share card footers (e.g. "example.com").
 */
export function getSiteDisplayHost(siteUrl?: string): string {
  const raw = siteUrl ? normalizeSiteUrl(siteUrl) : getSiteUrl();
  try {
    const parsed = new URL(raw);
    return parsed.host.replace(/^www\./i, "");
  } catch {
    return raw.replace(/^https?:\/\//i, "").replace(/^www\./i, "").replace(/\/.*$/, "");
  }
}

/**
 * Build the canonical public URL for a single restaurant detail page.
 */
export function buildRestaurantUrl(id: number, origin?: string): string {
  const base = origin ? normalizeSiteUrl(origin) : getSiteUrl();
  return `${base}/restaurant/${id}`;
}
