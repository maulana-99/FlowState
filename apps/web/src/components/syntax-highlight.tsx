import { Fragment, type ReactNode } from "react";
import Prism from "prismjs";
import "prismjs/components/prism-typescript";
import "prismjs/components/prism-jsx";
import "prismjs/components/prism-tsx";
import "prismjs/components/prism-json";
import "prismjs/components/prism-markdown";
import "prismjs/components/prism-bash";
import "prismjs/components/prism-rust";
import "prismjs/components/prism-go";
import "prismjs/components/prism-yaml";
import "prismjs/components/prism-toml";

// Never let Prism scan/rewrite React-managed DOM; only tokenize explicitly below.
Prism.manual = true;

const languages: Record<string, string> = {
  js: "javascript", mjs: "javascript", cjs: "javascript", jsx: "jsx",
  ts: "typescript", mts: "typescript", cts: "typescript", tsx: "tsx",
  json: "json", css: "css", html: "markup", htm: "markup", svg: "markup",
  md: "markdown", sh: "bash", bash: "bash", rs: "rust", go: "go",
  yaml: "yaml", yml: "yaml", toml: "toml",
};

function renderTokens(tokens: string | Prism.Token | (string | Prism.Token)[], depth = 0): ReactNode {
  if (typeof tokens === "string") return tokens;
  if (Array.isArray(tokens)) return tokens.map((token, index) => <Fragment key={index}>{renderTokens(token, depth)}</Fragment>);
  // Repository text is always a React text child, never HTML.
  if (depth > 24) return flatten(tokens);
  return <span className={`syntax-${tokens.type}`}>{renderTokens(tokens.content, depth + 1)}</span>;
}

function flatten(token: string | Prism.Token | (string | Prism.Token)[]): string {
  if (typeof token === "string") return token;
  return Array.isArray(token) ? token.map(flatten).join("") : flatten(token.content);
}

export function highlight(content: string, filename: string): ReactNode {
  // Bound synchronous grammar work and DOM expansion; this is not a hard CPU guarantee.
  if (content.length > 32_768) return content;
  const extension = filename.split(".").pop()?.toLowerCase() ?? "";
  const language = languages[extension];
  const grammar = language && Prism.languages[language];
  if (!grammar) return content;
  try {
    const tokens = Prism.tokenize(content, grammar);
    let count = 0;
    const pending: (string | Prism.Token)[] = [...tokens];
    while (pending.length) {
      const token = pending.pop()!;
      if (++count > 6000) return content;
      if (typeof token !== "string") {
        if (Array.isArray(token.content)) pending.push(...token.content);
        else if (typeof token.content !== "string") pending.push(token.content);
      }
    }
    return renderTokens(tokens);
  } catch {
    return content;
  }
}
