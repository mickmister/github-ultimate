import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Stack, useFocusEffect, useLocalSearchParams, useRouter } from 'expo-router';
import { Alert, Linking, Platform, Pressable, Text, View, useWindowDimensions } from 'react-native';
import { reviewSend } from '../reviews/access';
import { openExactReview, parseReviewLocation, resolveReviewConnection, reviewAppLink, type ExactReview } from '../reviews/exact-review';
import { ReviewFocusAccess } from '../reviews/focus-access';
import { ReviewWorkspace } from '../reviews/review-workspace';
import type { HostedConnection } from '../../../src/hosted-protocol';

export default function ReviewCanvas() {
  const params = useLocalSearchParams();
  const query = Object.entries(params).sort(([a], [b]) => a.localeCompare(b)).flatMap(([key, value]) => (Array.isArray(value) ? value : [value]).map(item => [key, item] as [string, string]));
  const identity = new URLSearchParams(query).toString();

  return <ReviewSession key={identity} query={identity} />;
}

function ReviewSession({ query }: { query: string }) {
  const location = useMemo(() => {
    try { return { value: parseReviewLocation(new URLSearchParams(query)) }; }
    catch (cause) { return { error: cause instanceof Error ? cause.message : 'Invalid exact review link.' }; }
  }, [query]);
  const access = useRef(new ReviewFocusAccess()).current;
  const [focused, setFocused] = useState(false);
  const [review, setReview] = useState<ExactReview>();
  const [connections, setConnections] = useState<HostedConnection[]>([]);
  const [chosen, setChosen] = useState<string>();
  const [error, setError] = useState(''), [attempt, setAttempt] = useState(0), [loading, setLoading] = useState(false);
  const [controls, setControls] = useState(false);
  const [dirty, setDirty] = useState(false);
  const router = useRouter();
  const { width } = useWindowDimensions();

  const settings = () => {
    const leave = () => router.push('/(settings)/connections');

    if (!dirty) {
      leave();

      return;
    }

    if (Platform.OS === 'web') { if (window.confirm('This review has unsaved edits or a pending save. Save your Git draft first, or leave without saving?')) leave(); }
    else Alert.alert('Unsaved review', 'Save your Git draft before opening connection settings.', [{ text: 'Keep reviewing', style: 'cancel' }, { text: 'Leave without saving', style: 'destructive', onPress: leave }]);
  };

  const [authorized, setAuthorized] = useState<() => boolean>(() => () => false);

  useFocusEffect(useCallback(() => {
    access.focus(); setFocused(true); setAttempt(value => value + 1);

    return () => { access.invalidate(); setFocused(false); setReview(undefined); };
  }, [access]));

  useEffect(() => {
    if (!location.value || !focused) return;

    const checkpoint = access.checkpoint();
    let alive = true;
    const current = () => alive && checkpoint();
    const value = location.value;

    setLoading(true); setReview(undefined); setError('');
    void (async () => {
      const available = await reviewSend<HostedConnection[]>({ operation: 'connections' }, current);

      if (!current()) return;

      setConnections(available);
      const connection = resolveReviewConnection(available, chosen || value.connection);
      const result = await openExactReview(request => reviewSend(request, current), value, connection);

      if (current()) { setAuthorized(() => current); setReview(result); }
    })().catch(cause => { if (current()) setError(cause instanceof Error ? cause.message : 'Exact review access failed.'); }).finally(() => { if (current()) setLoading(false); });

    return () => { alive = false; };
  }, [location, chosen, attempt, focused, access]);

  const action = (label: string, onPress: () => void) => <Pressable accessibilityRole="button" onPress={onPress} style={{ padding: 12, minHeight: 44 }}><Text style={{ color: '#b7d3ff' }}>{label}</Text></Pressable>;

  return <View style={{ flex: 1, backgroundColor: '#101318' }}>
    <Stack.Screen options={{ headerShown: false }} />
    {review && location.value ? <ReviewWorkspace key={`${review.reviewer}:${review.pin.version}:${attempt}`} review={review} location={location.value} current={authorized} onDirty={setDirty} /> : <View style={{ flex: 1, padding: 28, justifyContent: 'center', maxWidth: 760 }}>
      <Text accessibilityRole="header" style={{ color: '#f0f4ff', fontSize: 28 }}>Open an exact review</Text>
      <Text selectable style={{ color: '#adbed5', marginVertical: 16, lineHeight: 23 }}>{location.value ? `${location.value.repository} · ${location.value.workspace}\n${location.value.request} · ${location.value.version}` : location.error}</Text>
      {!!error && <Text accessibilityRole="alert" style={{ color: '#ffd3bf', paddingVertical: 12 }}>{error} No latest fallback was used.</Text>}
      {connections.map(connection => action(`Use local connection: ${connection.name}`, () => setChosen(connection.id)))}
      {loading && <Text style={{ color: '#c4d1e5' }}>Opening pinned request…</Text>}
      {action('Retry exact pins', () => setAttempt(value => value + 1))}
      {action('Connection settings', settings)}
    </View>}
    <View style={{ position: 'absolute', right: 14, ...(width < 768 ? { bottom: 14 } : { top: 14 }), alignItems: 'flex-end' }}>
      {action(controls ? 'Hide review navigation' : 'Review navigation', () => setControls(!controls))}
      {controls && <View style={{ backgroundColor: '#1b2432', padding: 12, borderRadius: 12, maxWidth: 360 }}>
        {Platform.OS === 'web' && location.value && action('Open in Alohak', () => { void Linking.openURL(reviewAppLink(location.value!)).catch(() => setError('Could not open Alohak v3. Install the app, then retry this exact link.')); })}
        {action('Connection settings', settings)}
        <Text selectable style={{ color: '#a7b8d1', fontSize: 12, padding: 12 }}>{location.value?.repository} · {location.value?.version}</Text>
        <Text style={{ color: '#a7b8d1', padding: 12 }}>Save your draft to Git before leaving. Exact request pins never become “latest”.</Text>
      </View>}
    </View>
  </View>;
}
