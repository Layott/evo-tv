"use client";

import * as React from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";

import { Plus } from "@/components/icons";
import {
  adminCreateDiscount,
  adminListDiscounts,
  adminListRedemptions,
  adminUpdateDiscount,
  type AdminDiscountCode,
} from "@/lib/client";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Switch } from "@/components/ui/switch";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Sheet, SheetContent, SheetDescription, SheetHeader, SheetTitle } from "@/components/ui/sheet";
import { DataTable, type DataColumn } from "./data-table";
import { PageHeader } from "./page-header";
import { HowTo } from "./how-to";
import { StatusBadge } from "./status-badge";
import { formatDateTime, formatNgn } from "./utils";

interface Draft {
  id: string | null;
  code: string;
  kind: "percent" | "fixed";
  value: string;
  minOrderNgn: string;
  startsAt: string;
  endsAt: string;
  maxUses: string;
  maxUsesPerUser: string;
  active: boolean;
}

/** `datetime-local` speaks the operator's own clock, without a zone. */
function toLocalInput(iso: string | null): string {
  if (!iso) return "";
  const d = new Date(iso);
  return new Date(d.getTime() - d.getTimezoneOffset() * 60_000).toISOString().slice(0, 16);
}

function draftFrom(c: AdminDiscountCode | null): Draft {
  return {
    id: c?.id ?? null,
    code: c?.code ?? "",
    kind: c?.kind ?? "percent",
    value: c ? String(c.value) : "",
    minOrderNgn: c?.minOrderNgn ? String(c.minOrderNgn) : "",
    startsAt: toLocalInput(c?.startsAt ?? null),
    endsAt: toLocalInput(c?.endsAt ?? null),
    maxUses: c?.maxUses ? String(c.maxUses) : "",
    maxUsesPerUser: c ? (c.maxUsesPerUser ? String(c.maxUsesPerUser) : "") : "1",
    active: c?.active ?? true,
  };
}

const whole = (v: string) => (v.trim() === "" ? null : Number(v));
const when = (v: string) => (v ? new Date(v).toISOString() : null);

function worth(c: AdminDiscountCode): string {
  return c.kind === "percent" ? `${c.value}% off` : `${formatNgn(c.value)} off`;
}

function stateOf(c: AdminDiscountCode): { label: string; tone: "emerald" | "amber" | "neutral" } {
  const now = Date.now();
  if (!c.active) return { label: "Paused", tone: "neutral" };
  if (c.endsAt && new Date(c.endsAt).getTime() <= now) return { label: "Ended", tone: "neutral" };
  if (c.startsAt && new Date(c.startsAt).getTime() > now) return { label: "Scheduled", tone: "amber" };
  if (c.maxUses && c.uses >= c.maxUses) return { label: "Used up", tone: "neutral" };
  return { label: "Live", tone: "emerald" };
}

