/* eslint-disable @typescript-eslint/no-require-imports -- Menu acceptance: the DynamoDB menu store must answer like the reference store. */
// Needs DynamoDB Local (docs/dynamodb-acceptance.md), then:
//   DYNAMODB_ENDPOINT=http://127.0.0.1:8000 node scripts/test-dynamodb-menu.cjs
// Creates its own table and deletes it at the end. Refuses any endpoint that is not on this computer.
const endpoint = process.env.DYNAMODB_ENDPOINT?.trim();
if (!endpoint || !["127.0.0.1", "localhost", "[::1]"].includes(new URL(endpoint).hostname)) {
  console.error("Set DYNAMODB_ENDPOINT to DynamoDB Local on this computer, for example http://127.0.0.1:8000.");
  process.exit(2);
}
const TableName = "KfcMenuTest" + Date.now();
process.env.DYNAMODB_TABLE_NAME = TableName;
process.env.PERSISTENCE_DRIVER = "dynamodb";
process.env.AI_PROVIDER = "mock";
require("./register-typescript.cjs");
const { test, before, after } = require("node:test");
const assert = require("node:assert/strict");
const { DynamoDBClient, CreateTableCommand, DeleteTableCommand, waitUntilTableExists } = require("@aws-sdk/client-dynamodb");
const { DynamoDBDocumentClient, PutCommand } = require("@aws-sdk/lib-dynamodb");
const { MockMenuRepository } = require("../src/lib/db/repositories/implementations/mock-repository.ts");
const { DynamoDBMenuRepository } = require("../src/lib/db/repositories/implementations/dynamodb-repository.ts");
const { MenuService } = require("../src/lib/services/menu-service.ts");
const { MenuTool } = require("../src/lib/agent/tools/menu-tool.ts");

const client = new DynamoDBClient({ endpoint, region: "ap-southeast-1", credentials: { accessKeyId: "local", secretAccessKey: "local" } });
const db = DynamoDBDocumentClient.from(client);
const reference = new MockMenuRepository();
const dynamo = new DynamoDBMenuRepository();
const context = { userId: "menu-test", sessionId: "menu-test" };
const tools = { reference: new MenuTool(new MenuService(reference)), dynamo: new MenuTool(new MenuService(dynamo)) };
// A list from DynamoDB comes back in key order; the reference store keeps insertion order.
const byId = (list) => [...list].sort((a, b) => (a.id < b.id ? -1 : 1));
const sorted = (value) => Array.isArray(value) ? byId(value) : value && typeof value === "object"
  ? Object.fromEntries(Object.entries(value).map(([key, entry]) => [key, Array.isArray(entry) ? byId(entry) : entry])) : value;
const plain = (value) => JSON.parse(JSON.stringify(sorted(value) ?? null));
const same = async (label, read) => {
  const [expected, actual] = await Promise.all([read(reference), read(dynamo)]);
  assert.deepEqual(plain(actual), plain(expected), label);
  return expected;
};

before(async () => {
  await client.send(new CreateTableCommand({
    TableName, BillingMode: "PAY_PER_REQUEST",
    AttributeDefinitions: [{ AttributeName: "PK", AttributeType: "S" }, { AttributeName: "SK", AttributeType: "S" }],
    KeySchema: [{ AttributeName: "PK", KeyType: "HASH" }, { AttributeName: "SK", KeyType: "RANGE" }],
  }));
  await waitUntilTableExists({ client, maxWaitTime: 60 }, { TableName });
  for (const category of await reference.getCategories()) await dynamo.saveCategory(category);
  for (const item of await reference.getMenuItems()) await dynamo.saveMenuItem(item);
  // The application has no writer for options and combos: store them under the keys listed in dynamodb-repository.ts.
  const put = (PK, SK, record) => db.send(new PutCommand({ TableName, Item: { ...record, PK, SK } }));
  for (const item of await reference.getMenuItems())
    for (const option of await reference.getItemOptions(item.id)) {
      await put("MENU_ITEM#" + item.id, "OPTION#" + option.id, option);
      for (const value of await reference.getOptionValues(option.id)) await put("OPTION#" + option.id, "VALUE#" + value.id, value);
    }
  for (const bundle of await reference.getProductBundles()) {
    await put("BUNDLE", "BUNDLE#" + bundle.id, bundle);
    for (const entry of await reference.getBundleItems(bundle.id)) await put("BUNDLE#" + bundle.id, "ITEM#" + entry.id, entry);
  }
});
after(async () => {
  await client.send(new DeleteTableCommand({ TableName }));
  client.destroy();
});

test("01 categories, items and search match the reference store", async () => {
  const categories = await same("categories", (r) => r.getCategories());
  const items = await same("items", (r) => r.getMenuItems());
  assert.ok(categories.length && items.length);
  assert.deepEqual((await dynamo.getCategories()).map((c) => c.id), categories.map((c) => c.id), "categories keep the display order");
  await same("available items", (r) => r.getAvailableMenuItems());
  await same("active categories", (r) => r.getActiveCategories());
  for (const { id } of [...categories, { id: "missing" }]) {
    await same("category " + id, (r) => r.getCategoryById(id));
    await same("items of " + id, (r) => r.getItemsByCategory(id));
  }
  for (const { id } of [...items, { id: "missing" }]) await same("item " + id, (r) => r.getMenuItemById(id));
  for (const query of ["", items[0].name, items[0].name.toUpperCase(), "không có món này"]) await same("search " + query, (r) => r.searchMenuItems(query));
});

