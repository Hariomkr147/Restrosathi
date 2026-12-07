import { afterAll, expect, test } from "vitest";
import { prisma } from "../db";
import { buildFacts } from "./facts";

// Uses the seeded settings and its own category/items only, so it never wipes shared fixtures.
let categoryId: string | null = null;
afterAll(async () => {
  if (!categoryId) return;
  await prisma.menuItem.deleteMany({ where: { categoryId } });
  await prisma.category.delete({ where: { id: categoryId } });
});

test("buildFacts includes restaurant info and available menu, excludes sold-out", async () => {
  const settings = await prisma.settings.findFirst();
  expect(settings).not.toBeNull();

  const category = await prisma.category.create({ data: { name: { en: "Facts test" } } });
  categoryId = category.id;
  await prisma.menuItem.create({
    data: { categoryId, name: { en: "Facts Test Butter Chicken", hi: "बटर चिकन" }, basePricePaise: 40000, isVeg: false, available: true },
  });
  await prisma.menuItem.create({
    data: { categoryId, name: { en: "Facts Test Sold Out Dal", hi: "दाल" }, basePricePaise: 20000, isVeg: true, available: false },
  });

  const facts = await buildFacts();
  expect(facts).toContain(settings!.name);
  expect(facts).toContain(settings!.address);
  expect(facts).toContain("Facts Test Butter Chicken");
  expect(facts).toContain("400.00");
  expect(facts).not.toContain("Facts Test Sold Out Dal");
});
