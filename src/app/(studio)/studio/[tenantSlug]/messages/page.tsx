import { notFound } from "next/navigation";

import { ChatList } from "@/components/chat/chat-page";
import { requireStudioTenant } from "@/lib/auth/session";
import { listChats } from "@/lib/chat/access";
import { chatProvider } from "@/lib/chat/current";

export const metadata = { title: "Messages" };

export default async function StudioMessagesPage({ params }: { params: Promise<{ tenantSlug: string }> }) {
  const { tenantSlug } = await params;
  const { session } = await requireStudioTenant(tenantSlug, "students.teach");
  if (!(await chatProvider())) notFound();
  const chats = await listChats(session.user.id, "TEAM", { kind: "COHORT", organizationSlug: tenantSlug });
  return (
    <div className="mx-auto w-full max-w-3xl space-y-6">
      <h1 className="font-display text-2xl font-medium tracking-tight sm:text-3xl">Messages</h1>
      <ChatList
        chats={chats}
        empty="No chats yet. A cohort gets one with its first student, for the people named as instructors of its course."
      />
    </div>
  );
}
