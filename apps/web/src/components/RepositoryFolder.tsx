import { useId } from "react";
import { m, type Variants } from "motion/react";

const spring = { type: "spring", stiffness: 300, damping: 30, mass: .8 } as const;
const backSheet: Variants = {
  still: { opacity: 0, x: 0, y: 0, scale: 1, rotate: 0, transition: { duration: 0 } },
  closed: { opacity: 0, x: 0, y: 12, scale: .9, rotate: 0, transition: { duration: .18 } },
  open: { opacity: 1, x: -4, y: -4, scale: 1, rotate: -9, transition: { ...spring, opacity: { duration: .16 } } },
};
const frontSheet: Variants = {
  still: backSheet.still,
  closed: { opacity: 0, x: 0, y: 14, scale: .9, rotate: 0, transition: { duration: .18 } },
  open: { opacity: 1, x: 3, y: -10, scale: 1, rotate: 7, transition: { ...spring, opacity: { duration: .16 } } },
};

/** Decorative glyph inherits hover/focus variants from the native repository button. */
export default function RepositoryFolder() {
  const id = useId();
  return (
    <m.svg className="repository-folder" variants={{ still: { y: 0, transition: { duration: 0 } }, closed: { y: 0 }, open: { y: -2 } }} transition={spring} aria-hidden="true" focusable="false" viewBox="0 0 64 64" width="64" height="64" fill="none">
      <defs>
        <linearGradient id={`${id}-back`} x1="12" y1="14" x2="48" y2="53" gradientUnits="userSpaceOnUse"><stop stopColor="#a4a5ae" /><stop offset="1" stopColor="#4c4d55" /></linearGradient>
        <linearGradient id={`${id}-front`} x1="12" y1="29" x2="52" y2="58" gradientUnits="userSpaceOnUse"><stop stopColor="#9b9ca6" stopOpacity=".8" /><stop offset=".5" stopColor="#676872" stopOpacity=".7" /><stop offset="1" stopColor="#46474f" stopOpacity=".9" /></linearGradient>
        <linearGradient id={`${id}-edge`} x1="15" y1="25" x2="48" y2="56" gradientUnits="userSpaceOnUse"><stop stopColor="white" stopOpacity=".45" /><stop offset="1" stopColor="white" stopOpacity=".08" /></linearGradient>
      </defs>
      <path className="folder-back" d="M5 19a5 5 0 0 1 5-5h13l6 6h25a5 5 0 0 1 5 5v25a6 6 0 0 1-6 6H11a6 6 0 0 1-6-6V19Z" fill={`url(#${id}-back)`} />
      <m.g className="folder-sheet folder-sheet-back" variants={backSheet} style={{ originX: .5, originY: 1 }}><path d="M18 14h20l11 10v22H18V14Z" fill="#c8c9d0" /><path d="M24 25h17M24 30h13" stroke="#a5a7b1" strokeWidth="1.5" /></m.g>
      <m.g className="folder-sheet folder-sheet-front" variants={frontSheet} style={{ originX: .5, originY: 1 }}><path d="M24 10h18l10 10v26H24V10Z" fill="#e2e3e8" /><path d="M42 10v10h10" fill="#a9abb5" /><path d="M30 25h15M30 30h11" stroke="#b0b2bd" strokeWidth="1.5" /></m.g>
      <m.path className="folder-front" variants={{ still: { y: 0, skewX: 0, scaleY: 1, transition: { duration: 0 } }, closed: { y: 0, skewX: 0, scaleY: 1 }, open: { y: 3, skewX: -5, scaleY: .8 } }} style={{ originX: .5, originY: 1 }} transition={spring} d="M4 29a5 5 0 0 1 5-5h17l6 5h23a5 5 0 0 1 5 5l-2 18a5 5 0 0 1-5 5H11a5 5 0 0 1-5-5L4 29Z" fill={`url(#${id}-front)`} stroke={`url(#${id}-edge)`} />
    </m.svg>
  );
}
