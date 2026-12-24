"use client";

import { useEffect, useRef, useState } from "react";
import { Camera, ImagePlus, Loader2, RotateCcw, Trash2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { cloudinaryVariant } from "@/lib/cloudinary-url";
import { formatBytes } from "@/lib/format";

// 4 MB: Vercel refuses request bodies over 4.5 MB (form + photo). Must match lib/cloudinary.ts.
const MAX_BYTES = 4 * 1024 * 1024;
const TYPES = ["image/jpeg", "image/png", "image/webp"];
const MAX_DIMENSION = 1600; // same limit Cloudinary applies on upload
const RECOMPRESS_ABOVE = 1.5 * 1024 * 1024;

/**
 * Phone camera photos are often 3-8 MB: slow on mobile data and over the
 * 4 MB limit. Before upload, scale large photos down to 1600 px and re-encode
 * big files as JPEG in the browser. Small images are sent unchanged. The
 * server still validates whatever arrives.
 */
async function prepareForUpload(file: File): Promise<File> {
  let bitmap: ImageBitmap;
  try {
    bitmap = await createImageBitmap(file);
  } catch {
    return file; // not decodable here; let the server decide
  }
  const scale = Math.min(1, MAX_DIMENSION / Math.max(bitmap.width, bitmap.height));
  if (scale === 1 && file.size <= RECOMPRESS_ABOVE) {
    bitmap.close();
    return file;
  }
  const canvas = document.createElement("canvas");
  canvas.width = Math.round(bitmap.width * scale);
  canvas.height = Math.round(bitmap.height * scale);
  const context = canvas.getContext("2d");
  if (!context) {
    bitmap.close();
    return file;
  }
  context.fillStyle = "#ffffff"; // JPEG has no transparency
  context.fillRect(0, 0, canvas.width, canvas.height);
  context.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
  bitmap.close();
  const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, "image/jpeg", 0.85));
  if (!blob || (scale === 1 && blob.size >= file.size)) return file;
  return new File([blob], file.name.replace(/\.[^.]+$/, "") + ".jpg", { type: "image/jpeg", lastModified: Date.now() });
}

/**
 * Image picker with preview. The chosen (possibly resized) file is uploaded
 * to Cloudinary by the Server Action when the form is saved.
 */
