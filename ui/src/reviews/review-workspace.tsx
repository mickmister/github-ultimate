import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { randomUUID } from 'expo-crypto';
import { Alert, Platform, Pressable, Text, View, useWindowDimensions } from 'react-native';
import { useNavigation } from 'expo-router';
import { usePreventRemove } from 'expo-router/react-navigation';
import { DrawerLayout } from '../components/drawer-layout';
import { parseRecord, validateAnswers, type TaskForm } from '../../../src/protocol';
import { parseReviewArtifact, validateReviewArtifact, type ReviewArtifact } from '../../../src/review-protocol';
import { reviewSend } from './access';
import type { ExactReview, ReviewLocation } from './exact-review';
import { loadReviewArtifacts, loadReviewPreviewOrigins, saveReviewArtifact, assertGitOnlyRequest } from './review-storage';
import ReviewSurface from './review-surface';
import type { FormState } from './form-content';
import { canonicalState, memberConflict } from './canonical-state';
import { MobilePreview } from './mobile-preview';
import { approvedMobilePreview, reviewPreviews } from './mobile-preview-policy';
import type { ReviewPreview } from './links';

const message = (error: unknown) => error instanceof Error ? error.message : 'Canonical review operation failed.';
const emptyState = (): FormState => ({ answers: {}, intent: 'discussion', step: 0 });

