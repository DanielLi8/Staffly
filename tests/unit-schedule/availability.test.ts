import { describe, expect, it } from "vitest";
import type { AvailabilityStatus } from "@prisma/client";
import { hospitalInstant } from "@/lib/timezone";
import { availabilityByMemberDay } from "@/lib/unit-schedule/availability";

const DAY = "2026-12-10";
const DAYS = ["2026-12-09", DAY, "2026-12-11"];
const DEN = [
  { startMinute: 420, endMinute: 900 },
  { startMinute: 900, endMinute: 1380 },
  { startMinute: 1380, endMinute: 420 },
];
const row = (start: number, end: number, status: AvailabilityStatus = "AVAILABLE") => ({
  userId: "u",
  startsAt: hospitalInstant(DAY, start),
  endsAt: hospitalInstant(DAY, end),
  status,
});
const on = (rows: ReturnType<typeof row>[], day = DAY) => availabilityByMemberDay(rows, DAYS, DEN).get("u")?.get(day);

describe("availabilityByMemberDay", () => {
  it("marks only the shifts the declared hours fully cover", () => {
    expect(on([row(420, 1140)])).toEqual({ marks: ["AVAILABLE", "NONE", "NONE"], label: "available 07:00-19:00" });
    expect(on([row(420, 900), row(900, 1440 + 420)])?.marks).toEqual(["AVAILABLE", "AVAILABLE", "AVAILABLE"]);
  });

  it("marks a shift not available when any of it is, which is what placing refuses", () => {
    expect(on([row(0, 1440), row(600, 660, "UNAVAILABLE")])?.marks).toEqual(["UNAVAILABLE", "AVAILABLE", "NONE"]);
  });

  it("carries a not-available day back onto the night shift that runs into it", () => {
    const rows = [row(0, 1440, "UNAVAILABLE")];
    expect(on(rows)).toEqual({ marks: ["UNAVAILABLE", "UNAVAILABLE", "UNAVAILABLE"], label: "not available all day" });
    expect(on(rows, "2026-12-09")).toEqual({
      marks: ["NONE", "NONE", "UNAVAILABLE"],
      label: "not available for part of the night shift",
    });
    expect(on(rows, "2026-12-11")).toBeUndefined();
  });

  it("shows an overnight window on both days it touches", () => {
    const rows = [row(1380, 1440 + 420)];
    expect(on(rows)).toEqual({ marks: ["NONE", "NONE", "AVAILABLE"], label: "available 23:00-07:00 (next day)" });
    expect(on(rows, "2026-12-11")).toEqual({ marks: ["NONE", "NONE", "NONE"], label: "available 00:00-07:00" });
  });

  it("treats tentative as nothing declared", () => {
    expect(on([row(0, 1440, "TENTATIVE")])).toBeUndefined();
  });
});
