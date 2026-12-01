import type { Metadata, Viewport } from "next";
import { GeistSans } from "geist/font/sans";
import { brand } from "./brand";
import { Runtime } from "./ui/runtime";
import "katex/dist/katex.min.css";
import "./study.css";
export const metadata: Metadata = {
  title: { default: brand.name, template: "%s · " + brand.name },
  description: brand.tagline,
  appleWebApp: { capable: true, title: brand.name },
  icons: { apple: "/brand/icon-180.png", icon: brand.icon },
};
export const viewport: Viewport = {
  themeColor: brand.color,
  viewportFit: "cover",
};
export default function Layout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en" suppressHydrationWarning className={GeistSans.className}>
      <body>
        <script
          dangerouslySetInnerHTML={{
            __html:
              "try{document.documentElement.dataset.theme=localStorage.getItem('theme')||'light'}catch(e){}",
          }}
        />
        <Runtime />
        {children}
      </body>
    </html>
  );
}
