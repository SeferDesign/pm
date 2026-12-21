// Pictures in Markdown: shrunk in the browser, kept by the API (api/src/images.js) and written into the text as an address.
import { apiFetch, browserApiBaseUrl } from './client-api.js';

// The longest side a pasted picture keeps. A screenshot of a whole screen is readable at this size and a fraction of the bytes.
export const longestSide = 1600;
const quality = 0.82;

const imageAddress = /\.(?:png|jpe?g|gif|webp|avif|bmp|svg)$/i;

/** Whether this address (as written in Markdown) is a picture we can show: a web address that ends like one, or one of pm's own. */
export function isImageUrl(href) {
  if (typeof href !== 'string' || !/^https?:\/\//i.test(href)) return false;
  try {
    return imageAddress.test(new URL(href).pathname);
  } catch {
    return false;
  }
}

const linearUploads = 'uploads.linear.app';

/**
 * What to put in an <img> for this picture. Linear keeps the pictures of its issues private (an <img> at uploads.linear.app shows only
 * where you are signed in to Linear, and not at all in the apps), so those go through the API, which reads them with your connected
 * Linear account. The text keeps Linear's address; only what is drawn changes.
 */
export function displaySrc(src) {
  try {
    const url = new URL(src);
    if (url.protocol === 'https:' && url.hostname === linearUploads) return `${browserApiBaseUrl}/linear-images?url=${encodeURIComponent(src)}`;
  } catch {
    // not an address: shown as it is
  }
  return src;
}

/**
 * What to put in an <img> for the picture of a link's card (its Open Graph image): the API reads it from the site and remembers it for a
 * few hours (nothing is kept), so the page does not hand the visitor's address to every site a task links to, and a site that refuses
 * other sites' pages still shows its picture.
 */
export const linkImageSrc = (address) => `${browserApiBaseUrl}/link-images?url=${encodeURIComponent(address)}`;

/** The site a web address is on, without a leading `www.`; the address itself when it cannot be read. */
export function hostOf(address) {
  try {
    return new URL(address).hostname.replace(/^www\./, '');
  } catch {
    return String(address || '');
  }
}

/** The picture to show after stepping `delta` from `index` among `count`: it stops at the first and the last. */
export const stepIndex = (index, count, delta) => Math.min(Math.max(index + delta, 0), Math.max(count - 1, 0));

/** The size to draw a picture at so neither side passes `limit`: never larger than it is. */
export function fitWithin(width, height, limit = longestSide) {
  const scale = Math.min(1, limit / Math.max(width, height));
  return { width: Math.max(1, Math.round(width * scale)), height: Math.max(1, Math.round(height * scale)) };
}

/** The pictures in what was pasted or dropped (a clipboard's or drag's `items`/`files`), in order. */
export function imageFilesOf(transfer) {
  const files = transfer?.files?.length ? [...transfer.files] : [...(transfer?.items || [])].filter((item) => item.kind === 'file').map((item) => item.getAsFile());
  return files.filter((file) => file && /^image\//.test(file.type));
}

/** The line a picture is written as while it uploads, and as when it has. */
export const uploadingMarkdown = (number) => `![Uploading image ${number}…]()`;
export const imageMarkdown = (url) => `![image](${url})`;

const encode = (canvas, type) => new Promise((resolve) => canvas.toBlob(resolve, type, quality));

/**
 * The picture as a smaller one: scaled to `longestSide`, as WebP (JPEG where the browser cannot write WebP). A GIF is left alone
 * (it may move), and so is any picture that is already smaller than what this would make.
 */
export async function shrinkImage(file) {
  if (file.type === 'image/gif') return file;
  let bitmap;
  try {
    bitmap = await createImageBitmap(file);
  } catch {
    throw new Error('This picture could not be read');
  }
  try {
    const { width, height } = fitWithin(bitmap.width, bitmap.height);
    const canvas = document.createElement('canvas');
    canvas.width = width;
    canvas.height = height;
    const context = canvas.getContext('2d');
    context.drawImage(bitmap, 0, 0, width, height);
    let blob = await encode(canvas, 'image/webp');
    if (blob?.type !== 'image/webp') {
      // No WebP here (Safari): JPEG has no transparency, so what was clear goes white.
      context.globalCompositeOperation = 'destination-over';
      // eslint-disable-next-line brand/no-color-literals -- the pixels of an image file: transparency becomes white in a JPEG, whatever the theme
      context.fillStyle = '#fff';
      context.fillRect(0, 0, width, height);
      blob = await encode(canvas, 'image/jpeg');
    }
    const resized = width !== bitmap.width || height !== bitmap.height;
    const keepsOriginal = !resized && /^image\/(png|jpeg|webp)$/.test(file.type) && file.size <= (blob?.size ?? Infinity);
    return keepsOriginal || !blob ? file : blob;
  } finally {
    bitmap.close?.();
  }
}

const toBase64 = (blob) => new Promise((resolve, reject) => {
  const reader = new FileReader();
  reader.onload = () => resolve(String(reader.result).split(',')[1] || '');
  reader.onerror = () => reject(new Error('This picture could not be read'));
  reader.readAsDataURL(blob);
});

/** Shrinks the picture and has pm keep it; resolves to its address, for the Markdown. */
export async function uploadImage(file) {
  const small = await shrinkImage(file);
  const saved = await apiFetch('/images', { method: 'POST', body: { data: await toBase64(small) } });
  return saved.url;
}
