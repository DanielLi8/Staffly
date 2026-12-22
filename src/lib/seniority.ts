/**
 * Order users most-senior first.
 *
 * Ranking rules, applied in order:
 *   1. `seniorityHours` descending (more hours worked = more senior), from the
 *      seniority list an admin uploads. Anyone without hours sorts after
 *      everyone who has them.
 *   2. `seniorityRank` ascending when set (lower rank = more senior). A null rank
 *      is treated as least senior and sorts after every ranked user.
 *   3. `hireDate` ascending (earlier hire = more senior). A null hireDate sorts
 *      after any known hireDate.
 *   4. `id` ascending, as a stable final tiebreaker.
 *
 * The input array is not mutated.
 */
export function rankBySeniority<
  T extends { seniorityHours: number | null; seniorityRank: number | null; hireDate: Date | null; id: string },
>(users: T[]): T[] {
  return [...users].sort((a, b) => {
    // 1. seniorityHours: more wins; null sorts last.
    if (a.seniorityHours !== b.seniorityHours) {
      if (a.seniorityHours === null) return 1;
      if (b.seniorityHours === null) return -1;
      return b.seniorityHours - a.seniorityHours;
    }

    // 2. seniorityRank: lower wins; null sorts last.
    if (a.seniorityRank !== b.seniorityRank) {
      if (a.seniorityRank === null) return 1;
      if (b.seniorityRank === null) return -1;
      return a.seniorityRank - b.seniorityRank;
    }

    // 3. hireDate: earlier wins; null sorts last.
    const aTime = a.hireDate ? a.hireDate.getTime() : null;
    const bTime = b.hireDate ? b.hireDate.getTime() : null;
    if (aTime !== bTime) {
      if (aTime === null) return 1;
      if (bTime === null) return -1;
      return aTime - bTime;
    }

    // 4. id ascending, stable final tiebreaker.
    if (a.id < b.id) return -1;
    if (a.id > b.id) return 1;
    return 0;
  });
}

/**
 * The order a shift is offered and awarded in: everyone it would be straight
 * time for, most senior first, then everyone it would be overtime for, most
 * senior first.
 */
export function rankByOfferOrder<
  T extends {
    seniorityHours: number | null;
    seniorityRank: number | null;
    hireDate: Date | null;
    id: string;
    payType: "STRAIGHT" | "OVERTIME";
  },
>(users: T[]): T[] {
  const ranked = rankBySeniority(users);
  return [...ranked.filter((u) => u.payType === "STRAIGHT"), ...ranked.filter((u) => u.payType === "OVERTIME")];
}
