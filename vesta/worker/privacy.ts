/** Public even before a shopper starts a session. No app shell or account lookup. */
const notice = `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <title>Photos and privacy | Vesta</title>
  <link rel="stylesheet" href="/shop/store.css">
</head>
<body>
  <header><a class="wordmark" href="/shop" tabindex="0">Vesta</a><a href="/shop" tabindex="0">Back to Shop</a></header>
  <main class="privacy">
    <h1>Photos and privacy</h1>
    <p>Shop without a photo. A text search sends your words to Shop by Shopify, so leave out personal details. Stores serve product images and handle purchases on their own sites.</p>
    <h2>Before you send a photo</h2>
    <p>Choose a photo you have permission to use. Choose a solo photo and check the preview. Cancel if anyone else is visible.</p>
    <p>The live camera preview and My Fit avatar run on your device. We don’t record or upload the video. If you take a snapshot, you can review or cancel it before sending. Vesta doesn’t keep the photos you send on our servers.</p>
    <p>When you send a photo in chat or confirm a try-on, Vesta uses Cloudflare AI to process the image. The store doesn't get your photo. Vesta may send a clothing description to Shop to find matches.</p>
    <p>For a photo you haven't saved, this tab can reopen the last completed try-on for up to 10 minutes without another upload. Leaving the page, changing the current photo or reloading clears that shortcut.</p>
    <p><strong>Try with Pruna AI</strong> is an optional choice for single tops. Only that button lets Vesta send this confirmed photo and the product image through Cloudflare to Pruna for fitting. The regular option stays with Workers AI. We may use Workers AI for a second attempt. Images are checked before display. Pruna deletes standard files within one hour. Its <a tabindex="0" href="https://docs.api.pruna.ai/terms" rel="noreferrer">retention terms</a> cover processing copies, including up to 30 days for moderation. Cloudflare may temporarily host the generated image. The store never gets your photo.</p>
    <p>For fit measurements, the photo stays on this device. Adding a Closet photo keeps a copy in this browser. You can type a name locally. Choosing <strong>Suggest name with AI</strong> or <strong>What goes with it?</strong> sends that piece’s photo to Cloudflare AI. Your local copy stays here.</p>
    <h2>How My fit works</h2>
    <p>My fit keeps the numbers you save on this device. For recommendations and chat, the app sends Vesta your shopping preferences, body shape, height range, proportions, fit preference and whether to include extended sizes. If you type measurements in a message, they travel with that message.</p>
    <h2>What stays on this device</h2>
    <p>Anyone using this browser may see your chats, Saved items, Closet and fit details. For 12 hours after you queue a question, Vesta can send it with your confirmed photo automatically when you reconnect. If the app stays closed or offline, the local copy may stay here longer. Vesta checks the time when you reopen the app or reconnect. Once the question expires, review it and add the photo again. To cancel before sending, delete the chat in History while still offline. Deleting a chat cannot recall a request already sent. An interrupted photo upload needs your confirmation before another attempt. Older photos without recorded confirmation need a fresh review. Your stylist may use relevant details from this browser, including fit preferences, to answer you.</p>
    <p>In My fit, choose <strong>Delete everything Vesta knows about me</strong> to clear the current browser workspace. Delete any downloads separately. A Saved backup can include measurements if you choose. Anyone with the file can read it.</p>
    <p>The Android app has its own storage. Choose <strong>Delete fit, closet, saved items and chats</strong> in My fit to clear the current app workspace. In Budget, choose <strong>Clear budget and note</strong> separately.</p>
    <h2>What Vesta records</h2>
    <p>Vesta uses cookies for access. It tracks usage and AI costs to limit requests from a browser or network. Vesta does not keep a server photo library for these previews.</p>
    <a href="/shop" tabindex="0">Return to shopping</a>
  </main>
</body>
</html>`;

export function privacy(request: Request) {
  if (request.method !== "GET" && request.method !== "HEAD") {
    return new Response(null, { status: 405, headers: { allow: "GET, HEAD" } });
  }
  return new Response(request.method === "HEAD" ? null : notice, {
    headers: {
      "content-type": "text/html; charset=utf-8",
      "cache-control": "no-store",
      "content-security-policy": "default-src 'none'; style-src 'self'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'",
    },
  });
}