export function DiscountsPage() {
  const queryClient = useQueryClient();
  const [draft, setDraft] = React.useState<Draft | null>(null);

  const codesQ = useQuery({ queryKey: ["admin", "discounts"], queryFn: adminListDiscounts });
  const refresh = () => queryClient.invalidateQueries({ queryKey: ["admin", "discounts"] });

  const redemptionsQ = useQuery({
    queryKey: ["admin", "discounts", draft?.id, "redemptions"],
    queryFn: () => adminListRedemptions(draft!.id!),
    enabled: Boolean(draft?.id),
  });

  const save = useMutation({
    mutationFn: async (d: Draft) => {
      const terms = {
        kind: d.kind,
        value: Number(d.value),
        minOrderNgn: whole(d.minOrderNgn),
        startsAt: when(d.startsAt),
        endsAt: when(d.endsAt),
        maxUses: whole(d.maxUses),
        maxUsesPerUser: whole(d.maxUsesPerUser),
        active: d.active,
      };
      if (d.id) await adminUpdateDiscount(d.id, terms);
      else await adminCreateDiscount({ ...terms, code: d.code });
    },
    onSuccess: async () => {
      toast.success("Saved");
      setDraft(null);
      await refresh();
    },
    onError: (e: Error) => toast.error(e.message || "Could not save the code"),
  });

  const pause = useMutation({
    mutationFn: (c: AdminDiscountCode) => adminUpdateDiscount(c.id, { active: !c.active }),
    onSuccess: refresh,
    onError: (e: Error) => toast.error(e.message || "Could not change the code"),
  });

  const columns: DataColumn<AdminDiscountCode>[] = [
    {
      key: "code",
      header: "Code",
      sortable: true,
      accessor: (r) => r.code,
      cell: (r) => <span className="font-mono text-sm text-foreground">{r.code}</span>,
    },
    { key: "worth", header: "Discount", cell: (r) => <span className="text-sm">{worth(r)}</span> },
    {
      key: "uses",
      header: "Uses",
      sortable: true,
      accessor: (r) => r.uses,
      cell: (r) => (
        <span className="tabular-nums text-sm">
          {r.uses}
          {r.maxUses ? ` of ${r.maxUses}` : ""}
          {r.overLimit ? <span className="block text-xs text-amber-400">{r.overLimit} past the limit</span> : null}
        </span>
      ),
    },
    {
      key: "ends",
      header: "Ends",
      cell: (r) => <span className="text-xs text-muted-foreground">{r.endsAt ? formatDateTime(r.endsAt) : "No end"}</span>,
    },
    {
      key: "state",
      header: "Status",
      cell: (r) => <StatusBadge tone={stateOf(r).tone}>{stateOf(r).label}</StatusBadge>,
    },
    {
      key: "actions",
      header: "",
      cell: (r) => (
        <Button
          variant="ghost"
          className="min-h-11"
          disabled={pause.isPending}
          onClick={(e) => {
            e.stopPropagation();
            pause.mutate(r);
          }}
        >
          {r.active ? "Pause" : "Resume"}
        </Button>
      ),
    },
  ];

  const field = (key: keyof Draft, label: string, props?: React.ComponentProps<typeof Input>) => (
    <div className="space-y-1.5">
      <Label htmlFor={key}>{label}</Label>
      <Input
        id={key}
        value={String(draft?.[key] ?? "")}
        onChange={(e) => setDraft((d) => (d ? { ...d, [key]: e.target.value } : d))}
        {...props}
      />
    </div>
  );

  return (
    <div className="space-y-6">
      <PageHeader
        title="Discounts"
        description="Codes that take money off shop orders."
        actions={
          <Button className="min-h-11" onClick={() => setDraft(draftFrom(null))}>
            <Plus className="size-4" />
            New code
          </Button>
        }
      />
      <HowTo page="discounts" />

      <DataTable<AdminDiscountCode>
        data={codesQ.data ?? []}
        columns={columns}
        rowKey={(r) => r.id}
        loading={codesQ.isPending}
        emptyMessage={codesQ.isError ? "Codes could not be loaded. Reload the page." : "No discount codes yet."}
        onRowClick={(r) => setDraft(draftFrom(r))}
      />

      <Sheet open={!!draft} onOpenChange={(o) => !o && setDraft(null)}>
        <SheetContent className="w-full overflow-y-auto bg-background text-foreground sm:max-w-lg">
          {draft ? (
            <>
              <SheetHeader>
                <SheetTitle>{draft.id ? draft.code : "New code"}</SheetTitle>
                <SheetDescription>Applies to shop items. Delivery is charged in full.</SheetDescription>
              </SheetHeader>
              <form
                className="space-y-4 px-4 pb-6"
                onSubmit={(e) => {
                  e.preventDefault();
                  save.mutate(draft);
                }}
              >
                {draft.id
                  ? null
                  : field("code", "Code", {
                      required: true,
                      minLength: 4,
                      maxLength: 32,
                      autoCapitalize: "characters",
                      placeholder: "Letters, numbers or hyphens",
                    })}
                <div className="grid grid-cols-2 gap-3">
                  <div className="space-y-1.5">
                    <Label htmlFor="kind">Type</Label>
                    <Select
                      value={draft.kind}
                      onValueChange={(v) => setDraft({ ...draft, kind: v as Draft["kind"] })}
                    >
                      <SelectTrigger id="kind" className="w-full">
                        <SelectValue />
                      </SelectTrigger>
                      <SelectContent>
                        <SelectItem value="percent">Percent</SelectItem>
                        <SelectItem value="fixed">Naira amount</SelectItem>
                      </SelectContent>
                    </Select>
                  </div>
                  {field("value", draft.kind === "percent" ? "Percent off" : "Naira off", {
                    type: "number",
                    required: true,
                    min: 1,
                    max: draft.kind === "percent" ? 99 : undefined,
                  })}
                </div>
                {field("minOrderNgn", "Smallest order in naira (optional)", { type: "number", min: 1 })}
                <div className="grid gap-3 sm:grid-cols-2">
                  {field("startsAt", "Starts (optional)", { type: "datetime-local" })}
                  {field("endsAt", "Ends (optional)", { type: "datetime-local" })}
                </div>
                <div className="grid grid-cols-2 gap-3">
                  {field("maxUses", "Total uses (blank: no limit)", { type: "number", min: 1 })}
                  {field("maxUsesPerUser", "Per person (blank: no limit)", { type: "number", min: 1 })}
                </div>
                <label className="flex min-h-11 items-center justify-between gap-3 rounded-xl bg-card px-4">
                  <span className="text-sm">Active</span>
                  <Switch checked={draft.active} onCheckedChange={(v) => setDraft({ ...draft, active: v })} />
                </label>
                <Button type="submit" className="min-h-11 w-full" disabled={save.isPending}>
                  {save.isPending ? "Saving" : "Save code"}
                </Button>
              </form>

              {draft.id ? (
                <div className="space-y-2 px-4 pb-6">
                  <h2 className="text-sm font-semibold">Orders that used it</h2>
                  {redemptionsQ.isPending ? (
                    <p className="text-sm text-muted-foreground">Loading</p>
                  ) : redemptionsQ.isError ? (
                    <p className="text-sm text-muted-foreground">Orders could not be loaded.</p>
                  ) : redemptionsQ.data.length === 0 ? (
                    <p className="text-sm text-muted-foreground">Nobody has used this code yet.</p>
                  ) : (
                    <ul className="space-y-2">
                      {redemptionsQ.data.map((r) => (
                        <li key={r.id} className="rounded-xl bg-card p-3 text-sm">
                          <div className="flex justify-between gap-3">
                            <span className="truncate">{r.userName || r.userEmail}</span>
                            <span className="tabular-nums">-{formatNgn(r.amountOffNgn)}</span>
                          </div>
                          <div className="text-xs text-muted-foreground">
                            {r.orderId}, {r.orderStatus}, total {formatNgn(r.totalNgn)}, {formatDateTime(r.createdAt)}
                          </div>
                          {r.overLimit ? (
                            <div className="mt-1 text-xs text-amber-400">
                              Paid after the 30 minute hold ended, past the limit. The buyer paid this price.
                            </div>
                          ) : null}
                        </li>
                      ))}
                    </ul>
                  )}
                </div>
              ) : null}
            </>
          ) : null}
        </SheetContent>
      </Sheet>
    </div>
  );
}
