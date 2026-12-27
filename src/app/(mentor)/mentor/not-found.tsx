import { NotFoundScreen } from "@/components/shared/status-screen";

export default function MentorNotFound() {
  return <NotFoundScreen back={{ href: "/mentor", label: "Back to the review queue" }} />;
}
