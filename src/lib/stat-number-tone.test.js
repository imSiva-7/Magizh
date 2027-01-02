import { statNumberTone } from "./stat-number-tone";

test("currency signs before or after the symbol retain their meaning", () => {
  for (const amount of ["-₹1,200", "−₹ 1,200", "₹-1,200"]) {
    expect(statNumberTone("Sales", amount)).toBe("negative");
  }
  expect(statNumberTone("Sales", "₹1,200")).toBe("positive");
  expect(statNumberTone("Net change", "-₹1,200")).toBe("neutral");
});
