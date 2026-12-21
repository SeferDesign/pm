import { CircleAlert } from 'lucide-react';
import { Alert, AlertDescription, AlertTitle } from '@seferdesign/ui';

/** A problem loading a page's data, said plainly. */
export default function Notice({ title = 'Could not load this page', children }) {
  return (
    <Alert variant="destructive">
      <CircleAlert aria-hidden="true" />
      <AlertTitle>{title}</AlertTitle>
      {children ? <AlertDescription>{children}</AlertDescription> : null}
    </Alert>
  );
}
