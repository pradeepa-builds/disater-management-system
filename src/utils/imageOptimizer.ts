export const MAX_UPLOAD_BYTES = 18 * 1024 * 1024;
export const MAX_IMAGE_DIMENSION = 1600;
export const JPEG_EXPORT_QUALITY = 0.85;

export interface PreparedImagePayload {
  fileName: string;
  mimeType: "image/jpeg" | "image/png";
  fileSizeLabel: string;
  optimizationNote?: string;
  dimensions: string;
  previewDataUrl: string;
  imageBase64: string;
}

export function formatByteSize(bytes: number): string {
  const kb = bytes / 1024;
  return kb >= 1024 ? `${(kb / 1024).toFixed(1)} MB` : `${Math.max(1, Math.round(kb))} KB`;
}

export function estimateDataUrlBytes(dataUrl: string): number {
  const base64Part = dataUrl.includes(",") ? dataUrl.split(",")[1] : dataUrl;
  return Math.floor((base64Part.length * 3) / 4);
}

export function computeTargetDimensions(
  width: number,
  height: number,
  maxDimension: number = MAX_IMAGE_DIMENSION
): { width: number; height: number; resized: boolean } {
  if (width <= maxDimension && height <= maxDimension) {
    return { width, height, resized: false };
  }
  const scale = maxDimension / Math.max(width, height);
  return {
    width: Math.max(1, Math.round(width * scale)),
    height: Math.max(1, Math.round(height * scale)),
    resized: true,
  };
}

export function validateCoordinateInputs(
  latText: string,
  lngText: string
): { coordinates?: { lat: number; lng: number }; error?: string } {
  const trimmedLat = latText.trim();
  const trimmedLng = lngText.trim();
  if (!trimmedLat && !trimmedLng) {
    return {};
  }
  if (!trimmedLat || !trimmedLng) {
    return {
      error: "Please provide both Latitude and Longitude, or leave both blank.",
    };
  }
  const lat = Number(trimmedLat);
  const lng = Number(trimmedLng);
  if (
    !Number.isFinite(lat) ||
    !Number.isFinite(lng) ||
    lat < -90 ||
    lat > 90 ||
    lng < -180 ||
    lng > 180
  ) {
    return {
      error: "Coordinates must be valid numbers (Lat -90..90, Lng -180..180).",
    };
  }
  return { coordinates: { lat, lng } };
}

export async function prepareDisasterImage(file: File): Promise<PreparedImagePayload> {
  if (file.type !== "image/jpeg" && file.type !== "image/png") {
    throw new Error(
      "Unsupported file format. Please upload a JPG (.jpg/.jpeg) or PNG (.png) image."
    );
  }

  if (file.size === 0) {
    throw new Error("Selected image file is empty. Please choose a valid JPG or PNG.");
  }

  if (file.size > MAX_UPLOAD_BYTES) {
    throw new Error("Image exceeds 18 MB limit. Please choose a smaller file.");
  }

  const rawDataUrl = await new Promise<string>((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result || ""));
    reader.onerror = () => reject(new Error("Could not read image file."));
    reader.readAsDataURL(file);
  });

  const img = await new Promise<HTMLImageElement>((resolve, reject) => {
    const el = new Image();
    el.onload = () => resolve(el);
    el.onerror = () =>
      reject(new Error("Could not decode image file. Please select a valid JPG or PNG."));
    el.src = rawDataUrl;
  });

  const target = computeTargetDimensions(img.naturalWidth, img.naturalHeight);
  const shouldCompress = target.resized || file.size > 900 * 1024;

  let finalDataUrl = rawDataUrl;
  let finalMime: "image/jpeg" | "image/png" = file.type;
  let optimizationNote: string | undefined;

  if (shouldCompress && typeof document !== "undefined") {
    const canvas = document.createElement("canvas");
    canvas.width = target.width;
    canvas.height = target.height;
    const ctx = canvas.getContext("2d");
    if (ctx) {
      ctx.drawImage(img, 0, 0, target.width, target.height);
      const candidateMime: "image/jpeg" | "image/png" =
        file.type === "image/png" && !target.resized && file.size <= 1.5 * 1024 * 1024
          ? "image/png"
          : "image/jpeg";
      const candidateUrl =
        candidateMime === "image/jpeg"
          ? canvas.toDataURL("image/jpeg", JPEG_EXPORT_QUALITY)
          : canvas.toDataURL("image/png");

      if (estimateDataUrlBytes(candidateUrl) < estimateDataUrlBytes(rawDataUrl)) {
        finalDataUrl = candidateUrl;
        finalMime = candidateMime;
        optimizationNote = `Optimized from ${formatByteSize(file.size)}`;
      }
    }
  }

  const finalBytes = estimateDataUrlBytes(finalDataUrl);

  return {
    fileName: file.name,
    mimeType: finalMime,
    fileSizeLabel: formatByteSize(finalBytes),
    optimizationNote,
    dimensions: `${target.width} × ${target.height}px`,
    previewDataUrl: finalDataUrl,
    imageBase64: finalDataUrl,
  };
}
