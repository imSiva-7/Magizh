import { rankEmployeeHours, getEmployeeRankings } from "./employee-rankings";

test("ranks completed hour totals, shares ties, and excludes zero or invalid totals", () => {
  const rankings = rankEmployeeHours([
    { empID: "0004", name: "Devi", minutes: 5430, completedDays: 10 },
    { empID: "0002", name: "Bala", minutes: 6015, completedDays: 11 },
    { empID: "0001", name: "Anu", minutes: 6015, completedDays: 12 },
    { empID: "0003", minutes: 0 },
    { empID: "0005", minutes: -50 },
    { empID: "0006", minutes: NaN },
  ]);
  expect(rankings.map(row => [row.empID, row.rank, row.tied, row.totalHours])).toEqual([
    ["0001", 1, true, 100.25], ["0002", 1, true, 100.25], ["0004", 3, false, 90.5],
  ]);
  expect(rankEmployeeHours([])).toEqual([]);
});

test("database ranking uses a complete month independent of search and only finished past or present shifts", async () => {
  const aggregate = jest.fn(() => ({ toArray: async () => [
    { empID: "0001", checkIn: "08:00:59", checkOut: "16:30:01" },
    { empID: "0002", checkIn: "22:00:01", checkOut: "06:30:59", checkOutNextDay: true },
    { empID: "0001", checkIn: "08:00:01", checkOut: "08:00:59" },
  ] }));
  const db = { collection: jest.fn(() => ({ aggregate })) };
  expect(await getEmployeeRankings(db, "2026-10", "2026-10-18")).toMatchObject([
    { empID: "0001", totalHours: 8.5, completedDays: 1, rank: 1, tied: true },
    { empID: "0002", totalHours: 8.5, completedDays: 1, rank: 1, tied: true },
  ]);
  expect(aggregate.mock.calls[0][0]).toContainEqual({ $match: {
    date: { $regex: "^2026-10-", $lte: "2026-10-18" },
    checkIn: { $exists: true, $nin: [null, ""] }, checkOut: { $exists: true, $nin: [null, ""] },
  } });
  expect(JSON.stringify(aggregate.mock.calls[0][0])).not.toContain("search");
});

test("escapes month text before using it as a database regular expression", async () => {
  const aggregate = jest.fn(() => ({ toArray: async () => [] }));
  const db = { collection: jest.fn(() => ({ aggregate })) };
  await getEmployeeRankings(db, "2026.10", "2026-10-18");
  expect(aggregate.mock.calls[0][0]).toContainEqual({ $match: expect.objectContaining({
    date: { $regex: "^2026\\.10-", $lte: "2026-10-18" },
  }) });
});
