import type { MetadataRoute } from "next";
import { brand } from "./brand";
export default function manifest(): MetadataRoute.Manifest {
  return {
    id: "/",
    name: brand.name + " · NEET preparation",
    short_name: brand.name,
    description: brand.tagline,
    start_url: "/",
    scope: "/",
    display: "standalone",
    background_color: "#F7F8FA",
    theme_color: brand.color,
    icons: [192, 512].flatMap((n) =>
      (["any", "maskable"] as const).map((p) => ({
        src: "/brand/icon-" + n + ".png",
        sizes: n + "x" + n,
        type: "image/png",
        purpose: p,
      })),
    ),
  };
}
