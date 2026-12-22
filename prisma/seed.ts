import { PrismaClient, Role, ShiftStatus, BidStatus } from "@prisma/client";
import { Prisma } from "@prisma/client";
import bcrypt from "bcryptjs";
import {
  addDays,
  addHours,
  addMinutes,
  isSameDay,
  setHours,
  setMinutes,
  startOfWeek,
} from "date-fns";
import { TEMPLATE_PRESETS } from "../src/lib/staffing/templates";
import { addDaysToKey, hospitalDate, hospitalInstant } from "../src/lib/timezone";

const prisma = new PrismaClient();

async function main() {
  console.log("Seeding database...");

  await prisma.auditLog.deleteMany();
  await prisma.notification.deleteMany();
  await prisma.calloutCampaign.deleteMany();
  await prisma.outreachAttempt.deleteMany();
  await prisma.shiftDecline.deleteMany();
  await prisma.availability.deleteMany();
  await prisma.shiftActivity.deleteMany();
  await prisma.shiftBid.deleteMany();
  await prisma.shift.deleteMany();
  await prisma.schedulePlan.deleteMany();
  await prisma.departmentMembership.deleteMany();
  await prisma.staffingTargetOverride.deleteMany();
  await prisma.staffingTarget.deleteMany();
  await prisma.auditLog.deleteMany({ where: { targetType: "Department" } });
  await prisma.session.deleteMany();
  await prisma.account.deleteMany();
  await prisma.user.deleteMany();

  // Single default hospital that all existing tenants belong to.
  const hospital = await prisma.hospital.upsert({
    where: { id: "clHospital_default" },
    update: { name: "St. Michael's Hospital" },
    create: { id: "clHospital_default", name: "St. Michael's Hospital" },
  });

  const deptER = await prisma.department.findUniqueOrThrow({ where: { code: "ER" } });
  const deptICU = await prisma.department.findUniqueOrThrow({ where: { code: "ICU" } });
  const deptMED = await prisma.department.findUniqueOrThrow({ where: { code: "MED" } });

  // Backfill the default hospital onto every existing department.
  await prisma.department.updateMany({
    where: { hospitalId: null },
    data: { hospitalId: hospital.id },
  });

  const adminPassword = await bcrypt.hash("admin123", 12);
  const workerPassword = await bcrypt.hash("worker123", 12);

  const admin = await prisma.user.create({
    data: {
      name: "Sarah Chen",
      email: "admin@staffly.com",
      password: adminPassword,
      role: Role.ADMIN,
      department: "Staffing Office",
      position: "Staffing Coordinator",
      hospitalId: hospital.id,
      hireDate: new Date("2014-03-01"),
    },
  });

  await seedStaffingTargets({ ER: deptER.id, ICU: deptICU.id, MED: deptMED.id }, admin.id);

  const admin2 = await prisma.user.create({
    data: {
      name: "James Okafor",
      email: "admin2@staffly.com",
      password: adminPassword,
      role: Role.ADMIN,
      department: "Staffing Office",
      position: "Nurse Manager",
      hospitalId: hospital.id,
      hireDate: new Date("2012-09-15"),
    },
  });

  // One manager and one unit clerk, both for Emergency only: their unit is their
  // membership, so everything they open is limited to it.
  await prisma.user.create({
    data: {
      name: "Elena Rossi",
      email: "manager@staffly.com",
      password: adminPassword,
      role: Role.MANAGER,
      department: "Emergency",
      hospitalId: hospital.id,
      departmentMemberships: { create: { departmentId: deptER.id, title: "Manager" } },
    },
  });
  await prisma.user.create({
    data: {
      name: "Grace Adebayo",
      email: "clerk@staffly.com",
      password: workerPassword,
      role: Role.UNIT_CLERK,
      position: "Unit Clerk",
      department: "Emergency",
      hospitalId: hospital.id,
      departmentMemberships: { create: { departmentId: deptER.id, title: "Unit clerk" } },
    },
  });

  // Realistic hire-date spread; a couple of explicit seniorityRank overrides so
  // later phases can exercise both the rank-set and hireDate ordering paths.
  const workers = await Promise.all([
    prisma.user.create({
      data: {
        name: "Maria Santos",
        email: "worker1@staffly.com",
        password: workerPassword,
        role: Role.STAFF,
        department: "Emergency",
        position: "Registered Nurse",
        // Their roster title is "Lead RN"; the Team Lead tag says so too.
        isTeamLead: true,
        hospitalId: hospital.id,
        hireDate: new Date("2016-06-01"),
        seniorityRank: 1,
        // Demo: a verified number so new-shift outreach records SMS/voice attempts
        // (skipped without Twilio creds, but visible in the OutreachAttempt table).
        phone: "+14165550101",
        phoneVerifiedAt: new Date("2026-07-01"),
      },
    }),
    prisma.user.create({
      data: {
        name: "David Kim",
        email: "worker2@staffly.com",
        password: workerPassword,
        role: Role.STAFF,
        department: "ICU",
        position: "Registered Nurse",
        // Their roster title is "Lead RN"; the Team Lead tag says so too.
        isTeamLead: true,
        hospitalId: hospital.id,
        hireDate: new Date("2018-02-12"),
      },
    }),
    prisma.user.create({
      data: {
        name: "Aisha Patel",
        email: "worker3@staffly.com",
        password: workerPassword,
        role: Role.STAFF,
        department: "Medical/Surgical",
        position: "Registered Nurse",
        hospitalId: hospital.id,
        hireDate: new Date("2015-11-20"),
        seniorityRank: 2,
      },
    }),
    prisma.user.create({
      data: {
        name: "Thomas Nguyen",
        email: "worker4@staffly.com",
        password: workerPassword,
        role: Role.STAFF,
        department: "Emergency",
        position: "Personal Support Worker",
        hospitalId: hospital.id,
        hireDate: new Date("2021-08-05"),
        phone: "+14165550104",
        phoneVerifiedAt: new Date("2026-07-05"),
      },
    }),
    prisma.user.create({
      data: {
        name: "Priya Sharma",
        email: "worker5@staffly.com",
        password: workerPassword,
        role: Role.STAFF,
        department: "ICU",
        position: "Registered Nurse",
        hospitalId: hospital.id,
        hireDate: new Date("2023-01-09"),
      },
    }),
  ]);

  await prisma.departmentMembership.createMany({
    data: [
      { departmentId: deptER.id, userId: workers[0].id, title: "Lead RN" },
      { departmentId: deptER.id, userId: workers[3].id, title: "ER Technician" },
      { departmentId: deptICU.id, userId: workers[1].id, title: "Lead RN" },
      { departmentId: deptICU.id, userId: workers[4].id, title: "RN" },
      { departmentId: deptMED.id, userId: workers[2].id, title: "RN" },
    ],
  });

  await seedMedSurgRoster(deptMED.id, hospital.id, workerPassword, admin.id);

  const today = new Date();

  const shift1Start = setMinutes(setHours(addDays(today, 1), 7), 0);
  const shift1 = await prisma.shift.create({
    data: {
      title: `${deptER.name} (${deptER.code}) – Registered Nurse`,
      unit: "4B",
      departmentId: deptER.id,
      roleNeeded: "Registered Nurse",
      smsCode: "ER4B",
      location: "St. Michael's Hospital – 30 Bond St.",
      startsAt: shift1Start,
      endsAt: addHours(shift1Start, 8),
      notes: "ACLS certification required. Familiar with triage protocols.",
      status: ShiftStatus.OPEN,
      createdById: admin.id,
      hospitalId: hospital.id,
    },
  });

  await prisma.shiftActivity.create({
    data: {
      shiftId: shift1.id,
      actorId: admin.id,
      action: "SHIFT_CREATED",
      details: "Shift posted for Emergency callout coverage.",
    },
  });

  await prisma.shiftBid.createMany({
    data: [
      {
        shiftId: shift1.id,
        workerId: workers[0].id,
        note: "Available and ACLS certified. Can be there by 6:45am.",
        status: BidStatus.PENDING,
        hourlyRate: new Prisma.Decimal("68.00"),
      },
      {
        shiftId: shift1.id,
        workerId: workers[2].id,
        note: "Happy to cover. I worked this unit last month.",
        status: BidStatus.PENDING,
        hourlyRate: new Prisma.Decimal("65.50"),
      },
    ],
  });

  const shift2Start = setMinutes(setHours(today, 15), 0);
  const shift2 = await prisma.shift.create({
    data: {
      title: `${deptICU.name} (${deptICU.code}) – Registered Nurse`,
      unit: "3A",
      departmentId: deptICU.id,
      roleNeeded: "Registered Nurse",
      location: "St. Michael's Hospital – 30 Bond St.",
      startsAt: shift2Start,
      endsAt: addHours(shift2Start, 8),
      notes: "Critical care experience required.",
      status: ShiftStatus.ASSIGNED,
      createdById: admin.id,
      assignedWorkerId: workers[1].id,
      hospitalId: hospital.id,
    },
  });

  await prisma.shiftActivity.createMany({
    data: [
      {
        shiftId: shift2.id,
        actorId: admin.id,
        action: "SHIFT_CREATED",
        details: "Shift posted for ICU callout coverage.",
      },
      {
        shiftId: shift2.id,
        actorId: admin.id,
        action: "WORKER_ASSIGNED",
        details: `Assigned to ${workers[1].name}.`,
      },
    ],
  });

  await prisma.shiftBid.createMany({
    data: [
      {
        shiftId: shift2.id,
        workerId: workers[1].id,
        status: BidStatus.SELECTED,
        hourlyRate: new Prisma.Decimal("72.00"),
      },
      {
        shiftId: shift2.id,
        workerId: workers[4].id,
        status: BidStatus.NOT_SELECTED,
        hourlyRate: new Prisma.Decimal("70.00"),
      },
    ],
  });

  const shift3Start = setMinutes(setHours(addDays(today, 2), 23), 0);
  const shift3 = await prisma.shift.create({
    data: {
      title: `${deptMED.name} (${deptMED.code}) – Registered Nurse`,
      unit: "5C",
      departmentId: deptMED.id,
      roleNeeded: "Registered Nurse",
      smsCode: "MD5C",
      location: "St. Joseph's Health Centre – 30 The Queensway",
      startsAt: shift3Start,
      endsAt: addHours(shift3Start, 8),
      notes: "Overnight shift. Patient load approximately 6–8 patients.",
      status: ShiftStatus.OPEN,
      createdById: admin2.id,
      hospitalId: hospital.id,
    },
  });

  await prisma.shiftActivity.create({
    data: {
      shiftId: shift3.id,
      actorId: admin2.id,
      action: "SHIFT_CREATED",
      details: "Night shift coverage needed at St. Joseph's.",
    },
  });

  await prisma.notification.createMany({
    data: [
      ...workers.map((w) => ({
        userId: w.id,
        type: "NEW_SHIFT" as const,
        title: "New Shift Available",
        message: `A new Emergency RN callout shift is available on ${shift1Start.toLocaleDateString()}.`,
        shiftId: shift1.id,
      })),
      ...workers.map((w) => ({
        userId: w.id,
        type: "NEW_SHIFT" as const,
        title: "New Shift Available",
        message: `A Med/Surg night callout shift is available at St. Joseph's.`,
        shiftId: shift3.id,
      })),
      {
        userId: workers[1].id,
        type: "BID_SELECTED" as const,
        title: "You've Been Assigned!",
        message: "You were selected for the ICU RN – Evening Callout shift.",
        shiftId: shift2.id,
        read: true,
      },
      {
        userId: workers[4].id,
        type: "BID_NOT_SELECTED" as const,
        title: "Shift Filled",
        message: "Another worker was selected for the ICU RN – Evening Callout shift.",
        shiftId: shift2.id,
        read: false,
      },
      {
        userId: admin.id,
        type: "BID_SUBMITTED" as const,
        title: "New Bid Received",
        message: `${workers[0].name} bid on Emergency RN – Day Shift Callout.`,
        shiftId: shift1.id,
        read: false,
      },
      {
        userId: admin.id,
        type: "BID_SUBMITTED" as const,
        title: "New Bid Received",
        message: `${workers[2].name} bid on Emergency RN – Day Shift Callout.`,
        shiftId: shift1.id,
        read: false,
      },
    ],
  });

  // Sample availability windows for a few workers.
  await prisma.availability.createMany({
    data: [
      {
        userId: workers[0].id,
        departmentId: deptER.id,
        startsAt: setMinutes(setHours(addDays(today, 1), 6), 0),
        endsAt: setMinutes(setHours(addDays(today, 1), 18), 0),
        status: "AVAILABLE",
      },
      {
        userId: workers[1].id,
        departmentId: deptICU.id,
        startsAt: setMinutes(setHours(addDays(today, 2), 7), 0),
        endsAt: setMinutes(setHours(addDays(today, 2), 19), 0),
        status: "TENTATIVE",
      },
      {
        userId: workers[3].id,
        departmentId: deptER.id,
        startsAt: setMinutes(setHours(addDays(today, 3), 8), 0),
        endsAt: setMinutes(setHours(addDays(today, 3), 20), 0),
        status: "UNAVAILABLE",
      },
      {
        userId: workers[4].id,
        startsAt: setMinutes(setHours(addDays(today, 1), 12), 0),
        endsAt: setMinutes(setHours(addDays(today, 1), 23), 0),
        status: "AVAILABLE",
      },
      // Puts Aisha in tier 1 for the overnight Med/Surg callout (shift3).
      {
        userId: workers[2].id,
        departmentId: deptMED.id,
        startsAt: setMinutes(setHours(addDays(today, 2), 22), 0),
        endsAt: setMinutes(setHours(addDays(today, 3), 8), 0),
        status: "AVAILABLE",
      },
    ],
  });

  // Three 12h shifts already assigned to Maria in the SAME work week as shift1,
  // so the fill dashboard's overtime flag has something to fire on: 36h booked
  // + the 8h callout = 44h against the 40h weekly threshold.
  const shift1WeekStart = startOfWeek(shift1Start, { weekStartsOn: 0 });
  const otherDaysThisWeek = [0, 1, 2, 3, 4, 5, 6]
    .map((offset) => addDays(shift1WeekStart, offset))
    .filter((day) => !isSameDay(day, shift1Start))
    .slice(0, 3);

  for (const [index, day] of otherDaysThisWeek.entries()) {
    const start = setMinutes(setHours(day, 7), 0);
    await prisma.shift.create({
      data: {
        title: `${deptER.name} (${deptER.code}) – Registered Nurse`,
        unit: "4B",
        departmentId: deptER.id,
        roleNeeded: "Registered Nurse",
        location: "St. Michael's Hospital – 30 Bond St.",
        startsAt: start,
        endsAt: addHours(start, 12),
        status: ShiftStatus.ASSIGNED,
        createdById: admin.id,
        assignedWorkerId: workers[0].id,
        hospitalId: hospital.id,
        notes: `Regular rostered coverage (${index + 1} of 3).`,
      },
    });
  }

  // Live callout cascades for the two open shifts, so the scheduler's fill
  // dashboard has something real to show on first load.
  //
  // shift1 (Emergency) has already widened to tier 2: Maria declared herself
  // AVAILABLE for that window (tier 1) and Thomas declared nothing (tier 2).
  await prisma.calloutCampaign.create({
    data: {
      shiftId: shift1.id,
      currentTier: 2,
      status: "RUNNING",
      startedAt: addHours(today, -1),
      tier1EnteredAt: addHours(today, -1),
      tier2EnteredAt: addMinutes(today, -20),
    },
  });

  await prisma.outreachAttempt.createMany({
    data: [
      // Tier 1 - Maria, reached on every channel (SMS/voice recorded as QUEUED
      // because the demo runs without Twilio credentials), and she bid back.
      {
        shiftId: shift1.id,
        userId: workers[0].id,
        tier: 1,
        channel: "IN_APP",
        status: "DELIVERED",
        response: "ACCEPTED",
        respondedAt: addMinutes(today, -40),
      },
      { shiftId: shift1.id, userId: workers[0].id, tier: 1, channel: "EMAIL", status: "SENT" },
      { shiftId: shift1.id, userId: workers[0].id, tier: 1, channel: "SMS", status: "QUEUED" },
      { shiftId: shift1.id, userId: workers[0].id, tier: 1, channel: "VOICE", status: "QUEUED" },
      // Tier 2 - Thomas, contacted when the cascade widened; no response yet.
      {
        shiftId: shift1.id,
        userId: workers[3].id,
        tier: 2,
        channel: "IN_APP",
        status: "DELIVERED",
      },
      { shiftId: shift1.id, userId: workers[3].id, tier: 2, channel: "EMAIL", status: "SENT" },
      { shiftId: shift1.id, userId: workers[3].id, tier: 2, channel: "SMS", status: "QUEUED" },
      { shiftId: shift1.id, userId: workers[3].id, tier: 2, channel: "VOICE", status: "QUEUED" },
    ],
  });

  // shift3 (Med/Surg, overnight) is still on tier 1.
  await prisma.calloutCampaign.create({
    data: {
      shiftId: shift3.id,
      currentTier: 1,
      status: "RUNNING",
      startedAt: addMinutes(today, -10),
      tier1EnteredAt: addMinutes(today, -10),
    },
  });

  await prisma.outreachAttempt.createMany({
    data: [
      {
        shiftId: shift3.id,
        userId: workers[2].id,
        tier: 1,
        channel: "IN_APP",
        status: "DELIVERED",
      },
      { shiftId: shift3.id, userId: workers[2].id, tier: 1, channel: "EMAIL", status: "SENT" },
    ],
  });

  // Phase 5: a realistic month of already-worked/assigned shifts for September
  // 2026, so the schedule views have real data to browse instead of the
  // handful of live-callout demo shifts above. Boundaries match
  // classifyShiftType (src/lib/shifts/shift-type.ts) exactly: Day 07:00-15:00,
  // Evening 15:00-23:00, Night 23:00-07:00 (rolls into the next calendar day).
  const SHIFT_TYPE_START_HOUR = { DAY: 7, EVENING: 15, NIGHT: 23 } as const;
  type SeptShiftType = keyof typeof SHIFT_TYPE_START_HOUR;
  const SHIFT_TYPE_CYCLE: SeptShiftType[] = ["DAY", "EVENING", "NIGHT"];

  const septemberWorkerSchedules: Array<{
    worker: (typeof workers)[number];
    department: typeof deptER;
    unit: string;
    location: string;
  }> = [
    { worker: workers[0], department: deptER, unit: "4B", location: "St. Michael's Hospital – 30 Bond St." }, // Maria Santos
    { worker: workers[1], department: deptICU, unit: "3A", location: "St. Michael's Hospital – 30 Bond St." }, // David Kim
    { worker: workers[2], department: deptMED, unit: "5C", location: "St. Joseph's Health Centre – 30 The Queensway" }, // Aisha Patel
    { worker: workers[3], department: deptER, unit: "4B", location: "St. Michael's Hospital – 30 Bond St." }, // Thomas Nguyen
    { worker: workers[4], department: deptICU, unit: "3A", location: "St. Michael's Hospital – 30 Bond St." }, // Priya Sharma
  ];

  for (const [scheduleIndex, { worker, department, unit, location }] of septemberWorkerSchedules.entries()) {
    // Three rest weekdays per worker (offset by index so schedules don't
    // line up week to week) leaves ~4 workdays/week - a real roster, not a
    // shift every day - and cycling the shift type by day+index avoids a
    // rigid identical weekly pattern.
    const restWeekdays = new Set([
      scheduleIndex % 7,
      (scheduleIndex + 2) % 7,
      (scheduleIndex + 4) % 7,
    ]);

    const roleNeeded = worker.position ?? "Registered Nurse";

    let previousShiftType: SeptShiftType | null = null;

    for (let day = 1; day <= 30; day++) {
      const date = new Date(2026, 8, day);
      // A Night shift ends 07:00 the next calendar day - always give it a full
      // rest day after, so nobody is rostered back into a Day shift hours
      // after finishing a Night one.
      if (previousShiftType === "NIGHT") {
        previousShiftType = null;
        continue;
      }
      if (restWeekdays.has(date.getDay())) continue;

      const shiftType = SHIFT_TYPE_CYCLE[(day + scheduleIndex) % SHIFT_TYPE_CYCLE.length];
      previousShiftType = shiftType;
      const startsAt = setMinutes(setHours(date, SHIFT_TYPE_START_HOUR[shiftType]), 0);
      const endsAt = addHours(startsAt, 8);

      await prisma.shift.create({
        data: {
          title: `${department.name} (${department.code}) – ${roleNeeded}`,
          unit,
          departmentId: department.id,
          roleNeeded,
          location,
          startsAt,
          endsAt,
          status: ShiftStatus.ASSIGNED,
          createdById: admin.id,
          assignedWorkerId: worker.id,
          hospitalId: hospital.id,
          notes: `Rostered ${shiftType.toLowerCase()} shift.`,
        },
      });
    }
  }

  console.log("✓ Seed complete");
  console.log("\nDemo accounts:");
  console.log("  Admin:      admin@staffly.com  / admin123");
  console.log("  Admin:      admin2@staffly.com / admin123");
  console.log("  Manager:    manager@staffly.com / admin123 (Emergency)");
  console.log("  Unit clerk: clerk@staffly.com / worker123 (Emergency)");
  console.log("  Staff:      worker1@staffly.com / worker123 (Maria Santos – Emergency RN)");
  console.log("  Staff:      worker2@staffly.com / worker123 (David Kim – ICU RN)");
  console.log("  Staff:      worker3@staffly.com / worker123 (Aisha Patel – Med/Surg RN)");
  console.log("  Staff:      med1..med11@staffly.com / worker123 (Med/Surg unit roster)");
}

