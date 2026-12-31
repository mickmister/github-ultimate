import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { choiceOptions } from '../../../src/choices';
import type { Answers, TaskForm } from '../../../src/protocol';
import { renderDocumentMarkdown } from '../../../webapp/src/features/documents/markdown';

export type FormState = { answers: Answers; intent: 'discussion' | 'approved-next-steps'; step: number };

export function ReviewMarkdown({ source, onLink }: { source: string; onLink: (url: string) => void }) {
  return <div className="review-markdown" onClick={event => {
    const link = (event.target as HTMLElement).closest('a');

    if (!link) return;

    event.preventDefault(); onLink(link.getAttribute('href') || '');
  }} dangerouslySetInnerHTML={{ __html: renderDocumentMarkdown(source) }} />;
}

function ChoiceNote({ label, entered, children }: { label: string; entered: boolean; children: React.ReactNode }) {
  const [open, setOpen] = useState(entered);

  return <details className="review-choice-note" open={open} onToggle={event => setOpen(event.currentTarget.open)}>
    <summary aria-label={`Notes for ${label}${entered ? ' (note entered)' : ''}`} title={entered ? 'Inspect entered note' : 'Add choice note'}>
      <svg aria-hidden="true" width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2"><path d="M21 11a8 8 0 0 1-8 8H5l-4 3V11a10 10 0 0 1 20 0Z" /></svg>
      {entered && <span className="review-note-dot" aria-hidden="true" />}
    </summary>
    {children}
  </details>;
}

export function PagedForm({ form, value, locked, busy, onChange, onSave, onSubmit, onLink }: {
  form: TaskForm; value: FormState; locked: boolean; busy: boolean;
  onChange: (state: FormState) => void; onSave: () => void;
  onSubmit: (all: boolean) => void; onLink: (url: string) => void;
}) {
  const [state, setState] = useState(value);
  const pending = useRef(false);
  const heading = useRef<HTMLDivElement>(null);
  const questionStart = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!pending.current || locked) setState(value);

    pending.current = false;
  }, [value, locked]);
  useLayoutEffect(() => {
    // The sticky heading can already be pinned at the top while its body is offscreen.
    // Use the normal-flow marker in reader coordinates, independent of canvas zoom.
    const start = questionStart.current;
    const reader = start?.closest('.canonical-reader');

    if (start && reader) reader.scrollTop = start.offsetTop;

    heading.current?.focus({ preventScroll: true });
  }, [state.step]);

  function change(next: FormState) { pending.current = true; setState(next); onChange(next); }

  function answer(id: string, value: Answers[string]) { change({ ...state, answers: { ...state.answers, [id]: value } }); }

  const q = form.questions[state.step];
  const authoredNotes = form.questions.find(question => question.id === 'additional_notes');
  const text = (id: string, label: string, placeholder?: string, caption = label) => (
    <label>{caption}<textarea aria-label={label} maxLength={id === 'next_instruction' ? 8000 : 16000} rows={3} placeholder={placeholder} value={typeof state.answers[id] === 'string' ? state.answers[id] as string : ''} onChange={event => answer(id, event.target.value)} /></label>
  );

  return <form className="review-form-content" onSubmit={event => event.preventDefault()}>
    <h2>{form.title}</h2>
    {form.goal && <p>{form.goal}</p>}
    {form.description && <ReviewMarkdown source={form.description} onLink={onLink} />}
    {q?.id !== 'additional_notes' && <fieldset disabled={locked || busy} className="review-shared-notes">{text('additional_notes', 'Additional Notes', authoredNotes?.type === 'textarea' ? authoredNotes.placeholder : undefined)}</fieldset>}
    <div ref={questionStart} aria-hidden="true" />
    <div className="review-question-heading" ref={heading} tabIndex={-1}>
      <div className="review-kicker">{locked && 'SUBMITTED · LOCKED · '}{q ? `QUESTION ${state.step + 1} OF ${form.questions.length}` : 'FINISH RESPONSE'}</div>
      <h3>{q ? `${q.title}${q.required ? ' (required)' : ''}` : 'Finish and submit'}</h3>
    </div>
    <fieldset disabled={locked || busy} aria-label={locked ? 'Submitted response' : 'Your response'}>
      {q ? <section key={q.id} aria-label={q.title}>
        <ReviewMarkdown source={q.description} onLink={onLink} />
        {q.type === 'choices' ? choiceOptions(form, q).map(choice => <div className="review-choice-block" key={choice.id}>
          <label className="review-check"><input type="checkbox" checked={typeof state.answers[q.id] === 'object' && Boolean((state.answers[q.id] as Record<string, boolean>)[choice.id])} onChange={event => answer(q.id, { ...(typeof state.answers[q.id] === 'object' ? state.answers[q.id] as Record<string, boolean> : {}), [choice.id]: event.target.checked })} />{choice.label}</label>
          {choice.description && <ReviewMarkdown source={choice.description} onLink={onLink} />}
          {choice.is_recommended_reason && <p>Recommendation: {choice.is_recommended_reason}</p>}
          {choice.prosAndCons?.pros?.length ? <><h4>Pros</h4><ul>{choice.prosAndCons.pros.map((pro, i) => <li key={i}>{pro}</li>)}</ul></> : null}
          {choice.prosAndCons?.cons?.length ? <><h4>Cons</h4><ul>{choice.prosAndCons.cons.map((con, i) => <li key={i}>{con}</li>)}</ul></> : null}
          <ChoiceNote label={choice.label} entered={Boolean(state.answers[`${q.id}_${choice.id}_more_info`])}>{text(`${q.id}_${choice.id}_more_info`, `Notes for ${choice.label}`)}</ChoiceNote>
        </div>) : text(q.id, q.title, q.placeholder, '')}
        {q.id !== 'additional_notes' && <div className="review-optional-context">{text(`${q.id}_more_info`, `Optional context for ${q.title}`, undefined, 'Optional context')}</div>}
      </section> : <>
        {text('next_instruction', 'Next instruction')}
        <label className="review-check"><input type="checkbox" checked={state.intent === 'approved-next-steps'} onChange={event => change({ ...state, intent: event.target.checked ? 'approved-next-steps' : 'discussion' })} />Allow code changes for the approved next steps</label>
        <div className="review-actions"><button type="button" onClick={() => onSubmit(false)}>Submit just this form…</button><button type="button" onClick={() => onSubmit(true)}>Submit full review…</button></div>
      </>}
    </fieldset>
    <nav aria-label="Form questions" className="review-actions"><button type="button" disabled={busy || state.step === 0} onClick={() => change({ ...state, step: state.step - 1 })}>Previous question</button>{q && <button type="button" disabled={busy} onClick={() => change({ ...state, step: state.step + 1 })}>{state.step + 1 < form.questions.length ? 'Next question' : 'Continue to submission'}</button>}</nav>
    <button type="button" disabled={busy || locked} onClick={onSave}>Save draft to Git</button>
  </form>;
}
