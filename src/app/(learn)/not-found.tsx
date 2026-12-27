import { NotFoundScreen } from "@/components/shared/status-screen";

export default function LearnNotFound() {
  return <NotFoundScreen back={{ href: "/learn", label: "Back to your dashboard" }} />;
}
