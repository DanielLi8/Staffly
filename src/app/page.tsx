import { redirect } from "next/navigation";
import { getSession } from "@/lib/auth";
import { homeForRole } from "@/lib/view-mode";

export default async function RootPage() {
  const session = await getSession();

  if (!session) {
    redirect("/login");
  }

  redirect(homeForRole(session.user.role));
}
