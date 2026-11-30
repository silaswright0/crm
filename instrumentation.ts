export async function register() {
  if (process.env.NEXT_RUNTIME !== "nodejs") return;
  const { exitUnlessProductionHost } = await import("@/lib/host");
  exitUnlessProductionHost();
  const { startSchedule } = await import("@/lib/schedule");
  startSchedule();
}
