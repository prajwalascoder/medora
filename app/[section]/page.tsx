import { notFound, redirect } from "next/navigation";
import Shell from "../ui/shell";
import { requireViewer } from "../ui/guard";
import { Screen } from "../ui/screen";
export default async function Page({
  params,
  searchParams,
}: {
  params: Promise<{ section: string }>;
  searchParams: Promise<Record<string, string | string[]>>;
}) {
  const { section } = await params;
  const known = [
    "overview",
    "analytics",
    "archive",
    "library",
    "practice",
    "mocks",
    "settings",
    "onboarding",
    "mistakes",
    "revision",
    "bookmarks",
    "practice-history",
    "ai-papers",
    "downloads",
    "admin",
  ];
  if (!known.includes(section)) notFound();
  const user = await requireViewer(
    section === "admin"
      ? "admin"
      : ["archive", "library", "settings"].includes(section)
        ? undefined
        : "student",
  );
  const initial = Object.fromEntries(
    Object.entries(await searchParams).filter(
      (p): p is [string, string] => typeof p[1] === "string",
    ),
  );
  if (section === "mocks" && initial.paperId)
    redirect("/archive?paperId=" + encodeURIComponent(initial.paperId));
  return (
    <Shell role={user.role} section={section}>
      <Screen
        key={section + JSON.stringify(initial)}
        section={section}
        initial={initial}
        role={user.role}
      />
    </Shell>
  );
}
