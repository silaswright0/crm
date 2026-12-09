import { handleApi } from "@/lib/api/rest";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

type Context = { params: Promise<{ path: string[] }> };

async function handle(request: Request, context: Context) {
  const { path } = await context.params;
  return handleApi(request, path);
}

export const GET = handle;
export const POST = handle;
export const PATCH = handle;
export const DELETE = handle;
// No route takes PUT; answering it here gives a JSON 405 with an Allow header instead of Next's bare one.
export const PUT = handle;
