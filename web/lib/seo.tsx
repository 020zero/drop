import type { Metadata } from "next";
import { RELEASE, REPOSITORY } from "./hosted";
import { address, BASE, PAGES } from "./tools";

export function pageMetadata(title: string, description: string, slug = ""): Metadata {
  const url = address(slug);
  const image = { url: `${BASE}/social.png`, width: 1200, height: 630, alt: "DROP. Convert, compress and trim media on your own device." };
  return {
    title: { absolute: title }, description, alternates: { canonical: url },
    openGraph: { type: "website", siteName: "DROP", url, title, description, images: [image] }, twitter: { card: "summary_large_image", title, description, images: [image.url] },
  };
}

/** Shows Google and Bing who looks after the website, once the owner has asked them for a code. The codes are not secret, because the page shows them. */
export const VERIFICATION: Metadata["verification"] = { google: [], other: { "msvalidate.01": [] } };

const HOME = address();
const FREE = { isAccessibleForFree: true, offers: { "@type": "Offer", price: "0", priceCurrency: "USD" }, license: "https://www.gnu.org/licenses/gpl-3.0.html", applicationCategory: "MultimediaApplication" };
const PROJECT = { "@type": "Organization", "@id": `${HOME}#project`, name: "DROP", url: HOME, logo: `${HOME}icon-512.png`, sameAs: [REPOSITORY] };
const WEBSITE = { "@type": "WebSite", "@id": `${HOME}#website`, name: "DROP", alternateName: "DROP media converter", url: HOME, inLanguage: "en", publisher: { "@id": PROJECT["@id"] } };
const FOR_WINDOWS = { "@type": "SoftwareApplication", name: "DROP for Windows", operatingSystem: "Windows 10, Windows 11", downloadUrl: RELEASE, url: REPOSITORY, publisher: { "@id": PROJECT["@id"] }, ...FREE };

/** The way to a page, by the names its links have: DROP, Image converter, WEBP to JPG. */
function trail(slug: string): { name: string; url: string }[] {
  if (!slug) return [{ name: "DROP", url: HOME }];
  if (slug === "media-downloader") return [...trail(""), { name: "Download links", url: address(slug) }];
  const page = PAGES.find((one) => one.slug === slug)!;
  return [...trail(page.parent ?? ""), { name: page.name, url: address(slug) }];
}

/** Tells search engines what the page is. Only facts that a reader finds on it too, and no ratings, because there are none. */
export function AppData({ name, description, slug = "", windows = false }: { name: string; description: string; slug?: string; /** The page also offers the Windows version. */ windows?: boolean }) {
  const app = { "@type": "WebApplication", "@id": `${address(slug)}#app`, name, description, url: address(slug), operatingSystem: "Any", browserRequirements: "Requires JavaScript and a current browser", isPartOf: { "@id": WEBSITE["@id"] }, publisher: { "@id": PROJECT["@id"] }, ...FREE };
  const way = { "@type": "BreadcrumbList", itemListElement: trail(slug).map((step, i) => ({ "@type": "ListItem", position: i + 1, name: step.name, item: step.url })) };
  const data = { "@context": "https://schema.org", "@graph": [PROJECT, WEBSITE, app, ...(slug ? [way] : []), ...(windows ? [FOR_WINDOWS] : [])] };
  return <script type="application/ld+json" dangerouslySetInnerHTML={{ __html: JSON.stringify(data).replace(/</g, "\\u003c") }} />;
}
