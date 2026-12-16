import { similarItems } from "@/lib/agent/tool-agent/item-ids";
import type { MenuItem } from "@/lib/types/menu";

/** A requested or cart item that cannot be sold right now. */
export interface UnavailableItem {
  id: string;
  name: string;
  /** `sold_out`: staff marked it out for now; `discontinued`: retired or no longer in the catalog. */
  reason: "sold_out" | "discontinued";
}

/**
 * Items among `ids` that cannot be sold now, read from `menu` (the current catalog, not a turn snapshot).
 * `names` gives a name for an id that is no longer in the catalog (the cart's name snapshot).
 */
export function unavailableItems(ids: string[], menu: MenuItem[], names: Map<string, string> = new Map()): UnavailableItem[] {
  const byId = new Map(menu.map((item) => [item.id, item]));
  return [...new Set(ids)].flatMap((id): UnavailableItem[] => {
    const item = byId.get(id);
    if (item?.isActive && item.isAvailable) return [];
    const name = item?.name ?? names.get(id);
    if (!name) return [];
    return [{ id, name, reason: item?.isActive ? "sold_out" : "discontinued" }];
  });
}

/** Up to `limit` items on sale whose names are close to the unavailable ones, same category first. */
export function alternativesFor(unavailable: UnavailableItem[], menu: MenuItem[], limit = 3): MenuItem[] {
  const blocked = new Set(unavailable.map((entry) => entry.id));
  const onSale = menu.filter((item) => item.isActive && item.isAvailable && !blocked.has(item.id));
  const picked = new Map<string, MenuItem>();
  for (const entry of unavailable) {
    const words = entry.name.replace(/[^\p{L}\p{N} ]/gu, " ");
    const category = menu.find((item) => item.id === entry.id)?.categoryId;
    const sameCategory = category ? onSale.filter((item) => item.categoryId === category) : [];
    const close = similarItems(words, sameCategory, limit);
    for (const named of close.length ? close : similarItems(words, onSale, limit)) {
      const item = onSale.find((candidate) => candidate.id === named.id);
      if (item) picked.set(item.id, item);
    }
  }
  return [...picked.values()].slice(0, limit);
}

/** "A vừa tạm hết; B hiện không còn bán" (names exactly as the catalog has them). */
export function unavailableClause(unavailable: UnavailableItem[]): string {
  return unavailable
    .map((entry) => `${entry.name} ${entry.reason === "sold_out" ? "vừa tạm hết" : "hiện không còn bán"}`)
    .join("; ");
}

/**
 * Customer message for a step stopped because items cannot be sold now: names them, offers close items on sale
 * (names only: prices come from the next search or proposal) and ends with what the customer can do next.
 */
export function soldOutNotice(unavailable: UnavailableItem[], menu: MenuItem[], lead: string, next: string): string {
  const alternatives = alternativesFor(unavailable, menu);
  return [
    `${lead}${unavailableClause(unavailable)}.`,
    ...(alternatives.length ? [`Món gần giống đang có: ${alternatives.map((item) => item.name).join(", ")}.`] : []),
    next,
  ].join(" ");
}
