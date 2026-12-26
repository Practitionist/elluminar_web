import {
  HeroSection,
  CredentialCenterpieceSection,
  HowItWorksSection,
  FeaturesSection,
  PricingSection,
  FAQSection,
} from "@/components/marketing";

export default function HomePage() {
  return (
    <>
      {/* Hero — the banner you love, kept */}
      <HeroSection />

      {/* The differentiator: a verifiable credential, up front */}
      <CredentialCenterpieceSection />

      {/* Three steps between you and proof */}
      <HowItWorksSection />

      {/* Why it's different — the single ink dark break */}
      <FeaturesSection />

      {/* Pricing — kept, lightly refreshed */}
      <PricingSection />

      {/* FAQ */}
      <FAQSection />

      {/* Closing "Ready to prove it?" CTA lives in the gradient footer */}
    </>
  );
}
