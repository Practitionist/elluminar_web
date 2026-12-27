import { notFound } from "next/navigation";

import { ChatList } from "@/components/chat/chat-page";
import { requireUser } from "@/lib/auth/session";
import { listChats } from "@/lib/chat/access";
import { chatProvider } from "@/lib/chat/current";

export const metadata = { title: "Messages" };

export default async function MessagesPage() {
  const session = await requireUser("/learn/messages");
  if (!(await chatProvider())) notFound();
  const chats = await listChats(session.user.id, "STUDENT");
  return (
    <div className="mx-auto w-full max-w-3xl space-y-6">
      <h1 className="font-display text-2xl font-medium tracking-tight sm:text-3xl">Messages</h1>
      <ChatList
        chats={chats}
        empty="No chats yet. A project gets one when its mentor is assigned, and a cohort when you join it."
      />
    </div>
  );
}
