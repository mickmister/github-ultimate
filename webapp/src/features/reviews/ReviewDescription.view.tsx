import { renderDocumentMarkdown } from '../documents/markdown';
import './review-description.css';

/** Authored descriptions use the same untrusted Markdown policy as documents. */
export function ReviewDescription({ source }: { source: string }) {
  return <div className="review-description" dangerouslySetInnerHTML={{ __html: renderDocumentMarkdown(source) }} />;
}
