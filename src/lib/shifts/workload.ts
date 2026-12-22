/**
 * DB side of the rest-and-hours check (`workloadCheck` in
 * `src/lib/schedule-rules/workload.ts`): load the people's shifts, run the
 * shared rule checker, and serialize schedule writes per person.
 *
 * Every path that puts a person on a shift (award, swap/giveaway approval,
 * and a future direct assignment) calls {@link lockSchedules} for everyone
 * whose schedule it changes, FIRST in its transaction, then makes its writes
 * and runs {@link checkWorkloads} through the same `tx`. Two such writes for
 * one person therefore run one after the other, and the second one's check
 * sees the first one's shift: two awards that are each fine alone (a 15-23 and
 * the next morning's 07-15) can't both slip through unwarned.
 */
import type { Prisma, PrismaClient } from "@prisma/client";
import {
  evaluateAssignment,
  schedulePolicyFor,
  workloadCheck,
  type CandidateShift,
  type ScheduleContext,
  type ScheduleShift,
  type WorkloadCheck,
} from "@/lib/schedule-rules";
import { PAY_PERIOD_LENGTH_DAYS } from "@/lib/schedule-rules/pay-period";
import { MAX_CONSECUTIVE_DAYS } from "@/lib/schedule-rules/policy";

type Client = PrismaClient | Prisma.TransactionClient;

/** First key of the two-key advisory lock: "schedule of one person". */
const SCHEDULE_LOCK_NAMESPACE = 7_310_001;

/**
 * Take a transaction-scoped advisory lock on each person's schedule, in id
 * order so two transactions locking the same pair can't deadlock. Released at
 * commit or rollback. Only schedule writers take it; reads never wait.
 */
export async function lockSchedules(tx: Prisma.TransactionClient, userIds: string[]): Promise<void> {
  for (const id of Array.from(new Set(userIds)).sort()) {
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(${SCHEDULE_LOCK_NAMESPACE}::int, hashtext(${id}))`;
  }
}

/**
 * How far either side of the shift to load: its whole pay period, plus a
 * consecutive-day run reaching past it.
 */
const WINDOW_MS = (PAY_PERIOD_LENGTH_DAYS + MAX_CONSECUTIVE_DAYS) * 24 * 3_600_000;

export interface WorkloadCandidate {
  userId: string;
  /** `User.position`. Not judged here (role matching is its own gate), passed for completeness. */
  position: string | null;
  /**
   * Shifts to treat as not theirs: in a swap preview, the shift this person
   * is giving away in the same exchange.
   */
  withoutShiftIds?: string[];
}

export interface WorkloadShift extends CandidateShift {
  id: string;
  hospitalId: string | null;
}

/**
 * The rest-and-hours check for putting each candidate on `shift`, keyed by
 * user id. Counts every shift the person holds (ASSIGNED, or CLOSED with them
 * on it) in every department; `shift` itself is ignored by id, so this gives
 * the same answer before the write (a preview) and after it, inside the
 * writing transaction.
 */
export async function checkWorkloads(
  client: Client,
  shift: WorkloadShift,
  candidates: WorkloadCandidate[],
  context: ScheduleContext,
  now: Date = new Date()
): Promise<Map<string, WorkloadCheck>> {
  const result = new Map<string, WorkloadCheck>();
  if (candidates.length === 0) return result;

  const [hospital, rows] = await Promise.all([
    shift.hospitalId
      ? client.hospital.findUnique({ where: { id: shift.hospitalId }, select: { minRestHours: true } })
      : null,
    client.shift.findMany({
      where: {
        assignedWorkerId: { in: candidates.map((c) => c.userId) },
        status: { in: ["ASSIGNED", "CLOSED"] },
        startsAt: { gte: new Date(shift.startsAt.getTime() - WINDOW_MS), lte: new Date(shift.startsAt.getTime() + WINDOW_MS) },
      },
      select: {
        id: true,
        startsAt: true,
        endsAt: true,
        status: true,
        departmentId: true,
        assignedWorkerId: true,
        department: { select: { name: true } },
      },
    }),
  ]);
  const policy = schedulePolicyFor(hospital);

  for (const candidate of candidates) {
    const without = new Set(candidate.withoutShiftIds ?? []);
    const shifts: ScheduleShift[] = rows
      .filter((r) => r.assignedWorkerId === candidate.userId && !without.has(r.id))
      .map((r) => ({
        id: r.id,
        startsAt: r.startsAt,
        endsAt: r.endsAt,
        status: r.status,
        departmentId: r.departmentId,
        departmentName: r.departmentId === shift.departmentId ? null : r.department.name,
      }));
    const evaluation = evaluateAssignment({
      shift,
      person: { position: candidate.position, shifts },
      now,
      context,
      policy,
    });
    result.set(candidate.userId, workloadCheck(evaluation));
  }
  return result;
}

/** {@link checkWorkloads} for one person. */
export async function checkWorkload(
  client: Client,
  shift: WorkloadShift,
  candidate: WorkloadCandidate,
  context: ScheduleContext,
  now: Date = new Date()
): Promise<WorkloadCheck> {
  return (await checkWorkloads(client, shift, [candidate], context, now)).get(candidate.userId)!;
}

/** The `select` that gives a {@link WorkloadShift}. */
export const workloadShiftSelect = {
  id: true,
  startsAt: true,
  endsAt: true,
  status: true,
  roleNeeded: true,
  departmentId: true,
  hospitalId: true,
} satisfies Prisma.ShiftSelect;
