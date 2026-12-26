/** The greatest seller-line fulfillment state supported by a recorded carrier state. */
export function shipmentFulfillmentRank(status: string): number {
  switch (status) {
    case "PENDING": return 1;
    case "PICKED_UP":
    case "IN_TRANSIT": return 2;
    case "OUT_FOR_DELIVERY": return 3;
    case "DELIVERED": return 4;
    default: return -1;
  }
}
export class ShipmentFulfillmentRequiredError extends Error {
  constructor() { super("Record the shipment update before advancing order fulfillment"); this.name = "ShipmentFulfillmentRequiredError"; }
}
