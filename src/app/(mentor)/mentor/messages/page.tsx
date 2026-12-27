import { notFound } from "next/navigation";

import { ChatList } from "@/components/chat/chat-page";
import { requireUser } from "@/lib/auth/session";
import { listChats } from "@/lib/chat/access";
import { chatProvider } from "@/lib/chat/current";

export const metadata = { title: "Messages" };

export default async function MentorMessagesPage() {
  const session = await requireUser("/mentor/messages");
  if (!(await chatProvider())) notFound();
  const chats = await listChats(session.user.id, "TEAM", { kind: "PROJECT" });
  return (
    <div className="mx-auto w-full max-w-3xl space-y-6 px-4 py-8">
      <h1 className="text-2xl font-semibold tracking-tight">Messages</h1>
      <ChatList chats={chats} empty="No chats yet. Each project you are assigned to gets one." />
    </div>
  );
}
