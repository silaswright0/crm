import { SHARE_SIZE, shareImage } from "@/lib/share-image";

export const size = SHARE_SIZE;
export const contentType = "image/png";
export const alt = "MusterLog: a simple CRM for small businesses";

export default function Image() {
  return shareImage("See the deal that stalled, before it goes cold.");
}
