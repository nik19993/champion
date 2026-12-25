interface BundledFile {
  href: string;
  label: string;
  download?: boolean;
}

const bundledFiles: Record<string, BundledFile[]> = {
  "tactics-20261024": [
    { href: "/materials/Champion_Tactics_20261024.pdf", label: "Тактика футболу — PDF" },
    { href: "/materials/Champion_Tactics_20261024.docx", label: "Тактика футболу — Word", download: true },
  ],
  "match-rules-5-7-20261225": [
    {
      href: "/materials/Champion_Match_Rules_5-7_20261225.pdf",
      label: "Матчі для дітей 5–7 років — PDF · 158 КБ",
    },
  ],
};

export function BundledMethodologyFiles({ bundledKey }: { bundledKey?: string | null }) {
  const files = bundledKey ? bundledFiles[bundledKey] : undefined;
  if (!files?.length) return null;

  return (
    <div className="file-list">
      {files.map((file) => (
        <a
          key={file.href}
          href={file.href}
          download={file.download || undefined}
          target={file.download ? undefined : "_blank"}
          rel={file.download ? undefined : "noopener noreferrer"}
        >
          {file.label}
        </a>
      ))}
    </div>
  );
}
