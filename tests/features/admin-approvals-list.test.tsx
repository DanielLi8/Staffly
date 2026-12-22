import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";

const { approve, deny, refresh } = vi.hoisted(() => ({ approve: vi.fn(), deny: vi.fn(), refresh: vi.fn() }));
vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh }) }));
vi.mock("@/app/actions/shift-swap-approvals", () => ({
  approveShiftSwapRequest: approve,
  denyShiftSwapRequest: deny,
}));

import { AdminApprovalsList } from "@/features/shift-swap/admin-approvals-list";

const startsAt = new Date(Date.now() + 48 * 3_600_000);
const request = {
  id: "r1",
  kind: "GIVEAWAY" as const,
  requesterName: "David Kim",
  targetName: "Maria Santos",
  respondedAt: new Date(),
  giveShift: {
    startsAt,
    endsAt: new Date(startsAt.getTime() + 12 * 3_600_000),
    departmentName: "ICU",
    roleNeeded: "Registered Nurse",
  },
  receiveShift: null,
  receivers: [],
  disciplineMismatch: null,
};

beforeEach(() => {
  vi.clearAllMocks();
  deny.mockResolvedValue({ ok: true });
});
afterEach(cleanup);

it("can't approve a request between two disciplines, only deny it", () => {
  render(<AdminApprovalsList requests={[{ ...request, disciplineMismatch: "Different roles." }]} />);
  expect(screen.getByText("Different roles.")).toBeTruthy();
  expect((screen.getByRole("button", { name: "Approve" }) as HTMLButtonElement).disabled).toBe(true);
  expect((screen.getByRole("button", { name: "Deny" }) as HTMLButtonElement).disabled).toBe(false);
});

describe("denying a request", () => {
  it("asks for a reason first, and refuses a blank one", () => {
    render(<AdminApprovalsList requests={[request]} />);
    fireEvent.click(screen.getByRole("button", { name: "Deny" }));
    fireEvent.change(screen.getByLabelText("Reason for denying"), { target: { value: "   " } });
    fireEvent.click(screen.getByRole("button", { name: "Deny request" }));

    expect(screen.getByRole("alert").textContent).toBe("Give a reason for denying this request.");
    expect(deny).not.toHaveBeenCalled();
  });

  it("sends the trimmed reason", async () => {
    render(<AdminApprovalsList requests={[request]} />);
    fireEvent.click(screen.getByRole("button", { name: "Deny" }));
    fireEvent.change(screen.getByLabelText("Reason for denying"), { target: { value: " Unit is short " } });
    fireEvent.click(screen.getByRole("button", { name: "Deny request" }));

    await waitFor(() => expect(refresh).toHaveBeenCalled());
    expect(deny).toHaveBeenCalledWith("r1", "Unit is short");
  });

  it("can be backed out of without deciding", () => {
    render(<AdminApprovalsList requests={[request]} />);
    fireEvent.click(screen.getByRole("button", { name: "Deny" }));
    fireEvent.click(screen.getByRole("button", { name: "Cancel" }));

    expect(screen.getByRole("button", { name: "Approve" })).toBeTruthy();
    expect(deny).not.toHaveBeenCalled();
  });
});
