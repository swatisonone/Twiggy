import { redirect } from "next/navigation";
import ProfileEditor from "@/components/ProfileEditor";
import { currentUser } from "@/lib/session";

export const dynamic = "force-dynamic";

export default async function ProfilePage() {
  const user = await currentUser();
  if (!user) redirect("/login");
  const { name, address, city, diet, allergens, budget, email } = user;
  return <ProfileEditor email={email} initial={{ name, address, city, diet, allergens, budget }} />;
}
