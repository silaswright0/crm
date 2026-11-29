import { searchBook } from "@/lib/db/queries";
import { workspaceContext } from "@/lib/session";

export async function GET(request: Request) {
  const context = await workspaceContext();
  if (!context) {
    return Response.json({ people: [], organizations: [], cards: [] }, { status: 401 });
  }

  const term = new URL(request.url).searchParams.get("q")?.trim() ?? "";
  if (!term) return Response.json({ people: [], organizations: [], cards: [] });

  const result = await searchBook(context.workspace.id, term);
  return Response.json(result);
}
