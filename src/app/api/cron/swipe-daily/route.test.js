import { GET } from "./route";
import getDatabase from "@/database/connectToMongoDB";
import { syncDailyInvoices } from "@/lib/swipe-daily.mjs";

jest.mock("@/database/connectToMongoDB", () => ({ __esModule: true, default: jest.fn() }));
jest.mock("@/lib/swipe-daily.mjs", () => ({ syncDailyInvoices: jest.fn() }));
const original = process.env;
beforeEach(() => { jest.clearAllMocks(); process.env = { ...original, CRON_SECRET: "test" }; });
afterEach(() => { process.env = original; });
const req = token => new Request("https://example.test", { headers: { authorization: "Bearer " + token } });

test("requires a configured matching cron secret before accessing data", async () => {
  expect((await GET(req("nope"))).status).toBe(401);
  delete process.env.CRON_SECRET;
  expect((await GET(req("test"))).status).toBe(503);
  expect(getDatabase).not.toHaveBeenCalled();
});
test("authenticated call runs one daily sync", async () => {
  syncDailyInvoices.mockResolvedValue({ added: 2 });
  expect((await GET(req("test"))).status).toBe(200);
  expect(syncDailyInvoices).toHaveBeenCalledTimes(1);
});
