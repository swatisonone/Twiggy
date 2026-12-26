// Order-status simulator. An order's status is a pure function of how long ago it
// was placed, so there is no background worker to run or to crash.
//
//   PLACED -> ACCEPTED -> PREPARING -> OUT_FOR_DELIVERY -> DELIVERED
//
// Times are in "simulated minutes". SIM_SPEED makes the clock run faster so a
// 35-minute delivery can be watched in a demo (default 10x: about 3.5 minutes).

export const ORDER_STATUSES = ["PLACED", "ACCEPTED", "PREPARING", "OUT_FOR_DELIVERY", "DELIVERED", "CANCELLED"] as const;
export type OrderStatus = (typeof ORDER_STATUSES)[number];

export function simSpeed(): number {
  const n = Number(process.env.SIM_SPEED);
  return Number.isFinite(n) && n > 0 ? n : 10;
}

export type OrderTiming = { placedAt: Date; prepMinutes: number; travelMinutes: number };

/** Simulated minutes after placing at which each status begins. */
export function timeline(o: { prepMinutes: number; travelMinutes: number }) {
  const accepted = 1;
  const preparing = 2;
  const outForDelivery = preparing + o.prepMinutes;
  const delivered = outForDelivery + o.travelMinutes;
  return { accepted, preparing, outForDelivery, delivered };
}

export function statusAt(o: OrderTiming, now: Date = new Date(), speed = simSpeed()): OrderStatus {
  const elapsed = ((now.getTime() - o.placedAt.getTime()) / 60000) * speed;
  const t = timeline(o);
  if (elapsed >= t.delivered) return "DELIVERED";
  if (elapsed >= t.outForDelivery) return "OUT_FOR_DELIVERY";
  if (elapsed >= t.preparing) return "PREPARING";
  if (elapsed >= t.accepted) return "ACCEPTED";
  return "PLACED";
}

/** Simulated minutes left until delivery (0 once delivered). */
export function minutesRemaining(o: OrderTiming, now: Date = new Date(), speed = simSpeed()): number {
  const elapsed = ((now.getTime() - o.placedAt.getTime()) / 60000) * speed;
  return Math.max(0, Math.ceil(timeline(o).delivered - elapsed));
}

/** An order can be cancelled until the rider has picked it up. */
export function canCancel(status: OrderStatus): boolean {
  return status === "PLACED" || status === "ACCEPTED" || status === "PREPARING";
}
