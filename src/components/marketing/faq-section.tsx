"use client";

import Link from "next/link";
import { Button } from "@/components/ui/button";
import { ArrowRight, ChevronRight, MessageSquare } from "lucide-react";
import { FadeIn } from "@/components/ui/fade-in";

const faqs = [
  {
    question: "What is elluminar?",
    answer:
      "elluminar is a marketplace where independent technical creators publish courses and live cohorts, and mentors review projects. You can buy a single course or a single project. Passing a project gives you a credential with its own public page.",
  },
  {
    question: "Do I have to buy a bundle or subscription?",
    answer:
      "No. Every published course and project can be bought on its own. Memberships are optional and not on sale yet.",
  },
  {
    question: "How do mentor-reviewed projects work?",
    answer:
      "Each project has milestones with rubric-graded checkpoints. You hand in your work, a mentor reviews it and may ask for changes, and then gives a final verdict. Passing earns a credential anyone can check. Capstone and Flagship projects also end with a live defense call; that step is planned, so those credentials can't be issued yet.",
  },
  {
    question: "What does membership cost?",
    answer:
      "Prices will be announced at launch. The free tier lets you browse courses and projects, and every course or project can also be bought on its own.",
  },
];

export function FAQSection() {
  return (
    <section className="w-full py-16 md:py-28 lg:py-36 relative overflow-hidden">
      <div className="absolute inset-0 gradient-mesh opacity-30" />

      <div className="container px-4 md:px-6 relative">
        <FadeIn direction="up" delay={0.2}>
          <div className="grid lg:grid-cols-2 gap-16 items-start">
            {/* Left Side - Header */}
            <div className="space-y-8">
              <div className="space-y-5">
                <div className="inline-block">
                  <span className="inline-flex items-center text-sm font-semibold text-primary uppercase tracking-wider bg-primary/10 px-4 py-1.5 rounded-full">
                    <MessageSquare className="w-4 h-4 mr-2" />
                    FAQ
                  </span>
                </div>
                <h2 className="font-display text-3xl font-medium tracking-tight sm:text-4xl md:text-5xl">
                  Questions?
                  <br />
                  We&apos;ve <span className="text-primary italic">
                    got answers
                  </span>
                </h2>
                <p className="text-muted-foreground text-lg">
                  How elluminar works today.
                </p>
              </div>
              <Button
                render={<Link href="/sign-up" />}
                size="lg"
                className="rounded-full gap-2 glow-primary transition-all duration-300 group"
              >
                Create an account
                <ArrowRight className="h-5 w-5 group-hover:translate-x-1 transition-transform" />
              </Button>
            </div>

            {/* Right Side - FAQ Items */}
            <div className="space-y-4">
              {faqs.map((faq, index) => (
                <details
                  key={index}
                  className="group bg-card/50 backdrop-blur-sm rounded-2xl border border-border/50 hover:border-primary/25 hover:shadow-md transition-all duration-300"
                >
                  <summary className="flex items-center justify-between p-5 cursor-pointer font-semibold text-base">
                    {faq.question}
                    <ChevronRight className="h-5 w-5 text-muted-foreground transition-transform duration-300 group-open:rotate-90" />
                  </summary>
                  <div className="px-5 pb-5 text-sm text-muted-foreground leading-relaxed">
                    {faq.answer}
                  </div>
                </details>
              ))}
            </div>
          </div>
        </FadeIn>
      </div>
    </section>
  );
}
