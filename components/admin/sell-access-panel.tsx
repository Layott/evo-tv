"use client";

import * as React from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";

import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Switch } from "@/components/ui/switch";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import {
  adminAddOption,
  adminEditOption,
  adminRemoveOption,
  adminSale,
  adminSetMembers,
  type AdminOption,
  type OptionFields,
} from "@/lib/client/access";
import type { IncludedFor, ItemType } from "@/lib/access/rules";
import { accessEndsWords, accessLengthWords, nairaWords } from "@/lib/access/words";

/**
 * "Sell access" on a stream, video or episode's edit screen (pay per view). Add, edit, reorder, pause and remove
 * price options, choose whether members watch without buying, and see who bought. Surfaces are filled.
 */
export function SellAccessPanel({ itemType, itemId }: { itemType: ItemType; itemId: string }) {
  const qc = useQueryClient();
  const key = React.useMemo(() => ["admin", "paywall", itemType, itemId], [itemType, itemId]);
  const q = useQuery({ queryKey: key, queryFn: () => adminSale(itemType, itemId), retry: false });
  /** The option being edited, "new" for the add form, or null. */
  const [editing, setEditing] = React.useState<string | null>(null);
  /** The id of the option whose removal or pause needs a second press. */
  const [confirming, setConfirming] = React.useState<string | null>(null);

  const done = (message: string) => () => {
    toast.success(message);
    setEditing(null);
    setConfirming(null);
    void qc.invalidateQueries({ queryKey: key });
    void qc.invalidateQueries({ queryKey: ["item-sale", itemType, itemId] });
  };
  const failed = (e: Error) => {
    toast.error(e.message);
    void qc.invalidateQueries({ queryKey: key });
  };

  const add = useMutation({
    mutationFn: (f: OptionFields) => adminAddOption(itemType, itemId, f),
    onSuccess: done("Price added"),
    onError: failed,
  });
  const edit = useMutation({
    mutationFn: (v: { id: string; patch: Partial<OptionFields> }) => adminEditOption(v.id, v.patch),
    onSuccess: done("Saved"),
    onError: failed,
  });
  const remove = useMutation({ mutationFn: adminRemoveOption, onSuccess: done("Removed"), onError: failed });
  const members = useMutation({
    mutationFn: (v: IncludedFor) => adminSetMembers(itemType, itemId, v),
    onSuccess: done("Saved"),
    onError: failed,
  });

  const sale = q.data;
  const options = sale?.options ?? [];
  const onSale = options.filter((o) => o.active);
  const makesFree = (o: AdminOption) => o.active && onSale.length === 1;

  const move = async (index: number, by: -1 | 1) => {
    const order = [...options];
    const [moved] = order.splice(index, 1);
    order.splice(index + by, 0, moved!);
    try {
      for (const [i, o] of order.entries()) if (o.sortOrder !== i) await adminEditOption(o.id, { sortOrder: i });
      done("Order saved")();
    } catch (e) {
      failed(e as Error);
    }
  };

  return (
    <section className="space-y-3 rounded-xl bg-card/60 p-4" aria-label="Sell access">
      <div>
        <h4 className="text-sm font-semibold text-foreground">Sell access</h4>
        <p className="mt-1 text-xs text-muted-foreground">
          A one-time price for this {itemType === "stream" ? "live stream" : itemType === "vod" ? "video" : "episode"}.
          While an option is on, only buyers, the members chosen below and staff can watch. With none on, it follows
          the usual rules.
          {itemType === "stream"
            ? " Replays of broadcasts from now on are closed too: an option with the replay included covers them, or price a replay on its own in the Library."
            : ""}
        </p>
      </div>

      {q.isLoading ? <div className="h-16 rounded-lg bg-background" /> : null}
      {q.isError ? <p className="text-xs text-muted-foreground">{(q.error as Error).message}</p> : null}

      {sale ? (
        <>
          {sale.problem ? (
            <p className="rounded-lg bg-background px-3 py-2 text-xs text-amber-300">{sale.problem}</p>
          ) : null}

          {options.length === 0 ? <p className="text-xs text-muted-foreground">No prices yet.</p> : null}
          <ul className="space-y-2">
            {options.map((o, i) =>
              editing === o.id ? (
                <li key={o.id}>
                  <OptionForm
                    itemType={itemType}
                    initial={o}
                    busy={edit.isPending}
                    onCancel={() => setEditing(null)}
                    onSave={(f) => edit.mutate({ id: o.id, patch: f })}
                  />
                </li>
              ) : (
                <li key={o.id} className="space-y-2 rounded-lg bg-background px-3 py-2">
                  <div className="flex items-start justify-between gap-3">
                    <div className="min-w-0 text-sm text-foreground">
                      <p className="font-semibold">
                        {nairaWords(o.priceNgn)}, {o.label}
                      </p>
                      <p className="text-xs text-muted-foreground">
                        {accessLengthWords(o.accessDays)}
                        {o.includesReplay ? ", replay included" : ""}
                        {o.active ? "" : ", paused"}
                        {i === 0 && o.active ? ", shown as the main button" : ""}
                      </p>
                    </div>
                    <label className="flex shrink-0 items-center gap-2 text-xs text-muted-foreground">
                      On
                      <Switch
                        checked={o.active}
                        onCheckedChange={(v) => {
                          if (!v && makesFree(o) && confirming !== o.id) return setConfirming(o.id);
                          edit.mutate({ id: o.id, patch: { active: v } });
                        }}
                      />
                    </label>
                  </div>
                  {confirming === o.id ? (
                    <p className="text-xs text-amber-300">
                      This is the only price that is on. Pausing or removing it stops the sale and opens this to everyone
                      the usual rules allow. Press again to go ahead.
                    </p>
                  ) : null}
                  <div className="flex flex-wrap gap-1">
                    <Button type="button" variant="ghost" size="sm" onClick={() => setEditing(o.id)}>
                      Edit
                    </Button>
                    <Button type="button" variant="ghost" size="sm" disabled={i === 0} onClick={() => void move(i, -1)}>
                      Move up
                    </Button>
                    <Button
                      type="button"
                      variant="ghost"
                      size="sm"
                      disabled={i === options.length - 1}
                      onClick={() => void move(i, 1)}
                    >
                      Move down
                    </Button>
                    <Button
                      type="button"
                      variant="ghost"
                      size="sm"
                      disabled={remove.isPending}
                      onClick={() => (confirming === o.id ? remove.mutate(o.id) : setConfirming(o.id))}
                    >
                      {confirming === o.id ? "Remove, I am sure" : "Remove"}
                    </Button>
                  </div>
                </li>
              ),
            )}
          </ul>

          {editing === "new" ? (
            <OptionForm
              itemType={itemType}
              busy={add.isPending}
              onCancel={() => setEditing(null)}
              onSave={(f) => add.mutate({ ...f, sortOrder: options.length })}
            />
          ) : (
            <Button type="button" variant="secondary" size="sm" onClick={() => setEditing("new")}>
              Add a price
            </Button>
          )}

          <div className="space-y-1">
            <Label htmlFor={`members-${itemId}`} className="text-xs">
              Members who watch without buying
            </Label>
            <Select value={sale.includedFor} onValueChange={(v) => members.mutate(v as IncludedFor)}>
              <SelectTrigger id={`members-${itemId}`}>
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="none">Nobody: members buy it too</SelectItem>
                <SelectItem value="premium">Premium and Premium Plus</SelectItem>
                <SelectItem value="plus">Premium Plus only</SelectItem>
              </SelectContent>
            </Select>
          </div>

          <div className="space-y-2">
            <h5 className="text-xs font-semibold text-foreground">Buyers ({sale.buyers.length})</h5>
            {sale.buyers.length === 0 ? (
              <p className="text-xs text-muted-foreground">Nobody has bought this yet.</p>
            ) : (
              <ul className="max-h-64 space-y-1 overflow-y-auto">
                {sale.buyers.map((b) => (
                  <li key={b.id} className="rounded-lg bg-background px-3 py-2 text-xs">
                    <p className="text-foreground">
                      {b.name} ({b.email})
                    </p>
                    <p className="text-muted-foreground">
                      {nairaWords(b.priceNgn)}, {b.label}.{" "}
                      {b.expiresAt === null ? "Forever" : accessEndsWords(b.expiresAt).replace("Your access", "Access")}
                    </p>
                  </li>
                ))}
              </ul>
            )}
          </div>
        </>
      ) : null}
    </section>
  );
}

