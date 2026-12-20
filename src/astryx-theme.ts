import { defineTheme } from "@astryxdesign/core/theme";
import { themes, defaultThemeSlug } from "./astryx-themes";

/**
 * Staffly's Astryx theme: the generated neutral theme (`astryx-themes.ts`,
 * managed by `pnpm exec astryx theme ...` - don't edit that file), extended
 * so Astryx components use Staffly's own type instead of the theme's Figtree.
 * `--font-inter` comes from `next/font` in `src/app/layout.tsx`; keep the
 * fallback, like `tailwind.config.ts` does.
 */
export const stafflyTheme = defineTheme({
  name: "staffly",
  extends: themes[defaultThemeSlug],
  typography: {
    body: { family: "Inter", fallbacks: "\"Inter Fallback\", ui-sans-serif, system-ui, sans-serif" },
  },
});