export function ReviewWorkspace({ review, location, current, onDirty, onDetailOpen }: { review: ExactReview; location: ReviewLocation; current: () => boolean; onDirty: (value: boolean) => void; onDetailOpen: (open: boolean) => void }) {
  const navigation = useNavigation();
  const { width } = useWindowDimensions();
  const mobile = width < 768;
  const [content, setContent] = useState<Record<string, string>>({});
  const [forms, setForms] = useState<Record<string, TaskForm>>({});
  const [states, setStates] = useState<Record<string, FormState>>({});
  const live = useRef(states);
  const [locked, setLocked] = useState<string[]>([]);
  const locks = useRef<string[]>([]);
  const [selected, setSelected] = useState<string>();
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const gate = useRef(false);
  const [ready, setReady] = useState(false);
  const [uncertain, setUncertain] = useState(false);
  const [dirty, setDirty] = useState(false);
  const dirtyRef = useRef(false);
  const dirtyMembers = useRef(new Set<string>());
  const [notice, setNotice] = useState('Opening canonical reviewer state…');
  const [error, setError] = useState('');
  const [confirmation, setConfirmation] = useState<ReviewArtifact>();
  const [draftConflict, setDraftConflict] = useState(false);
  const readerOffsets = useRef<Record<string, number>>({});
  const expected = useRef<string | null>(null);
  const baseline = useRef<Record<string, string>>({});
  const conflictScope = useRef<string | undefined>(undefined);
  const pending = useRef<ReviewArtifact | undefined>(undefined);
  const draftId = useRef(`draft-${review.reviewer.slice(7)}`);
  const readGeneration = useRef(0);
  const scope = `${review.reviewer}:${review.connection.id}:${location.repository}:${location.workspace}:${location.request}:${location.version}:${location.snapshot}`;
  const pendingKey = `alohak-review-pending:${scope}`;
  const deployment = process.env.EXPO_PUBLIC_REVIEW_ORIGIN || 'https://mickmister.github.io';
  const [workspaceOrigins, setWorkspaceOrigins] = useState<string[]>([]);
  const [mobilePreview, setMobilePreview] = useState<ReviewPreview>();
  const previewOrigins = [...workspaceOrigins, ...(process.env.EXPO_PUBLIC_REVIEW_PREVIEW_ORIGINS || '').split(',').map(item => item.trim()).filter(Boolean)];

  useEffect(() => { onDirty(dirty || uncertain || busy); }, [dirty, uncertain, busy, onDirty]);
  useEffect(() => { onDetailOpen(mobile && open); }, [mobile, open, onDetailOpen]);

  usePreventRemove(dirty || uncertain, ({ data }) => {
    const leave = () => navigation.dispatch(data.action);

    if (Platform.OS === 'web') {
      if (window.confirm('This review has unsaved edits or an uncertain save. Leave without saving? Your canonical Git draft is not changed.')) leave();
    } else Alert.alert('Keep your review edits?', 'Save a draft to Git before leaving. An uncertain save must be reconciled before another submission.', [{ text: 'Keep reviewing', style: 'cancel' }, { text: 'Leave without saving', style: 'destructive', onPress: leave }]);
  });

  async function restore(discardConflicts = false) {
    const generation = ++readGeneration.current;
    const retained = await AsyncStorage.getItem(pendingKey);

    if (retained && !pending.current) {
      const value = parseReviewArtifact(retained);

      if (value.kind !== 'review-response' || value.reviewer !== review.reviewer || value.request.id !== location.request || value.request.version !== location.version || value.request.snapshot !== location.snapshot) throw Error('Pending response recovery identity mismatch. Writes remain locked.');

      pending.current = value; setUncertain(true);
    }

    const values = await loadReviewArtifacts(review);

    if (!current() || generation !== readGeneration.current) return;

    const draft = values.find(item => item.value.kind === 'review-draft');
    const responses = values.filter(item => item.value.kind === 'review-response');
    const next: Record<string, FormState> = {};
    const submitted = new Set<string>();

    for (const member of review.request.members) if (member.kind === 'form') next[member.id] = { ...emptyState(), step: live.current[member.id]?.step || 0 };

    if (draft) {
      await validateReviewArtifact(review.request, draft.value, pin => review.reader.read(pin));
      for (const answer of draft.value.forms) next[answer.member_id] = { ...next[answer.member_id], answers: answer.answers, intent: answer.intent };
    }

    for (const response of responses) {
      await validateReviewArtifact(review.request, response.value, pin => review.reader.read(pin));

      for (const answer of response.value.forms) {
        next[answer.member_id] = { ...next[answer.member_id], answers: answer.answers, intent: answer.intent };
        submitted.add(answer.member_id);
      }
    }

    if (!current() || generation !== readGeneration.current) return;

    // Resolve uncertain saves by exact canonical payload, never by an optimistic UI flag.
    if (pending.current && pending.current.kind === 'review-response' && !responses.some(item => JSON.stringify(item.value) === JSON.stringify(pending.current))) throw Error('Submission outcome is still uncertain. The exact pending response was not found. Editing and resubmission remain locked; retry canonical reload.');

    if (pending.current?.kind === 'review-response') await AsyncStorage.removeItem(pendingKey);

    // Compare each member with its last verified canonical baseline, not the
    // whole-draft version. Never silently rebase overlapping local changes.
    const conflicts = Object.keys(next).filter(id => !submitted.has(id) && live.current[id] &&
      memberConflict(baseline.current[id] ?? canonicalState(), live.current[id], next[id]));
    const scope = JSON.stringify({ version: draft?.version ?? null, conflicts: conflicts.map(id => [id, canonicalState(live.current[id]), canonicalState(next[id])]) });
    const authorized = discardConflicts && conflictScope.current === scope;

    if (conflicts.length && !authorized || discardConflicts && conflictScope.current !== scope) {
      conflictScope.current = scope;
      setDraftConflict(conflicts.length > 0);

      throw Error('The saved draft or conflicting edits changed. Your edits are still here. Review them before choosing to discard conflicting local edits and open the saved draft.');
    }

    for (const id of Object.keys(next)) {
      const remote = canonicalState(next[id]);
      const local = live.current[id];
      const localOnly = local && canonicalState(local) !== (baseline.current[id] ?? canonicalState()) && canonicalState(local) !== remote;

      baseline.current[id] = remote;

      if (!submitted.has(id) && !conflicts.includes(id) && localOnly) {
        next[id] = local;
        dirtyMembers.current.add(id);
      } else dirtyMembers.current.delete(id);
    }

    conflictScope.current = undefined;
    expected.current = draft?.version ?? null;

    if (draft) draftId.current = draft.value.id;

    live.current = next; setStates(next); locks.current = [...submitted]; setLocked([...submitted]);
    dirtyRef.current = dirtyMembers.current.size > 0;
    setDirty(dirtyRef.current); setDraftConflict(false); setUncertain(false); pending.current = undefined; setReady(true); setError('');
    setNotice(responses.length ? 'Submitted response reopened.' : '');
  }

  useEffect(() => {
    let alive = true;

    void (async () => {
      const loaded = await Promise.all(review.request.members.map(async member => {
        const text = await review.readMember(member);

        if (member.kind === 'document') return { id: member.id, text };

        const form = parseRecord(text);

        if (!('format' in form) || form.id !== member.form_id || form.task_id && form.task_id !== member.bead_id || form.invalidatedAt) throw Error(`Pinned form identity is invalid: ${member.label}.`);

        return { id: member.id, form };
      }));

      if (!alive || !current()) return;

      setContent(Object.fromEntries(loaded.filter(item => 'text' in item).map(item => [item.id, item.text!])));
      setForms(Object.fromEntries(loaded.filter(item => 'form' in item).map(item => [item.id, item.form!])));
      await restore();
      const origins = await loadReviewPreviewOrigins(review);

      if (alive && current()) setWorkspaceOrigins(origins);
    })().catch(cause => { if (alive && current()) { setError(message(cause)); setNotice('Review state could not be verified. Editing and writes are locked until canonical reload succeeds.'); } });

    return () => { alive = false; readGeneration.current++; };
  }, [review]);

  useEffect(() => {
    if (typeof window === 'undefined') return;

    const protect = (event: BeforeUnloadEvent) => { if (dirtyRef.current || pending.current) { event.preventDefault(); event.returnValue = ''; } };

    window.addEventListener('beforeunload', protect);

    return () => window.removeEventListener('beforeunload', protect);
  }, []);

  const change = useCallback(async (id: string, state: FormState) => {
    if (!current() || gate.current || locks.current.includes(id) || uncertain || !ready) return;

    const edited = canonicalState(live.current[id]) !== canonicalState(state);

    live.current = { ...live.current, [id]: state }; setStates(live.current);

    if (edited) {
      if (canonicalState(state) === (baseline.current[id] ?? canonicalState())) dirtyMembers.current.delete(id);
      else dirtyMembers.current.add(id);

      dirtyRef.current = dirtyMembers.current.size > 0; setDirty(dirtyRef.current); setNotice(dirtyRef.current ? 'Unsaved edits. Save draft to Git before leaving this review.' : '');
    }
  }, [current, uncertain, ready]);

  function artifact(kind: 'review-draft' | 'review-response', ids: string[]): ReviewArtifact {
    const forms = review.request.members.flatMap(member => {
      if (member.kind !== 'form' || !ids.includes(member.id)) return [];

      const state = live.current[member.id] || emptyState();

      return [{ member_id: member.id, bead_id: member.bead_id, form_id: member.form_id, dsl: member.dsl, answers: JSON.parse(JSON.stringify(state.answers)), intent: state.intent }];
    });
    const base = { schema_version: 1 as const, transport: 'workspace-resources' as const, id: kind === 'review-draft' ? draftId.current : `response-${randomUUID()}`, request: { id: location.request, version: location.version, snapshot: location.snapshot }, reviewer: review.reviewer, forms, comments: [], progress: ids };

    return kind === 'review-draft' ? { ...base, kind } : { ...base, kind, intent: 'feedback' };
  }

  async function write(value: ReviewArtifact) {
    if (gate.current || !current() || !ready || uncertain) return;

    gate.current = true; setBusy(true); setError(''); setConfirmation(undefined);
    let writeStarted = false;

    try {
      if (value.kind === 'review-response') await AsyncStorage.setItem(pendingKey, JSON.stringify(value));

      const receipt = await saveReviewArtifact(request => reviewSend(request, current), review, location, value, value.kind === 'review-response' ? null : expected.current, () => { writeStarted = true; pending.current = value; });

      if (!current()) return;

      for (const answer of value.forms) baseline.current[answer.member_id] = canonicalState({ ...emptyState(), answers: answer.answers, intent: answer.intent });

      if (value.kind === 'review-draft') expected.current = receipt.version;
      else {
        locks.current = [...new Set([...locks.current, ...value.forms.map(item => item.member_id)])]; setLocked(locks.current);

        for (const answer of value.forms) live.current = { ...live.current, [answer.member_id]: { ...live.current[answer.member_id], answers: answer.answers, intent: answer.intent } };

        setStates(live.current);
      }

      if (value.kind === 'review-response') {
        await AsyncStorage.removeItem(pendingKey);

        for (const answer of value.forms) dirtyMembers.current.delete(answer.member_id);
      } else dirtyMembers.current.clear();

      pending.current = undefined; dirtyRef.current = dirtyMembers.current.size > 0; setDirty(dirtyRef.current);
      setNotice(value.kind === 'review-draft' ? 'Git draft saved and verified.' : 'Git response saved and verified. Submitted forms are locked.');
    } catch (cause) {
      if (!current()) return;

      // No automatic retry after a transport failure; an accepted write may have lost its receipt.
      if (!writeStarted && value.kind === 'review-response') await AsyncStorage.removeItem(pendingKey).catch(() => {});

      setUncertain(writeStarted); setError(`${message(cause)} ${writeStarted ? 'Save outcome may be uncertain. No automatic retry was made; reload canonical state before editing or submitting again.' : 'Validation failed before the write. No response was saved or dispatched.'}`);
    } finally {
      gate.current = false;

      if (current()) setBusy(false);
    }
  }

  async function save() {
    const ids = review.request.members.filter(member => member.kind === 'form' && !locks.current.includes(member.id)).map(member => member.id);

    if (!ids.length) {
      setNotice('All forms are already submitted and locked.');

      return;
    }

    await write(artifact('review-draft', ids));
  }

  async function submit(id: string, all: boolean) {
    if (!ready || gate.current || uncertain || locks.current.includes(id)) return;

    try {
      assertGitOnlyRequest(review.request);
      const ids = all ? review.request.members.filter(member => member.kind === 'form' && !locks.current.includes(member.id)).map(member => member.id) : [id];

      for (const memberId of ids) {
        const form = forms[memberId];

        if (!form) throw Error('Wait for every pinned form to load.');

        const errors = validateAnswers(form, live.current[memberId]?.answers || {});

        if (errors.length) throw Error(errors.join('\n'));
      }

      const snapshot = artifact('review-response', ids);

      await validateReviewArtifact(review.request, snapshot, pin => review.reader.read(pin));
      setError(''); setConfirmation(snapshot);
    } catch (cause) { setError(message(cause)); }
  }

  async function confirm(permissions: Record<string, boolean>) {
    if (!confirmation || gate.current) return;

    const snapshot: ReviewArtifact = { ...confirmation, forms: confirmation.forms.map(form => ({ ...form, intent: permissions[form.member_id] === true ? 'approved-next-steps' : 'discussion' })) };

    try {
      for (const answer of snapshot.forms) {
        const errors = validateAnswers(forms[answer.member_id], answer.answers);

        if (errors.length) throw Error(errors.join('\n'));
      }

      await validateReviewArtifact(review.request, snapshot, pin => review.reader.read(pin));
      await write(snapshot);
    } catch (cause) { setError(message(cause)); }
  }

  async function reconcile(discardConflicts = false) {
    if (gate.current) return;

    setBusy(true); gate.current = true;

    try { await restore(discardConflicts); }
    catch (cause) { setError(message(cause)); }
    finally { gate.current = false; setBusy(false); }
  }

  const confirmationForms = useMemo(() => confirmation?.forms.map(form => ({ id: form.member_id, label: review.request.members.find(member => member.id === form.member_id)!.label, permission: form.intent === 'approved-next-steps' })), [confirmation, review]);

  const previews = reviewPreviews(review.request, content, forms, deployment, previewOrigins);
  const approved = mobilePreview && current() && approvedMobilePreview(mobilePreview.id, previews, previewOrigins, deployment);

  const onMobilePreview = async (id: string) => {
    if (Platform.OS === 'web' || !current()) return;

    const chosen = approvedMobilePreview(id, previews, previewOrigins, deployment);

    if (!chosen) {
      setError('Dedicated editing is available only for a currently approved preview site, never the app origin.');

      return;
    }

    setMobilePreview(chosen);
  };

  const closePreview = useCallback(() => setMobilePreview(undefined), []);
  const common = { scope, request: review.request, content, forms, states, locked, mobile, selected, base: deployment, previewOrigins, nativePreview: Platform.OS !== 'web', onMobilePreview, busy, disabled: !ready || uncertain, notice: `${dirty ? 'Unsaved changes. ' : ''}${notice}`, error, confirmation: confirmationForms, draftConflict,
    onReaderScroll: async (id: string, offset: number) => { readerOffsets.current[id] = offset; },
    readerOffsets: readerOffsets.current,
    onSelect: async (id: string) => {
      setSelected(id);

      if (mobile) setOpen(true);
    }, onChange: change, onSave: save, onReconcile: async () => reconcile(), onDiscardConflicts: async () => reconcile(true), onSubmit: submit, onConfirm: confirm, onCancel: async () => setConfirmation(undefined) };
  const board = <ReviewSurface {...common} />;

  const previewEditor = approved && <MobilePreview key={`${approved.id}:${approved.url}`} id={approved.id} url={approved.url} onClose={closePreview} />;

  if (!mobile) return <>{board}{previewEditor}</>;

  return <><DrawerLayout open={open} onOpen={() => setOpen(true)} onClose={() => setOpen(false)} drawerWidth={width} swipeEnabled={false} drawerContent={<View style={{ flex: 1, backgroundColor: '#181e27' }}><Pressable accessibilityRole="button" onPress={() => setOpen(false)} style={{ minHeight: 48, padding: 14, borderBottomWidth: 1, borderBottomColor: '#344153' }}><Text style={{ color: '#bdd6ff' }}>← Back to review board</Text></Pressable><ReviewSurface {...common} detailOnly /></View>}>{board}</DrawerLayout>{previewEditor}</>;
}