function OptionForm({
  itemType,
  initial,
  busy,
  onSave,
  onCancel,
}: {
  itemType: ItemType;
  initial?: AdminOption;
  busy: boolean;
  onSave: (fields: OptionFields) => void;
  onCancel: () => void;
}) {
  const [label, setLabel] = React.useState(initial?.label ?? "");
  const [price, setPrice] = React.useState(initial ? String(initial.priceNgn) : "");
  const [forever, setForever] = React.useState(initial ? initial.accessDays === null : false);
  const [days, setDays] = React.useState(String(initial?.accessDays ?? 30));
  const [replay, setReplay] = React.useState(initial?.includesReplay ?? false);
  const priceNgn = Number(price);
  const accessDays = forever ? null : Number(days);
  const valid =
    label.trim().length > 0 &&
    Number.isInteger(priceNgn) &&
    priceNgn >= 100 &&
    (accessDays === null || (Number.isInteger(accessDays) && accessDays >= 1));
  const id = initial?.id ?? "new";

  return (
    <div className="space-y-2 rounded-lg bg-background p-3">
      <div className="space-y-1">
        <Label htmlFor={`label-${id}`} className="text-xs">
          Name viewers see
        </Label>
        <Input id={`label-${id}`} value={label} maxLength={60} onChange={(e) => setLabel(e.target.value)} />
      </div>
      <div className="space-y-1">
        <Label htmlFor={`price-${id}`} className="text-xs">
          Price in naira (100 or more)
        </Label>
        <Input id={`price-${id}`} inputMode="numeric" value={price} onChange={(e) => setPrice(e.target.value.replace(/\D/g, ""))} />
      </div>
      <label className="flex items-center justify-between text-xs text-foreground">
        Access forever
        <Switch checked={forever} onCheckedChange={setForever} />
      </label>
      {forever ? null : (
        <div className="space-y-1">
          <Label htmlFor={`days-${id}`} className="text-xs">
            Days of access
          </Label>
          <Input id={`days-${id}`} inputMode="numeric" value={days} onChange={(e) => setDays(e.target.value.replace(/\D/g, ""))} />
        </div>
      )}
      {itemType === "stream" ? (
        <label className="flex items-center justify-between text-xs text-foreground">
          Includes the replay
          <Switch checked={replay} onCheckedChange={setReplay} />
        </label>
      ) : null}
      <div className="flex justify-end gap-2">
        <Button type="button" variant="ghost" size="sm" onClick={onCancel}>
          Cancel
        </Button>
        <Button
          type="button"
          size="sm"
          disabled={!valid || busy}
          onClick={() =>
            onSave({
              label: label.trim(),
              priceNgn,
              accessDays,
              includesReplay: replay,
              active: initial?.active ?? true,
              sortOrder: initial?.sortOrder ?? 0,
            })
          }
        >
          {initial ? "Save price" : "Add price"}
        </Button>
      </div>
    </div>
  );
}
