import type { SVGProps } from "react";

type IconProps = SVGProps<SVGSVGElement>;
type IconName = "repository" | "folder" | "file" | "arrowUpRight" | "arrowLeft" | "close" | "plus";

export default function Icon({ name, ...props }: IconProps & { name: IconName }) {
  const paths: Record<IconName, React.ReactNode> = {
    repository: <><rect x="4" y="3" width="16" height="18" rx="2" /><path d="M8 3v18M11 8h5M11 12h5" /></>,
    folder: <path d="M3 7a2 2 0 0 1 2-2h5l2 2h7a2 2 0 0 1 2 2v10H3V7Z" />,
    file: <><path d="M6 3h8l4 4v14H6a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2Z" /><path d="M14 3v5h4M8 12h7M8 16h7" /></>,
    arrowUpRight: <path d="M5 19 19 5M8 5h11v11" />,
    arrowLeft: <path d="m12 19-7-7 7-7M5 12h14" />,
    close: <path d="M6 6 18 18M18 6 6 18" />,
    plus: <path d="M12 5v14M5 12h14" />,
  };
  return <svg aria-hidden="true" focusable="false" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" {...props}>{paths[name]}</svg>;
}