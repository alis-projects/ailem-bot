import { supabase } from '../../lib/supabase';
import {
  imageTypeForExtension,
  validateImageFile,
  IMAGE_UPLOAD_RULES
} from '../../utils/validation';

// ============================================
// STORAGE API (Image Upload)
// ============================================

// Extract storage path from full Supabase URL
// e.g. "https://xxx.supabase.co/storage/v1/object/public/product-images/products/123.jpg" → "products/123.jpg"
export const extractStoragePath = (url) => {
  if (!url) return null;
  const marker = '/product-images/';
  const idx = url.indexOf(marker);
  if (idx === -1) return null;
  return url.substring(idx + marker.length);
};

// Like extractStoragePath, but only for objects in THIS project's public
// product-images bucket. Foreign URLs that merely contain "/product-images/"
// return null so they are never deleted.
export const extractOwnedStoragePath = (url, bucket = 'product-images') => {
  const base = (process.env.NEXT_PUBLIC_SUPABASE_URL || '').replace(/\/+$/, '');
  if (!url || !base) return null;
  const prefix = `${base}/storage/v1/object/public/${bucket}/`;
  if (!url.startsWith(prefix)) return null;
  let path;
  try {
    path = decodeURIComponent(url.slice(prefix.length).split(/[?#]/)[0]);
  } catch {
    return null; // malformed encoding: never treat as ours
  }
  if (!path || path.split('/').includes('..')) return null;
  return path;
};

export const storageAPI = {
  // Upload image to Supabase Storage. `rules` = { types, maxBytes } (see IMAGE_UPLOAD_RULES)
  async uploadImage(file, folder = 'products', bucket = 'product-images', rules = IMAGE_UPLOAD_RULES.default) {
    validateImageFile(file, rules);
    try {
      // Generate unique filename
      const fileExt = file.name.split('.').pop().toLowerCase();
      const fileName = `${folder}/${Date.now()}-${Math.random().toString(36).substring(7)}.${fileExt}`;

      console.log(`📤 Uploading to Supabase Storage: ${bucket}/${fileName}`);
      console.log(`📄 File type: ${file.type}, Extension: ${fileExt}`);

      // Content type = what validateImageFile accepted: some browsers report
      // an empty type (e.g. HEIC), then the extension decides. An empty type
      // would be refused by the bucket's allowed_mime_types
      // (restrict-product-images-bucket.sql).
      const contentType = fileExt === 'svg' ? 'image/svg+xml' : (file.type || imageTypeForExtension(fileExt));

      // Upload file
      const { data, error } = await supabase.storage
        .from(bucket)
        .upload(fileName, file, {
          cacheControl: '3600',
          upsert: false,
          contentType: contentType
        });

      if (error) {
        console.error('❌ Supabase upload error:', error);
        console.error('Error details:', {
          message: error.message,
          statusCode: error.statusCode,
          error: error.error
        });
        // Provide user-friendly error messages
        if (error.message?.includes('Bucket not found')) {
          throw new Error('Storage bucket not configured. Please create "product-images" bucket in Supabase.');
        }
        if (error.message?.includes('not allowed') || error.statusCode === 403) {
          throw new Error('Storage permission denied. Check Supabase storage policies.');
        }
        if (error.message?.includes('JWT') || error.message?.includes('token')) {
          throw new Error('Session expired. Please refresh the page.');
        }
        throw new Error(error.message || 'Upload failed');
      }

      // Get public URL
      const { data: { publicUrl } } = supabase.storage
        .from(bucket)
        .getPublicUrl(fileName);

      console.log('✅ Image uploaded successfully:', publicUrl);

      return {
        path: fileName,
        url: publicUrl,
        bucket: bucket
      };
    } catch (err) {
      console.error('❌ Failed to upload image:', err);
      throw err;
    }
  },

  // Upload product image to public bucket
  async uploadProductImage(file, rules) {
    return await this.uploadImage(file, 'products', 'product-images', rules);
  },

  // Category images go to their own folder with stricter rules
  async uploadCategoryImage(file) {
    return await this.uploadImage(file, 'categories', 'product-images', IMAGE_UPLOAD_RULES.category);
  },

  // Reference status of a storage URL by canonical object identity
  // (bucket + decoded path; query strings/encodings ignored), checked in the
  // database (storage_reference_status RPC). Returns
  // { status: 'referenced' | 'unreferenced' | 'unknown', bucket, path }.
  // Any error or unexpected answer is 'unknown' — never 'unreferenced'.
  async referenceStatus(url) {
    try {
      const { data, error } = await supabase.rpc('storage_reference_status', { p_url: url });
      if (error || !data || !['referenced', 'unreferenced', 'unknown'].includes(data.status)) {
        return { status: 'unknown', bucket: null, path: null };
      }
      return { status: data.status, bucket: data.bucket ?? null, path: data.path ?? null };
    } catch {
      return { status: 'unknown', bucket: null, path: null };
    }
  },

  // Delete image from Supabase Storage
  async deleteImage(path) {
    try {
      console.log('🗑️ Deleting image from Supabase Storage:', path);

      const { data, error } = await supabase.storage
        .from('product-images')
        .remove([path]);

      if (error) throw error;
      // Storage reports success with an empty list when nothing was removed
      // (object missing, or refused by a storage policy)
      if (Array.isArray(data) && data.length === 0) {
        throw Object.assign(new Error('Rasm o\'chirilmadi'), { code: 'storage_not_removed' });
      }

      console.log('✅ Image deleted successfully');
    } catch (err) {
      console.error('❌ Failed to delete image:', err);
      throw err;
    }
  },
};
