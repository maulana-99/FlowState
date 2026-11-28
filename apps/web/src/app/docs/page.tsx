import type { Metadata } from "next";
import DocsContent from "../../components/DocsContent";
import { FlowStateMark } from "../../components/FlowStateMark";

export const metadata: Metadata = { title: "Dokumentasi · FlowState" };

// Public, static guide. Navigating here from a signed-in tab ends that tab's in-memory session,
// so the workspace renders the same content in-place instead of linking to this route.
export default function DocsPage() {
  return <main className="app-shell docs-standalone">
    <a className="skip-link" href="#docs-content">Lewati ke konten</a>
    <header className="app-header">
      <a className="brand" href="/" aria-label="FlowState beranda"><span className="brand-mark" aria-hidden="true"><FlowStateMark /></span>flowstate<span className="brand-period">.</span></a>
      <span className="header-context">Dokumentasi</span>
      <div className="header-trailing"><a className="text-button" href="/">Masuk</a></div>
    </header>
    <div className="work-area docs-standalone-body" id="docs-content" tabIndex={-1}><DocsContent /></div>
  </main>;
}
