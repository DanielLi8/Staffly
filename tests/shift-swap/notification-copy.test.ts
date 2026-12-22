import { describe, it, expect } from "vitest";
import {
  swapApprovalNeededCopy,
  swapDecisionCopy,
  swapRequestAcceptedCopy,
  swapRequestReceivedCopy,
  swapRequestRejectedCopy,
} from "@/lib/shift-swap/notification-copy";

const when = "Tue, Dec 22 · 7:00 AM";

describe("a giveaway is never called a swap (QA)", () => {
  it("titles and words the incoming giveaway as a giveaway", () => {
    expect(swapRequestReceivedCopy({ kind: "GIVEAWAY", requesterName: "David Kim", shiftDateLabel: when })).toEqual({
      title: "Shift Giveaway Request",
      message: "David Kim wants to give you their shift on Tue, Dec 22 · 7:00 AM.",
    });
  });

  it("words an incoming swap as an exchange, naming the colleague's shift asked for", () => {
    expect(
      swapRequestReceivedCopy({
        kind: "SWAP",
        requesterName: "David Kim",
        shiftDateLabel: when,
        receiveShiftDateLabel: "Wed, Dec 23 · 7:00 AM",
      })
    ).toEqual({
      title: "Shift Swap Request",
      message: "David Kim wants to swap their shift on Tue, Dec 22 · 7:00 AM for your shift on Wed, Dec 23 · 7:00 AM.",
    });
  });

  it.each([
    ["accepted", swapRequestAcceptedCopy({ kind: "GIVEAWAY", targetName: "Maria", shiftDateLabel: when })],
    ["declined", swapRequestRejectedCopy({ kind: "GIVEAWAY", targetName: "Maria", shiftDateLabel: when })],
    [
      "approval needed",
      swapApprovalNeededCopy({ kind: "GIVEAWAY", requesterName: "David", targetName: "Maria", shiftDateLabel: when }),
    ],
    ["approved", swapDecisionCopy({ kind: "GIVEAWAY", approved: true, approverName: "Sarah Chen", shiftDateLabel: when })],
    ["denied", swapDecisionCopy({ kind: "GIVEAWAY", approved: false, approverName: "Sarah Chen", shiftDateLabel: when })],
  ])("%s: says giveaway, never swap", (_name, copy) => {
    expect(copy.title).toMatch(/^Shift Giveaway /);
    expect(`${copy.title} ${copy.message}`).not.toMatch(/swap/i);
  });

  it("carries the manager's reason on a denial, and never on an approval", () => {
    const opts = { kind: "GIVEAWAY", approverName: "Sarah", shiftDateLabel: when, denialReason: "Too few RNs that day" } as const;
    expect(swapDecisionCopy({ ...opts, approved: false }).message).toBe(
      "The shift giveaway for the shift on Tue, Dec 22 · 7:00 AM was denied by Sarah. Reason: Too few RNs that day"
    );
    expect(swapDecisionCopy({ ...opts, approved: true }).message).not.toMatch(/Reason/);
  });

  it("keeps a swap's lifecycle titled as a swap", () => {
    expect(swapRequestAcceptedCopy({ kind: "SWAP", targetName: "Maria", shiftDateLabel: when }).title).toBe(
      "Shift Swap Accepted"
    );
    expect(swapDecisionCopy({ kind: "SWAP", approved: false, approverName: "Sarah", shiftDateLabel: when })).toEqual({
      title: "Shift Swap Denied",
      message: "The shift swap for the shift on Tue, Dec 22 · 7:00 AM was denied by Sarah.",
    });
  });
});
