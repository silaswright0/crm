import { publicFeatures } from "@/components/public-nav";
import { SHARE_SIZE, shareImage } from "@/lib/share-image";

export const size = SHARE_SIZE;
export const contentType = "image/png";
export const alt = "A MusterLog feature";

export default async function Image({ params }: { params: Promise<{ slug: string }> }) {
  const { slug } = await params;
  const feature = publicFeatures.find((item) => item.slug === slug);
  return shareImage(feature ? `MusterLog ${feature.label}` : "MusterLog", "Features");
}
