import type { Metadata } from "next";
import Link from "next/link";
import { WEB } from "@/lib/hosted";

export const metadata: Metadata = { title: { absolute: WEB ? "Nothing here | DROP" : "Nothing here · drop." } };

export default function NotFound() {
  return (
    <div className="px-4 pt-32 text-center">
      <h1 className="font-display text-5xl font-medium tracking-[-0.05em]">Nothing here</h1>
      <p className="pt-4"><Link href="/" className="rounded text-muted underline underline-offset-4 hover:text-ink">{WEB ? "Go to the converter" : "Go to downloads"}</Link></p>
    </div>
  );
}
