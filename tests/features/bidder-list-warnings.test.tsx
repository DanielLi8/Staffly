import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";

const assignWorker = vi.fn();
vi.mock("@/app/actions/shifts", () => ({ assignWorker: (...args: unknown[]) => assignWorker(...args) }));

import { BidderList } from "@/features/shifts/bidder-list";
import type { DashboardBidder } from "@/lib/callout/dashboard";
import type { WorkloadIssue } from "@/lib/schedule-rules/workload";

/**
 * The award list shows each bidder's pay-period hours and rest/overtime
 * warnings, and awarding someone with warnings takes an explicit "Award
 * anyway" that sends exactly the warnings shown.
 */

const SHORT_REST: WorkloadIssue = {
  rule: "REST_GAP",
  message: "8 h rest after Evening 15-23 Sun Dec 20 - minimum is 12 h",
  key: "REST_GAP|8 h rest after Evening 15-23 Sun Dec 20 - minimum is 12 h",
};

function david(overrides: Partial<DashboardBidder["workload"]> = {}): DashboardBidder {
  return {
    bidId: "bid-d",
    workerId: "david",
    name: "David Kim",
    position: "Registered Nurse",
    department: "ICU",
    note: null,
    durationScope: "FULL",
    status: "PENDING",
    createdAt: new Date(),
    straightTimeAgreedAt: null,
    awardedPayType: null,
    offerPosition: 1,
    workload: {
      blocks: [],
      warnings: [SHORT_REST],
      payType: {
        payType: "STRAIGHT",
        label: "Straight time",
        overtimeHours: 0,
        reasons: [],
        payPeriod: { label: "Dec 13-26", hoursBefore: 56, hoursAfter: 64, overtimeLine: 75 },
      },
      ...overrides,
    },
  };
}

beforeEach(() => assignWorker.mockReset());

describe("BidderList rest and hours", () => {
  it("shows pay-period hours and the warning", () => {
    render(<BidderList shiftId="s1" bidders={[david()]} shiftOpen />);
    const hours = screen.getByText((_, el) => el?.tagName === "P" && /^Pay period /.test(el.textContent ?? ""));
    expect(hours).toHaveTextContent("Pay period Dec 13-26: 64 of 75 h (56 + 8)");
    expect(screen.getByText(SHORT_REST.message)).toBeInTheDocument();
  });

  it("awards anyway with the warnings it showed", async () => {
    assignWorker.mockResolvedValue({ ok: true });
    const user = userEvent.setup();
    render(<BidderList shiftId="s1" bidders={[david()]} shiftOpen />);

    await user.click(screen.getByRole("button", { name: "Select" }));
    expect(screen.getByText("Award despite the warnings?")).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Award anyway" }));

    expect(assignWorker).toHaveBeenCalledWith("s1", "david", [SHORT_REST.key], false);
  });

  it("asks again when the server sees different warnings", async () => {
    const worse: WorkloadIssue = { ...SHORT_REST, message: "Would reach 76 h of 75 h - pay period Dec 13-26", key: "x" };
    assignWorker.mockResolvedValueOnce({ ok: false, error: "Check these warnings before awarding.", warnings: [worse] });
    const user = userEvent.setup();
    render(<BidderList shiftId="s1" bidders={[david()]} shiftOpen />);

    await user.click(screen.getByRole("button", { name: "Select" }));
    await user.click(screen.getByRole("button", { name: "Award anyway" }));

    expect(screen.getByRole("alert")).toHaveTextContent("David Kim's schedule changed");
    expect(screen.getByText(worse.message)).toBeInTheDocument();
    assignWorker.mockResolvedValueOnce({ ok: true });
    await user.click(screen.getByRole("button", { name: "Award anyway" }));
    expect(assignWorker).toHaveBeenLastCalledWith("s1", "david", ["x"], false);
  });

  it("offers no Select for a true overlap", () => {
    const overlap: WorkloadIssue = { rule: "OVERLAP", message: "Already on Day 07-15 Mon Dec 21", key: "o" };
    render(<BidderList shiftId="s1" bidders={[david({ blocks: [overlap], warnings: [] })]} shiftOpen />);
    expect(screen.getByText(overlap.message)).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Select" })).not.toBeInTheDocument();
  });

  it("confirms plainly when there is nothing to warn about", async () => {
    assignWorker.mockResolvedValue({ ok: true });
    const user = userEvent.setup();
    render(<BidderList shiftId="s1" bidders={[david({ warnings: [] })]} shiftOpen />);
    await user.click(screen.getByRole("button", { name: "Select" }));
    await user.click(screen.getByRole("button", { name: "Confirm" }));
    expect(assignWorker).toHaveBeenCalledWith("s1", "david", [], false);
  });

  describe("straight-time agreement", () => {
    const overtime = { ...david().workload.payType, payType: "OVERTIME" as const, overtimeHours: 7.5 };

    it("pays straight time by default when an overtime bidder agreed to it, and can be unticked", async () => {
      assignWorker.mockResolvedValue({ ok: true });
      const user = userEvent.setup();
      const bidder = { ...david({ payType: overtime }), straightTimeAgreedAt: new Date() };
      render(<BidderList shiftId="s1" bidders={[bidder]} shiftOpen />);
      expect(screen.getByText(/^Agreed to work this at straight time/)).toBeInTheDocument();

      await user.click(screen.getByRole("button", { name: "Select" }));
      await user.click(screen.getByRole("button", { name: "Award anyway" }));
      expect(assignWorker).toHaveBeenLastCalledWith("s1", "david", [SHORT_REST.key], true);

      await user.click(screen.getByRole("checkbox", { name: "Pay at straight time, as they agreed" }));
      await user.click(screen.getByRole("button", { name: "Award anyway" }));
      expect(assignWorker).toHaveBeenLastCalledWith("s1", "david", [SHORT_REST.key], false);
    });

    it("offers no straight-time option to an overtime bidder who didn't agree", async () => {
      const user = userEvent.setup();
      render(<BidderList shiftId="s1" bidders={[david({ payType: overtime })]} shiftOpen />);
      await user.click(screen.getByRole("button", { name: "Select" }));
      expect(screen.queryByRole("checkbox")).not.toBeInTheDocument();
    });
  });
});
