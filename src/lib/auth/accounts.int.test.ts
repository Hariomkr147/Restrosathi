import { describe, it, expect, beforeEach, vi, afterEach } from "vitest";
// Must load before ./accounts so its next/headers cookie mock is in place.
import { asOwner, asAnonymous } from "../../../tests/helpers/auth";
import { createStaff, resetStaffPin, setStaffActive, changeOwnerPassword } from "./accounts";
import { prisma } from "../db";
import { verifySecret } from "./password";
import { loginWithPin } from "../../app/login/actions";
import { isLockedOut, recordFailure } from "./rate-limit";

describe("Accounts Integration", () => {
  beforeEach(async () => {
    // Only this file's staff: the seeded "Ravi" (staff-ravi) is shared by other test files.
    await prisma.user.deleteMany({ where: { role: "STAFF", name: { in: ["Acct Test Kiran", "Acct Test OldPin"] } } });
    await prisma.loginAttempt.deleteMany();
    await prisma.authSession.deleteMany();
    await asOwner(); // mock session to owner
  });

  afterEach(async () => {
    await asAnonymous();
  });
  
  it("creates staff and enforces concurrent active-name uniqueness", async () => {
    const p1 = createStaff({ name: "Acct Test Kiran", pin: "1234" });
    const p2 = createStaff({ name: "Acct Test Kiran", pin: "5678" });
    
    const results = await Promise.allSettled([p1, p2]);
    const successCount = results.filter(r => r.status === "fulfilled").length;
    const errorCount = results.filter(r => r.status === "rejected").length;
    
    expect(successCount).toBe(1);
    expect(errorCount).toBe(1);
    
    // Check we can login with the one that succeeded
    const staff = await prisma.user.findFirst({ where: { name: "Acct Test Kiran" } });
    expect(staff).toBeDefined();
    
    // Try login
    await asAnonymous();
    const loginRes = await loginWithPin({ userId: staff!.id, pin: "1234" });
    // Assuming the one that succeeded is either 1234 or 5678.
    // In our test, if it fails, it returns { error: 'invalid' }
    // If it succeeds, it redirects.
    if (loginRes && "error" in loginRes) {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
      expect((loginRes as any).error).toBe("invalid");
      const altLogin = await loginWithPin({ userId: staff!.id, pin: "5678" });
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
      expect((altLogin as any)?.error).toBeUndefined(); // means redirect threw
    } else {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
      expect((loginRes as any)?.error).toBeUndefined();
    }
  });

  it("reset invalidates old PIN and existing lockout remains", async () => {
    const staff = await createStaff({ name: "Acct Test OldPin", pin: "1111" });
    
    // simulate lockout
    for (let i = 0; i < 5; i++) {
      await recordFailure([`user:${staff.id}`]);
    }
    expect(await isLockedOut([`user:${staff.id}`])).toBe(true);

    // reset PIN
    await resetStaffPin(staff.id, "2222");

    // lockout should remain
    expect(await isLockedOut([`user:${staff.id}`])).toBe(true);

    // Old PIN shouldn't verify
    const updatedStaff = await prisma.user.findUnique({ where: { id: staff.id } });
    const oldValid = await verifySecret("1111", updatedStaff!.pinHash!);
    const newValid = await verifySecret("2222", updatedStaff!.pinHash!);
    expect(oldValid).toBe(false);
    expect(newValid).toBe(true);
  });
});
