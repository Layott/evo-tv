"use client";

import * as React from "react";
import { usePathname, useRouter, useSearchParams } from "next/navigation";

import { CalendarPage } from "@/components/admin/calendar-page";
import { ContentManagerPage, type ContentTab } from "@/components/admin/content-manager-page";
import { HowTo } from "@/components/admin/how-to";
import { LibraryManagerPage } from "@/components/admin/library-manager-page";
import { PageHeader } from "@/components/admin/page-header";
import { ShowsManagerPage } from "@/components/admin/shows-manager-page";
import { Tabs, TabsList, TabsTrigger } from "@/components/ui/tabs";
import type { HowToKey } from "@/lib/admin/how-to-content";

/**
 * Everything editorial in one page: shows, the library, the catalogue and the
 * calendar. The active tab lives in the URL (`?tab=`) so a link opens the right
 * tab and back/forward move between them.
 *
 * The tab list is the one owner of which tabs exist. Each tab names its own
 * description and help page, so the header and the help follow the tab.
 */
const TABS = [
  {
    id: "shows",
    label: "Shows",
    help: "shows",
    description:
      "Series and their episodes. A show published here appears on the site and in the app immediately.",
  },
  {
    id: "videos",
    label: "Videos",
    help: "library",
    description: "Uploaded videos. Everything here is on the site the moment it saves.",
  },
  {
    id: "clips",
    label: "Clips",
    help: "library",
    description: "Clips cut from the videos. Everything here is on the site the moment it saves.",
  },
  { id: "games", label: "Games", help: "content", description: "Manage the games catalogue." },
  { id: "teams", label: "Teams", help: "content", description: "Manage teams." },
  { id: "players", label: "Players", help: "content", description: "Manage players." },
  { id: "events", label: "Events", help: "content", description: "Manage esports events." },
  {
    id: "calendar",
    label: "Calendar",
    help: "calendar",
    description:
      "What actually airs on a given day: the weekly grid, with one-off broadcasts and premieres laid over it. Times are the channel's, in Lagos.",
  },
] as const satisfies readonly {
  id: string;
  label: string;
  help: HowToKey;
  description: string;
}[];

export type ContentHubTab = (typeof TABS)[number]["id"];

function parseTab(value: string | null): ContentHubTab {
  return TABS.find((t) => t.id === value)?.id ?? "shows";
}

export function ContentHubPage() {
  const router = useRouter();
  const pathname = usePathname();
  const searchParams = useSearchParams();
  const tab = parseTab(searchParams.get("tab"));
  const active = TABS.find((t) => t.id === tab) ?? TABS[0];

  function selectTab(next: string) {
    const params = new URLSearchParams(searchParams.toString());
    params.set("tab", next);
    router.replace(`${pathname}?${params.toString()}`, { scroll: false });
  }

  return (
    <div className="space-y-6">
      <PageHeader title="Content" description={active.description} />
      <HowTo key={active.help} page={active.help} />

      <Tabs value={tab} onValueChange={selectTab}>
        <TabsList className="bg-card">
          {TABS.map((t) => (
            <TabsTrigger key={t.id} value={t.id}>
              {t.label}
            </TabsTrigger>
          ))}
        </TabsList>
      </Tabs>

      <div>
        {tab === "shows" ? <ShowsManagerPage embedded /> : null}
        {tab === "videos" || tab === "clips" ? <LibraryManagerPage embedded tab={tab} /> : null}
        {tab === "games" || tab === "teams" || tab === "players" || tab === "events" ? (
          <ContentManagerPage embedded tab={tab as ContentTab} />
        ) : null}
        {tab === "calendar" ? <CalendarPage embedded /> : null}
      </div>
    </div>
  );
}
