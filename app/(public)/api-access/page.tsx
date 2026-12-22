"use client";

import * as React from "react";
import Link from "next/link";
import {
  Activity,
  Code2,
  Layers,
  ShieldCheck,
} from "@/components/icons";
import { API_ORIGIN } from "@/lib/site";
import { ApiAccessShell } from "@/components/api-access/api-access-shell";
import { Button } from "@/components/ui/button";

const FEATURES = [
  {
    title: "All v1 endpoints",
    body: "Streams, events, teams, players, VODs, clips, odds - same shape as the EVO TV app.",
    icon: Layers,
  },
  {
    title: "Real-time SSE",
    body: "Subscribe to chat, viewer counts, score events, and bracket updates without polling.",
    icon: Activity,
  },
  {
    title: "Stable & versioned",
    body: "Deprecation policy: 90-day notice. Breaking changes only with major version bump.",
    icon: ShieldCheck,
  },
];

export default function ApiAccessLandingPage() {
  return (
    <ApiAccessShell>
      <section className="rounded-2xl bg-card p-8">
        <div className="grid items-center gap-8 lg:grid-cols-[1.1fr_1fr]">
          <div>
            <h2 className="text-2xl font-semibold text-foreground sm:text-3xl">
              Build on Africa's biggest esports dataset.
            </h2>
            <p className="mt-3 text-sm text-muted-foreground">
              The same data feeding the EVO TV app, exposed as a clean REST + SSE API.
              Track 50+ teams across Free Fire, CoD Mobile, PUBG Mobile and EA FC Mobile.
            </p>
            <p className="mt-3 text-sm text-foreground/80">
              Keys are not open to accounts, and no plan includes one.
            </p>
            <div className="mt-5 flex flex-wrap items-center gap-2">
              <Button asChild className="h-11">
                <Link href="/api-access/docs">
                  <Code2 className="size-4" />
                  Read the docs
                </Link>
              </Button>
            </div>
          </div>
          <pre className="overflow-x-auto rounded-xl border border-border bg-background p-4 text-[12px] leading-relaxed text-foreground/80">
            <code>
              {`curl ${API_ORIGIN}/api/streams \\
  -H "X-API-Key: evo_***"

# Response: the streams live right now (shortened)
[
  {
    "id": "3f6c1e2a-...",
    "title": "Your stream title",
    "isLive": true,
    "startedAt": "2026-11-30T18:00:00.000Z",
    "isPremium": false
  }
]`}
            </code>
          </pre>
        </div>
      </section>

      <section className="mt-8">
        <h3 className="mb-3 text-sm font-semibold text-muted-foreground">
          What you get
        </h3>
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3">
          {FEATURES.map((f) => {
            const Icon = f.icon;
            return (
              <div
                key={f.title}
                className="rounded-xl border border-border bg-card/40 p-4"
              >
                <div className="mb-2 flex items-center gap-2 text-sky-300">
                  <Icon className="size-4" />
                  <span className="text-xs font-semibold">{f.title}</span>
                </div>
                <p className="text-sm text-foreground/80">{f.body}</p>
              </div>
            );
          })}
        </div>
      </section>
    </ApiAccessShell>
  );
}
