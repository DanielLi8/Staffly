import { describe, expect, it } from "vitest";
import { historyHref, parseHistoryFilters, personWhere, shiftFilterWhere } from "@/lib/call-history/filters";

describe("call history filters", () => {
  it("falls back on junk instead of failing", () => {
    expect(
      parseHistoryFilters({ type: "x", from: "2030-02-31", to: "soon", page: "-2", name: ["a", "b"] })
    ).toEqual({ type: "all", name: "", departmentId: "", from: "", to: "", page: 1 });
  });

  it("round-trips through the URL", () => {
    const filters = { type: "sick" as const, name: "Ana R", departmentId: "d1", from: "2030-01-01", to: "2030-01-31", page: 3 };
    const url = new URL(historyHref(filters), "http://x");
    expect(parseHistoryFilters(Object.fromEntries(url.searchParams))).toEqual(filters);
    expect(historyHref({ type: "all", name: "", departmentId: "", from: "", to: "", page: 1 })).toBe("/admin/call-history");
  });

  it("bounds shift dates by whole hospital days, the last day included", () => {
    const where = shiftFilterWhere(parseHistoryFilters({ from: "2030-01-01", to: "2030-01-01" }));
    expect(where.startsAt).toEqual({ gte: new Date("2030-01-01T05:00:00Z"), lt: new Date("2030-01-02T05:00:00Z") });
  });

  it("needs every word of a name", () => {
    expect(personWhere("  ")).toBeNull();
    expect(personWhere("ana ruiz")?.AND).toHaveLength(2);
  });
});
