"use client";

import { useEffect, useRef, useState } from "react";
import { createClient } from "@/lib/supabase/client";
import { uploadToR2 } from "@/lib/uploadToR2";

// Photo auto-fill: when the person asks for it, upload their photo, have the server read it,
// and pre-fill the form for them to check. Nothing is sent until they ask, and the form
// always still works by hand.

// Big enough to count bags, small enough to upload quickly and be accepted by the model.
const MAX_EDGE = 2048;
const MAX_UNTOUCHED_BYTES = 3 * 1024 * 1024;
// Matches the server's limit on photos per cleanup analysis.
const MAX_PHOTOS = 4;

async function downscale(file: File): Promise<File> {
  try {
    const bitmap = await createImageBitmap(file, { imageOrientation: "from-image" });
    const scale = Math.min(1, MAX_EDGE / Math.max(bitmap.width, bitmap.height));
    if (scale === 1 && file.size <= MAX_UNTOUCHED_BYTES) {
      bitmap.close();
      return file;
    }
    const canvas = document.createElement("canvas");
    canvas.width = Math.round(bitmap.width * scale);
    canvas.height = Math.round(bitmap.height * scale);
    const ctx = canvas.getContext("2d");
    if (!ctx) return file;
    ctx.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
    bitmap.close();
    const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, "image/jpeg", 0.85));
    if (!blob) return file;
    return new File([blob], file.name.replace(/\.[^.]+$/, "") + ".jpg", { type: "image/jpeg" });
  } catch {
    return file;
  }
}

const uploads = new WeakMap<File, Promise<string>>();

function uploadForAnalysis(file: File): Promise<string> {
  let upload = uploads.get(file);
  if (!upload) {
    upload = downscale(file).then((small) => uploadToR2(small));
    uploads.set(file, upload);
    upload.catch(() => uploads.delete(file));
  }
  return upload;
}

// For submit: reuses the upload made for analysis, so a photo is only sent once.
export function uploadedUrl(file: File): Promise<string> {
  return uploads.get(file)?.catch(() => uploadToR2(file)) ?? uploadToR2(file);
}

// A limit was hit. The message comes from the server and is shown as is.
class LimitError extends Error {}

async function visionFetch<T>(path: string, body?: unknown): Promise<T | null> {
  const { data } = await createClient().auth.getSession();
  if (!data.session) return null;
  const res = await fetch(`${process.env.NEXT_PUBLIC_FASTAPI_URL}/api/vision/${path}`, {
    method: body ? "POST" : "GET",
    headers: { "Content-Type": "application/json", Authorization: `Bearer ${data.session.access_token}` },
    body: body ? JSON.stringify(body) : undefined,
  });
  if (res.status === 429) {
    const error = (await res.json().catch(() => null)) as { detail?: string } | null;
    throw new LimitError(error?.detail ?? "You've reached the limit for now. Please fill this in yourself.");
  }
  return res.ok ? ((await res.json()) as T) : null;
}

export type VisionUsage = { limit: number; remaining: number; blocked_message: string | null };

const READ_FAILED = "We couldn't read the photo just now. Fill this in yourself or try again.";

export type CleanupAnalysis = {
  small_bags: number;
  large_bags: number;
  unclear: boolean;
  note: string;
};

export type TrashReportAnalysis = {
  trash_visible: boolean;
  severity: "low" | "medium" | "high" | null;
  note: string;
};

export const analyzeCleanupPhotos = (urls: string[]) =>
  visionFetch<CleanupAnalysis>("cleanup", { photo_urls: urls });

export const analyzeTrashReportPhoto = (urls: string[]) =>
  visionFetch<TrashReportAnalysis>("trash-report", { photo_url: urls[0] });

// `run` reads the current `files` (pass a stable array). A result for photos that have since
// changed is dropped. `enabled` says whether to look up how many reads the person has left.
export function usePhotoAutofill<T>(
  files: File[],
  analyze: (urls: string[]) => Promise<T | null>,
  onResult: (result: T) => void,
  enabled: boolean,
): { reading: boolean; error: string | null; result: T | null; usage: VisionUsage | null; run: () => void } {
  const [state, setState] = useState<{ files: File[]; reading: boolean; error: string | null; result: T | null } | null>(null);
  const [usage, setUsage] = useState<VisionUsage | null>(null);
  // Bumped after each read so the remaining count is looked up again.
  const [readCount, setReadCount] = useState(0);
  const latestFiles = useRef(files);
  useEffect(() => {
    latestFiles.current = files;
  }, [files]);

  useEffect(() => {
    if (!enabled) return;
    let cancelled = false;
    visionFetch<VisionUsage>("usage")
      .then((next) => { if (!cancelled) setUsage(next); })
      .catch(() => {});
    return () => { cancelled = true; };
  }, [enabled, readCount]);

  const run = async () => {
    if (files.length === 0) return;
    setState({ files, reading: true, error: null, result: null });
    let result: T | null = null;
    let error = READ_FAILED;
    try {
      const urls = await Promise.all(files.slice(0, MAX_PHOTOS).map(uploadForAnalysis));
      if (latestFiles.current === files) result = await analyze(urls);
    } catch (e) {
      if (e instanceof LimitError) error = e.message;
    }
    setReadCount((n) => n + 1);
    if (latestFiles.current !== files) return;
    setState({ files, reading: false, error: result ? null : error, result });
    if (result) onResult(result);
  };

  const current = state?.files === files ? state : null;
  return {
    reading: Boolean(current?.reading),
    error: current?.error ?? null,
    result: current?.result ?? null,
    usage,
    run,
  };
}
