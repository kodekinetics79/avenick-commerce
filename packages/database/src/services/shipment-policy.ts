/** A carrier update may move only its matching seller fulfillment milestone. */
export function canAdvanceShipment(next: string, orderStatus: string, itemStatuses: string[]): boolean {
  const active = ["CONFIRMED", "PROCESSING", "SHIPPED", "OUT_FOR_DELIVERY", "DELIVERED"];
  const allowed: Record<string, string[]> = {
    PICKED_UP: ["CONFIRMED", "PROCESSING", "SHIPPED"],
    IN_TRANSIT: ["SHIPPED"],
    OUT_FOR_DELIVERY: ["SHIPPED", "OUT_FOR_DELIVERY"],
    DELIVERED: ["OUT_FOR_DELIVERY", "DELIVERED"],
  };
  return active.includes(orderStatus) && itemStatuses.length > 0 && !!allowed[next] &&
    itemStatuses.every((status) => allowed[next]!.includes(status));
}
