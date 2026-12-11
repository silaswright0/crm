import { helpArticle } from "@/lib/help-articles";
import { SHARE_SIZE, shareImage } from "@/lib/share-image";

export const size = SHARE_SIZE;
export const contentType = "image/png";
export const alt = "A MusterLog help guide";

export default async function Image({ params }: { params: Promise<{ slug: string }> }) {
  const article = helpArticle((await params).slug);
  return shareImage(article?.title ?? "Help", "MusterLog help");
}
