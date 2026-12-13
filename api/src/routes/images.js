import { decodeImage, imageFileName, imageLimits, newImageToken, parseImageFileName, sniffImage } from '../images.js';
import { fail } from './inputs.js';

export function imagesRoutes({ publicApiUrl, store, v1 }) {
  // POST { data } (the picture, base64; the clients have shrunk it) keeps it and answers with its address, to put in the Markdown.
  // GET /images/<token>.<ext> is open: the 128-bit token is the secret, as with the pictures of any issue tracker, so an <img> in a page,
  // a note on the Mac or another app shows it without signing in.
  v1.post('/images', async (req, res) => {
    const bytes = decodeImage(req.body?.data) || fail(400, 'Send the picture as base64 in `data`');
    if (bytes.length > imageLimits.bytes) fail(413, 'Keep a picture under 5 MB');
    const kind = sniffImage(bytes) || fail(415, 'Pictures can be PNG, JPEG, WebP or GIF');
    const token = newImageToken();
    await store.createImage({ token, content_type: kind.type, data: bytes });
    const base = (publicApiUrl || `${req.protocol}://${req.get('host')}`).replace(/\/+$/, '');
    res.status(201).json({ url: `${base}/v1/images/${imageFileName(token, kind.ext)}`, content_type: kind.type, bytes: bytes.length });
  });

  v1.get('/images/:file', async (req, res) => {
    const name = parseImageFileName(req.params.file) || fail(404, 'Picture not found');
    const image = await store.getImage(name.token);
    if (!image) fail(404, 'Picture not found');
    res.set({ 'Content-Type': image.content_type, 'Cache-Control': 'public, max-age=31536000, immutable' });
    res.send(image.data);
  });
}