export function ImageField({
  id,
  currentUrl,
  error,
  label = "Product image",
  logo = false,
}: {
  id: string;
  currentUrl: string | null;
  error?: string;
  label?: string;
  /** A logo: shown whole (not cropped) and no camera button. */
  logo?: boolean;
}) {
  const inputRef = useRef<HTMLInputElement>(null);
  const [preview, setPreview] = useState<string | null>(null);
  const [removed, setRemoved] = useState(false);
  const [clientError, setClientError] = useState<string | null>(null);
  const [note, setNote] = useState<string | null>(null);
  const [processing, setProcessing] = useState(false);

  useEffect(() => () => {
    if (preview) URL.revokeObjectURL(preview);
  }, [preview]);

  const resetInput = () => {
    if (inputRef.current) inputRef.current.value = "";
  };

  const choose = async (file: File | undefined) => {
    setClientError(null);
    setNote(null);
    if (!file) return;
    if (!TYPES.includes(file.type)) {
      setClientError("Use a JPEG, PNG or WebP image.");
      resetInput();
      return;
    }
    setProcessing(true);
    const prepared = await prepareForUpload(file);
    setProcessing(false);
    if (prepared.size > MAX_BYTES) {
      setClientError("Image must be 4 MB or smaller.");
      resetInput();
      return;
    }
    if (prepared !== file && inputRef.current) {
      // Swap the resized file into the input so the form submits it.
      const transfer = new DataTransfer();
      transfer.items.add(prepared);
      inputRef.current.files = transfer.files;
      setNote(`Resized for upload: ${formatBytes(file.size)} → ${formatBytes(prepared.size)}`);
    }
    setPreview(URL.createObjectURL(prepared));
    setRemoved(false);
  };

  const clearSelection = () => {
    setPreview(null);
    setClientError(null);
    setNote(null);
    resetInput();
  };

  const shown = preview ?? (!removed && currentUrl ? cloudinaryVariant(currentUrl, { width: 160, height: 160, crop: logo ? "fit" : "fill" }) : null);
  const message = clientError ?? error;
  const errorId = `${id}-error`;


  // "capture" opens the camera on phones; the gallery picker omits it. The
  // server checks the real file format either way.
  const openPicker = (source: "gallery" | "camera") => {
    const input = inputRef.current;
    if (!input) return;
    if (source === "camera") {
      input.setAttribute("capture", "environment");
      input.accept = "image/*";
    } else {
      input.removeAttribute("capture");
      input.accept = TYPES.join(",");
    }
    input.click();
  };
  return (
    <div className="flex flex-col gap-3 sm:col-span-2">
      <div className="flex flex-wrap items-start gap-4">
        <div className="flex size-32 shrink-0 items-center justify-center overflow-hidden rounded-xl border bg-muted text-muted-foreground">
          {processing ? (
            <Loader2 className="size-6 animate-spin" aria-label="Preparing image" />
          ) : shown ? (
            // eslint-disable-next-line @next/next/no-img-element -- local blob preview / Cloudinary-sized URL
            <img src={shown} alt={`${label} preview`} className={logo ? "size-full bg-white object-contain p-2" : "size-full object-cover"} data-testid="image-preview" />
          ) : (
            <ImagePlus className="size-8" aria-hidden />
          )}
        </div>
        <div className="flex flex-col gap-2">
          <div className="flex flex-wrap gap-2">
            <Button type="button" variant="outline" size="sm" onClick={() => openPicker("gallery")} disabled={processing}>
              <ImagePlus aria-hidden />
              {shown ? "Replace image" : "Choose image"}
            </Button>
            {/* Phones and tablets (and the Android app): the camera opens directly. Needs no
                app permission: the system camera app takes the photo. */}
            {!logo && (
              <Button type="button" variant="outline" size="sm" className="hidden pointer-coarse:inline-flex" onClick={() => openPicker("camera")} disabled={processing}>
                <Camera aria-hidden />
                Take photo
              </Button>
            )}
            {preview && (
              <Button type="button" variant="ghost" size="sm" onClick={clearSelection}>
                <RotateCcw aria-hidden />
                {currentUrl && !removed ? "Keep current image" : "Clear selection"}
              </Button>
            )}
            {!preview && currentUrl && !removed && (
              <Button type="button" variant="ghost" size="sm" onClick={() => setRemoved(true)}>
                <Trash2 aria-hidden />
                Remove image
              </Button>
            )}
            {!preview && removed && (
              <Button type="button" variant="ghost" size="sm" onClick={() => setRemoved(false)}>
                <RotateCcw aria-hidden />
                Undo remove
              </Button>
            )}
          </div>
          <p className="text-xs text-muted-foreground">
            {logo ? "JPEG, PNG or WebP; a square or wide logo on a white or transparent background prints best." : "JPEG, PNG or WebP. Large photos are resized automatically."}{" "}
            {removed && !preview ? "The current image will be removed when you save." : "Uploaded when you save."}
          </p>
          {note && (
            <p className="text-xs text-muted-foreground" data-testid="image-note">
              {note}
            </p>
          )}
          {message && (
            <p id={errorId} className="text-sm text-destructive" role="alert">
              {message}
            </p>
          )}
        </div>
      </div>
      <input
        ref={inputRef}
        id={id}
        name="image"
        type="file"
        accept={TYPES.join(",")}
        className="sr-only"
        aria-label={label}
        aria-invalid={message ? true : undefined}
        aria-describedby={message ? errorId : undefined}
        onChange={(event) => void choose(event.target.files?.[0])}
      />
      {removed && !preview && <input type="hidden" name="removeImage" value="on" />}
    </div>
  );
}
