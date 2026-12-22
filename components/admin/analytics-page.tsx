"use client";

import * as React from "react";
import {
  Bar,
  BarChart,
  CartesianGrid,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from "recharts";
import { PercentCircle, Users, Wallet } from "@/components/icons";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { PageHeader } from "./page-header";
import { HowTo } from "./how-to";
import { MetricCard } from "./metric-card";
import { cn } from "@/lib/utils";
import { AudiencePanel } from "./audience-panel";
import { VideoAnalyticsPanel } from "./video-analytics-panel";
import { useQuery } from "@tanstack/react-query";
import {
  adminConversion,
  adminRetention,
  adminRevenueByMonth,
} from "@/lib/client";
import { formatCompact, formatNgn, formatNumber } from "./utils";

/**
 * Two questions, two tabs.
 *
 * "How is this video doing" is the one asked daily, so it opens first and gets
 * the whole page. It is per-title and modelled on YouTube Studio, because that
 * is the vocabulary the people making the programmes already have.
 *
 * "How is the business doing" is the second tab: signups converting, money
 * coming in, cohorts sticking. Nothing on either tab is generated. The charts
 * here used to be: views were a rising baseline plus noise, revenue was 3.2M
 * NGN climbing by 480k a month, and the ten "top titles" were invented names
 * with random view counts, all of it indistinguishable from a real reading.
 */

const MINT = "#46E3CE";
const AXIS = "#6f8f8f";

const TOOLTIP_STYLE = {
  backgroundColor: "#0d2b2e",
  border: "none",
  borderRadius: 10,
  color: "#eaf6f5",
  fontSize: 12,
} as const;

export function AnalyticsPage() {
  /*
   * How far back the cohorts go.
   *
   * Eight weeks was fixed, which is the wrong answer twice: a platform two
   * months old has nothing to show beyond its own age, and a year in, the
   * interesting question is whether the people who arrived in March are still
   * here.
   */
  const [weeks, setWeeks] = React.useState(8);
  const retentionQ = useQuery({
    queryKey: ["admin", "retention", weeks],
    queryFn: () => adminRetention(weeks),
  });
  const revenueQ = useQuery({
    queryKey: ["admin", "revenue"],
    queryFn: () => adminRevenueByMonth(6),
  });
  const conversionQ = useQuery({
    queryKey: ["admin", "conversion"],
    queryFn: () => adminConversion(),
  });

  const retention = retentionQ.data?.matrix ?? [];
  const cohorts = retentionQ.data?.cohorts ?? [];
  const revenueByMonth = (revenueQ.data ?? []).map((r) => ({
    month: r.month,
    revenue: r.ngn,
  }));
  const mrr = revenueByMonth.at(-1)?.revenue ?? 0;

  return (
    <div className="space-y-6">
      <PageHeader
        title="Analytics"
        description="How each video performed, and how the platform is doing."
      />
      <HowTo page="analytics" />
      
      <Tabs defaultValue="videos">
        <TabsList className="mb-6 bg-card">
          <TabsTrigger value="videos">Videos</TabsTrigger>
          <TabsTrigger value="platform">Platform</TabsTrigger>
        </TabsList>

        <TabsContent value="videos">
          <VideoAnalyticsPanel />
        </TabsContent>

        <TabsContent value="platform">
          <div className="space-y-6">
            {/* The audience comes first. This platform's product is a live
                channel, and a page that opened with conversion and revenue
                while saying nothing about who was watching read as broken. */}
            <AudiencePanel />

            <section className="grid grid-cols-1 gap-3 sm:grid-cols-3">
              <MetricCard
                title="Free to Premium"
                value={`${(conversionQ.data?.pct ?? 0).toFixed(1)}%`}
                hint={`${formatNumber(conversionQ.data?.convertedUsers ?? 0)} of ${formatNumber(conversionQ.data?.totalUsers ?? 0)} accounts`}
                icon={PercentCircle}
              />
              <MetricCard
                title="Subscription revenue"
                value={formatNgn(mrr)}
                hint="Most recent month"
                icon={Wallet}
              />
              <MetricCard
                title="Accounts"
                value={formatNumber(conversionQ.data?.totalUsers ?? 0)}
                icon={Users}
              />
            </section>

            <section className="rounded-xl bg-card/50 p-5">
              <h3 className="text-sm font-semibold text-foreground">
                Revenue by month
              </h3>
              <p className="text-xs text-muted-foreground">
                Last 6 months, premium subscriptions
              </p>
              {revenueByMonth.every((r) => r.revenue === 0) ? (
                <p className="py-16 text-center text-sm text-muted-foreground">
                  No subscription revenue recorded yet.
                </p>
              ) : (
                <div className="mt-4 h-64">
                  <ResponsiveContainer width="100%" height="100%">
                    <BarChart data={revenueByMonth}>
                      <CartesianGrid stroke="#123b3d" vertical={false} />
                      <XAxis
                        dataKey="month"
                        stroke={AXIS}
                        fontSize={11}
                        tickLine={false}
                        axisLine={false}
                      />
                      <YAxis
                        stroke={AXIS}
                        fontSize={11}
                        tickLine={false}
                        axisLine={false}
                        tickFormatter={(v) => formatCompact(v as number)}
                      />
                      <Tooltip
                        cursor={{ fill: "rgba(70,227,206,0.10)" }}
                        contentStyle={TOOLTIP_STYLE}
                        formatter={(v) => [formatNgn(v as number), "Revenue"]}
                      />
                      <Bar
                        dataKey="revenue"
                        fill={MINT}
                        radius={[3, 3, 0, 0]}
                        isAnimationActive={false}
                      />
                    </BarChart>
                  </ResponsiveContainer>
                </div>
              )}
            </section>

            <section className="rounded-xl bg-card/50 p-5">
              <div className="flex flex-wrap items-start justify-between gap-3">
                <div>
                  <h3 className="text-sm font-semibold text-foreground">
                    Who came back
                  </h3>
                  <p className="text-xs text-muted-foreground">
                    Of the people who signed up in a week, how many watched
                    something in the weeks after. Live or recorded, both count.
                  </p>
                </div>
                <div className="flex flex-wrap gap-1">
                  {[4, 8, 12, 26, 52].map((n) => (
                    <button
                      key={n}
                      type="button"
                      onClick={() => setWeeks(n)}
                      className={cn(
                        "rounded-md px-2.5 py-1 text-xs transition-colors",
                        weeks === n
                          ? "bg-sky-500 text-ink"
                          : "bg-card text-muted-foreground hover:bg-accent",
                      )}
                    >
                      {n === 52 ? "1 year" : `${n} weeks`}
                    </button>
                  ))}
                </div>
              </div>
              {retention.length === 0 ? (
                <p className="py-12 text-center text-sm text-muted-foreground">
                  Not enough signup history yet to build cohorts.
                </p>
              ) : (
                <div className="mt-4 overflow-x-auto">
                  <table className="min-w-full text-xs">
                    <thead>
                      <tr>
                        <th className="py-1 pr-4 text-left font-normal text-muted-foreground">
                          Signed up
                        </th>
                        {Array.from({ length: retention[0]?.length ?? 0 }, (_, i) => (
                          <th
                            key={i}
                            className="px-2 py-1 text-center font-normal text-muted-foreground"
                          >
                            {i === 0 ? "That week" : `+${i}`}
                          </th>
                        ))}
                      </tr>
                    </thead>
                    <tbody>
                      {retention.map((row, r) => {
                        const cohort = cohorts[r];
                        return (
                          <tr key={cohort?.weekStart ?? r}>
                            <td className="whitespace-nowrap py-1 pr-4 text-left">
                              <span className="text-foreground">
                                {cohort ? weekLabel(cohort.weekStart) : `Week ${r + 1}`}
                              </span>
                              <span className="ml-2 text-muted-foreground">
                                {cohort
                                  ? cohort.size === 0
                                    ? "nobody"
                                    : `${cohort.size} ${cohort.size === 1 ? "person" : "people"}`
                                  : ""}
                              </span>
                            </td>
                            {row.map((v, c) => (
                              <RetentionCell
                                key={c}
                                value={v}
                                empty={!cohort || cohort.size === 0}
                                /* A cohort from last week has no week 4 yet.
                                   Printing 0% for a week that has not happened
                                   is the difference between "nobody came back"
                                   and "ask again later". */
                                future={weeksSince(cohort?.weekStart) < c}
                              />
                            ))}
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
              )}
            </section>
          </div>
        </TabsContent>
      </Tabs>
    </div>
  );
}

/** "4 Aug", because "W3" tells nobody when they signed up. */
function weekLabel(weekStart: string): string {
  return new Date(weekStart + "T00:00:00Z").toLocaleDateString(undefined, {
    day: "numeric",
    month: "short",
    timeZone: "UTC",
  });
}

/** How many whole weeks have passed since a cohort started. */
function weeksSince(weekStart: string | undefined): number {
  if (!weekStart) return Number.MAX_SAFE_INTEGER;
  const start = new Date(weekStart + "T00:00:00Z").getTime();
  return Math.floor((Date.now() - start) / (7 * 86_400_000));
}

/**
 * One cell.
 *
 * A grid of sixty-four boxes each saying 0% is a wall, and the eye has nothing
 * to catch on. Zero is drawn as a dash on the page background; only a real
 * number gets ink, and the fill carries the size so a row can be read across
 * without reading every figure.
 */
/** Opaque steps of the brand mint: a see-through cell reads as glow. */
function heatFill(value: number): string {
  if (value > 75) return "bg-sky-400 text-ink";
  if (value > 50) return "bg-sky-500 text-ink";
  if (value > 25) return "bg-sky-800 text-paper";
  return "bg-muted text-foreground";
}

function RetentionCell({
  value,
  empty,
  future,
}: {
  value: number | null;
  empty: boolean;
  future: boolean;
}) {
  if (empty || future || value == null) {
    return (
      <td className="px-2 py-1 text-center text-muted-foreground/40">
        {future && !empty ? "" : "-"}
      </td>
    );
  }
  if (value === 0) {
    return <td className="px-2 py-1 text-center text-muted-foreground/40">-</td>;
  }
  return (
    <td className="px-1 py-1 text-center">
      <span
        className={`inline-block min-w-[2.75rem] rounded-md px-2 py-1 font-mono tabular-nums ${heatFill(value)}`}
      >
        {value}%
      </span>
    </td>
  );
}
