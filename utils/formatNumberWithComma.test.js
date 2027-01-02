import { formatNumberWithCommas, formatNumberWithCommasNoDecimal, formatStat } from "./formatNumberWithComma";

test("summary cards round while entries keep fractional amounts and Indian grouping", () => {
  expect(formatStat(1234567.89)).toBe("12,34,568");
  expect(formatNumberWithCommas("1234567.89")).toBe("12,34,567.89");
  expect(formatNumberWithCommas(-123456.5, 3)).toBe("-1,23,456.500");
});

test("invalid values use zero at the requested precision", () => {
  expect(formatNumberWithCommas(Infinity)).toBe("0.00");
  expect(formatNumberWithCommasNoDecimal("invalid")).toBe("0");
});
