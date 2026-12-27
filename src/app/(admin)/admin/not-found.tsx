import { NotFoundScreen } from "@/components/shared/status-screen";

export default function AdminNotFound() {
  return <NotFoundScreen back={{ href: "/admin", label: "Back to the admin dashboard" }} />;
}
