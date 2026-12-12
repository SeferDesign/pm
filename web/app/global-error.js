'use client';

// The last resort: the layout itself failed (a page's error.js catches everything inside it), so there is no sidebar or
// stylesheet to lean on. It follows the system's light or dark setting.
export default function GlobalError({ retry }) {
  return (
    <html lang="en">
      <head><title>Something went wrong | pm</title></head>
      <body style={{ margin: 0, fontFamily: 'system-ui, sans-serif', colorScheme: 'light dark' }}>
        <main role="alert" style={{ minHeight: '100vh', display: 'grid', placeContent: 'center', gap: '0.75rem', padding: '1rem', textAlign: 'center' }}>
          <h1 style={{ fontSize: '1.25rem', margin: 0 }}>pm could not start this page</h1>
          <p style={{ margin: 0, opacity: 0.7 }}>It is usually brief. Try again in a moment.</p>
          <p style={{ margin: 0 }}><button type="button" onClick={() => retry()} style={{ font: 'inherit', padding: '0.4rem 0.9rem' }}>Try again</button></p>
        </main>
      </body>
    </html>
  );
}
