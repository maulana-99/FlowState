"use client";

import { useEffect, useMemo, useState } from "react";
import type { highlight } from "./syntax-highlight";

type Props = { content: string; filename: string };

export default function CodeContent({ content, filename }: Props) {
  const [highlighter, setHighlighter] = useState<typeof highlight | null>(null);
  useEffect(() => {
    let active = true;
    import("./syntax-highlight")
      .then(module => { if (active) setHighlighter(() => module.highlight); })
      .catch(() => { /* Plain text stays readable if the optional chunk cannot load. */ });
    return () => { active = false; };
  }, []);
  const rendered = useMemo(() => highlighter ? highlighter(content, filename) : content, [highlighter, content, filename]);
  return <code>{rendered}</code>;
}
