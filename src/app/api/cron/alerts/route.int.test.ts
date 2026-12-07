import { describe, it, expect, beforeEach, afterAll, vi } from "vitest";
import { POST } from "./route";
import { prisma } from "@/lib/db";
import { notify } from "@/lib/whatsapp/notify";

vi.mock("@/lib/whatsapp/notify", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/whatsapp/notify")>();
  return {
    ...actual,
    notify: vi.fn(),
  };
});

describe("Alerts cron", () => {
  let originalPhone: string | null = null;
  afterAll(async () => {
    // Shared seeded settings: put the owner phone back for later test files.
    await prisma.settings.update({ where: { id: 1 }, data: { ownerAlertPhone: originalPhone } });
  });

  beforeEach(async () => {
    originalPhone ??= (await prisma.settings.findUnique({ where: { id: 1 } }))?.ownerAlertPhone ?? null;
    process.env.CRON_SECRET = "CRON_SECRET_TEST_KEY";
    process.env.ALLOW_FAKE_WA = "1";
    await prisma.alertState.deleteMany({});
    await prisma.settings.update({
      where: { id: 1 },
      data: { ownerAlertPhone: "+919876500001" }
    });
    vi.clearAllMocks();
  });

  it("sends an alert when a check fails", async () => {
    // Cause a failure (no backup)
    await prisma.backupRun.deleteMany({});
    
    const req = new Request("http://localhost/api/cron/alerts", {
      method: "POST",
      headers: {
        "Authorization": "Bearer CRON_SECRET_TEST_KEY"
      }
    });
    const res = await POST(req);
    expect(res.status).toBe(200);
    
    const data = await res.json();
    expect(data.failing).toBeGreaterThan(0);
    
    const call = vi.mocked(notify).mock.calls.find(([, , params]) => String((params as { message: string }).message).includes("backup"));
    expect(call?.[0]).toBe("SYSTEM_ALERT");
    expect(call?.[1]).toBe("+919876500001");
  });
});
