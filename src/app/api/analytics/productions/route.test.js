import { GET } from "./route";
import getDatabase from "@/database/connectToMongoDB";

jest.mock("@/lib/summary-auth", () => ({ requireSummaryAdmin: async () => null }));
jest.mock("@/database/connectToMongoDB", () => ({ __esModule: true, default: jest.fn() }));

async function analytics(daily, overall) {
  const aggregate = jest.fn().mockReturnValueOnce({ toArray: async () => daily })
    .mockReturnValueOnce({ toArray: async () => overall });
  getDatabase.mockResolvedValue({ collection: () => ({ aggregate }) });
  const response = await GET({ url: "http://localhost/api/analytics/productions" });
  expect(response.status).toBe(200);
  return response.json();
}

test("weights daily and overall quality by milk with each reading", async () => {
  const day = {
    milk: 40, fatMilk: 40, snfMilk: 40,
    fatWeighted: 10 * 4 + 30 * 5, snfWeighted: 10 * 8 + 30 * 9,
  };
  // Another 10 L with only an SNF reading.
  const total = { ...day, milk: 50, snfMilk: 50, snfWeighted: day.snfWeighted + 10 * 8 };
  const result = await analytics([day], [total]);
  expect(result.daily[0]).toMatchObject({ fat: "4.75", snf: "8.75" });
  expect(result.totals).toMatchObject({ avgFat: "4.75", avgSnf: "8.60" });
});

test("returns zero when there is no milk", async () => {
  const empty = { milk: 0, fatMilk: 0, snfMilk: 0, fatWeighted: 0, snfWeighted: 0 };
  const result = await analytics([empty], [empty]);
  expect(result.daily[0]).toMatchObject({ fat: 0, snf: 0 });
  expect(result.totals).toMatchObject({ avgFat: 0, avgSnf: 0 });
});
