// Theme tokens. Three themes share one layout; only colour and, in Study, the serif change.
// Theme choice is per device (not synced): "system" follows the OS (Paper when light, Ink when dark).
// Study (dark academia) is opt-in on any device.

export type ThemeName = "paper" | "ink" | "study";
export type ThemeChoice = "system" | ThemeName;

export interface ThemeTokens {
  ground: string;
  surface: string;
  text: string;
  quiet: string;
  rule: string;
  border: string;
  /** Finished item text. */
  done: string;
  /** Filled dot for finished items. */
  doneDot: string;
  /** Outline of an open circle. */
  openRing: string;
  /** Accent rule above the next item (Study uses brass). */
  accentRule: string;
  work: string;
  personal: string;
  serif: boolean;
}

export const THEMES: Record<ThemeName, ThemeTokens> = {
  paper: {
    ground: "#F3F0E8",
    surface: "#FBFAF6",
    text: "#17160F",
    quiet: "#66625A",
    rule: "#DEDAD0",
    border: "#D6D1C4",
    done: "#8A8578",
    doneDot: "#B9B4A8",
    openRing: "#B9B4A8",
    accentRule: "#17160F",
    work: "#B04A22",
    personal: "#2D5F7A",
    serif: false,
  },
  ink: {
    ground: "#12110F",
    surface: "#1B1A17",
    text: "#EEEAE0",
    quiet: "#9B968A",
    rule: "#2B2A26",
    border: "#3A3833",
    done: "#8A857A",
    doneDot: "#55524B",
    openRing: "#55524B",
    accentRule: "#EEEAE0",
    work: "#F07A4A",
    personal: "#7FB3D1",
    serif: false,
  },
  study: {
    ground: "#16110D",
    surface: "#1F1813",
    text: "#ECE3D2",
    quiet: "#A6977F",
    rule: "#2C241D",
    border: "#3D3228",
    done: "#776A5A",
    doneDot: "#5E5244",
    openRing: "#5E5244",
    accentRule: "#C8A35E",
    work: "#C2646F",
    personal: "#C8A35E",
    serif: true,
  },
};

/** Paper widgets use a parchment variant. */
export const PARCHMENT = { ground: "#EFE7D8", work: "#7E2733", personal: "#7A5E22" };

export function resolveTheme(choice: ThemeChoice, prefersDark: boolean): ThemeName {
  if (choice === "system") return prefersDark ? "ink" : "paper";
  return choice;
}

/**
 * Resolve a category colour. Categories store a key (`work`, `personal`) to follow the theme,
 * or a hex value for custom colours.
 */
export function categoryColour(colour: string | undefined | null, theme: ThemeName): string {
  if (!colour) return THEMES[theme].quiet;
  if (colour === "work" || colour === "personal") return THEMES[theme][colour];
  return colour;
}
