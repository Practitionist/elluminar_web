import { isoDay, istDay } from "@/lib/ist";

/**
 * The address that opens LinkedIn's own form for adding a certificate, for the holder to click. We send LinkedIn nothing: the
 * browser of the holder does, when they open it, and all of it is on the certificate's public page.
 *
 * LinkedIn's help says the form no longer fills itself in (https://www.linkedin.com/help/linkedin/answer/a528030, read on
 * 27 December 2026), and that addresses made for the older form still open it. So the same values stand next to the link, to
 * be copied.
 */
export function linkedInAddress(input: {
  title: string;
  issuer: string;
  issuedAt: Date;
  code: string;
  url: string;
}): string {
  const [year, month] = isoDay(istDay(input.issuedAt)).split("-");
  return `https://www.linkedin.com/profile/add?${new URLSearchParams({
    startTask: "CERTIFICATION_NAME",
    name: input.title,
    organizationName: input.issuer,
    issueYear: String(year),
    issueMonth: String(Number(month)),
    certUrl: input.url,
    certId: input.code,
  })}`;
}
