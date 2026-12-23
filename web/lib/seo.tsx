import type { Metadata } from "next";
import { REPOSITORY } from "./hosted";
import { address, BASE } from "./tools";

export function pageMetadata(title: string, description: string, slug = ""): Metadata {
  const url = address(slug);
  const image = { url: `${BASE}/social.png`, width: 1200, height: 630, alt: "DROP. Convert, compress and trim media on your own device." };
  return {
    title: { absolute: title }, description, alternates: { canonical: url },
    openGraph: { type: "website", siteName: "DROP", url, title, description, images: [image] }, twitter: { card: "summary_large_image", title, description, images: [image.url] },
  };
}

/** Tells search engines what the page is. No ratings, because there are none. */
export function AppData({ name, description, slug = "" }: { name: string; description: string; slug?: string }) {
  const data = {
    "@context": "https://schema.org", "@type": "WebApplication", name, description, url: address(slug), applicationCategory: "MultimediaApplication", operatingSystem: "Any",
    browserRequirements: "Requires JavaScript and a current browser", isAccessibleForFree: true, offers: { "@type": "Offer", price: "0", priceCurrency: "USD" },
    license: "https://www.gnu.org/licenses/gpl-3.0.html", sameAs: [REPOSITORY],
  };
  return <script type="application/ld+json" dangerouslySetInnerHTML={{ __html: JSON.stringify(data).replace(/</g, "\\u003c") }} />;
}
