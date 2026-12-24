import type { Context } from "react";
import { createContext, useContext } from "react";
import type { UsePromptBoxReturn } from "./usePromptBox.js";

export const PromptBoxContext: Context<UsePromptBoxReturn | null> =
  createContext<UsePromptBoxReturn | null>(null);

/** Access the nearest `<PromptBox>` context value. */
export function usePromptBoxContext(): UsePromptBoxReturn {
  const ctx = useContext(PromptBoxContext);
  if (!ctx) {
    throw new Error("PromptBox compound components must be rendered inside <PromptBox>.");
  }
  return ctx;
}