test("02 options and option values match, as lists and one by one", async () => {
  let options = 0, values = 0;
  for (const item of await reference.getMenuItems())
    for (const option of await same("options of " + item.id, (r) => r.getItemOptions(item.id))) {
      options++;
      assert.ok(await same("option " + option.id, (r) => r.getItemOptionById(option.id)));
      for (const value of await same("values of " + option.id, (r) => r.getOptionValues(option.id))) {
        values++;
        assert.ok(await same("value " + value.id, (r) => r.getOptionValueById(value.id)));
      }
    }
  assert.ok(options && values, "the reference data has options and values");
  const ids = (list) => list.map((entry) => entry.id);
  for (const store of [reference, dynamo]) {
    assert.deepEqual(ids(await store.getItemOptions("item_burger_001")), ["option_spicy_level_001", "option_size_002"], "options keep the display order");
    assert.deepEqual(ids(await store.getOptionValues("option_drink_size_003")),
      ["value_size_small_001", "value_size_medium_002", "value_size_large_003"], "values keep the display order");
  }
  assert.equal(await dynamo.getItemOptionById("missing"), null);
  assert.equal(await dynamo.getOptionValueById("missing"), null);
});

test("03 combos and their items match", async () => {
  const bundles = await same("bundles", (r) => r.getProductBundles());
  assert.ok(bundles.length);
  for (const { id } of [...bundles, { id: "missing" }]) {
    await same("bundle " + id, (r) => r.getProductBundleById(id));
    await same("items of " + id, (r) => r.getBundleItems(id));
  }
});

test("04 the nine menu tool operations and five error codes match", async () => {
  const [item] = await reference.getAvailableMenuItems();
  const [bundle] = await reference.getProductBundles();
  const inputs = [
    { operation: "list_categories" }, { operation: "list_items" }, { operation: "list_items", categoryId: item.categoryId },
    { operation: "search", query: item.name }, { operation: "get_item", itemId: item.id }, { operation: "get_options", itemId: item.id },
    { operation: "list_bundles" }, { operation: "get_bundle", bundleId: bundle.id },
    { operation: "get_item_with_options", itemId: item.id }, { operation: "get_bundle_with_items", bundleId: bundle.id },
    { operation: "get_item" }, { operation: "fly" }, { operation: "get_item", itemId: "missing" },
    { operation: "list_items", categoryId: "missing" }, { operation: "get_bundle", bundleId: "missing" },
  ];
  const codes = new Set();
  for (const input of inputs) {
    const [expected, actual] = await Promise.all([tools.reference.execute(input, context), tools.dynamo.execute(input, context)]);
    const view = (result) => ({ success: result.success, error: result.error, output: plain(result.output ?? result.data) });
    assert.deepEqual(view(actual), view(expected), JSON.stringify(input));
    if (expected.success) assert.ok(view(expected).output, "a successful call returns data");
    else codes.add(expected.error.code);
  }
  assert.deepEqual([...codes].sort(), ["BUNDLE_NOT_FOUND", "INVALID_INPUT", "INVALID_OPERATION", "MENU_CATEGORY_NOT_FOUND", "MENU_ITEM_NOT_FOUND"]);
});

test("05 hiding an item or a category takes effect and leaves an audit entry", async () => {
  const [item] = await dynamo.getAvailableMenuItems();
  const category = await dynamo.getCategoryById(item.categoryId);
  const audit = (id, createdAt) => ({ id, createdAt, action: "update", targetId: item.id });
  const price = item.price + 1000;
  await dynamo.saveMenuItem({ ...item, price }, audit("audit-1", "2026-12-28T00:00:01.000Z"));
  assert.equal((await dynamo.getMenuItemById(item.id)).price, price);
  await dynamo.saveMenuItem({ ...item, isAvailable: false }, audit("audit-2", "2026-12-28T00:00:02.000Z"));
  assert.equal((await tools.dynamo.execute({ operation: "get_item", itemId: item.id }, context)).error.code, "MENU_ITEM_NOT_FOUND");
  await dynamo.saveCategory({ ...category, isActive: false }, audit("audit-3", "2026-12-28T00:00:03.000Z"));
  assert.equal((await tools.dynamo.execute({ operation: "list_items", categoryId: category.id }, context)).error.code, "MENU_CATEGORY_NOT_FOUND");
  assert.deepEqual((await dynamo.getCatalogAudit(2)).map((entry) => entry.id), ["audit-3", "audit-2"], "newest first, limited");
});

test("06 a repeated audit entry is refused together with its menu change", async () => {
  const [item] = await dynamo.getAvailableMenuItems();
  const entry = { id: "audit-same", createdAt: "2026-12-28T00:00:04.000Z", action: "update", targetId: item.id };
  await dynamo.saveMenuItem(item, entry);
  await assert.rejects(dynamo.saveMenuItem({ ...item, price: item.price + 5000 }, entry));
  assert.equal((await dynamo.getMenuItemById(item.id)).price, item.price, "the price did not change");
});
