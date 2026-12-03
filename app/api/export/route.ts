import { exportWorkspace } from "@/lib/account";
import { requireWorkspace } from "@/lib/session";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

/** "Download my data": the signed-in book as one JSON file. */
export async function GET() {
  const { workspace } = await requireWorkspace();
  const data = await exportWorkspace(workspace.id);
  const day = new Date().toISOString().slice(0, 10);
  return new Response(JSON.stringify(data, null, 2), {
    headers: {
      "content-type": "application/json; charset=utf-8",
      "content-disposition": `attachment; filename="musterlog-export-${day}.json"`,
      "cache-control": "no-store",
    },
  });
}
