import type { liveAddress } from "@/lib/api/playback";
import type { DeviceClass } from "@/lib/multi-stream/rules";

export interface MultiStreamAccess {
  signedIn: boolean;
  allowed: boolean;
  planName: string;
  /** Whether the plan can be bought today, as `lib/api/tiers` says. */
  onSale: boolean;
}

export interface LiveOption {
  id: string;
  title: string;
  streamerName: string;
  thumbnailUrl: string;
  isPremium: boolean;
}

export interface MultiStreamHome {
  access: MultiStreamAccess;
  limits: Record<DeviceClass, number>;
  live: LiveOption[];
}

export type Tile =
  | (LiveOption & NonNullable<ReturnType<typeof liveAddress>> & { state: "live"; cappedUrl: string })
  | (LiveOption & { state: "ended" | "locked" })
  | { id: string; state: "gone" };
