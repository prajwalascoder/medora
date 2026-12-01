"use client";
import { brand } from "../brand";
import Link from "next/link";
import { useState, useEffect } from "react";
import {
  LayoutDashboard,
  LibraryBig,
  BookOpenText,
  PenLine,
  Timer,
  Layers,
  NotebookPen,
  Bookmark,
  History,
  ChartNoAxesCombined,
  Download,
  Settings,
  LogOut,
  Moon,
  PanelLeftClose,
  Menu,
  Search,
  ChevronRight,
  RotateCcw,
  ShieldCheck,
  X,
  UserRound,
  Sun,
} from "lucide-react";
import { Logo } from "./login";
import { api, Notice, useData, type Profile } from "./api";
export const navigation = [
  ["overview", "Overview", LayoutDashboard],
  ["archive", "Previous Year Papers", LibraryBig],
  ["library", "Question Bank", BookOpenText],
  ["practice", "Practice", PenLine],
  ["practice-history", "Practice History", History],
  ["mocks", "Mock Examinations", Timer],
  ["ai-papers", "AI Model Papers", Layers],
  ["mistakes", "Mistake Notebook", NotebookPen],
  ["bookmarks", "Bookmarks", Bookmark],
  ["revision", "Revision Centre", RotateCcw],
  ["analytics", "Analytics", ChartNoAxesCombined],
  ["downloads", "Downloads", Download],
  ["settings", "Settings", Settings],
  ["admin", "Administrator", ShieldCheck],
] as const;
export function Theme() {
  const [dark, setDark] = useState(false);
  useEffect(
    () => setDark(document.documentElement.dataset.theme === "dark"),
    [],
  );
  return (
    <button
      aria-label="Switch theme"
      title="Switch theme"
      onClick={() => {
        const theme = dark ? "light" : "dark";
        document.documentElement.dataset.theme = theme;
        localStorage.setItem("theme", theme);
        setDark(!dark);
      }}
    >
      {dark ? <Sun /> : <Moon />}
    </button>
  );
}
export default function Shell({
  section,
  role,
  children,
}: {
  section: string;
  role: string;
  children: React.ReactNode;
}) {
  const [mobile, setMobile] = useState(false),
    [collapsed, setCollapsed] = useState(false),
    [open, setOpen] = useState(false),
    [error, setError] = useState("");
  const profile = useData<Profile>("profile");
  useEffect(() => {
    const match = matchMedia("(max-width: 900px)");
    const change = () => {
      setMobile(match.matches);
      if (!match.matches) setOpen(false);
    };
    change();
    match.addEventListener("change", change);
    const escape = (event: KeyboardEvent) => {
      if (event.key === "Escape") setOpen(false);
    };
    addEventListener("keydown", escape);
    return () => {
      match.removeEventListener("change", change);
      removeEventListener("keydown", escape);
    };
  }, []);
  const nav = navigation.filter(([key]) =>
    role === "admin"
      ? ["admin", "library", "archive", "settings"].includes(key)
      : key !== "admin",
  );
  const title =
    navigation.find(([key]) => key === section)?.[1] || "Study workspace";
  return (
    <div
      className={
        "workspace " +
        (collapsed && !mobile ? "collapsed " : "") +
        (open ? "menu-open" : "")
      }
    >
      <a className="skip" href="#content">
        Skip to content
      </a>
      {open && (
        <button
          aria-label="Close navigation"
          className="scrim"
          onClick={() => setOpen(false)}
        />
      )}
      <aside className="sidebar" inert={mobile && !open}>
        <div className="sidebar-brand">
          <Link
            href={role === "admin" ? "/admin" : "/overview"}
            aria-label={brand.name + " home"}
          >
            <Logo />
          </Link>
          <button
            className="mobile-only"
            onClick={() => setOpen(false)}
            aria-label="Close menu"
          >
            <X />
          </button>
        </div>
        <nav aria-label="Workspace">
          {nav.map(([k, t, I], i) => (
            <div key={k}>
              {(i === 0 || k === "mistakes") && (
                <small className="nav-label">
                  {i === 0 ? "Workspace" : "Personal study"}
                </small>
              )}
              <Link
                href={"/" + k}
                title={t}
                aria-current={k === section ? "page" : undefined}
                onClick={() => setOpen(false)}
              >
                <I />
                <span>{t}</span>
              </Link>
            </div>
          ))}
        </nav>
        <footer>
          <a href="/settings" className="profile">
            <span className="avatar">
              {profile.data?.name.slice(0, 1) || "M"}
            </span>
            <span>
              <b>{profile.data?.name}</b>
              <small>
                {role === "admin" ? "Administrator" : "Student profile"}
              </small>
            </span>
          </a>
          <div className="row">
            <Theme />
            <button
              title="Log out"
              aria-label="Log out"
              onClick={async () => {
                try {
                  await api("auth/logout", "POST");
                  await import("./offline").then((m) => m.clearPacks());
                  location.replace("/");
                } catch (e) {
                  setError((e as Error).message);
                }
              }}
            >
              <LogOut />
            </button>
          </div>
          {error && <Notice>{error}</Notice>}
        </footer>
      </aside>
      <div className="body" inert={mobile && open}>
        <header className="topbar">
          <button
            aria-label="Toggle navigation"
            onClick={() => {
              if (matchMedia("(max-width: 900px)").matches) setOpen(!open);
              else setCollapsed(!collapsed);
            }}
          >
            <Menu className="mobile-only" />
            <PanelLeftClose className="desktop-only" />
          </button>
          <div className="crumb">
            Workspace <ChevronRight size={13} />
            <b>{title}</b>
          </div>
          <form action="/library" className="global-search">
            <Search size={16} />
            <input
              name="q"
              aria-label="Global question search"
              placeholder="Search questions…"
            />
          </form>
          <Link
            href="/settings"
            aria-label="Profile settings"
            className="avatar"
          >
            {profile.data?.name.slice(0, 1) || <UserRound size={16} />}
          </Link>
        </header>
        <main id="content" className="content">
          {children}
        </main>
      </div>
      <nav className="bottom-nav" aria-label="Mobile destinations">
        {(role === "admin"
          ? nav.map(([k, t, I]) => [k, t, I] as const)
          : ([
              ["overview", "Home", LayoutDashboard],
              ["practice", "Practice", PenLine],
              ["mocks", "Tests", Timer],
              ["revision", "Revision", RotateCcw],
              ["settings", "Profile", UserRound],
            ] as const)
        ).map(([k, t, I]) => (
          <Link
            key={k}
            href={"/" + k}
            aria-current={section === k ? "page" : undefined}
            onClick={() => setOpen(false)}
          >
            <I />
            <span>{t}</span>
          </Link>
        ))}
      </nav>
    </div>
  );
}
