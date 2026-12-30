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

/** The menu item a change takes more of (R-SOLDOUT-01): what an addition adds, or the item of a line whose quantity goes up. */
export function itemTakenMore(change: CartChange, cart: CartLineRef[]): string | undefined {
  if (change.action === "add") return change.item_id;
  const line = change.action === "set_quantity" ? lineNamed(change.item_id, cart) : undefined;
  return line && (change.quantity ?? 0) > line.quantity ? line.menuItemId : undefined;
}

/**
 * Additions of one item become a single addition (HO-269: 3 lines of 100 passed the limit line by line), unless an
 * operation between them empties or resets that line.
 *
 * A line that exists only because of an addition in this same proposal has no id before the press, so an edit of it
 * would be refused while the addition stayed on the button. The edit is applied to that addition instead:
 * "add 2, set 5" is "add 5", "add 2, remove" is nothing. An edit of an item with no line at all is left as it is.
 */
export function foldChanges(changes: CartChange[], cart: CartLineRef[]): CartChange[] {
  const folded: (CartChange | null)[] = [];
  const open = new Map<string, number>(); // item id -> its addition in `folded` that a later operation may still change
  const inCart = new Set(cart.map((line) => line.id)); // lines of the customer's cart that are still there
  for (const change of changes) {
    if (change.action === "clear") {
      open.clear();
      inCart.clear();
    } else if (change.action === "add") {
      const at = change.item_id ? open.get(change.item_id) : undefined;
      const earlier = at === undefined ? null : folded[at];
      if (at !== undefined && earlier) {
        folded[at] = { ...earlier, quantity: (earlier.quantity ?? 1) + (change.quantity ?? 1) };
        continue;
      }
      if (change.item_id) open.set(change.item_id, folded.length);
    } else {
      const line = lineNamed(change.item_id, cart);
      const itemId = line?.menuItemId ?? change.item_id ?? "";
      if (line && inCart.has(line.id)) {
        open.delete(itemId);
        if (change.action === "remove") inCart.delete(line.id);
      } else {
        const at = open.get(itemId), earlier = at === undefined ? null : folded[at];
        // A removal with a quantity, or a new quantity without one, is the policy engine's to refuse.
        if (at !== undefined && earlier && (change.action === "remove") === (change.quantity === undefined)) {
          folded[at] = change.action === "remove" ? null : { ...earlier, quantity: change.quantity };
          if (change.action === "remove") open.delete(itemId);
          continue;
        }
      }
    }
    folded.push(change);
  }
  return folded.filter((change): change is CartChange => change !== null);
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
