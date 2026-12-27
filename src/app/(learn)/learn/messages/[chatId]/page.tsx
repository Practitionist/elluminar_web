import { notFound } from "next/navigation";

import { ChatView } from "@/components/chat/chat-page";
import { requireUser } from "@/lib/auth/session";
import { loadChatPage } from "@/lib/chat/access";
import { parseUuidParam } from "@/lib/route-params";

export const metadata = { title: "Messages" };

export default async function StudentChatPage({ params }: { params: Promise<{ chatId: string }> }) {
  const chatId = parseUuidParam((await params).chatId);
  const session = await requireUser(`/learn/messages/${chatId}`);
  const chat = await loadChatPage(chatId, session.user.id, "STUDENT");
  if (!chat) notFound();
  return <ChatView chat={chat} back={{ href: "/learn/messages", label: "Messages" }} />;
}
