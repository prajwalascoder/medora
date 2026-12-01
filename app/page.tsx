import { redirect } from "next/navigation";
import { viewer } from "./ui/guard";
import Login from "./ui/login";
export default async function Page({
  searchParams,
}: {
  searchParams: Promise<{ expired?: string }>;
}) {
  const user = await viewer();
  if (user) redirect(user.role === "admin" ? "/admin" : "/overview");
  return <Login expired={!!(await searchParams).expired} />;
}
