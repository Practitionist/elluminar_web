import { describe, expect, it } from "vitest";

import { EMBED_SITES, isAllowedEmbed } from "@/lib/learning/embed-hosts";
import { embedUrlSchema } from "@/lib/validation/course";

import nextConfig from "../../next.config";

async function directive(name: string): Promise<string[]> {
  const config = nextConfig as { headers: () => Promise<Array<{ headers: Array<{ key: string; value: string }> }>> };
  const all = (await config.headers()).flatMap((rule) => rule.headers);
  const csp = all.find((h) => h.key === "Content-Security-Policy")!.value;
  return csp.split("; ").find((d) => d.startsWith(`${name} `))!.split(" ").slice(1);
}

describe("sites a lesson may embed", () => {
  it("are exactly the ones the browser may open, next to payments", async () => {
    const frames = await directive("frame-src");
    for (const { host } of EMBED_SITES) expect(frames).toContain(`https://${host}`);
    expect(frames).not.toContain("https:");
    expect(frames).not.toContain("*");
  });

  it("take the embed address of a site and no other page of it", () => {
    for (const url of [
      "https://www.youtube.com/embed/abc?start=10",
      "https://www.youtube-nocookie.com/embed/abc",
      "https://player.vimeo.com/video/1",
      "https://docs.google.com/presentation/d/e/x/embed",
      "https://embed.figma.com/design/x",
    ]) {
      expect(embedUrlSchema.safeParse(url).success, url).toBe(true);
    }
    for (const url of [
      "https://www.youtube.com/watch?v=abc",
      "https://example.com/embed/abc",
      "https://www.youtube.com.evil.example/embed/abc",
      "https://evil.example/www.youtube.com/embed/abc",
      "https://user@evil.example/embed/",
      "https://www.youtube.com:8443/embed/abc",
      "http://player.vimeo.com/video/1",
      "javascript:alert(1)",
      "",
    ]) {
      expect(isAllowedEmbed(url), url).toBe(false);
    }
  });

  it("say which sites work when an address is refused", () => {
    const refused = embedUrlSchema.safeParse("https://example.com/x");
    expect(refused.error?.issues[0]?.message).toContain("YouTube, Vimeo");
  });
});

it("the browser may send files to the video host and play from it", async () => {
  expect(await directive("connect-src")).toEqual(
    expect.arrayContaining(["https://*.cloudflarestream.com", "https://*.videodelivery.net"]),
  );
  expect(await directive("media-src")).toContain("blob:");
  expect(await directive("worker-src")).toContain("blob:");
});
