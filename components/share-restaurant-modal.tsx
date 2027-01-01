"use client";

import { useEffect, useState } from "react";
import { slugify } from "@/lib/utils";
import type { CardFormat } from "@/lib/restaurant-card";

type Props = {
  restaurantId: number;
  restaurantName: string;
  shareTitle: string;
  shareText: string;
  photos: string[];
};

export default function ShareRestaurantButton(props: Props) {
  const [open, setOpen] = useState(false);

  return (
    <>
      <button
        type="button"
        onClick={() => setOpen(true)}
        className="inline-flex items-center gap-1.5 rounded-md border border-stone-300 dark:border-stone-700 bg-white dark:bg-stone-900 px-3 py-1.5 text-sm font-medium text-stone-700 dark:text-stone-200 hover:bg-stone-50 dark:hover:bg-stone-800 transition shrink-0"
      >
        <ShareIcon />
        Share
      </button>
      {open && <ShareRestaurantModal {...props} onClose={() => setOpen(false)} />}
    </>
  );
}

function ShareRestaurantModal({
  restaurantId,
  restaurantName,
  shareTitle,
  shareText,
  photos,
  onClose,
}: Props & { onClose: () => void }) {
  const [format, setFormat] = useState<CardFormat>("card");
  const [photoChoice, setPhotoChoice] = useState<number | "none">(
    photos.length > 0 ? 0 : "none",
  );
  const [imgLoaded, setImgLoaded] = useState(false);
  const [imgError, setImgError] = useState(false);
  const [busyAction, setBusyAction] = useState<"share" | "copy-image" | null>(null);
  const [statusMessage, setStatusMessage] = useState<string | null>(null);
  const [canCopyImage, setCanCopyImage] = useState(false);
  const [canNativeShare, setCanNativeShare] = useState(false);

  const photoParam = photoChoice === "none" ? "none" : String(photoChoice);
  const cardApiUrl = `/api/restaurants/${restaurantId}/card?format=${format}&photo=${photoParam}`;
  const downloadUrl = `${cardApiUrl}&download=1`;
  const fileSlug = slugify(restaurantName) || `restaurant-${restaurantId}`;
  const fileName = `${fileSlug}-${format}.png`;

  useEffect(() => {
    setCanCopyImage(
      typeof navigator !== "undefined" &&
        typeof navigator.clipboard?.write === "function" &&
        typeof ClipboardItem !== "undefined",
    );
    setCanNativeShare(
      typeof navigator !== "undefined" && typeof navigator.share === "function",
    );
  }, []);

  useEffect(() => {
    function onKeyDown(e: KeyboardEvent) {
      if (e.key === "Escape") onClose();
    }
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [onClose]);

  useEffect(() => {
    setImgLoaded(false);
    setImgError(false);
  }, [cardApiUrl]);

  function flashStatus(msg: string) {
    setStatusMessage(msg);
    setTimeout(() => {
      setStatusMessage((curr) => (curr === msg ? null : curr));
    }, 2800);
  }

  function getRestaurantPageUrl(): string {
    if (typeof window !== "undefined") {
      return `${window.location.origin}/restaurant/${restaurantId}`;
    }
    return `/restaurant/${restaurantId}`;
  }

  async function fetchCardBlob(): Promise<Blob> {
    const res = await fetch(cardApiUrl);
    if (!res.ok) throw new Error("Failed to generate card image.");
    return res.blob();
  }

  async function handleCopyLink() {
    const url = getRestaurantPageUrl();
    try {
      await navigator.clipboard.writeText(url);
      flashStatus("Link copied!");
    } catch {
      flashStatus("Couldn't access clipboard.");
    }
  }

  async function handleCopyImage() {
    setBusyAction("copy-image");
    try {
      const blob = await fetchCardBlob();
      await navigator.clipboard.write([
        new ClipboardItem({ "image/png": blob }),
      ]);
      flashStatus("Card image copied — paste into any chat!");
    } catch {
      flashStatus("Image copy isn't supported in this browser. Use Download PNG instead.");
    } finally {
      setBusyAction(null);
    }
  }

  async function handleNativeShare() {
    const url = getRestaurantPageUrl();
    if (typeof navigator === "undefined" || typeof navigator.share !== "function") {
      await handleCopyLink();
      return;
    }

    setBusyAction("share");
    try {
      const blob = await fetchCardBlob();
      const file = new File([blob], fileName, { type: "image/png" });
      const filePayload: ShareData = {
        title: shareTitle,
        text: `${shareText}\n${url}`,
        files: [file],
      };

      if (typeof navigator.canShare === "function" && navigator.canShare(filePayload)) {
        await navigator.share(filePayload);
        return;
      }

      await navigator.share({
        title: shareTitle,
        text: shareText,
        url,
      });
    } catch (err) {
      // AbortError means the user dismissed the share sheet; stay quiet.
      if (err instanceof DOMException && err.name === "AbortError") {
        return;
      }
      // Fallback to sharing URL-only if file sharing was rejected by the OS.
      try {
        await navigator.share({ title: shareTitle, text: shareText, url });
      } catch (innerErr) {
        if (innerErr instanceof DOMException && innerErr.name === "AbortError") {
          return;
        }
        await handleCopyLink();
      }
    } finally {
      setBusyAction(null);
    }
  }

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/55 p-4"
      onClick={onClose}
      role="dialog"
      aria-modal="true"
      aria-labelledby="share-card-title"
    >
      <div
        className="bg-white dark:bg-stone-900 rounded-xl shadow-2xl p-5 sm:p-6 max-w-lg w-full border border-stone-200 dark:border-stone-700 max-h-[92vh] overflow-y-auto"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-start justify-between gap-3 mb-4">
          <div>
            <h2 id="share-card-title" className="text-base font-semibold">
              Share {restaurantName}
            </h2>
            <p className="text-xs text-stone-500 mt-0.5">
              Send a card image or paste the link for an automatic rich preview.
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close share dialog"
            className="rounded-md p-1 text-stone-400 hover:text-stone-700 dark:hover:text-stone-200 transition"
          >
            <CloseIcon />
          </button>
        </div>

        {/* Format switcher */}
        <div className="flex items-center gap-2 mb-3">
          <button
            type="button"
            onClick={() => setFormat("card")}
            className={`px-3 py-1.5 text-xs font-medium rounded-md border transition ${
              format === "card"
                ? "bg-stone-900 text-stone-50 border-stone-900 dark:bg-stone-100 dark:text-stone-900 dark:border-stone-100"
                : "border-stone-300 dark:border-stone-700 text-stone-600 dark:text-stone-300 hover:bg-stone-50 dark:hover:bg-stone-800"
            }`}
          >
            Card (4:5)
          </button>
          <button
            type="button"
            onClick={() => setFormat("og")}
            className={`px-3 py-1.5 text-xs font-medium rounded-md border transition ${
              format === "og"
                ? "bg-stone-900 text-stone-50 border-stone-900 dark:bg-stone-100 dark:text-stone-900 dark:border-stone-100"
                : "border-stone-300 dark:border-stone-700 text-stone-600 dark:text-stone-300 hover:bg-stone-50 dark:hover:bg-stone-800"
            }`}
          >
            Link Preview (16:9)
          </button>
        </div>

        {/* Live card preview */}
        <div className="relative rounded-lg border border-stone-200 dark:border-stone-800 bg-stone-100 dark:bg-stone-950 overflow-hidden mb-4 flex items-center justify-center">
          <div
            className={`w-full relative ${
              format === "og" ? "aspect-[1200/630]" : "aspect-[4/5] max-h-[380px] mx-auto w-auto"
            }`}
          >
            {!imgLoaded && !imgError && (
              <div className="absolute inset-0 flex items-center justify-center text-xs text-stone-500 animate-pulse">
                Rendering card…
              </div>
            )}
            {imgError ? (
              <div className="absolute inset-0 flex items-center justify-center text-xs text-red-600 dark:text-red-400 px-4 text-center">
                Couldn&apos;t load card preview. Try again in a moment.
              </div>
            ) : (
              /* eslint-disable-next-line @next/next/no-img-element */
              <img
                key={cardApiUrl}
                src={cardApiUrl}
                alt={`${restaurantName} share card`}
                onLoad={() => setImgLoaded(true)}
                onError={() => setImgError(true)}
                className={`w-full h-full object-contain transition-opacity duration-200 ${
                  imgLoaded ? "opacity-100" : "opacity-0"
                }`}
              />
            )}
          </div>
        </div>

        {/* Optional photo picker when restaurant has photos */}
        {photos.length > 0 && (
          <div className="mb-4">
            <p className="text-xs font-medium text-stone-500 mb-2">Card photo</p>
            <div className="flex items-center gap-2 overflow-x-auto pb-1">
              {photos.map((url, idx) => (
                <button
                  key={url}
                  type="button"
                  onClick={() => setPhotoChoice(idx)}
                  className={`relative h-12 w-12 rounded-md overflow-hidden border-2 shrink-0 transition ${
                    photoChoice === idx
                      ? "border-stone-900 dark:border-stone-100"
                      : "border-transparent opacity-70 hover:opacity-100"
                  }`}
                  title={`Use photo ${idx + 1}`}
                >
                  {/* eslint-disable-next-line @next/next/no-img-element */}
                  <img
                    src={url}
                    alt={`Photo option ${idx + 1}`}
                    className="h-full w-full object-cover"
                  />
                </button>
              ))}
              <button
                type="button"
                onClick={() => setPhotoChoice("none")}
                className={`h-12 px-3 rounded-md border text-xs font-medium shrink-0 transition ${
                  photoChoice === "none"
                    ? "border-stone-900 bg-stone-900 text-stone-50 dark:border-stone-100 dark:bg-stone-100 dark:text-stone-900"
                    : "border-stone-300 dark:border-stone-700 text-stone-600 dark:text-stone-300 hover:bg-stone-50 dark:hover:bg-stone-800"
                }`}
              >
                No photo
              </button>
            </div>
          </div>
        )}

        {/* Action buttons */}
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
          {canNativeShare && (
            <button
              type="button"
              onClick={handleNativeShare}
              disabled={busyAction !== null}
              className="sm:col-span-2 inline-flex items-center justify-center gap-2 px-4 py-2.5 text-sm font-medium rounded-md bg-stone-900 text-stone-50 dark:bg-stone-100 dark:text-stone-900 hover:opacity-90 disabled:opacity-50 transition"
            >
              <ShareIcon />
              {busyAction === "share" ? "Preparing card…" : "Share Card & Link"}
            </button>
          )}

          <button
            type="button"
            onClick={handleCopyLink}
            disabled={busyAction !== null}
            className={`px-4 py-2 text-sm font-medium rounded-md border transition ${
              canNativeShare
                ? "border-stone-300 dark:border-stone-700 hover:bg-stone-50 dark:hover:bg-stone-800"
                : "bg-stone-900 text-stone-50 border-stone-900 dark:bg-stone-100 dark:text-stone-900 dark:border-stone-100 hover:opacity-90"
            }`}
          >
            Copy Link
          </button>

          {canCopyImage ? (
            <button
              type="button"
              onClick={handleCopyImage}
              disabled={busyAction !== null}
              className="px-4 py-2 text-sm font-medium rounded-md border border-stone-300 dark:border-stone-700 hover:bg-stone-50 dark:hover:bg-stone-800 disabled:opacity-50 transition"
            >
              {busyAction === "copy-image" ? "Copying…" : "Copy Image"}
            </button>
          ) : (
            <a
              href={downloadUrl}
              download={fileName}
              className="px-4 py-2 text-sm font-medium text-center rounded-md border border-stone-300 dark:border-stone-700 hover:bg-stone-50 dark:hover:bg-stone-800 transition"
            >
              Download PNG
            </a>
          )}

          {canCopyImage && (
            <a
              href={downloadUrl}
              download={fileName}
              className="sm:col-span-2 px-4 py-2 text-sm font-medium text-center rounded-md border border-stone-300 dark:border-stone-700 hover:bg-stone-50 dark:hover:bg-stone-800 transition"
            >
              Download PNG
            </a>
          )}
        </div>

        {statusMessage && (
          <p className="mt-3 text-xs text-center font-medium text-emerald-700 dark:text-emerald-400">
            {statusMessage}
          </p>
        )}
      </div>
    </div>
  );
}

function ShareIcon() {
  return (
    <svg
      xmlns="http://www.w3.org/2000/svg"
      width="15"
      height="15"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="2"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      <path d="M4 12v8a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-8" />
      <polyline points="16 6 12 2 8 6" />
      <line x1="12" y1="2" x2="12" y2="15" />
    </svg>
  );
}

function CloseIcon() {
  return (
    <svg
      xmlns="http://www.w3.org/2000/svg"
      width="18"
      height="18"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="2"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      <line x1="18" y1="6" x2="6" y2="18" />
      <line x1="6" y1="6" x2="18" y2="18" />
    </svg>
  );
}
