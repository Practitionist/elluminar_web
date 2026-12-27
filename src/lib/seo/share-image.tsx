import { ImageResponse } from "next/og";

import { BRAND } from "@/lib/brand";
import { shortText } from "@/lib/seo/share";

export const SHARE_IMAGE_SIZE = { width: 1200, height: 630 };

/** The picture of a shared link: what it is, its name, and who it is from. No prices and no scores. */
export function shareImage(input: {
  kind: string;
  title: string;
  by: string;
  /** From `pictureForShare`. */
  picture?: string | null;
}) {
  const words = (
    <div
      style={{
        width: "100%",
        height: "100%",
        display: "flex",
        flexDirection: "column",
        justifyContent: "space-between",
        padding: 72,
        background: "#1c1c20",
        color: "#f3f3f5",
        borderTop: "16px solid #c4007c",
      }}
    >
      <div style={{ display: "flex", fontSize: 40 }}>{BRAND.name}</div>
      <div style={{ display: "flex", flexDirection: "column" }}>
        <div style={{ display: "flex", fontSize: 32, color: "#ff8ac9" }}>{input.kind}</div>
        <div style={{ display: "flex", marginTop: 16, fontSize: input.picture ? 52 : 68, lineHeight: 1.15 }}>
          {shortText(input.title, 90)}
        </div>
      </div>
      <div style={{ display: "flex", fontSize: 32, color: "#a5a5ae" }}>{shortText(input.by, 60)}</div>
    </div>
  );
  return new ImageResponse(
    input.picture ? (
      <div style={{ display: "flex", width: "100%", height: "100%" }}>
        <div style={{ display: "flex", width: 720, height: "100%" }}>{words}</div>
        {/* eslint-disable-next-line @next/next/no-img-element -- drawn into an image, not a page */}
        <img src={input.picture} alt="" width={480} height={630} style={{ objectFit: "cover" }} />
      </div>
    ) : (
      words
    ),
    SHARE_IMAGE_SIZE,
  );
}
