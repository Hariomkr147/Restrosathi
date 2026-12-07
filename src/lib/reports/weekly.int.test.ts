import { describe, it, expect, beforeEach, afterAll } from 'vitest';
import { prisma } from '../db';
import { generateWeeklyReport, getPreviousWeekWindowIST } from './weekly';
import { getWhatsApp } from '../whatsapp';

describe('Weekly Report Generation', () => {
  // Only removes rows this file creates, so shared seeded users/tables survive for other test files.
  const cleanup = async () => {
    await prisma.weeklyReportLog.deleteMany();
    const users = await prisma.user.findMany({ where: { name: "Weekly Report Test Staff" }, select: { id: true } });
    const ids = users.map(u => u.id);
    const bills = await prisma.bill.findMany({ where: { generatedById: { in: ids } }, select: { id: true, sessionId: true } });
    await prisma.billLine.deleteMany({ where: { billId: { in: bills.map(b => b.id) } } });
    await prisma.bill.deleteMany({ where: { id: { in: bills.map(b => b.id) } } });
    await prisma.diningSession.deleteMany({ where: { id: { in: bills.map(b => b.sessionId) } } });
    await prisma.user.deleteMany({ where: { id: { in: ids } } });
  };
  beforeEach(cleanup);
  afterAll(cleanup);

  it('generates a report atomically only once for a given week', async () => {
    // Generate some fake bills within the previous week window
    const now = new Date();
    const { startAt, weekStart } = getPreviousWeekWindowIST(now);

    const user = await prisma.user.create({
      data: { name: "Weekly Report Test Staff", role: "STAFF" }
    });

    const session = await prisma.diningSession.create({
      data: { kind: "TAKEAWAY" }
    });

    await prisma.bill.create({
      data: {
        sessionId: session.id,
        docType: "BILL",
        taxMode: "NONE",
        gstRatePercent: 5,
        pricesIncludeTax: true,
        header: {},
        subtotalPaise: 10000,
        discountPaise: 0,
        taxableValuePaise: 10000,
        cgstPaise: 0,
        sgstPaise: 0,
        roundOffPaise: 0,
        totalPaise: 10000,
        generatedById: user.id,
        status: "SETTLED",
        generatedAt: startAt,
        settledAt: startAt // settled inside the window
      }
    });

    // An unpaid draft inside the window must not count as sales.
    const openSession = await prisma.diningSession.create({ data: { kind: "TAKEAWAY" } });
    await prisma.bill.create({
      data: {
        sessionId: openSession.id, docType: "BILL", taxMode: "NONE", gstRatePercent: 5, pricesIncludeTax: true, header: {},
        subtotalPaise: 99900, discountPaise: 0, taxableValuePaise: 99900, cgstPaise: 0, sgstPaise: 0, roundOffPaise: 0,
        totalPaise: 99900, generatedById: user.id, status: "OPEN", generatedAt: startAt
      }
    });

    // Run concurrently to test idempotency
    const p1 = generateWeeklyReport(now);
    const p2 = generateWeeklyReport(now);
    const p3 = generateWeeklyReport(now);

    const results = await Promise.all([p1, p2, p3]);
    
    // Only one should return a log, others should return null
    const successCount = results.filter(r => r !== null).length;
    expect(successCount).toBe(1);

    const logs = await prisma.weeklyReportLog.findMany();
    expect(logs.length).toBe(1);
    
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const content = logs[0].content as any;
    expect(content.orderCount).toBe(1);
    expect(content.revenuePaise).toBe(10000);
  });
});
