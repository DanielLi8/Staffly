import { describe, it, expect } from "vitest";
import { adminRouteRedirect, homeForRole, homeForView, resolveViewMode, routeRedirect } from "@/lib/view-mode";

describe("resolveViewMode", () => {
  it("STAFF always resolves to WORKER, regardless of any cookie value", () => {
    expect(resolveViewMode("STAFF", undefined)).toBe("WORKER");
    expect(resolveViewMode("STAFF", "ADMIN")).toBe("WORKER");
    expect(resolveViewMode("STAFF", "garbage")).toBe("WORKER");
  });

  it("ADMIN defaults to ADMIN view absent a valid cookie (fresh login)", () => {
    expect(resolveViewMode("ADMIN", undefined)).toBe("ADMIN");
    expect(resolveViewMode("ADMIN", null)).toBe("ADMIN");
    expect(resolveViewMode("ADMIN", "not-a-real-mode")).toBe("ADMIN");
  });

  it("ADMIN honors a valid persisted cookie in either direction", () => {
    expect(resolveViewMode("ADMIN", "ADMIN")).toBe("ADMIN");
    expect(resolveViewMode("ADMIN", "WORKER")).toBe("WORKER");
  });
});

describe("homeForView", () => {
  it("maps ADMIN view to /admin and WORKER view to /worker", () => {
    expect(homeForView("ADMIN")).toBe("/admin");
    expect(homeForView("WORKER")).toBe("/worker");
  });
});

describe("adminRouteRedirect", () => {
  it("lets non-/admin paths through regardless of role or view", () => {
    expect(adminRouteRedirect("/worker/shifts", "STAFF", undefined)).toBeNull();
    expect(adminRouteRedirect("/profile", "ADMIN", "WORKER")).toBeNull();
  });

  it("blocks STAFF from /admin/* (regression: unchanged from pre-toggle behavior)", () => {
    expect(adminRouteRedirect("/admin", "STAFF", undefined)).toBe("/worker");
    expect(adminRouteRedirect("/admin/shifts/123", "STAFF", undefined)).toBe("/worker");
  });

  it("allows ADMIN to reach /admin/* when current view is ADMIN (default, no cookie)", () => {
    expect(adminRouteRedirect("/admin", "ADMIN", undefined)).toBeNull();
    expect(adminRouteRedirect("/admin/shifts", "ADMIN", "ADMIN")).toBeNull();
  });

  it("blocks an ADMIN whose persisted view is WORKER from /admin/* by direct URL", () => {
    expect(adminRouteRedirect("/admin", "ADMIN", "WORKER")).toBe("/worker");
    expect(adminRouteRedirect("/admin/shifts/123", "ADMIN", "WORKER")).toBe("/worker");
  });
});

describe("homeForRole", () => {
  it.each([
    ["ADMIN", "/admin"],
    ["MANAGER", "/admin"],
    ["UNIT_CLERK", "/worker/location"],
    ["STAFF", "/worker"],
    [undefined, "/worker"],
  ] as const)("%s lands on %s", (role, home) => {
    expect(homeForRole(role)).toBe(home);
  });
});

describe("routeRedirect", () => {
  it("keeps a unit clerk on their unit's schedule and profile", () => {
    for (const path of ["/worker/location", "/profile"]) expect(routeRedirect(path, "UNIT_CLERK", undefined)).toBeNull();
    for (const path of ["/worker", "/worker/shifts", "/worker/schedule", "/worker/locations", "/admin", "/admin/shifts/1"]) {
      expect(routeRedirect(path, "UNIT_CLERK", "ADMIN")).toBe("/worker/location");
    }
  });

  it("lets a manager into /admin, whatever the view cookie says, and out of the nurses' pages", () => {
    expect(routeRedirect("/admin/shifts", "MANAGER", "WORKER")).toBeNull();
    expect(routeRedirect("/profile", "MANAGER", undefined)).toBeNull();
    expect(routeRedirect("/worker/shifts", "MANAGER", undefined)).toBe("/admin");
  });

  it("leaves STAFF and ADMIN as before", () => {
    expect(routeRedirect("/admin", "STAFF", "ADMIN")).toBe("/worker");
    expect(routeRedirect("/worker/shifts", "STAFF", undefined)).toBeNull();
    expect(routeRedirect("/admin", "ADMIN", "WORKER")).toBe("/worker");
    expect(routeRedirect("/worker", "ADMIN", undefined)).toBeNull();
  });
});
