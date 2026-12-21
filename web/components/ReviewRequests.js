import { ExternalLink, GitPullRequest } from 'lucide-react';
import { Badge } from '@seferdesign/ui';

/** Pull requests you were asked to review, as GitHub says: not tasks of pm's, so each row opens the pull request at GitHub. */
export default function ReviewRequests({ requests }) {
  return (
    <ul className="task-list">
      {requests.map((request) => (
        <li key={`${request.repo}#${request.number}`} className="task-row">
          <GitPullRequest className="size-4 shrink-0 text-info" aria-hidden="true" />
          <div className="min-w-0 flex-1">
            <a href={request.url} target="_blank" rel="noreferrer" className="task-title hover:underline">{request.title}</a>
            <div className="task-meta">
              <Badge variant="outline" className="px-1.5 py-0 text-[11px] font-normal text-info">Review requested</Badge>
              <span>{request.repo}#{request.number}</span>
              {request.author ? <span>by {request.author}</span> : null}
            </div>
          </div>
          <a href={request.url} target="_blank" rel="noreferrer" aria-label={`Open ${request.repo}#${request.number} at GitHub`} className="task-actions text-muted-foreground hover:text-foreground">
            <ExternalLink className="size-4" aria-hidden="true" />
          </a>
        </li>
      ))}
    </ul>
  );
}
