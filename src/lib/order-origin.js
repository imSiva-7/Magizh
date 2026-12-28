export function importedFromSwipe(order) {
  // Earlier imports stored swipeReference even when the reference was empty.
  // Exports also carry swipeHash and swipeSerial, but never swipeReference.
  return order.source === "swipe" || Boolean(order.swipeHash && Object.hasOwn(order, "swipeReference"));
}
