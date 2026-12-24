import React from 'react';
import { StyleSheet } from 'react-native';
import { Button, Text, TextInput, View } from './Theme';
import type { DeploymentBookmarksModel } from './DeploymentBookmarks.hooks';

export function DeploymentBookmarksView({ model: m }: { model: DeploymentBookmarksModel }) {
  return <View style={styles.section}>
    <Text accessibilityRole="header">Bookmarks in this scope</Text>
    {m.bookmarks.map(bookmark => <View key={bookmark.url} style={styles.section}>
      <Button title={`Open ${bookmark.name}`} disabled={m.busy} onPress={() => m.open(bookmark.url)} />
      <Text selectable>{bookmark.url}</Text>
      <Button title={`Remove bookmark: ${bookmark.name}`} disabled={m.busy} onPress={() => m.remove(bookmark.url)} />
    </View>)}
    <TextInput accessibilityLabel="Bookmark name" placeholder="Bookmark name" value={m.name} onChangeText={m.setName} editable={!m.busy} style={styles.input} />
    <TextInput accessibilityLabel="Bookmark HTTPS URL" placeholder="https://your-host/app/" value={m.url} onChangeText={m.setURL} autoCapitalize="none" autoCorrect={false} editable={!m.busy} style={styles.input} />
    <Button title="Use current page URL" disabled={m.busy || !m.currentURL} onPress={() => m.setURL(m.currentURL)} />
    <Button title="Save bookmark" disabled={m.busy || !m.name.trim() || !m.url.trim()} onPress={() => void m.save()} />
  </View>;
}

const styles = StyleSheet.create({ section: { gap: 8 }, input: { borderWidth: 1, padding: 12, fontSize: 16 } });
