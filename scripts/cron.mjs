// Runs the app's scheduled jobs: authenticated POSTs on a fixed schedule.
// Every non-2xx or network failure is logged, so a broken job is visible in `docker compose logs cron`.
const BASE = process.env.CRON_BASE_URL ?? "http://app:3000";
const SECRET = process.env.CRON_SECRET;
if (!SECRET) {
  console.error("[cron] CRON_SECRET is not set; refusing to start.");
  process.exit(1);
}

const MIN = 60_000;
export const JOBS = [
  { path: "/api/cron/outbox", every: 1 * MIN },
  { path: "/api/cron/escalations", every: 1 * MIN },
  { path: "/api/cron/reminders", every: 5 * MIN },
  { path: "/api/cron/alerts", every: 5 * MIN },
  { path: "/api/cron/weekly-report", every: 60 * MIN }, // route only sends on Monday after 09:00 IST, once per week
  { path: "/api/cron/feedback-themes", every: 24 * 60 * MIN },
  { path: "/api/cron/retention", every: 24 * 60 * MIN },
];

async function run(path) {
  try {
    const res = await fetch(BASE + path, {
      method: "POST",
      headers: { Authorization: `Bearer ${SECRET}` },
      signal: AbortSignal.timeout(55_000),
    });
    if (!res.ok) console.error(`[cron] ${path} -> HTTP ${res.status}: ${(await res.text()).slice(0, 200)}`);
  } catch (err) {
    console.error(`[cron] ${path} failed: ${err.message}`);
  }
}

for (const { path, every } of JOBS) {
  let running = false;
  const tick = async () => {
    if (running) return; // never overlap the same job
    running = true;
    try { await run(path); } finally { running = false; }
  };
  setTimeout(tick, 15_000); // give the app time to start
  setInterval(tick, every);
}
console.log(`[cron] scheduling ${JOBS.length} jobs against ${BASE}`);
