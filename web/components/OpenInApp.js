'use client';

import { useEffect } from 'react';
import { AppWindow, Globe } from 'lucide-react';
import Brand from './Brand.js';
import { Button } from './ui/button.js';
import { Card } from './ui/card.js';

// Tries the app at once. If nothing took the page away a moment later (the app is not installed, or this is a browser on a computer
// without it), the web page opens instead. Both are also buttons, for a browser that asks before opening an app.
export default function OpenInApp({ appLink, webLink }) {
  useEffect(() => {
    window.location.href = appLink;
    if (!webLink) return undefined;
    const timer = setTimeout(() => { if (document.visibilityState === 'visible') window.location.replace(webLink); }, 2000);
    return () => clearTimeout(timer);
  }, [appLink, webLink]);

  return (
    <div className="flex min-h-svh items-center justify-center p-4">
      <Card className="w-full max-w-sm gap-4 p-6 text-center">
        <Brand />
        <p className="text-sm text-muted-foreground">Opening pm…</p>
        <div className="mt-2 flex flex-col gap-2">
          <Button asChild><a href={appLink}><AppWindow /> Open in the app</a></Button>
          {webLink ? <Button asChild variant="outline"><a href={webLink}><Globe /> Open on the web</a></Button> : null}
        </div>
      </Card>
    </div>
  );
}
