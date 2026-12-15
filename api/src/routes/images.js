import { decodeImage, imageLimits, newImageToken, parseImageFileName, sniffImage } from '../images.js';
import { readWithCredentials } from '../accounts.js';
import { fetchGithubImage, githubImageUrl } from '../github-images.js';
import { fetchLinearImage, linearUploadUrl } from '../linear-images.js';
import { linearAuthorization } from '../sources/linear.js';
import { fail } from './inputs.js';

export function imagesRoutes({ credentialsNow, fetch, images, publicApiUrl, v1 }) {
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

  // A picture in Linear's own storage (uploads.linear.app), read with the connected Linear account's token, for the signed-in person.
  // The address stays as Linear wrote it in the text; the clients ask for it through here when they show it (signed in, so a web <img>
  // goes through the web app's /api with the session cookie, and the apps with their token).
  v1.get('/linear-images', async (req, res) => {
    const url = linearUploadUrl(req.query.url) || fail(400, 'Only pictures kept by Linear (uploads.linear.app) can be shown this way');
    const { linear } = await credentialsNow();
    if (!linear.length) fail(404, 'Connect Linear under Accounts to see its pictures');
    const image = await readWithCredentials(linear, (token) => fetchLinearImage(url, linearAuthorization(token), { fetch }), { what: 'This picture' })
      // Refused by every account, or not there: 404. Linear unreachable: 502.
      .catch((error) => fail(error.status ?? (['TypeError', 'TimeoutError', 'AbortError'].includes(error.name) ? 502 : 404), error.message));
    // Whatever Linear holds is shown as a picture and nothing else: a script inside an SVG opened on its own cannot run.
    res.set({ 'Content-Type': image.type, 'Cache-Control': 'private, max-age=86400', 'Content-Security-Policy': "sandbox; default-src 'none'; style-src 'unsafe-inline'", 'Content-Disposition': 'inline' });
    res.send(image.data);
  });

  // A picture committed to a GitHub repository (github.com/<owner>/<repo>/blob/<ref>/<file>, or raw.githubusercontent.com), read with the
  // connected GitHub accounts: in a private repository only they can. The address stays as written in the text, as with Linear's.
  v1.get('/github-images', async (req, res) => {
    const found = githubImageUrl(req.query.url) || fail(400, 'Only pictures in a GitHub repository (github.com/<owner>/<repo>/blob/...) can be shown this way');
    const { github } = await credentialsNow();
    if (!github.length) fail(404, 'Connect GitHub under Accounts to see its pictures');
    const image = await readWithCredentials(github, (token) => fetchGithubImage(found, token, { fetch }), { what: 'This picture' })
      .catch((error) => fail(error.status ?? (['TypeError', 'TimeoutError', 'AbortError'].includes(error.name) ? 502 : 404), error.message));
    res.set({ 'Content-Type': image.type, 'Cache-Control': 'private, max-age=86400', 'Content-Security-Policy': "sandbox; default-src 'none'; style-src 'unsafe-inline'", 'Content-Disposition': 'inline' });
    res.send(image.data);
  });
}