/**
 * Shift definitions for every department (8 h D/E/N active, the 12 h set
 * available) plus realistic projected numbers for a ~30-bed Med/Surg unit:
 * RN / RPN / PSW per shift, a lighter weekend, and two upcoming one-date
 * overrides. The other departments start with no targets.
 */
async function seedStaffingTargets(depts: { ER: string; ICU: string; MED: string }, adminId: string) {
  await prisma.department.update({
    where: { id: depts.ER },
    data: { unitLabel: "4B", location: "St. Michael's Hospital – 30 Bond St." },
  });
  await prisma.department.update({
    where: { id: depts.ICU },
    data: { unitLabel: "3A", location: "St. Michael's Hospital – 30 Bond St." },
  });
  await prisma.department.update({
    where: { id: depts.MED },
    data: { unitLabel: "5C", location: "St. Joseph's Health Centre – 30 The Queensway" },
  });
  await prisma.department.updateMany({ data: { shiftPattern: "EIGHT_HOUR" } });

  for (const department of await prisma.department.findMany({ select: { id: true } })) {
    for (const preset of TEMPLATE_PRESETS) {
      const { code, ...rest } = preset;
      await prisma.shiftTemplate.upsert({
        where: { departmentId_code: { departmentId: department.id, code } },
        create: { departmentId: department.id, code, ...rest },
        update: { ...rest, leadRequired: true },
      });
    }
  }

  const medTemplates = await prisma.shiftTemplate.findMany({ where: { departmentId: depts.MED } });
  const tpl = (code: string) => medTemplates.find((t) => t.code === code)!.id;

  // [RN, RPN, PSW] per shift, weekday then weekend.
  const counts: Record<string, { weekday: number[]; weekend: number[] }> = {
    D: { weekday: [5, 2, 3], weekend: [4, 2, 2] },
    E: { weekday: [4, 2, 2], weekend: [4, 1, 2] },
    N: { weekday: [3, 1, 2], weekend: [3, 1, 1] },
    D12: { weekday: [5, 2, 3], weekend: [4, 2, 2] },
    N12: { weekday: [3, 1, 2], weekend: [3, 1, 1] },
  };
  const roles = ["RN", "RPN", "PSW"] as const;
  const days = ["SUN", "MON", "TUE", "WED", "THU", "FRI", "SAT"] as const;
  await prisma.staffingTarget.createMany({
    data: Object.entries(counts).flatMap(([code, c]) =>
      days.flatMap((dayOfWeek) =>
        roles.map((role, i) => ({
          templateId: tpl(code),
          dayOfWeek,
          role,
          count: (dayOfWeek === "SAT" || dayOfWeek === "SUN" ? c.weekend : c.weekday)[i],
        }))
      )
    ),
  });

  const today = hospitalDate(new Date());
  await prisma.staffingTargetOverride.createMany({
    data: [
      { templateId: tpl("D"), date: addDaysToKey(today, 3), role: "RN", count: 6, reason: "Census 31 of 30", setById: adminId },
      { templateId: tpl("N"), date: addDaysToKey(today, 10), role: "PSW", count: 3, reason: "Two 1:1 patient watches", setById: adminId },
    ],
  });
}

