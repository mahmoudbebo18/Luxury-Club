// Admin image uploads (activity covers, coupon images, service photos, email images) to the public "media" bucket.
// Photos from a phone are several MB: they are resized and re-encoded as WebP in the browser first.
import { supabase } from '../../lib/supabase';

const MAX_SIDE = 1600;

export type ImageFolder = 'activities' | 'coupons' | 'services' | 'emails';

// Activity covers and campaign images go out in emails, and Outlook can't show WebP: those are saved as JPEG.
async function compress(file: File, type: 'image/webp' | 'image/jpeg'): Promise<Blob> {
  const bitmap = await createImageBitmap(file);
  const scale = Math.min(1, MAX_SIDE / Math.max(bitmap.width, bitmap.height));
  const canvas = document.createElement('canvas');
  canvas.width = Math.round(bitmap.width * scale);
  canvas.height = Math.round(bitmap.height * scale);
  const ctx = canvas.getContext('2d')!;
  if (type === 'image/jpeg') {
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(0, 0, canvas.width, canvas.height);
  }
  ctx.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
  bitmap.close();
  const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, type, 0.82));
  // Very old Safari can't encode WebP: keep the original if it is small enough for the bucket.
  if (!blob || blob.type !== type) return file;
  return blob;
}

/** Uploads an image and returns its public URL. */
export async function uploadImage(file: File, folder: ImageFolder) {
  if (!/^image\/(jpeg|png|webp)$/.test(file.type)) throw new Error('type');
  const blob = await compress(file, folder === 'activities' || folder === 'emails' ? 'image/jpeg' : 'image/webp');
  if (blob.size > 5 * 1024 * 1024) throw new Error('size');
  const ext = blob.type.split('/')[1];
  const path = `${folder}/${crypto.randomUUID()}.${ext}`;
  const { error } = await supabase.storage.from('media').upload(path, blob, { contentType: blob.type, cacheControl: '31536000' });
  if (error) throw error;
  return supabase.storage.from('media').getPublicUrl(path).data.publicUrl;
}

/** Best-effort removal of an image that was replaced (only files in our bucket). */
export async function removeImage(url: string | null | undefined) {
  const marker = '/storage/v1/object/public/media/';
  if (!url || !url.includes(marker)) return;
  await supabase.storage.from('media').remove([url.split(marker)[1]]);
}
