import type { Metadata } from "next";
import "./globals.css";

export const metadata: Metadata = {
  title: "FlowState · Code together, clearly",
  description: "Self-hosted code collaboration for FlowState.",
};

export default function RootLayout({ children }: Readonly<{ children: React.ReactNode }>) {
  return (
    <html lang="id">
      <body>{children}</body>
    </html>
  );
}
