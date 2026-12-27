import { ImageResponse } from "next/og";

import { BRAND } from "@/lib/brand";

/** The first letter of the brand on its colour, for a phone's home screen and beside a message. */
export function appIcon(size: number) {
  return new ImageResponse(
    (
      <div
        style={{
          width: "100%",
          height: "100%",
          display: "flex",
          alignItems: "center",
          justifyContent: "center",
          background: "#c4007c",
          color: "#ffffff",
          fontSize: size * 0.7,
          paddingBottom: size * 0.1,
        }}
      >
        {BRAND.name.slice(0, 1)}
      </div>
    ),
    { width: size, height: size },
  );
}
