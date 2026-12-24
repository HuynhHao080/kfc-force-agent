import { z } from "zod";
import { COORDINATE_LIMITS } from "../store-coordinates";
import { checkShopHours, shopFieldsSchema } from "./shop";
/** Quán demo của khoá luận không được mang tên KFC (C-BR-7). */
const demoText = (minimum: number, maximum: number) =>
  z.string().trim().min(minimum).max(maximum).refine((value) => !/kfc/i.test(value), "Quán demo không được dùng tên KFC.");
const { phone, acceptingOrders, pickupEnabled, deliveryEnabled, scheduleEnabled, hours } = shopFieldsSchema.shape;
const { latitude, longitude } = COORDINATE_LIMITS;
export const saveStoreSchema = z.object({
  id: z.string().uuid().optional(), revision: z.string().uuid().optional(),
  name: demoText(2, 60), area: demoText(2, 60), address: demoText(5, 300), phone,
  latitude: z.number().min(latitude.min, "Toạ độ nằm ngoài Việt Nam.").max(latitude.max, "Toạ độ nằm ngoài Việt Nam."),
  longitude: z.number().min(longitude.min, "Toạ độ nằm ngoài Việt Nam.").max(longitude.max, "Toạ độ nằm ngoài Việt Nam."),
  acceptingOrders, pickupEnabled, deliveryEnabled, scheduleEnabled, hours, isActive: z.boolean(),
}).strict().superRefine((value, ctx) => {
  checkShopHours(value.hours, ctx);
  if (!!value.id !== !!value.revision)
    ctx.addIssue({ code: "custom", path: ["revision"], message: "Sửa quán cần cả mã quán và phiên bản." });
});
export type SaveStore = z.infer<typeof saveStoreSchema>;
