import { ImageResponse } from "next/og";
import { PAPER, SIGN } from "@/lib/site";

export const size = { width: 180, height: 180 };
export const contentType = "image/png";

/** Home-screen and bookmark icon: the M of the sign. */
export default function AppleIcon() {
  return new ImageResponse(
    (
      <div style={{ width: "100%", height: "100%", display: "flex", alignItems: "center", justifyContent: "center", background: SIGN, color: PAPER, fontSize: 124, fontWeight: 700, letterSpacing: -6 }}>
        M
      </div>
    ),
    size,
  );
}
