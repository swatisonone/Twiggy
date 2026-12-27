import { describe, expect, it } from "vitest";
import { describeWeather, hourInIndia, mealTime, momentLabel } from "../src/lib/moment";

describe("time of day", () => {
  it("maps hours to meal times", () => {
    expect(mealTime(8)).toBe("breakfast");
    expect(mealTime(13)).toBe("lunch");
    expect(mealTime(17)).toBe("snack time");
    expect(mealTime(21)).toBe("dinner");
    expect(mealTime(23)).toBe("late night");
    expect(mealTime(2)).toBe("late night");
  });
  it("uses India time, not the server's time zone", () => {
    expect(hourInIndia(new Date("2026-12-27T03:00:00Z"))).toBe(8); // 08:30 IST
    expect(hourInIndia(new Date("2026-12-27T19:00:00Z"))).toBe(0); // 00:30 IST next day
  });
});

describe("weather", () => {
  it("describes temperature and rain", () => {
    expect(describeWeather(35.2, 0, 0)).toEqual({ temperature_c: 35, feels: "hot", raining: false });
    expect(describeWeather(14, 0, 3).feels).toBe("cold");
    expect(describeWeather(24, 1.2, 3).raining).toBe(true);
    expect(describeWeather(24, 0, 61).raining).toBe(true); // rain code with no measured rain yet
    expect(describeWeather(24, 0, 2).raining).toBe(false);
  });
  it("makes a short label, with or without weather", () => {
    expect(momentLabel({ meal_time: "dinner", city: "Pune", weather: { temperature_c: 26, feels: "pleasant", raining: true } })).toBe("Dinner · 26°C, raining");
    expect(momentLabel({ meal_time: "lunch", city: "Pune", weather: null })).toBe("Lunch");
  });
});
