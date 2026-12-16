"use client";

import { NuqsAdapter } from "nuqs/adapters/next/app";
import { useEffect, useState } from "react";

import { DesktopBridge } from "@/components/cyberstrike/desktop-bridge";
import SearchProvider from "@/components/search-provider";
import { ThemeProvider } from "@/components/theme-provider";

interface Props {
  children: React.ReactNode;
}

export function Providers({ children }: Props) {
  const [open, setOpen] = useState(false);

  useEffect(() => {
    const down = (e: KeyboardEvent) => {
      if (e.key === "k" && (e.metaKey || e.ctrlKey)) {
        e.preventDefault();
        setOpen((open) => !open);
      }
    };
    document.addEventListener("keydown", down);
    return () => document.removeEventListener("keydown", down);
  }, []);

  return (
    <ThemeProvider
      attribute="class"
      defaultTheme="system"
      enableSystem
      disableTransitionOnChange
    >
      <NuqsAdapter>
        <DesktopBridge />
        <SearchProvider value={{ open, setOpen }}>{children}</SearchProvider>
      </NuqsAdapter>
    </ThemeProvider>
  );
}
