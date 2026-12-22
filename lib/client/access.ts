/** The browser side of pay per view. The server decides everything; this only asks. */
import type { IncludedFor, ItemType } from "@/lib/access/rules";

export interface BuyOption {
  id: string;
  label: string;
  priceNgn: number;
  accessDays: number | null;
  includesReplay: boolean;
}

export interface ItemSale {
  paid: boolean;
  signedIn: boolean;
  includedFor: IncludedFor;
  options: BuyOption[];
  access: { grant: "purchase" | "member" | "staff"; expiresAt: string | null } | null;
  promises: { once: string; cancelled: string; refund: string };
}

export interface AdminOption extends BuyOption {
  active: boolean;
  sortOrder: number;
}

export interface AdminSale {
  options: AdminOption[];
  includedFor: IncludedFor;
  buyers: Array<{
    id: string;
    name: string;
    email: string;
    label: string;
    priceNgn: number;
    paidAt: string | null;
    expiresAt: string | null;
  }>;
  /** Why this item cannot be sold, or null when it can. */
  problem: string | null;
}

export type OptionFields = Omit<AdminOption, "id">;

async function call<T>(url: string, method = "GET", body?: unknown): Promise<T> {
  const res = await fetch(url, {
    method,
    credentials: "include",
    headers: body === undefined ? undefined : { "content-type": "application/json" },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const json = (await res.json().catch(() => null)) as { data?: T; message?: string } | null;
  if (!res.ok) throw new Error(json?.message ?? (res.status === 403 ? "Commerce access is needed for prices." : "That did not work. Try again."));
  return json!.data as T;
}

const query = (type: ItemType, id: string) => `itemType=${type}&itemId=${encodeURIComponent(id)}`;

export const fetchItemSale = (type: ItemType, id: string) => call<ItemSale>(`/api/purchases?${query(type, id)}`);
export const buyOption = (optionId: string) => call<{ redirectUrl: string }>("/api/purchases", "POST", { optionId });

export const adminSale = (type: ItemType, id: string) => call<AdminSale>(`/api/admin/paywall?${query(type, id)}`);
export const adminAddOption = (type: ItemType, id: string, fields: OptionFields) =>
  call<AdminOption>("/api/admin/paywall", "POST", { itemType: type, itemId: id, ...fields });
export const adminEditOption = (optionId: string, patch: Partial<OptionFields>) =>
  call<AdminOption>(`/api/admin/paywall/${optionId}`, "PATCH", patch);
export const adminRemoveOption = (optionId: string) => call<{ id: string }>(`/api/admin/paywall/${optionId}`, "DELETE");
export const adminSetMembers = (type: ItemType, id: string, includedFor: IncludedFor) =>
  call<{ includedFor: IncludedFor }>("/api/admin/paywall", "PUT", { itemType: type, itemId: id, includedFor });
