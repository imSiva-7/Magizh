import { GET } from "./route";
import getDatabase from "@/database/connectToMongoDB";
import { requireSummaryAdmin } from "@/lib/summary-auth";
import autoTable from "jspdf-autotable";

let mockExportEnabled = true;
jest.mock("@/lib/overview-export-options", () => ({
  ...jest.requireActual("@/lib/overview-export-options"),
  get overviewExportEnabled() { return mockExportEnabled; },
}));
jest.mock("@/database/connectToMongoDB", () => ({ __esModule: true, default: jest.fn() }));
jest.mock("@/lib/summary-auth", () => ({ requireSummaryAdmin: jest.fn() }));
jest.mock("jspdf-autotable", () => ({
  __esModule: true,
  default: jest.fn(jest.requireActual("jspdf-autotable").default),
}));

const request = query => new Request(`http://localhost/api/overview/export?${query}`);

function mockDatabase(data) {
  const collection = jest.fn(name => ({
    find: (_query, { projection }) => ({
      sort: () => ({
        toArray: async () => data[name].map(row =>
          Object.fromEntries(Object.entries(row).filter(([key]) => projection[key] === 1)),
        ),
      }),
    }),
  }));
  getDatabase.mockResolvedValue({ collection });
  return collection;
}

beforeEach(() => {
  jest.clearAllMocks();
  mockExportEnabled = true;
  requireSummaryAdmin.mockResolvedValue(null);
});

test("disabled export returns before reading records", async () => {
  mockExportEnabled = false;
  expect((await GET(request("section=production"))).status).toBe(503);
  expect(getDatabase).not.toHaveBeenCalled();
});

test("denied requests and invalid section names never read the database", async () => {
  requireSummaryAdmin.mockResolvedValueOnce(new Response(null, { status: 403 }));
  expect((await GET(request("section=attendance"))).status).toBe(403);
  expect((await GET(request("section=users"))).status).toBe(400);
  expect((await GET(request(""))).status).toBe(400);
  expect(getDatabase).not.toHaveBeenCalled();
});

test("returns one PDF containing old production records and nested attendance from only the selected sections", async () => {
  const collection = mockDatabase({
    entries: [{ date: "2024-01-01", batch: "B010124", milk_quantity: 12 }],
    employee: [{
      empID: "EMP001", name: "Ravi", salary: 18000,
      attendance: { "2024-01": { days: { "02": { checkIn: "08:00:00", checkOut: "09:30:00" } } } },
    }],
  });
  const response = await GET(request("section=production&section=attendance&section=production"));
  expect(response.status).toBe(200);
  expect(response.headers.get("content-type")).toBe("application/pdf");
  expect(response.headers.get("cache-control")).toContain("no-store");
  expect(Buffer.from(await response.arrayBuffer()).subarray(0, 5).toString()).toBe("%PDF-");
  expect(collection.mock.calls.map(([name]) => name)).toEqual(["entries", "employee"]);
  expect(autoTable).toHaveBeenCalledTimes(2);
  const [production, attendance] = autoTable.mock.calls.map(([, options]) => options.body[0][2]);
  expect(production).toContain("Date: 2024-01-01");
  expect(attendance).toContain("Date: 2024-01-02");
  expect(attendance).toContain("Hours Worked: 1.5");
  expect(attendance).not.toContain("Salary");
});
