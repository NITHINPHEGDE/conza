/**
 * utils/cloudinary.js — Cloudinary Image Optimization (Issue #31)
 *
 * Transforms Cloudinary image URLs to use auto-format (WebP/AVIF),
 * automatic quality, and resolution capping for thumbnails and detail views.
 * Preserves original uploaded assets while reducing bandwidth by ~60-80%.
 */

'use strict';

/**
 * Builds an optimized Cloudinary delivery URL.
 * Falls back safely to the original URL if not hosted on Cloudinary.
 *
 * @param {string} url - Original image URL
 * @param {'thumbnail' | 'card' | 'detail' | 'avatar' | object} options - Preset or custom options
 * @returns {string} Optimized image URL
 */
export const getOptimizedImageUrl = (url, options = 'card') => {
  if (!url || typeof url !== 'string') return url;

  // Only transform Cloudinary URLs
  if (!url.includes('res.cloudinary.com') && !url.includes('cloudinary.com')) {
    return url;
  }

  // Already transformed
  if (url.includes('f_auto') || url.includes('q_auto')) {
    return url;
  }

  let transformString = 'f_auto,q_auto';

  if (typeof options === 'string') {
    switch (options) {
      case 'thumbnail':
      case 'avatar':
        transformString = 'w_150,h_150,c_fill,g_face,f_auto,q_auto';
        break;
      case 'card':
        transformString = 'w_350,h_250,c_fill,f_auto,q_auto';
        break;
      case 'detail':
        transformString = 'w_800,c_limit,f_auto,q_auto';
        break;
      default:
        transformString = 'f_auto,q_auto';
    }
  } else if (typeof options === 'object') {
    const parts = [];
    if (options.width) parts.push(`w_${options.width}`);
    if (options.height) parts.push(`h_${options.height}`);
    if (options.mode) parts.push(`c_${options.mode}`);
    parts.push('f_auto,q_auto');
    transformString = parts.join(',');
  }

  // Insert transformation after "/upload/"
  const uploadIndex = url.indexOf('/upload/');
  if (uploadIndex === -1) return url;

  const prefix = url.slice(0, uploadIndex + 8);
  const suffix = url.slice(uploadIndex + 8);

  return `${prefix}${transformString}/${suffix}`;
};

export default getOptimizedImageUrl;

