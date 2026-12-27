import { NotFoundScreen } from "@/components/shared/status-screen";

export default function RootNotFound() {
  return <NotFoundScreen back={{ href: "/", label: "Go to the home page" }} />;
}
