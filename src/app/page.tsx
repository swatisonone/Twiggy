import { redirect } from "next/navigation";
import Chat from "@/components/Chat";
import { momentFor, momentLabel } from "@/lib/moment";
import { currentUser } from "@/lib/session";

export const dynamic = "force-dynamic";

export default async function Home() {
  const user = await currentUser();
  if (!user) redirect("/login");
  // Only the fields the screen needs are sent to the browser.
  const { name, city, diet, allergens, budget } = user;
  const moment = momentLabel(await momentFor(user)); // e.g. "Dinner · 26°C, raining"
  return <Chat profile={{ name, city, diet, allergens, budget }} moment={moment} />;
}
