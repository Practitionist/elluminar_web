import { NotFoundScreen } from "@/components/shared/status-screen";

export default function MarketingNotFound() {
  return <NotFoundScreen back={{ href: "/courses", label: "Browse courses" }} />;
}
