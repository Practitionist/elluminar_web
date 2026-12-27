import {
  HeroSection,
  CredentialCenterpieceSection,
  HowItWorksSection,
  FeaturesSection,
  PricingSection,
  FAQSection,
} from "@/components/marketing";
import { whatIsOnSale } from "@/lib/launch";

export default async function HomePage() {
  const { plans } = await whatIsOnSale();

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
      <PricingSection plansOnSale={plans} />

      {/* FAQ */}
      <FAQSection />

      {/* Closing "Ready to prove it?" CTA lives in the gradient footer */}
    </>
  );
}
