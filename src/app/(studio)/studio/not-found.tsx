import { NotFoundScreen } from "@/components/shared/status-screen";

export default function StudioListNotFound() {
  return <NotFoundScreen back={{ href: "/studio", label: "Back to your studios" }} />;
}
