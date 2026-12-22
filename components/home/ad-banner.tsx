"use client";

import { useQuery } from "@tanstack/react-query";
import { pickAd } from "@/lib/client";

export function AdBanner() {
  const { data: ad } = useQuery({
    queryKey: ["ads", "home_banner"],
    queryFn: () => pickAd("home_banner"),
  });

  if (!ad) return null;

  return (
    <a
      href={ad.clickUrl}
      target="_blank"
      rel="noopener noreferrer"
      className="block overflow-hidden rounded-xl border border-border bg-card/60 transition-colors hover:bg-card"
    >
              <img
          src={ad.mediaUrl}
          alt={ad.advertiser}
          className="h-24 w-full object-cover sm:h-32"
        />
      <p className="px-3 py-1.5 text-xs text-muted-foreground">
        Ad · {ad.advertiser}
      </p>
    </a>
  );
}

export default AdBanner;
