"use client";

import { useRef } from "react";
import { Composer } from "@/components/composer";
import { QueueList } from "@/components/queue-list";
import { SiteIcons } from "@/components/site-icons";
import { APP } from "@/lib/app";
import { HOSTED } from "@/lib/hosted";

export default function Home() {
  const queue = useRef<HTMLDivElement>(null);
  // Wait for the new row to render, then bring the queue into view only if it is off screen.
  const reveal = () => setTimeout(() => queue.current?.scrollIntoView({ block: "nearest", behavior: "smooth" }), 80);
  return (
    <div className="px-4 pt-16 sm:px-8 sm:pt-24">
      <div className="pb-10 text-center sm:pb-14">
        <h1 className="font-display text-[clamp(2.6rem,8.4vw,5.75rem)] leading-[0.96] font-medium tracking-[-0.06em]">
          <span className="block text-muted">Less clicking. </span>
          <span className="block">More downloading.</span>
        </h1>
        <p className="mx-auto max-w-md pt-6 text-balance text-muted sm:text-[17px]">
          Save video, audio and images from a link. {HOSTED ? "No account needed." : `Everything runs on your own ${APP ? "phone" : "computer"}.`}
        </p>
      </div>
      <Composer onQueued={reveal} />
      <div ref={queue}><QueueList /></div>
      <SiteIcons />
    </div>
  );
}
