import { useRef } from 'react';
import { DOCUMENT_REVISION, PARAGRAPHS, SHOTS } from './model';
import type { Highlight, PilotNotes } from './model';

type Props = { notes: PilotNotes; update: (notes: PilotNotes) => void; focus: (id: string) => void; notice: (message: string) => void };

function ScreenshotLink({ index, focus }: { index: number; focus: Props['focus'] }) {
  return <a href={`#${SHOTS[index]}`} onClick={event => { event.preventDefault(); focus(SHOTS[index]); }}>View screenshot {index ? 'B · Picker' : 'A · Chat'} ↗</a>;
}

function selectedHighlight(root: HTMLElement): Highlight | undefined {
  const selection = window.getSelection();

  if (!selection?.rangeCount || selection.isCollapsed) return;

  const range = selection.getRangeAt(0);

  for (const paragraph of root.querySelectorAll<HTMLElement>('[data-paragraph]')) {
    if (!paragraph.contains(range.startContainer) || !paragraph.contains(range.endContainer)) continue;

    const before = range.cloneRange();

    before.selectNodeContents(paragraph); before.setEnd(range.startContainer, range.startOffset);
    const start = before.toString().length, quote = range.toString();

    return { paragraph: Number(paragraph.dataset.paragraph), start, end: start + quote.length, quote };
  }
}

function HighlightedText({ text, highlights }: { text: string; highlights: Highlight[] }) {
  // Split at every boundary, so overlapping saved highlights never duplicate text.
  const cuts = [...new Set([0, text.length, ...highlights.flatMap(h => [h.start, h.end])])].sort((a, b) => a - b);

  return <>{cuts.slice(0, -1).map((start, i) => {
    const end = cuts[i + 1], value = text.slice(start, end);

    return highlights.some(h => h.start < end && h.end > start) ? <mark key={start}>{value}</mark> : <span key={start}>{value}</span>;
  })}</>;
}

export function DocumentCard({ notes, update, focus, notice }: Props) {
  const root = useRef<HTMLElement>(null);
  const selection = useRef<Highlight | undefined>(undefined);

  return <article className="pilot-card" aria-label="Review document" ref={root}
    onPointerDown={event => event.stopPropagation()}
    onMouseDown={event => event.stopPropagation()}
    onPointerUp={event => { if (root.current && !(event.target as HTMLElement).closest('button')) selection.current = selectedHighlight(root.current); }}
    onKeyUp={event => { if (root.current && !(event.target as HTMLElement).closest('button')) selection.current = selectedHighlight(root.current); }}>
    <header><span className="pilot-eyebrow">DOCUMENT · {DOCUMENT_REVISION}</span><h2>Keep the review in context</h2></header>
    <div className="pilot-card-body">
      <div className="pilot-highlight-tools"><button type="button" onPointerDown={e => e.preventDefault()} onClick={() => {
        const next = selection.current;

        if (!next) { notice('Select text within one paragraph, then choose Highlight selection.');

          return; }

        update({ ...notes, highlights: [...notes.highlights, next].slice(-100) });
        window.getSelection()?.removeAllRanges(); selection.current = undefined;
      }}>Highlight selection</button>
      {notes.highlights.length > 0 && <button type="button" onClick={() => update({ ...notes, highlights: [] })}>Clear highlights</button>}</div>
      {PARAGRAPHS.map((text, index) => <p data-paragraph={index} key={text}><HighlightedText text={text} highlights={notes.highlights.filter(h => h.paragraph === index)} /></p>)}
      <nav aria-label="Document screenshots"><ScreenshotLink index={0} focus={focus} /><ScreenshotLink index={1} focus={focus} /></nav>
      <label>Document comment<textarea value={notes.comment} maxLength={8000} rows={3} placeholder="Add a comment…" onChange={e => update({ ...notes, comment: e.target.value })} /></label>
    </div>
  </article>;
}

export function QuestionCard({ notes, update, focus }: Props) {
  return <article className="pilot-card" aria-label="Review question" onPointerDown={event => event.stopPropagation()} onMouseDown={event => event.stopPropagation()}>
    <header><span className="pilot-eyebrow">QUESTION · DRAFT</span><h2>Is the workspace flow ready?</h2></header>
    <div className="pilot-card-body">
      <fieldset><legend>Choose an answer</legend>
        {([['ready', 'Ready to try'], ['revise', 'Needs changes']] as const).map(([value, label]) => <label className="pilot-choice" key={value}><input type="radio" name="pilot-readiness" value={value} checked={notes.answer === value} onChange={() => update({ ...notes, answer: value })} />{label}</label>)}
      </fieldset>
      <label>Reason<textarea value={notes.reason} maxLength={8000} rows={3} placeholder="What should change?" onChange={e => update({ ...notes, reason: e.target.value })} /></label>
      <nav aria-label="Question screenshots"><ScreenshotLink index={1} focus={focus} /><ScreenshotLink index={0} focus={focus} /></nav>
    </div>
  </article>;
}
