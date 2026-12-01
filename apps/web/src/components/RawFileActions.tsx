"use client";

import { useState } from "react";

type Props = { path: string; content: string };

export default function RawFileActions({ path, content }: Props) {
  const [message, setMessage] = useState("");

  async function copy() {
    try {
      await navigator.clipboard.writeText(content);
      setMessage("Isi file disalin.");
    } catch {
      setMessage("Tidak bisa menyalin. Pilih teks di pratinjau dan salin secara manual.");
    }
  }

  function download() {
    // An attachment, not a navigation to executable HTML or SVG.
    const url = URL.createObjectURL(new Blob([content], { type: "application/octet-stream" }));
    const link = document.createElement("a");
    link.href = url;
    const basename = path.split("/").pop()?.replace(/[\\:*?"<>|\u0000-\u001f]/g, "_").replace(/[. ]+$/, "") || "file.txt";
    link.download = /^(?:con|prn|aux|nul|com[1-9¹²³]|lpt[1-9¹²³]) *(?:\.|$)/i.test(basename) ? `_${basename}` : basename;
    document.body.append(link);
    try {
      link.click();
    } finally {
      link.remove();
      window.setTimeout(() => URL.revokeObjectURL(url), 30_000);
    }
  }

  return <div className="raw-file-actions">
    <div role="group" aria-label="Aksi file">
      <button className="text-button" type="button" onClick={copy}>Salin isi</button>
      <button className="text-button" type="button" onClick={download} title="Mengunduh teks yang ditampilkan di pratinjau">Unduh teks</button>
    </div>
    <span role="status">{message}</span>
  </div>;
}
