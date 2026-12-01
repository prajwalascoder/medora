"use client";
import dynamic from "next/dynamic";
const Overview = dynamic(() => import("./overview"));
const Archive = dynamic(() => import("./catalog").then((m) => m.Archive));
const Library = dynamic(() => import("./catalog").then((m) => m.Library));
const PracticeCentre = dynamic(() =>
  import("./catalog").then((m) => m.PracticeCentre),
);
const Mocks = dynamic(() => import("./mocks"));
const Preferences = dynamic(() => import("./profile"));
const PracticeHistory = dynamic(() =>
  import("./personal").then((m) => m.PracticeHistory),
);
const Resources = dynamic(() => import("./personal").then((m) => m.Resources));
const Notebook = dynamic(() => import("./personal").then((m) => m.Notebook));
const Admin = dynamic(() => import("./admin").then((m) => m.Admin));
export function Screen({
  section,
  initial,
  role,
}: {
  section: string;
  initial: Record<string, string>;
  role: string;
}) {
  const screens: Record<string, React.ReactNode> = {
    overview: <Overview />,
    analytics: <Overview analytics />,
    archive: <Archive admin={role === "admin"} paperId={initial.paperId} />,
    library: <Library initial={initial} admin={role === "admin"} />,
    practice: <PracticeCentre initial={initial} />,
    mocks: <Mocks initial={initial} />,
    settings: <Preferences />,
    onboarding: <Preferences setup />,
    "practice-history": <PracticeHistory />,
    downloads: <Resources />,
    "ai-papers": <Resources ai />,
    admin: <Admin />,
  };
  return screens[section] || <Notebook mode={section} />;
}
