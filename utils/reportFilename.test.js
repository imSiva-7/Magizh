import { reportFilename } from "./reportFilename";

test("report names remove path separators and sort dated records across years", () => {
  expect(reportFilename("Orders", "../Shop: A/", [
    "2027-01-02", null, "2026-12-31", "2027-01-01",
  ])).toBe("Orders - Shop A - 31 Dec 2026 to 02 Jan 2027.pdf");
});

test("repeated dates produce a single day label and missing dates omit the period", () => {
  expect(reportFilename("Stock", "", ["2027-01-02", "2027-01-02"]))
    .toBe("Stock - 02 Jan 2027.pdf");
  expect(reportFilename("Stock", "")).toBe("Stock.pdf");
});
