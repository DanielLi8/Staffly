import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, it, expect, beforeAll, afterAll, vi } from "vitest";

vi.mock("@/lib/auth", async () => (await import("./race-helpers")).authModuleMock);
vi.mock("next/cache", () => ({ revalidatePath: () => undefined }));

import { db } from "@/lib/db";
import { previewSeniorityList, saveSeniorityList } from "@/app/actions/seniority";
import { as, cleanup, createFixtures, type RaceFixtures } from "./race-helpers";

/** The seniority upload against real Postgres and a real .xlsx (names from the seed). */

let f: RaceFixtures;

beforeAll(async () => {
  f = await createFixtures("seniority", 2);
});

afterAll(async () => {
  await db.auditLog.deleteMany({ where: { actorId: f.sarah.id } });
  await cleanup(f);
  await db.$disconnect();
});

function upload(name: string, bytes: Uint8Array): FormData {
  const form = new FormData();
  form.set("file", new File([new Uint8Array(bytes)], name));
  return form;
}

describe("previewSeniorityList", () => {
  it("reads a real workbook and saves nothing", async () => {
    const before = await db.user.findMany({ orderBy: { id: "asc" }, select: { id: true, seniorityHours: true } });
    const bytes = readFileSync(resolve(__dirname, "../fixtures/seniority-list.xlsx"));
    const result = await as(f.sarah, () => previewSeniorityList(upload("list.xlsx", bytes)));
    if (!result.ok) throw new Error(result.error);
    expect(result.matches.slice(0, 2).map((m) => [m.name, m.hours])).toEqual([
      ["Maria Santos", 18400],
      ["David Kim", 14210.5],
    ]);
    expect(result.problems.map((p) => [p.row, p.who])).toEqual([
      [10, "Someone Unknown"],
      [11, "Hannah Byrne"],
    ]);
    expect(await db.user.findMany({ orderBy: { id: "asc" }, select: { id: true, seniorityHours: true } })).toEqual(before);
  });

  it("explains a file it can't read, and refuses staff", async () => {
    const junk = new TextEncoder().encode("not a workbook");
    expect(await as(f.sarah, () => previewSeniorityList(upload("x.xlsx", junk)))).toMatchObject({
      ok: false,
      error: expect.stringContaining("couldn't be opened"),
    });
    expect(await as(f.sarah, () => previewSeniorityList(upload("x.xls", junk)))).toMatchObject({ ok: false });
    await expect(as(f.workers[0], () => previewSeniorityList(upload("x.xlsx", junk)))).rejects.toThrow("FORBIDDEN");
  });
});

describe("saveSeniorityList", () => {
  it("writes changed hours with an audit row each, and never touches an admin", async () => {
    const [a, b] = f.workers;
    const save = (entries: { userId: string; hours: number }[]) =>
      as(f.sarah, () => saveSeniorityList({ fileName: "list.xlsx", entries }));

    expect(await save([{ userId: a.id, hours: 100.5 }, { userId: b.id, hours: 50 }])).toEqual({ ok: true, changed: 2 });
    expect(
      await save([{ userId: a.id, hours: 100.5 }, { userId: b.id, hours: 60 }, { userId: f.james.id, hours: 9 }])
    ).toEqual({ ok: true, changed: 1 });

    const saved = await db.user.findMany({
      where: { id: { in: [a.id, b.id, f.james.id] } },
      select: { id: true, seniorityHours: true },
    });
    expect(new Map(saved.map((u) => [u.id, u.seniorityHours]))).toEqual(
      new Map([[a.id, 100.5], [b.id, 60], [f.james.id, null]])
    );
    const audit = await db.auditLog.findMany({ where: { targetId: b.id }, orderBy: { createdAt: "asc" } });
    expect(audit.map((r) => r.metadata)).toEqual([
      { fileName: "list.xlsx", before: null, after: 50 },
      { fileName: "list.xlsx", before: 50, after: 60 },
    ]);
  });

  it("refuses malformed input without throwing", async () => {
    expect(await as(f.sarah, () => saveSeniorityList({ fileName: "x", entries: [{ userId: "a", hours: -1 }] }))).toMatchObject({ ok: false });
  });
});
