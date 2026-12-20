import { fail } from './inputs.js';

export function linkPreviewRoutes({ linkPreviews, v1 }) {
  // The card of a link on a task (SDC-287): { url, title, description, image, site }, from the page's Open Graph tags. A page that cannot be
  // read answers with an empty card (`unavailable`), so a client shows the address. Kept in memory a few hours, never in the database.
  v1.get('/link-preview', async (req, res) => {
    res.set('Cache-Control', 'private, max-age=3600');
    res.json(await linkPreviews.preview(req.query.url).catch((error) => fail(error.status ?? 502, error.message)));
  });

  // A card's picture, read from its site and remembered in memory. The clients ask for it through here (signed in, so a web <img> goes
  // through the web app's /api with the session cookie, and the apps with their token): the picture is the site's, not pm's, and is not
  // kept anywhere else. Only what is a PNG, JPEG, WebP or GIF is passed on.
  v1.get('/link-images', async (req, res) => {
    const image = await linkPreviews.picture(req.query.url).catch((error) => fail(error.status ?? 502, error.message));
    res.set({ 'Content-Type': image.type, 'Cache-Control': 'private, max-age=21600', 'Content-Security-Policy': "sandbox; default-src 'none'; style-src 'unsafe-inline'", 'Content-Disposition': 'inline' });
    res.send(image.data);
  });
}
