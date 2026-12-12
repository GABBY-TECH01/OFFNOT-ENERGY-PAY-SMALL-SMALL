import { supabase } from '../lib/supabase';

export type OffnotStorageBucket = 'product-images' | 'package-images' | 'brand-assets';

const MAX_INPUT_IMAGE_BYTES = 10 * 1024 * 1024;
const ALLOWED_RASTER_MIME_TYPES = new Set([
  'image/jpeg',
  'image/jpg',
  'image/png',
  'image/webp',
  'image/gif',
]);
const ALLOWED_EXTENSIONS = new Set(['jpg', 'jpeg', 'png', 'webp', 'gif']);

export interface OptimizeImageOptions {
  maxWidth?: number;
  maxHeight?: number;
  quality?: number;
  preferPng?: boolean;
  squareWhiteCanvas?: boolean;
  roundedAppIcon?: boolean;
}

export function validateImageUploadFile(file: File): void {
  const mime = (file.type || '').toLowerCase();
  const ext = (file.name.split('.').pop() || '').toLowerCase();
  if (
    !ALLOWED_RASTER_MIME_TYPES.has(mime) ||
    !ALLOWED_EXTENSIONS.has(ext) ||
    mime.includes('svg') ||
    ext === 'svg' ||
    ext === 'html' ||
    ext === 'htm'
  ) {
    throw new Error('Only JPG, PNG, WebP, or GIF image files are allowed.');
  }
  if (file.size <= 0 || file.size > MAX_INPUT_IMAGE_BYTES) {
    throw new Error('Image file must be between 1 byte and 10 MB.');
  }
}

function encodeOptimizedCanvas(
  canvas: HTMLCanvasElement,
  quality: number,
  preferPng: boolean
): { dataUrl: string; mimeType: 'image/webp' | 'image/png' | 'image/jpeg' } {
  if (preferPng) {
    const webp = canvas.toDataURL('image/webp', quality);
    if (webp.startsWith('data:image/webp')) {
      return { dataUrl: webp, mimeType: 'image/webp' };
    }
    return { dataUrl: canvas.toDataURL('image/png'), mimeType: 'image/png' };
  }
  const webp = canvas.toDataURL('image/webp', quality);
  if (webp.startsWith('data:image/webp')) {
    return { dataUrl: webp, mimeType: 'image/webp' };
  }
  return { dataUrl: canvas.toDataURL('image/jpeg', quality), mimeType: 'image/jpeg' };
}

/**
 * Strips EXIF metadata, optimizes image dimensions in-browser, and produces a clean WebP/PNG/JPEG base64 payload.
 */
