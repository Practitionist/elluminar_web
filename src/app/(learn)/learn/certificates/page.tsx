import { CertificateCard } from "@/components/learning/certificate-card";
import { requireUser } from "@/lib/auth/session";
import { db } from "@/lib/db";

export const metadata = { title: "My certificates" };

export default async function MyCertificatesPage() {
  const session = await requireUser("/learn/certificates");
  const certificates = await db.credential.findMany({
    where: { userId: session.user.id },
    orderBy: { issuedAt: "desc" },
  });

  return (
    <div className="space-y-6">
      <h1 className="font-display text-2xl font-medium tracking-tight sm:text-3xl">My certificates</h1>
      {certificates.length === 0 ? (
        <div className="rounded-2xl border border-border bg-card px-6 py-12 text-center text-sm text-muted-foreground">
          No certificates yet. You get one when you finish a course that gives one, or pass a project.
        </div>
      ) : (
        <div className="grid gap-3 sm:grid-cols-2">
          {certificates.map((c) => (
            <CertificateCard key={c.id} certificate={c} />
          ))}
        </div>
      )}
    </div>
  );
}
