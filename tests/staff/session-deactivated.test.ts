import { describe, it, expect, vi, beforeEach } from "vitest";

/**
 * Sessions are stateless JWTs, so deactivating someone must also stop the
 * session they already hold: getSession (behind every page, layout and
 * server action) treats it as signed out from the next request on.
 */
const mocks = vi.hoisted(() => {
  process.env.NEXTAUTH_SECRET ??= "test-secret";
  return {
    getServerSession: vi.fn(),
    findUnique: vi.fn(),
  };
});
vi.mock("next-auth", () => ({ getServerSession: mocks.getServerSession }));
vi.mock("@/lib/db", () => ({ db: { user: { findUnique: mocks.findUnique } } }));

import { getSession, requireAuth } from "@/lib/auth";

const SESSION = { user: { id: "w1", role: "STAFF", name: "Maria", email: "m@h.ca" }, expires: "" };

beforeEach(() => {
  vi.clearAllMocks();
  mocks.getServerSession.mockResolvedValue(SESSION);
});

describe("getSession", () => {
  it("returns the session of an active account", async () => {
    mocks.findUnique.mockResolvedValue({ deactivatedAt: null });
    expect(await getSession()).toBe(SESSION);
    expect(mocks.findUnique).toHaveBeenCalledWith({ where: { id: "w1" }, select: { deactivatedAt: true } });
  });

  it("treats a deactivated account's live session as signed out", async () => {
    mocks.findUnique.mockResolvedValue({ deactivatedAt: new Date() });
    expect(await getSession()).toBeNull();
    await expect(requireAuth()).rejects.toThrow("UNAUTHORIZED");
  });

  it("treats a deleted account's session as signed out", async () => {
    mocks.findUnique.mockResolvedValue(null);
    expect(await getSession()).toBeNull();
  });

  it("does not query when nobody is signed in", async () => {
    mocks.getServerSession.mockResolvedValue(null);
    expect(await getSession()).toBeNull();
    expect(mocks.findUnique).not.toHaveBeenCalled();
  });
});
