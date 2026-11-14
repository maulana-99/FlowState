"use client";

import { createContext, forwardRef, useContext, useSyncExternalStore, type ReactNode } from "react";
import { domAnimation, LazyMotion, m, MotionConfig, type HTMLMotionProps } from "motion/react";

const ReducedMotion = createContext(true);
const query = "(prefers-reduced-motion: reduce)";
const ease = [.16, 1, .3, 1] as const;

function subscribePreference(onChange: () => void) {
  const media = window.matchMedia(query);
  media.addEventListener("change", onChange);
  return () => media.removeEventListener("change", onChange);
}

// Conservative SSR default; also respond immediately to live OS preference changes.
export function MotionProvider({ children }: { children: ReactNode }) {
  const reduced = useSyncExternalStore(subscribePreference, () => window.matchMedia(query).matches, () => true);
  return <ReducedMotion.Provider value={reduced}><LazyMotion features={domAnimation} strict><MotionConfig reducedMotion={reduced ? "always" : "never"}>{children}</MotionConfig></LazyMotion></ReducedMotion.Provider>;
}

export function useMotionPreference() {
  return useContext(ReducedMotion);
}

export function MotionSection(props: HTMLMotionProps<"section">) {
  const reduced = useMotionPreference();
  return <m.section {...props} initial={reduced ? false : { opacity: .7, y: 4 }} animate={{ opacity: 1, y: 0 }} transition={{ duration: reduced ? 0 : .18, ease }} />;
}

export function MotionForm(props: HTMLMotionProps<"form">) {
  const reduced = useMotionPreference();
  return <m.form {...props} initial={reduced ? false : { opacity: .7, y: 4 }} animate={{ opacity: 1, y: 0 }} transition={{ duration: reduced ? 0 : .18, ease }} />;
}

export const MotionButton = forwardRef<HTMLButtonElement, HTMLMotionProps<"button">>(function MotionButton(props, ref) {
  const reduced = useMotionPreference();
  return <m.button {...props} ref={ref} whileTap={reduced || props.disabled ? undefined : { y: 1, scale: .985 }} transition={{ duration: .12, ease }} />;
});

export function RepositoryTile(props: HTMLMotionProps<"button">) {
  const reduced = useMotionPreference();
  return <m.button {...props} initial={false} animate={reduced ? "still" : "closed"} whileHover={reduced ? undefined : "open"} whileFocus={reduced ? undefined : "open"} />;
}

export function AuthEmblem({ children }: { children: ReactNode }) {
  const reduced = useMotionPreference();
  return <m.div className="account-icon" aria-hidden="true" initial={false} animate={reduced ? "still" : "open"}>{children}</m.div>;
}

export function MotionSelection() {
  const reduced = useMotionPreference();
  return <m.span className="rail-indicator" aria-hidden="true" initial={reduced ? false : { opacity: 0, scaleY: .25 }} animate={{ opacity: 1, scaleY: 1 }} transition={{ duration: reduced ? 0 : .18, ease }} />;
}
