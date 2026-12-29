import { describe, it, expect } from "vitest";
import { linearScale } from "@/visualization/scale";

describe("plotting scale math", () => {
  it("maps domain endpoints to range endpoints", () => {
    const s = linearScale(0, 10, 0, 100);
    expect(s(0)).toBe(0);
    expect(s(10)).toBe(100);
    expect(s(5)).toBe(50);
  });

  it("inverts a pixel coordinate back to a data value", () => {
    const s = linearScale(0, 10, 40, 140);
    expect(s.invert(40)).toBeCloseTo(0);
    expect(s.invert(140)).toBeCloseTo(10);
    expect(s.invert(90)).toBeCloseTo(5);
  });
});