const ON_ROTATION = ["Grace Liu", "Omar Haddad", "Hannah Byrne", "Fatima Noor", "Lucas Tremblay", "Mei Wong", "Rosa Alvarez"];

/**
 * A fuller Med/Surg roster for the unit schedule entry grid: RNs, RPNs and
 * PSWs (login `med1@staffly.com` ... / worker123), each with a simple
 * repeating Day or Evening rotation for this hospital month so the grid and
 * its needed-vs-scheduled counts have something real on first load. Day/Day
 * and Evening/Evening rotations keep 16 h rest and at most 3 days in a row.
 */
async function seedMedSurgRoster(medId: string, hospitalId: string, password: string, adminId: string) {
  const people: [string, string][] = [
    ["Grace Liu", "Registered Nurse"],
    ["Omar Haddad", "Registered Nurse"],
    ["Hannah Byrne", "Registered Nurse"],
    ["Daniel Okoro", "Registered Nurse"],
    ["Sofia Romano", "Registered Nurse"],
    ["Ethan Clarke", "Registered Nurse"],
    ["Fatima Noor", "Registered Practical Nurse"],
    ["Lucas Tremblay", "Registered Practical Nurse"],
    ["Mei Wong", "Registered Practical Nurse"],
    ["Rosa Alvarez", "Personal Support Worker"],
    ["Kwame Mensah", "Personal Support Worker"],
  ];
  const med = await prisma.department.findUniqueOrThrow({ where: { id: medId } });
  const templates = await prisma.shiftTemplate.findMany({ where: { departmentId: medId, pattern: "EIGHT_HOUR" } });
  const today = hospitalDate(new Date());
  const first = `${today.slice(0, 7)}-01`;
  for (const [i, [name, position]] of people.entries()) {
    const user = await prisma.user.create({
      data: {
        name,
        email: `med${i + 1}@staffly.com`,
        password,
        role: Role.STAFF,
        department: "MED",
        position,
        hospitalId,
        hireDate: new Date(2015 + (i % 9), i % 12, 1),
      },
    });
    await prisma.departmentMembership.create({
      data: { departmentId: medId, userId: user.id, title: { "Registered Nurse": "RN", "Registered Practical Nurse": "RPN" }[position] ?? "PSW" },
    });
    // Full-time staff get a 6-week rotation for the schedule planner: two weeks
    // each of Day, Evening and Night from the first day of a pay period, ten
    // shifts per pay period, staggered by two weeks per person. The rest have none, so there are gaps to fill.
    if (ON_ROTATION.includes(name)) {
      const offset = (ON_ROTATION.indexOf(name) % 3) * 14;
      await prisma.staffRotation.create({
        data: {
          departmentId: medId,
          userId: user.id,
          weeks: 6,
          startsOn: addDaysToKey("2026-08-23", -offset),
          days: {
            create: ["D", "E", "N"].flatMap((code, block) =>
              [0, 1, 2, 4, 5, 8, 9, 10, 11, 12].map((d) => ({
                dayIndex: block * 14 + d,
                templateId: templates.find((t) => t.code === code)!.id,
              }))
            ),
          },
        },
      });
    }
    const evening = i % 2 === 1;
    const [startMinute, endMinute] = evening ? [15 * 60, 23 * 60] : [7 * 60, 15 * 60];
    for (let d = 0; d < 31; d++) {
      const day = addDaysToKey(first, d);
      if (day.slice(0, 7) !== first.slice(0, 7)) break;
      if ((d + i) % 7 > 2) continue;
      await prisma.shift.create({
        data: {
          title: `${med.name} (${med.code}) - ${position}`,
          unit: "5C",
          departmentId: medId,
          roleNeeded: position,
          location: "St. Joseph's Health Centre - 30 The Queensway",
          startsAt: hospitalInstant(day, startMinute),
          endsAt: hospitalInstant(day, endMinute),
          status: ShiftStatus.ASSIGNED,
          assignedWorkerId: user.id,
          createdById: adminId,
          hospitalId,
        },
      });
    }
  }
}

main()
  .catch((e) => {
    console.error(e);
    process.exit(1);
  })
  .finally(() => prisma.$disconnect());
