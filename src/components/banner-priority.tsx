"use client";

import { createContext, useContext, useMemo, useState, ReactNode } from "react";

interface BannerPriorityContextType {
  /** True while the cookie prompt is showing (or about to show) and must have the screen to itself. */
  isCookiePromptBlocking: boolean;
  setCookiePromptBlocking: (blocking: boolean) => void;
}

const BannerPriorityContext = createContext<BannerPriorityContextType>({
  isCookiePromptBlocking: false,
  setCookiePromptBlocking: () => {},
});

export function useBannerPriority() {
  return useContext(BannerPriorityContext);
}

export function BannerPriorityProvider({ children }: { children: ReactNode }) {
  const [isCookiePromptBlocking, setCookiePromptBlocking] = useState(false);

  const value = useMemo(
    () => ({ isCookiePromptBlocking, setCookiePromptBlocking }),
    [isCookiePromptBlocking],
  );

  return (
    <BannerPriorityContext.Provider value={value}>
      {children}
    </BannerPriorityContext.Provider>
  );
}
