import { failure, methodNotAllowed, success } from "@/lib/api";
import { createRateLimiter } from "@/lib/rateLimiter";
import { getLinkPreview, normalizePreviewUrl } from "@/lib/server/link-preview";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const rateLimit = createRateLimiter({
  maxRequests: 30,
  windowMs: 60 * 1000,
});

export async function GET(request: Request) {
  const rateLimitResponse = rateLimit(request);
  if (rateLimitResponse) return rateLimitResponse;

  const rawUrl = new URL(request.url).searchParams.get("url");
  const url = rawUrl ? normalizePreviewUrl(rawUrl) : null;
  if (!url) {
    return failure("A public http(s) link is required", 400);
  }

  const preview = await getLinkPreview(url);
  return success(
    preview ? "Link preview fetched" : "No preview available for this link",
    preview,
  );
}

export function POST() {
  return methodNotAllowed(["GET"]);
}
