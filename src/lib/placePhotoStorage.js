import { supabase, isSupabaseConfigured } from './supabase.js';

export const PLACE_PHOTOS_BUCKET = 'map-place-photos';

const PLACE_PHOTO_STORAGE_URL_REGEX =
  /^https:\/\/[a-z0-9-]+\.supabase\.co\/storage\/v1\/object\/public\/map-place-photos\/([0-9a-f-]+\/[0-9a-f-]+\.(?:jpg|jpeg|webp))$/i;

/**
 * Valida que una URL corresponda exclusivamente al bucket oficial `map-place-photos` del proyecto.
 */
export function isPlacePhotoStorageUrl(url) {
  if (typeof url !== 'string') return false;
  return PLACE_PHOTO_STORAGE_URL_REGEX.test(url.trim());
}

/**
 * Extrae el path relativo `${userId}/${filename}` de una URL de Supabase Storage.
 * Devuelve null para URLs externas o base64 heredados.
 */
export function extractPlacePhotoPath(url) {
  if (typeof url !== 'string') return null;
  const match = url.trim().match(PLACE_PHOTO_STORAGE_URL_REGEX);
  return match ? match[1] : null;
}

function generateUuidV4() {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return crypto.randomUUID().toLowerCase();
  }
  const hex = '0123456789abcdef';
  const seg = (len) =>
    Array.from({ length: len }, () => hex[Math.floor(Math.random() * 16)]).join('');
  return `${seg(8)}-${seg(4)}-4${seg(3)}-${hex[8 + Math.floor(Math.random() * 4)]}${seg(3)}-${seg(12)}`;
}

function canvasToJpegBlob(canvas, quality) {
  return new Promise((resolve, reject) => {
    canvas.toBlob(
      (blob) => {
        if (!blob) {
          reject(new Error('No se pudo procesar la foto seleccionada.'));
          return;
        }
        resolve(blob);
      },
      'image/jpeg',
      quality
    );
  });
}

/**
 * Redimensiona y comprime una foto a máx. 640x640 JPEG (<= 480 KB) lista para subir a Storage.
 */
export function compressPlacePhotoToBlob(file, maxSize = 640, quality = 0.82) {
  return new Promise((resolve, reject) => {
    if (!file) {
      reject(new Error('No se seleccionó ningún archivo de imagen.'));
      return;
    }
    if (file.type && !file.type.startsWith('image/')) {
      reject(new Error('El archivo seleccionado debe ser una imagen (JPG, PNG o WebP).'));
      return;
    }
    if (file.size > 8 * 1024 * 1024) {
      reject(new Error('La imagen pesa más de 8 MB. Elegí una foto más liviana.'));
      return;
    }

    const reader = new FileReader();
    reader.onerror = () => reject(new Error('No se pudo leer la imagen seleccionada.'));
    reader.onload = () => {
      const img = new Image();
      img.onerror = () => reject(new Error('El archivo no es una imagen válida.'));
      img.onload = async () => {
        try {
          const scale = Math.min(1, maxSize / Math.max(img.width, img.height));
          const targetWidth = Math.max(1, Math.round(img.width * scale));
          const targetHeight = Math.max(1, Math.round(img.height * scale));
          const canvas = document.createElement('canvas');
          canvas.width = targetWidth;
          canvas.height = targetHeight;
          const ctx = canvas.getContext('2d');
          ctx.drawImage(img, 0, 0, targetWidth, targetHeight);

          let blob = await canvasToJpegBlob(canvas, quality);
          if (blob.size > 480 * 1024) {
            blob = await canvasToJpegBlob(canvas, 0.65);
          }
          if (blob.size > 480 * 1024) {
            reject(new Error('La foto sigue superando 480 KB luego de comprimirla.'));
            return;
          }

          const previewUrl = URL.createObjectURL(blob);
          resolve({ blob, previewUrl });
        } catch (err) {
          reject(err);
        }
      };
      img.src = reader.result;
    };
    reader.readAsDataURL(file);
  });
}

/**
 * Sube una foto comprimida de lugar al bucket `map-place-photos` y devuelve su URL pública.
 */
export async function uploadPlacePhoto(file, userId) {
  if (!isSupabaseConfigured || !userId) {
    throw new Error('Iniciá sesión para subir fotos de lugares.');
  }
  const { blob, previewUrl } = await compressPlacePhotoToBlob(file);
  try {
    const filePath = `${String(userId).toLowerCase()}/${generateUuidV4()}.jpg`;
    const { error: uploadError } = await supabase.storage
      .from(PLACE_PHOTOS_BUCKET)
      .upload(filePath, blob, {
        contentType: 'image/jpeg',
        cacheControl: '31536000',
        upsert: false,
      });

    if (uploadError) {
      throw uploadError;
    }

    const { data: publicData } = supabase.storage
      .from(PLACE_PHOTOS_BUCKET)
      .getPublicUrl(filePath);

    if (!publicData?.publicUrl) {
      throw new Error('No se pudo obtener la URL pública de la foto.');
    }
    return publicData.publicUrl;
  } finally {
    if (previewUrl) {
      try {
        URL.revokeObjectURL(previewUrl);
      } catch {
        // Ignorar si ya fue revocada
      }
    }
  }
}

/**
 * Elimina en modo best-effort una foto alojada en el bucket `map-place-photos`.
 */
export async function deletePlacePhotoByUrl(url) {
  const filePath = extractPlacePhotoPath(url);
  if (!filePath || !isSupabaseConfigured) return false;
  try {
    const { error } = await supabase.storage.from(PLACE_PHOTOS_BUCKET).remove([filePath]);
    return !error;
  } catch {
    return false;
  }
}
