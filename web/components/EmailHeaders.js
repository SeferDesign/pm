import { addressFull, emailTimes } from '../lib/email.js';

const Row = ({ label, children }) => (
  <>
    <dt className="text-muted-foreground">{label}</dt>
    <dd className="min-w-0 break-words">{children}</dd>
  </>
);

/**
 * Who a message is from, who it went to, who was copied and when (SDC-255): a conversation row or one message of it (`from_name`, `from_email`,
 * `to`, `cc`, `sent_at`, `at`). The time is when it was written, and when it arrived too if that was not the same time.
 */
export default function EmailHeaders({ message, className = '' }) {
  const { sent, received } = emailTimes(message);
  const from = message.from_email ? addressFull({ name: message.from_name, email: message.from_email }) : message.from_name;
  return (
    <dl className={`grid grid-cols-[auto_1fr] gap-x-3 gap-y-0.5 text-xs ${className}`} aria-label="Message details">
      <Row label="From">{from}</Row>
      {message.to?.length ? <Row label="To">{message.to.map(addressFull).join(', ')}</Row> : null}
      {message.cc?.length ? <Row label="Cc">{message.cc.map(addressFull).join(', ')}</Row> : null}
      {sent ? <Row label="Sent">{sent}{received ? <span className="text-muted-foreground"> · received {received}</span> : null}</Row> : null}
    </dl>
  );
}
