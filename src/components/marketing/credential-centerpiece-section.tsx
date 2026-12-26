"use client";

import { ShieldCheck } from "lucide-react";

import { CredentialProofCard, SectionEyebrow } from "@/components/shared";
import { FadeIn } from "@/components/ui/fade-in";

export function CredentialCenterpieceSection() {
  return (
    <section className="relative w-full overflow-hidden bg-gradient-to-b from-background to-muted/40 py-16 md:py-24">
      <div className="container px-4 md:px-6">
        <div className="grid items-center gap-10 lg:grid-cols-2 lg:gap-16">
          <FadeIn direction="right">
            <div className="max-w-xl space-y-6">
              <SectionEyebrow icon={<ShieldCheck className="size-4" />}>
                The proof
              </SectionEyebrow>
              <h2 className="font-display text-3xl leading-[1.08] font-medium tracking-tight text-balance sm:text-4xl md:text-5xl">
                A résumé says you can.
                <br />A <span className="text-primary italic">proof</span> shows
                you did.
              </h2>
              <p className="text-lg leading-relaxed text-muted-foreground">
                Pass a mentor-reviewed project and you get a credential with its
                own link. Anyone you send it to can open it, without an
                account, and see what the project was and how your work
                scored. You can hide the scores, and your mentor&apos;s name is
                shown if they agree.
              </p>
            </div>
          </FadeIn>
          <FadeIn direction="left" delay={0.1}>
            <CredentialProofCard />
          </FadeIn>
        </div>
      </div>
    </section>
  );
}
