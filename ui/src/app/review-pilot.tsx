import { lazy, Suspense, useCallback } from 'react';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { Text, View } from 'react-native';
import { useUniwind } from 'uniwind';
import { PILOT_KEY, MAX_DRAFT_BYTES } from '@/review-pilot/model';

const ReviewBoard = lazy(() => import('@/review-pilot/board-dom'));
export default function ReviewPilotScreen() {
  const { theme } = useUniwind();
  const loadDraft = useCallback(async () => AsyncStorage.getItem(PILOT_KEY), []);
  const saveDraft = useCallback(async (raw: string) => {
    if (raw.length > MAX_DRAFT_BYTES) throw Error('Pilot draft is too large.');
    await AsyncStorage.setItem(PILOT_KEY, raw);
  }, []);
  return <View style={{ flex: 1, minHeight: 0 }}>
    <Suspense fallback={<Text accessibilityRole="alert" style={{ padding: 20 }}>Loading review board…</Text>}>
      <ReviewBoard loadDraft={loadDraft} saveDraft={saveDraft} dark={theme === 'dark'} dom={{ scrollEnabled: false, style: { flex: 1 } }} />
    </Suspense>
  </View>;
}
