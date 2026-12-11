import { ImageResponse } from "next/og";
import { PAPER, SIGN, SIGN_MUTED } from "@/lib/site";

export const SHARE_SIZE = { width: 1200, height: 630 };

/** The link-preview card: the MusterLog sign on navy, with the page's title. */
export function shareImage(title: string, kicker = "MusterLog") {
  return new ImageResponse(
    (
      <div style={{ width: "100%", height: "100%", display: "flex", flexDirection: "column", justifyContent: "space-between", background: SIGN, color: PAPER, padding: "72px 80px" }}>
        <div style={{ display: "flex", fontSize: 30, color: SIGN_MUTED, letterSpacing: 1 }}>{kicker}</div>
        <div style={{ display: "flex", fontSize: title.length > 40 ? 76 : 96, lineHeight: 1, letterSpacing: -3, fontWeight: 700, maxWidth: 1000 }}>{title}</div>
        <div style={{ display: "flex", justifyContent: "space-between", fontSize: 28, color: SIGN_MUTED }}>
          <span>A simple CRM for small businesses</span>
          <span>Hosted in Canada</span>
        </div>
      </div>
    ),
    SHARE_SIZE,
  );
}
