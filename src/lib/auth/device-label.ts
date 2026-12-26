/**
 * A coarse name for a signed-in device ("Chrome on Windows"), worked out on the server from the
 * browser's own description, which is never sent to the page.
 */
export function deriveDeviceLabel(userAgent: string | null | undefined): string {
  const ua = userAgent?.trim();
  if (!ua) return "Unknown device";
  // Order matters: phones also name macOS or Linux, and most browsers also say Chrome or Safari.
  const os = [
    [/iPad/i, "iPad"],
    [/iPhone|iPod/i, "iPhone"],
    [/Android/i, "Android"],
    [/Windows NT/i, "Windows"],
    [/Mac OS X|Macintosh/i, "macOS"],
    [/CrOS/i, "ChromeOS"],
    [/Linux/i, "Linux"],
  ].find(([pattern]) => (pattern as RegExp).test(ua))?.[1] as string | undefined;
  const browser = [
    [/Edg\/|Edge\//i, "Edge"],
    [/OPR\/|Opera/i, "Opera"],
    [/SamsungBrowser/i, "Samsung Internet"],
    [/Firefox\/|FxiOS\//i, "Firefox"],
    [/Chrome\/|CriOS\//i, "Chrome"],
    [/Safari\//i, "Safari"],
  ].find(([pattern]) => (pattern as RegExp).test(ua))?.[1] as string | undefined;
  if (browser && os) return `${browser} on ${os}`;
  return browser ?? os ?? "Unknown device";
}
