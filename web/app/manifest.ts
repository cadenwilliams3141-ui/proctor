import type { MetadataRoute } from "next";

/* Installed-app metadata. The phone app went in the 2026-12 redesign (Proctor is
   desktop only now), so an installed app opens the one shell there is. */
export default function manifest(): MetadataRoute.Manifest {
  return {
    name: "Proctor — observations, not verdicts",
    short_name: "Proctor",
    description: "The after-session read. Every comparison is you against you.",
    start_url: "/",
    scope: "/",
    display: "standalone",
    // The Nocturne ground, so the launch screen and status bar match the app
    // rather than flashing white before it paints.
    background_color: "#161826",
    theme_color: "#161826",
    icons: [
      { src: "/icon", sizes: "192x192", type: "image/png" },
      { src: "/apple-icon", sizes: "180x180", type: "image/png" },
    ],
  };
}
