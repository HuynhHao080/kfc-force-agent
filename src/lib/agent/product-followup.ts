import { normalizeVietnamese } from "@/lib/menu-search";
import type { MenuItem } from "@/lib/types/menu";
import type { Message } from "@/lib/types/session";

type Followup =
  | { clarification: string }
  | { type: "ADD_TO_CART"; itemId: string; quantity: number }
  | { type: "GET_MENU_ITEM"; itemId: string };

const numberWords: Record<string, number> = {
  mot: 1,
  hai: 2,
  ba: 3,
  bon: 4,
  tu: 4,
  nam: 5,
  sau: 6,
  bay: 7,
  tam: 8,
  chin: 9,
  muoi: 10,
};

/** Resolve only explicit references to the latest visible server-owned cards. */
export function productFollowup(
  message: string,
  history: Message[],
  menu: MenuItem[],
): Followup | null {
  const text = normalizeVietnamese(message).replace(/ (?:nhe|nha|a)$/, "");
  if (!/\bmon (?:thu\b|dau tien\b|cuoi cung\b|do\b|nay\b)/.test(text))
    return null;

  const reference = "mon (?:thu ([a-z0-9]+)|(dau tien)|(cuoi cung)|(do|nay))";
  const addition = text.match(
    new RegExp(
      "^(?:them|lay|chon|goi|cho minh|cho toi)(?: (\\d+|mot|hai|ba|bon|tu|nam|sau|bay|tam|chin|muoi)(?: phan| suat)?)? " +
        reference +
        "$",
    ),
  );
  const detail = text.match(
    new RegExp("^(?:(?:xem|xem chi tiet|chi tiet) )?" + reference + "$"),
  );
  // Unrelated descriptive questions stay with the model. Unsupported edits must
  // be clarified instead of guessing a quantity, a position or a second action.
  if (!addition && !detail) {
    if (
      !/^(?:them|lay|chon|goi|cho minh|cho toi|doi|sua|tang|giam|xoa|bo)\b/.test(
        text,
      )
    )
      return null;
    return {
      clarification:
        "Bạn hãy nêu một món và số lượng rõ ràng, ví dụ “Thêm 2 phần món thứ hai”. Đổi hoặc xoá món trong giỏ cần nêu tên món.",
    };
  }

  const match = addition ?? detail!;
  if (
    /[^\p{Script=Latin}\p{M}0-9\s!?.,]/u.test(message.normalize("NFC"))
  )
    return {
      clarification:
        "Bạn hãy ghi vị trí món và số lượng bằng số nguyên dương rõ ràng để mình kiểm tra nhé.",
    };
  const quantityText = addition?.[1];
  const quantity = quantityText
    ? (numberWords[quantityText] ?? Number(quantityText))
    : 1;
  if (!Number.isInteger(quantity) || quantity < 1 || quantity > 100)
    return {
      clarification:
        "Bạn muốn thêm bao nhiêu phần? Hãy chọn số lượng nguyên từ 1 đến 100.",
    };

  // Storefront history displays the latest 50 messages. Never reference hidden
  // older cards or silently renumber a batch after an item leaves the catalog.
  const ids =
    history
      .slice(-50)
      .findLast(
        (entry) => entry.role === "assistant" && !!entry.productIds?.length,
      )
      ?.productIds?.slice(0, 6) ?? [];
  const available = new Set(
    menu
      .filter((item) => item.isActive && item.isAvailable)
      .map((item) => item.id),
  );
  if (!ids.length)
    return {
      clarification:
        "Mình chưa có thẻ món gần đây để đối chiếu. Bạn hãy tìm món trước hoặc gửi tên món nhé.",
    };
  if (ids.some((id) => !available.has(id)))
    return {
      clarification:
        "Danh sách món vừa xem đã thay đổi. Bạn hãy tìm lại món hoặc gửi tên món để mình kiểm tra đúng sản phẩm.",
    };

  const [ordinal, first, last, pointer] = match.slice(addition ? 2 : 1);
  if (pointer && ids.length !== 1)
    return {
      clarification: `Bạn muốn chọn món nào trong ${ids.length} món vừa xem? Hãy nêu tên hoặc vị trí món nhé.`,
    };
  let position = numberWords[ordinal] ?? Number(ordinal);
  if (first || pointer || ordinal === "nhat") position = 1;
  if (last) position = ids.length;
  if (!Number.isInteger(position) || position < 1 || position > ids.length)
    return {
      clarification: `Nhóm vừa xem có ${ids.length} món. Bạn hãy chọn vị trí từ 1 đến ${ids.length} hoặc nêu tên món.`,
    };
  const itemId = ids[position - 1];
  return addition
    ? { type: "ADD_TO_CART", itemId, quantity }
    : { type: "GET_MENU_ITEM", itemId };
}
