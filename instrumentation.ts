export async function register() {
  if (process.env.NEXT_RUNTIME !== "nodejs") return;
  const { assertProductionHost } = await import("@/lib/host");
  assertProductionHost();
  const { startSchedule } = await import("@/lib/schedule");
  startSchedule();
}
