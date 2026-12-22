import { describe, it, expect } from "vitest";
import { rankByOfferOrder, rankBySeniority } from "@/lib/seniority";

type U = { id: string; seniorityHours: number | null; seniorityRank: number | null; hireDate: Date | null };

const ids = (users: U[]) => users.map((u) => u.id);

describe("rankBySeniority", () => {
  it("orders by seniorityRank ascending (lower rank = more senior)", () => {
    const users: U[] = [
      { seniorityHours: null, id: "b", seniorityRank: 3, hireDate: null },
      { seniorityHours: null, id: "a", seniorityRank: 1, hireDate: null },
      { seniorityHours: null, id: "c", seniorityRank: 2, hireDate: null },
    ];
    expect(ids(rankBySeniority(users))).toEqual(["a", "c", "b"]);
  });

  it("sorts null seniorityRank after any ranked user", () => {
    const users: U[] = [
      { seniorityHours: null, id: "unranked", seniorityRank: null, hireDate: null },
      { seniorityHours: null, id: "ranked", seniorityRank: 5, hireDate: null },
    ];
    expect(ids(rankBySeniority(users))).toEqual(["ranked", "unranked"]);
  });

  it("breaks equal ranks by earlier hireDate", () => {
    const users: U[] = [
      { seniorityHours: null, id: "later", seniorityRank: 1, hireDate: new Date("2022-01-01") },
      { seniorityHours: null, id: "earlier", seniorityRank: 1, hireDate: new Date("2020-01-01") },
    ];
    expect(ids(rankBySeniority(users))).toEqual(["earlier", "later"]);
  });

  it("uses hireDate when no rank is set, null hireDate sorting last", () => {
    const users: U[] = [
      { seniorityHours: null, id: "no-date", seniorityRank: null, hireDate: null },
      { seniorityHours: null, id: "recent", seniorityRank: null, hireDate: new Date("2023-06-01") },
      { seniorityHours: null, id: "veteran", seniorityRank: null, hireDate: new Date("2015-06-01") },
    ];
    expect(ids(rankBySeniority(users))).toEqual(["veteran", "recent", "no-date"]);
  });

  it("falls back to id ascending as a stable final tiebreaker", () => {
    const users: U[] = [
      { seniorityHours: null, id: "z", seniorityRank: 2, hireDate: new Date("2020-01-01") },
      { seniorityHours: null, id: "a", seniorityRank: 2, hireDate: new Date("2020-01-01") },
      { seniorityHours: null, id: "m", seniorityRank: 2, hireDate: new Date("2020-01-01") },
    ];
    expect(ids(rankBySeniority(users))).toEqual(["a", "m", "z"]);
  });

  it("does not mutate the input array", () => {
    const users: U[] = [
      { seniorityHours: null, id: "b", seniorityRank: 2, hireDate: null },
      { seniorityHours: null, id: "a", seniorityRank: 1, hireDate: null },
    ];
    const snapshot = ids(users);
    rankBySeniority(users);
    expect(ids(users)).toEqual(snapshot);
  });

  it("applies rank, then hireDate, then id across a mixed set", () => {
    const users: U[] = [
      { seniorityHours: null, id: "d", seniorityRank: null, hireDate: new Date("2018-01-01") },
      { seniorityHours: null, id: "c", seniorityRank: null, hireDate: null },
      { seniorityHours: null, id: "b2", seniorityRank: 1, hireDate: new Date("2019-01-01") },
      { seniorityHours: null, id: "b1", seniorityRank: 1, hireDate: new Date("2019-01-01") },
      { seniorityHours: null, id: "a", seniorityRank: 1, hireDate: new Date("2017-01-01") },
    ];
    expect(ids(rankBySeniority(users))).toEqual(["a", "b1", "b2", "d", "c"]);
  });
});

describe("rankBySeniority with uploaded hours", () => {
  it("puts more hours first, ahead of any typed rank, and people without hours last", () => {
    const users: U[] = [
      { id: "rank1", seniorityHours: null, seniorityRank: 1, hireDate: new Date("1999-01-01") },
      { id: "few", seniorityHours: 0, seniorityRank: null, hireDate: null },
      { id: "many", seniorityHours: 15432.5, seniorityRank: 9, hireDate: null },
    ];
    expect(ids(rankBySeniority(users))).toEqual(["many", "few", "rank1"]);
  });
});

describe("rankByOfferOrder", () => {
  it("ranks straight time by seniority, then overtime by seniority", () => {
    const user = (id: string, seniorityHours: number, payType: "STRAIGHT" | "OVERTIME") => ({
      id,
      seniorityHours,
      payType,
      seniorityRank: null,
      hireDate: null,
    });
    const order = rankByOfferOrder([
      user("ot-junior", 10, "OVERTIME"),
      user("st-junior", 20, "STRAIGHT"),
      user("ot-senior", 9000, "OVERTIME"),
      user("st-senior", 500, "STRAIGHT"),
    ]);
    expect(order.map((u) => u.id)).toEqual(["st-senior", "st-junior", "ot-senior", "ot-junior"]);
  });
});
