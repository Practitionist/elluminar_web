import { notFound } from "next/navigation";

import { ChatView } from "@/components/chat/chat-page";
import { requireStudioTenant } from "@/lib/auth/session";
import { loadChatPage } from "@/lib/chat/access";
import { parseUuidParam } from "@/lib/route-params";

export const metadata = { title: "Messages" };

export default async function StudioChatPage({
  params,
}: {
  params: Promise<{ tenantSlug: string; chatId: string }>;
}) {
  const { tenantSlug, chatId: rawChatId } = await params;
  const chatId = parseUuidParam(rawChatId);
  const { session } = await requireStudioTenant(tenantSlug, "students.teach");
  const chat = await loadChatPage(chatId, session.user.id, "TEAM");
  if (chat?.kind !== "COHORT" || chat.organizationSlug !== tenantSlug) notFound();
  return <ChatView chat={chat} back={{ href: `/studio/${tenantSlug}/messages`, label: "Messages" }} />;
}
