/** A manually recorded carrier event must never run ahead of seller fulfillment. */
export function canAdvanceShipment(next: string, orderStatus: string, itemStatuses: string[]): boolean {
  const rank: Record<string, number> = { CONFIRMED: 0, PROCESSING: 1, SHIPPED: 2, OUT_FOR_DELIVERY: 3, DELIVERED: 4 };
  const required: Record<string, number> = { PICKED_UP: 2, IN_TRANSIT: 2, OUT_FOR_DELIVERY: 3, DELIVERED: 4 };
  const minimum = required[next];
  return minimum !== undefined && rank[orderStatus] !== undefined && itemStatuses.length > 0 &&
    itemStatuses.every((status) => rank[status] !== undefined && rank[status]! >= minimum);
}
