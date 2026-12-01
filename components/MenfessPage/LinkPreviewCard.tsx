"use client";
import { useState } from "react";
import { ExternalLink, X } from "lucide-react";
import type { LinkPreview } from "@/lib/link-preview";

export function LinkPreviewSkeleton() {
  return (
    <div
      aria-hidden="true"
      className="flex h-20 w-full animate-pulse overflow-hidden rounded-xl border border-white/10 bg-white/[0.03] motion-reduce:animate-none"
    >
      <div className="w-20 shrink-0 bg-white/[0.06]" />
      <div className="flex flex-1 flex-col justify-center gap-2 px-3">
        <div className="h-2.5 w-20 rounded bg-white/10" />
        <div className="h-3 w-3/4 rounded bg-white/15" />
        <div className="h-2.5 w-1/2 rounded bg-white/10" />
      </div>
    </div>
  );
}

export function LinkPreviewCard({
  preview,
  onDismiss,
}: {
  preview: LinkPreview;
  onDismiss?: () => void;
}) {
  const [imageFailed, setImageFailed] = useState(false);
  const showImage = Boolean(preview.image) && !imageFailed;
  let host = preview.url;
  try {
    host = new URL(preview.url).hostname.replace(/^www\./, "");
  } catch {}

  return (
    <div className="relative w-full">
      <a
        href={preview.url}
        target="_blank"
        rel="noopener noreferrer nofollow ugc"
        referrerPolicy="no-referrer"
        className={`flex w-full overflow-hidden rounded-xl border border-white/10 bg-white/[0.04] text-left transition-[background-color,border-color] duration-150 ease-out hover:border-white/25 hover:bg-white/[0.07] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white motion-reduce:transition-none ${
          onDismiss ? "pr-10" : ""
        }`}
      >
        {showImage && (
          // Arbitrary third-party hosts, so next/image remotePatterns can't apply.
          // eslint-disable-next-line @next/next/no-img-element
          <img
            src={preview.image!}
            alt=""
            loading="lazy"
            referrerPolicy="no-referrer"
            onError={() => setImageFailed(true)}
            className="min-h-20 w-20 shrink-0 self-stretch bg-black/20 object-cover sm:w-28"
          />
        )}
        <span className="flex min-w-0 flex-1 flex-col justify-center gap-0.5 px-3 py-2.5">
          <span className="flex min-w-0 items-center gap-1 text-xs text-white/50">
            <span className="truncate">{preview.siteName ?? host}</span>
            <ExternalLink size={11} aria-hidden="true" className="shrink-0" />
          </span>
          {preview.title && (
            <span className="line-clamp-2 text-sm font-semibold leading-snug text-white/90">
              {preview.title}
            </span>
          )}
          {preview.description && (
            <span className="line-clamp-2 text-xs leading-5 text-white/60">
              {preview.description}
            </span>
          )}
        </span>
      </a>
      {onDismiss && (
        <button
          type="button"
          onClick={onDismiss}
          aria-label="Hide link preview"
          className="absolute right-1 top-1 inline-flex size-8 items-center justify-center rounded-full text-white/60 transition-[background-color,color,transform] duration-150 hover:bg-white/10 hover:text-white focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white active:scale-[0.97] motion-reduce:transition-none motion-reduce:active:scale-100"
        >
          <X size={14} aria-hidden="true" />
        </button>
      )}
    </div>
  );
}
