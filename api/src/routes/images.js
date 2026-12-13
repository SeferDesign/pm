import { decodeImage, imageLimits, newImageToken, parseImageFileName, sniffImage } from '../images.js';
import { fail } from './inputs.js';

export function imagesRoutes({ images, publicApiUrl, v1 }) {
  // POST { data } (the picture, base64; the clients have shrunk it) keeps it and answers with its address, to put in the Markdown.
  // The address is the only secret (a 128-bit token), as with the attachments of any issue tracker, so it needs no sign-in to open:
  // a page, a note on the Mac or another app shows the picture as it is. In the cloud that address is the CDN's; GET /images/<file> is
  // for pictures kept in the database (the local stack).
  v1.post('/images', async (req, res) => {
    const bytes = decodeImage(req.body?.data) || fail(400, 'Send the picture as base64 in `data`');
    if (bytes.length > imageLimits.bytes) fail(413, 'Keep a picture under 5 MB');
    const kind = sniffImage(bytes) || fail(415, 'Pictures can be PNG, JPEG, WebP or GIF');
    const apiUrl = (publicApiUrl || `${req.protocol}://${req.get('host')}`).replace(/\/+$/, '');
    const url = await images.put({ token: newImageToken(), ext: kind.ext, type: kind.type, bytes }, { apiUrl });
    res.status(201).json({ url, content_type: kind.type, bytes: bytes.length });
  });

  v1.get('/images/:file', async (req, res) => {
    const name = parseImageFileName(req.params.file) || fail(404, 'Picture not found');
    const image = await images.get(name.token);
    if (!image) fail(404, 'Picture not found');
    res.set({ 'Content-Type': image.content_type, 'Cache-Control': 'public, max-age=31536000, immutable' });
    res.send(image.data);
  });
}
