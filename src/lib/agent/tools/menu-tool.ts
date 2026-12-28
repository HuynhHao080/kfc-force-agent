import { AgentTool, ToolFailure } from "./agent-tool";
import { MenuService } from "@/lib/services/menu-service";
import {
  MenuCategory,
  MenuItem,
  MenuItemOption,
  ProductBundle,
  BundleItem,
} from "@/lib/types/menu";
import { z } from "zod";
import { menuSearchOptionsSchema, type MenuSearchOptions } from "@/lib/validation/menu";

const MENU_OPERATIONS = [
  "list_categories",
  "list_items",
  "search",
  "get_item",
  "get_options",
  "list_bundles",
  "get_bundle",
  "get_item_with_options",
  "get_bundle_with_items",
] as const;

export type MenuToolErrorCode =
  | "INVALID_INPUT"
  | "INVALID_OPERATION"
  | "MENU_ITEM_NOT_FOUND"
  | "MENU_CATEGORY_NOT_FOUND"
  | "BUNDLE_NOT_FOUND";

const menuFailure = (code: MenuToolErrorCode, message: string) => new ToolFailure(code, message);

export interface MenuToolInput extends MenuSearchOptions {
  operation: (typeof MENU_OPERATIONS)[number];
  query?: string;
  categoryId?: string;
  itemId?: string;
  bundleId?: string;
  optionId?: string;
  valueId?: string;
}

export interface MenuToolOutput {
  categories?: MenuCategory[];
  items?: MenuItem[];
  item?: MenuItem | null;
  options?: MenuItemOption[];
  bundles?: ProductBundle[];
  bundle?: ProductBundle | null;
  bundleItems?: BundleItem[];
  message?: string;
}

export class MenuTool extends AgentTool<MenuToolInput, MenuToolOutput> {
  readonly name = "menu";
  readonly description =
    "Menu operations including categories, items, search, and bundles";

  constructor(private menuService: MenuService) {
    super();
  }

  readonly inputSchema = z.object({
    ...menuSearchOptionsSchema.shape,
    operation: z.enum(MENU_OPERATIONS),
    query: z.string().optional(),
    categoryId: z.string().optional(),
    itemId: z.string().optional(),
    bundleId: z.string().optional(),
    optionId: z.string().optional(),
    valueId: z.string().optional(),
  });

  readonly outputSchema = z.object({
    categories: z.array(z.any()).optional(),
    items: z.array(z.any()).optional(),
    item: z.any().optional(),
    options: z.array(z.any()).optional(),
    bundles: z.array(z.any()).optional(),
    bundle: z.any().optional(),
    bundleItems: z.array(z.any()).optional(),
    message: z.string().optional(),
  });

  /** Thao tác lạ có mã riêng; thiếu thao tác hoặc sai trường khác là INVALID_INPUT. */
  protected override inputErrorCode(input: unknown): MenuToolErrorCode {
    const operation = (input as { operation?: unknown } | null | undefined)?.operation;
    return operation === undefined || (MENU_OPERATIONS as readonly unknown[]).includes(operation)
      ? "INVALID_INPUT"
      : "INVALID_OPERATION";
  }

  private async requireCategory(categoryId: string | undefined): Promise<void> {
    if (!categoryId) return;
    const category = await this.menuService.getCategoryById(categoryId);
    if (!category?.isActive) throw menuFailure("MENU_CATEGORY_NOT_FOUND", "Danh mục không tồn tại hoặc đã ẩn.");
  }

  private async requireItem(itemId: string | undefined): Promise<MenuItem> {
    if (!itemId) throw menuFailure("INVALID_INPUT", "Thiếu ID món ăn.");
    const item = await this.menuService.getMenuItemById(itemId);
    if (!item?.isActive || !item.isAvailable)
      throw menuFailure("MENU_ITEM_NOT_FOUND", "Món ăn không tồn tại hoặc không có sẵn.");
    return item;
  }

  private async requireBundle(bundleId: string | undefined): Promise<ProductBundle> {
    if (!bundleId) throw menuFailure("INVALID_INPUT", "Thiếu ID combo.");
    const bundle = await this.menuService.getProductBundleById(bundleId);
    if (!bundle?.isActive || !bundle.isAvailable)
      throw menuFailure("BUNDLE_NOT_FOUND", "Combo không tồn tại hoặc không có sẵn.");
    return bundle;
  }

  protected async executeInternal(
    input: MenuToolInput,
  ): Promise<MenuToolOutput> {
    switch (input.operation) {
      case "list_categories":
        const categories = await this.menuService.getActiveCategories();
        return { categories };

      case "list_items":
        await this.requireCategory(input.categoryId);
        return { items: await this.menuService.searchMenuItemsForCustomer("", input) };

      case "search":
        await this.requireCategory(input.categoryId);
        const searchResults = await this.menuService.searchMenuItemsForCustomer(
          input.query || "", input,
        );
        return {
          items: searchResults,
          message:
            searchResults.length === 0
              ? "Không tìm thấy món phù hợp."
              : undefined,
        };

      case "get_item":
        return { item: await this.requireItem(input.itemId) };

      case "get_options": {
        const { id } = await this.requireItem(input.itemId);
        return { options: await this.menuService.getItemOptions(id) };
      }

      case "list_bundles":
        const bundles = (await this.menuService.getProductBundles()).filter(
          (bundle) => bundle.isActive && bundle.isAvailable,
        );
        return { bundles };

      case "get_bundle":
        return { bundle: await this.requireBundle(input.bundleId) };

      case "get_item_with_options": {
        const { id } = await this.requireItem(input.itemId);
        const { item, options } = await this.menuService.getMenuItemWithOptions(id);
        return { item, options };
      }

      case "get_bundle_with_items": {
        const { id } = await this.requireBundle(input.bundleId);
        const { bundle, items } = await this.menuService.getBundleWithItems(id);
        return { bundle, bundleItems: items };
      }

      default:
        throw menuFailure("INVALID_OPERATION", `Không hỗ trợ thao tác menu: ${input.operation}`);
    }
  }
}

/**
 * Tra cứu xong nhưng không có kết quả: với khách đây là câu trả lời, không phải thao tác bị chặn.
 * Trả undefined cho mọi lỗi khác.
 */
export function emptyMenuResult(error: { code: string; message: string } | undefined): MenuToolOutput | undefined {
  switch (error?.code as MenuToolErrorCode | undefined) {
    case "MENU_ITEM_NOT_FOUND":
      return { item: null, message: error?.message };
    case "BUNDLE_NOT_FOUND":
      return { bundle: null, message: error?.message };
    case "MENU_CATEGORY_NOT_FOUND":
      return { items: [], message: error?.message };
    default:
      return undefined;
  }
}
