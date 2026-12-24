import { Paperclip } from 'lucide-react';
import { Chip } from '@seferdesign/ui';

/** A long name is cut short before its extension, which always shows. */
function Name({ filename }) {
  const dot = filename.lastIndexOf('.');
  const at = dot > 0 ? dot : filename.length;
  return <span className="flex min-w-0"><span className="truncate">{filename.slice(0, at)}</span><span className="shrink-0">{filename.slice(at)}</span></span>;
}

/** The files attached to a message (SDC-336), by name. pm doesn't fetch them: each opens the message where the account's email links open. */
export default function EmailAttachments({ message, className = '' }) {
  if (!message?.attachments?.length) return null;
  const app = message.opens_in === 'apple_mail' ? 'Mail' : message.opens_in === 'mimestream' ? 'Mimestream' : 'Gmail';
  return (
    <ul className={`flex min-w-0 flex-wrap items-center gap-1.5 ${className}`} aria-label="Attachments">
      {message.attachments.map((attachment, index) => (
        // Two files on one message can share a name.
        <li key={index} className="flex min-w-0 max-w-full">
          <Chip as="a" icon={<Paperclip />} href={message.url} {...(message.opens_in === 'apple_mail' ? {} : { target: '_blank', rel: 'noreferrer' })} title={`${attachment.filename}: open in ${app}`} aria-label={attachment.filename}><Name filename={attachment.filename} /></Chip>
        </li>
      ))}
    </ul>
  );
}
