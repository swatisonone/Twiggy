import { describe, expect, it } from "vitest";
import { canCancel, minutesRemaining, statusAt, timeline } from "../src/lib/simulator";

const placedAt = new Date("2026-12-25T12:00:00Z");
const order = { placedAt, prepMinutes: 10, travelMinutes: 8 };
const after = (minutes: number) => new Date(placedAt.getTime() + minutes * 60000);

describe("order simulator (speed 1 = real time)", () => {
  it("walks through the lifecycle in order", () => {
    expect(statusAt(order, after(0), 1)).toBe("PLACED");
    expect(statusAt(order, after(1), 1)).toBe("ACCEPTED");
    expect(statusAt(order, after(2), 1)).toBe("PREPARING");
    expect(statusAt(order, after(12), 1)).toBe("OUT_FOR_DELIVERY"); // 2 + 10 prep
    expect(statusAt(order, after(20), 1)).toBe("DELIVERED"); // + 8 travel
  });
  it("delivery time is prep + travel after the kitchen starts", () => {
    expect(timeline(order).delivered).toBe(20);
    expect(minutesRemaining(order, after(5), 1)).toBe(15);
    expect(minutesRemaining(order, after(60), 1)).toBe(0);
  });
  it("a faster clock reaches the same states sooner", () => {
    expect(statusAt(order, after(2), 10)).toBe("DELIVERED");
  });
  it("orders can be cancelled only before the rider leaves", () => {
    expect(canCancel("PLACED")).toBe(true);
    expect(canCancel("PREPARING")).toBe(true);
    expect(canCancel("OUT_FOR_DELIVERY")).toBe(false);
    expect(canCancel("DELIVERED")).toBe(false);
  });
});
