import type { Metadata } from "next";
import { AdminConsole } from "@/components/admin/admin-console";
export const metadata: Metadata = {
  title: "Vận hành | Force Agent Demo",
  robots: { index: false, follow: false },
};
export default function AdminPage() {
  return <AdminConsole />;
}
