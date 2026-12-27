import { notFound } from "next/navigation";

import { ChatView } from "@/components/chat/chat-page";
import { requireUser } from "@/lib/auth/session";
import { loadChatPage } from "@/lib/chat/access";
import { parseUuidParam } from "@/lib/route-params";

export const metadata = { title: "Messages" };

export default async function MentorChatPage({ params }: { params: Promise<{ chatId: string }> }) {
  const chatId = parseUuidParam((await params).chatId);
  const session = await requireUser(`/mentor/messages/${chatId}`);
  const chat = await loadChatPage(chatId, session.user.id, "TEAM");
  if (chat?.kind !== "PROJECT") notFound();
  return (
    <div className="px-4 py-8">
      <ChatView chat={chat} back={{ href: "/mentor/messages", label: "Messages" }} />
    </div>
  );
}
