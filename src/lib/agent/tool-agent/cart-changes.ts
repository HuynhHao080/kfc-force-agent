import type { CartChange } from "./tools";
import { MAX_ACTION_QUANTITY } from "@/lib/policy/policy-engine";

/**
 * The button carries out a proposal's operations one by one, in the order given. Merging and checking them must follow
 * the same order: "add 50, clear, add 10" leaves 10, and an addition to a full line fails even if a later step empties it.
 */
interface CartLineRef { id: string; menuItemId: string; quantity: number }

/** The cart line an edit names, by line id or by the item of exactly one line (as `executeProposedActions` reads it). */
function lineNamed<T extends CartLineRef>(id: string | undefined, cart: T[]): T | undefined {
  const byItem = cart.filter((line) => line.menuItemId === id);
  return cart.find((line) => line.id === id) ?? (byItem.length === 1 ? byItem[0] : undefined);
}

/**
 * Additions of one item become a single addition (HO-269: 3 lines of 100 passed the limit line by line), unless an
 * operation between them empties or resets that line. An edit of an item that is not in the cart changes nothing.
 */
export function mergeAdditions(changes: CartChange[], cart: CartLineRef[]): CartChange[] {
  const merged: CartChange[] = [];
  const open = new Map<string, number>(); // item id -> its addition in `merged` that a later one may still join
  for (const change of changes) {
    if (change.action === "add" && change.item_id) {
      const at = open.get(change.item_id);
      if (at !== undefined) {
        merged[at] = { ...merged[at], quantity: (merged[at].quantity ?? 1) + (change.quantity ?? 1) };
        continue;
      }
      open.set(change.item_id, merged.length);
    } else if (change.action === "clear") open.clear();
    else {
      const line = lineNamed(change.item_id, cart);
      if (line) open.delete(line.menuItemId);
    }
    merged.push(change);
  }
  return merged;
}

/** `inCart`: portions on the line when the addition runs; `planned`: earlier operations of the proposal changed them. */
export interface OverLimit { change: CartChange; inCart: number; planned: boolean }

/**
 * Walks the operations in order over a copy of the cart. `overLimit`: additions that would pass the limit when they
 * run. `emptied`: edits of a line that an earlier operation has removed. The cart would refuse both after the press.
 */
export function walkChanges(changes: CartChange[], cart: CartLineRef[]): { overLimit: OverLimit[]; emptied: CartChange[] } {
  const lines = cart.map((line) => ({ ...line }));
  const overLimit: OverLimit[] = [], emptied: CartChange[] = [];
  for (const change of changes) {
    if (change.action === "clear") { lines.length = 0; continue; }
    if (change.action === "add") {
      const quantity = change.quantity ?? 1;
      // A single addition above the limit is the policy engine's to refuse, with its own reason.
      if (!change.item_id || quantity > MAX_ACTION_QUANTITY) continue;
      const line = lines.find((entry) => entry.menuItemId === change.item_id);
      const inCart = line?.quantity ?? 0;
      if (inCart + quantity > MAX_ACTION_QUANTITY)
        overLimit.push({ change, inCart, planned: inCart !== cart.find((entry) => entry.id === line?.id)?.quantity });
      else if (line) line.quantity += quantity;
      else lines.push({ id: `added:${change.item_id}`, menuItemId: change.item_id, quantity });
      continue;
    }
    const target = lineNamed(change.item_id, cart);
    if (!target) continue; // reported as a wrong id
    const at = lines.findIndex((entry) => entry.id === target.id);
    if (at < 0) emptied.push(change);
    else if (change.action === "remove") lines.splice(at, 1);
    else if (change.quantity && change.quantity <= MAX_ACTION_QUANTITY) lines[at].quantity = change.quantity;
  }
  return { overLimit, emptied };
}
