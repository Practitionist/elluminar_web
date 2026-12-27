import { appIcon } from "@/lib/seo/app-icon";

/** The icons of `src/app/manifest.ts`, drawn when the site is built. Any other size is not found. */
export const dynamic = "force-static";
export const dynamicParams = false;

export const generateStaticParams = () => [{ size: "192" }, { size: "512" }];

export async function GET(_request: Request, { params }: { params: Promise<{ size: string }> }) {
  return appIcon(Number((await params).size));
}
