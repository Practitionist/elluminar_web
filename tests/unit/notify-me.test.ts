import { describe, expect, it } from "vitest";

import { interestStopLinks, interestToken, readInterestToken } from "@/lib/interests/links";

const id = "01890000-0000-7000-8000-000000000001";
const other = "01890000-0000-7000-8000-000000000002";

describe("the links of somebody who waits", () => {
  it("name one entry, and work for their own purpose alone", () => {
    const yes = interestToken("confirm", id);
    expect(readInterestToken("confirm", yes)).toBe(id);
    expect(readInterestToken("stop", yes)).toBeNull();
    for (const forged of [yes.replace(id, other), `${yes}x`, `${yes}.x`, id, `${id}.`, ""]) {
      expect(readInterestToken("confirm", forged), forged).toBeNull();
    }
  });

  it("take it back on a page of ours, and at once from the mail program", () => {
    const { page, oneClick } = interestStopLinks(id);
    const token = page!.split("/notify-me/stop/")[1]!;
    expect(readInterestToken("stop", token)).toBe(id);
    expect(new URL(oneClick)).toMatchObject({ pathname: "/api/notify-me/stop" });
    expect(new URL(oneClick).searchParams.get("token")).toBe(token);
  });
});
