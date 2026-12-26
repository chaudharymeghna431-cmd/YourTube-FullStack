import {
  createContext,
  useContext,
  useEffect,
  useState,
} from "react";
import type { ReactNode } from "react";

type ThemePreference = "auto" | "light" | "dark";
type ResolvedTheme = "light" | "dark";

interface ThemeContextValue {
  preference: ThemePreference;
  resolvedTheme: ResolvedTheme;
  toggleTheme: () => void;
  useAutomaticTheme: () => void;
}

const ThemeContext = createContext<ThemeContextValue | null>(null);
const THEME_STORAGE_KEY = "yourtube-theme-preference";

const getISTTheme = (): ResolvedTheme => {
  const hour = Number(
    new Intl.DateTimeFormat("en-US", {
      timeZone: "Asia/Kolkata",
      hour: "2-digit",
      hourCycle: "h23",
    })
      .formatToParts(new Date())
      .find((part) => part.type === "hour")?.value
  );

  return hour >= 5 && hour < 12 ? "light" : "dark";
};

export const ThemeProvider = ({ children }: { children: ReactNode }) => {
  const [preference, setPreference] =
    useState<ThemePreference>("auto");
  const [resolvedTheme, setResolvedTheme] =
    useState<ResolvedTheme>("light");

  useEffect(() => {
    try {
      const savedPreference = localStorage.getItem(THEME_STORAGE_KEY);
      if (
        savedPreference === "light" ||
        savedPreference === "dark"
      ) {
        setPreference(savedPreference);
      }
    } catch (error) {
      console.error("Unable to read saved theme preference:", error);
    }
  }, []);

  useEffect(() => {
    const applyTheme = () => {
      const theme =
        preference === "auto" ? getISTTheme() : preference;
      setResolvedTheme(theme);
      document.documentElement.classList.toggle(
        "dark",
        theme === "dark"
      );
      document.documentElement.dataset.theme = theme;
    };

    applyTheme();
    let timer: number;
    const scheduleNextMinute = () => {
      timer = window.setTimeout(() => {
        applyTheme();
        scheduleNextMinute();
      }, 60 * 1000 - (Date.now() % (60 * 1000)));
    };
    scheduleNextMinute();
    return () => window.clearTimeout(timer);
  }, [preference]);

  const setManualTheme = (theme: ResolvedTheme) => {
    try {
      localStorage.setItem(THEME_STORAGE_KEY, theme);
    } catch (error) {
      console.error("Unable to save theme preference:", error);
    }
    setPreference(theme);
  };

  const useAutomaticTheme = () => {
    try {
      localStorage.removeItem(THEME_STORAGE_KEY);
    } catch (error) {
      console.error("Unable to clear saved theme preference:", error);
    }
    setPreference("auto");
  };

  return (
    <ThemeContext.Provider
      value={{
        preference,
        resolvedTheme,
        toggleTheme: () =>
          setManualTheme(resolvedTheme === "light" ? "dark" : "light"),
        useAutomaticTheme,
      }}
    >
      {children}
    </ThemeContext.Provider>
  );
};

export const useTheme = () => {
  const theme = useContext(ThemeContext);
  if (!theme) {
    throw new Error("useTheme must be used within ThemeProvider.");
  }
  return theme;
};