export async function optimizeImageForUpload(
  file: File,
  options: OptimizeImageOptions = {}
): Promise<{ dataUrl: string; mimeType: 'image/webp' | 'image/png' | 'image/jpeg' }> {
  validateImageUploadFile(file);

  const maxWidth = options.maxWidth ?? 1200;
  const maxHeight = options.maxHeight ?? 1200;
  const startQuality = options.quality ?? 0.86;
  const preferPng = Boolean(options.preferPng);

  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onerror = () => reject(new Error('Failed to read selected image file.'));
    reader.onload = () => {
      const rawDataUrl = String(reader.result || '');
      const img = new Image();
      img.onerror = () => reject(new Error('Invalid or corrupted image file.'));
      img.onload = () => {
        const canvas = document.createElement('canvas');
        const ctx = canvas.getContext('2d');
        if (!ctx) {
          reject(new Error('Browser image processor unavailable.'));
          return;
        }

        if (options.roundedAppIcon) {
          const size = Math.min(maxWidth, maxHeight, 512);
          canvas.width = size;
          canvas.height = size;
          const rx = Math.round(size * 0.22);
          ctx.clearRect(0, 0, size, size);
          ctx.save();
          ctx.beginPath();
          ctx.moveTo(rx, 0);
          ctx.lineTo(size - rx, 0);
          ctx.quadraticCurveTo(size, 0, size, rx);
          ctx.lineTo(size, size - rx);
          ctx.quadraticCurveTo(size, size, size - rx, size);
          ctx.lineTo(rx, size);
          ctx.quadraticCurveTo(0, size, 0, size - rx);
          ctx.lineTo(0, rx);
          ctx.quadraticCurveTo(0, 0, rx, 0);
          ctx.closePath();
          ctx.clip();
          ctx.fillStyle = '#ffffff';
          ctx.fillRect(0, 0, size, size);
          const pad = Math.round(size * 0.08);
          const maxInner = size - pad * 2;
          const scale = Math.min(maxInner / img.width, maxInner / img.height);
          const drawW = Math.max(1, Math.round(img.width * scale));
          const drawH = Math.max(1, Math.round(img.height * scale));
          ctx.imageSmoothingEnabled = true;
          ctx.imageSmoothingQuality = 'high';
          ctx.drawImage(
            img,
            Math.round((size - drawW) / 2),
            Math.round((size - drawH) / 2),
            drawW,
            drawH
          );
          ctx.restore();
          resolve(encodeOptimizedCanvas(canvas, 0.9, true));
          return;
        }

        if (options.squareWhiteCanvas) {
          const size = Math.min(maxWidth, maxHeight, 600);
          canvas.width = size;
          canvas.height = size;
          ctx.fillStyle = '#ffffff';
          ctx.fillRect(0, 0, size, size);
          const pad = Math.round(size * 0.06);
          const maxInner = size - pad * 2;
          const scale = Math.min(maxInner / img.width, maxInner / img.height);
          const drawW = Math.max(1, Math.round(img.width * scale));
          const drawH = Math.max(1, Math.round(img.height * scale));
          ctx.imageSmoothingEnabled = true;
          ctx.imageSmoothingQuality = 'high';
          ctx.drawImage(
            img,
            Math.round((size - drawW) / 2),
            Math.round((size - drawH) / 2),
            drawW,
            drawH
          );
          resolve(encodeOptimizedCanvas(canvas, startQuality, preferPng));
          return;
        }

        let targetW = img.width;
        let targetH = img.height;
        if (targetW > maxWidth || targetH > maxHeight) {
          const scale = Math.min(maxWidth / targetW, maxHeight / targetH);
          targetW = Math.max(1, Math.round(targetW * scale));
          targetH = Math.max(1, Math.round(targetH * scale));
        }

        let quality = startQuality;
        for (let attempt = 0; attempt < 5; attempt++) {
          canvas.width = Math.max(1, targetW);
          canvas.height = Math.max(1, targetH);
          ctx.imageSmoothingEnabled = true;
          ctx.imageSmoothingQuality = 'high';
          ctx.clearRect(0, 0, canvas.width, canvas.height);
          ctx.drawImage(img, 0, 0, canvas.width, canvas.height);

          const encoded = encodeOptimizedCanvas(canvas, quality, preferPng && attempt === 0);
          if (encoded.dataUrl.length <= 2_400_000 || attempt === 4) {
            resolve(encoded);
            return;
          }
          quality = Math.max(0.55, quality - 0.1);
          targetW = Math.max(320, Math.round(targetW * 0.85));
          targetH = Math.max(320, Math.round(targetH * 0.85));
        }
      };
      img.src = rawDataUrl;
    };
    reader.readAsDataURL(file);
  });
}

async function getActiveSessionAccessToken(): Promise<string> {
  if (!supabase) {
    throw new Error('Authentication session is unavailable.');
  }
  const { data } = await supabase.auth.getSession();
  const token = data.session?.access_token?.trim();
  if (!token) {
    throw new Error('Your staff session expired. Please sign in again before uploading images.');
  }
  return token;
}

/**
 * Optimizes an image in browser and uploads it to Supabase Storage via the authenticated
 * backend endpoint (with server-side magic-byte inspection). Returns the permanent public CDN URL.
 */
export async function uploadImageToOffnotStorage(
  file: File,
  options: OptimizeImageOptions & {
    bucket: OffnotStorageBucket;
    folder?: string;
    replaceUrl?: string;
  }
): Promise<string> {
  const token = await getActiveSessionAccessToken();
  const { dataUrl, mimeType } = await optimizeImageForUpload(file, options);

  const resp = await fetch('/api/admin/storage/upload', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${token}`,
    },
    body: JSON.stringify({
      bucket: options.bucket,
      folder: options.folder || 'catalog',
      fileName: file.name,
      mimeType,
      dataUrl,
      ...(options.replaceUrl ? { replaceUrl: options.replaceUrl } : {}),
    }),
  });

  const json = (await resp.json().catch(() => ({}))) as {
    publicUrl?: string;
    message?: string;
    error?: string;
  };
  if (!resp.ok || !json.publicUrl) {
    throw new Error(json.message || 'Unable to upload image to OFFNOT ENERGY storage.');
  }
  return json.publicUrl;
}

export async function deleteImageFromOffnotStorage(
  bucket: OffnotStorageBucket,
  publicUrl: string
): Promise<void> {
  if (!publicUrl || !publicUrl.includes(`/storage/v1/object/public/${bucket}/`)) {
    return;
  }
  try {
    const token = await getActiveSessionAccessToken();
    await fetch('/api/admin/storage/delete', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${token}`,
      },
      body: JSON.stringify({ bucket, publicUrl }),
    });
  } catch {
    // Non-blocking cleanup
  }
}
