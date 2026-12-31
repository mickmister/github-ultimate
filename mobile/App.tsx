import React, { useEffect, useRef, useState } from 'react';
import { AppState, BackHandler, Linking, Platform, ScrollView, StatusBar, StyleSheet, useColorScheme } from 'react-native';
import { Button, Switch, Text, TextInput, View, ShellThemeContext } from './Theme';
import { darkShell, shellPalettes, type ShellTheme } from '../src/mobile-theme';
import Constants from 'expo-constants';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { SafeAreaProvider, SafeAreaView } from 'react-native-safe-area-context';
import AlohakWebView, { type AlohakWebViewHandle, type DocumentEvent } from './AlohakWebView';
import { grantForEntry, matchesMobileGrant, mobileBootstrap, MobileFixtureBroker, resolveAlohakLink } from '../src/mobile-protocol';
import { AsyncPageKVStore } from '../src/page-kv';
import GitHubConnections from './GitHubConnections';
import { github } from './github';
import CacheSettings from './CacheSettings';
import VdConnections from './VdConnections';
import { bookmarkTarget, deploymentScope, MobileSettingsStore, saveMobileBookmark, type MobileSettings, type MobileSettingsInput, type MobileBookmark } from '../src/mobile-settings';
import { DeploymentBookmarks } from './DeploymentBookmarks';
import { ConnectionDiagnosticsDocument } from './ConnectionDiagnostics.context';
import { MobileLifecycle } from '../src/mobile-lifecycle';
import { pi } from './pi';
import { PiConnections } from './PiConnections';
import { ChatGPTConnections } from './ChatGPTConnections';
import { nativeTelemetry } from './telemetry';

export default function App() {
  const systemMode = useColorScheme();
  const [shellTheme, setShellTheme] = useState<ShellTheme>();
  const theme = shellTheme ?? shellPalettes[systemMode === 'dark' ? 'dark' : 'light'];
  const [input, setInput] = useState(String(Constants.expoConfig?.extra?.entryURL ?? ''));
  const [entry, setEntry] = useState('');
  const [route, setRoute] = useState('');
  const [approved, setApproved] = useState(false);
  const [storageApproved, setStorageApproved] = useState(false);
  const [bookmarks, setBookmarks] = useState<MobileBookmark[]>([]);
  const savedSettings = useRef<MobileSettings | undefined>(undefined);
  const [document, setDocument] = useState<DocumentEvent>();
  const documentStarted = useRef<number | undefined>(undefined);
  const [bootstrap, setBootstrap] = useState('');
  const [error, setError] = useState('');
  const [showSettings, setShowSettings] = useState(true);

  useEffect(() => {
    if (!showSettings) return;

    const back = BackHandler.addEventListener('hardwareBackPress', () => { setShowSettings(false);

      return true; });

    return () => back.remove();
  }, [showSettings]);
  const [showDiagnostics, setShowDiagnostics] = useState(false);
  const [reload, setReload] = useState(0);
  const [navigation, setNavigation] = useState({ key: '', back: false, forward: false });
  const [settingsBusy, setSettingsBusy] = useState(true);
  const settings = useRef(new MobileSettingsStore(AsyncStorage)).current;
  const broker = useRef(new MobileFixtureBroker(new AsyncPageKVStore(AsyncStorage), github, setShellTheme, pi)).current;
  const webView = useRef<AlohakWebViewHandle>(null);
  const viewKey = `${entry}:${reload}`;
  const currentViewKey = useRef(viewKey);

  currentViewKey.current = viewKey;
  const lifecycle = useRef(new MobileLifecycle(broker, AppState.currentState === 'active')).current;
  const entryRef = useRef(entry);

  entryRef.current = entry;
  const pendingLink = useRef<string | undefined>(undefined);
  const lastLink = useRef<string | undefined>(undefined);
  const openLink = useRef((url: string) => {});

  function applySettings(value: MobileSettings) {
    setShellTheme(undefined);
    const url = value.scopeURL, grant = grantForEntry(url);

    savedSettings.current = value; setBookmarks(value.bookmarks);
    lifecycle.reset(); broker.approve(value.fixtureApproved ? grant : undefined); broker.approveStorage(value.storageApproved ? grant : undefined);
    setInput(url); setEntry(url); entryRef.current = url; setRoute(value.entryURL);
    setApproved(value.fixtureApproved); setStorageApproved(value.storageApproved);
    setBootstrap(''); setDocument(undefined); setError(''); setReload(n => n + 1);
    lastLink.current = undefined;

    if (pendingLink.current) { const link = pendingLink.current;

      pendingLink.current = undefined; openLink.current(link); }
  }

  useEffect(() => {
    let stopped = false;

    void settings.load().then(value => { if (!stopped && value) applySettings(value); })
      .catch(() => { if (!stopped) setError('Could not restore the saved deployment. Set it again explicitly.'); })
      .finally(() => { if (!stopped) setSettingsBusy(false); });

    return () => { stopped = true; };
  }, [settings]);

  openLink.current = url => {
    if (!entryRef.current) { pendingLink.current = url; setError('Configure the HTTPS deployment before opening this link.');

      return; }

    try {
      const target = resolveAlohakLink(url, entryRef.current);

      if (lastLink.current === url) return;

      lastLink.current = url;
      lifecycle.reset(); setBootstrap(''); setRoute(target); setReload(n => n + 1); setError('');
    } catch (cause) { setError(String(cause)); }
  };

  useEffect(() => {
    if (AppState.currentState === 'active') nativeTelemetry.event('active');

    void Linking.getInitialURL().then(url => { if (url) openLink.current(url); });
    const subscription = Linking.addEventListener('url', ({ url }) => openLink.current(url));
    const state = AppState.addEventListener('change', value => {
      if (['active', 'inactive', 'background'].includes(value)) nativeTelemetry.event(value as 'active' | 'inactive' | 'background');

      if (value !== 'active') void nativeTelemetry.flush();

      const ready = lifecycle.stateChanged(value);

      if (value !== 'active') setBootstrap('');
      else {
        lastLink.current = undefined;

        if (ready) setBootstrap(JSON.stringify({ documentId: ready.documentId, script: mobileBootstrap(ready.documentId, Platform.OS === 'ios' ? 'ios' : 'android') }));
      }
    });

    return () => { subscription.remove(); state.remove(); lifecycle.reset(); };
  }, [lifecycle]);

  async function saveSettings(value: MobileSettingsInput, loadDeployment = true) {
    setSettingsBusy(true);

    try {
      const saved = await settings.save(value);

      if (loadDeployment) applySettings(saved);
      else {
        savedSettings.current = saved; setBookmarks(saved.bookmarks);
        const grant = grantForEntry(saved.scopeURL);

        broker.approve(saved.fixtureApproved ? grant : undefined); broker.approveStorage(saved.storageApproved ? grant : undefined);
        setApproved(saved.fixtureApproved); setStorageApproved(saved.storageApproved); setError('');
      }

      return true;
    } catch { setError('Could not save deployment settings or bookmarks. Retry before restarting; changes are not durable.');

      return false; }
    finally { setSettingsBusy(false); }
  }

  function configure() {
    try {
      const scopeURL = deploymentScope(input), same = scopeURL === entry;

      void saveSettings({ scopeURL, entryURL: same ? savedSettings.current?.entryURL ?? scopeURL : scopeURL, bookmarks,
        fixtureApproved: same && approved, storageApproved: same && storageApproved });
    } catch (cause) { setError(String(cause)); }
  }

  function permission(fixtureApproved: boolean, storageApproved: boolean) {
    // Revocation takes effect before persistence, including during pending reads.
    if (!fixtureApproved) { broker.approve(); setApproved(false); }

    if (!storageApproved) { broker.approveStorage(); setStorageApproved(false); }

    if (savedSettings.current) void saveSettings({ ...savedSettings.current, fixtureApproved, storageApproved }, false);
  }

  async function addBookmark(name: string, url: string) {
    try {
      if (!savedSettings.current) throw new Error('Set a deployment scope first.');

      return await saveSettings(saveMobileBookmark({ ...savedSettings.current, fixtureApproved: approved, storageApproved }, name, url), false);
    } catch (cause) { setError(cause instanceof Error && cause.name !== 'ZodError' ? cause.message : 'Use a bookmark name of 1–80 characters and at most 100 bookmarks.');

      return false; }
  }

  async function openBookmark(url: string) {
    try {
      if (!savedSettings.current) throw new Error('Set a deployment scope first.');

      const entryURL = bookmarkTarget(savedSettings.current.scopeURL, url);

      if (await saveSettings({ ...savedSettings.current, entryURL, fixtureApproved: approved, storageApproved })) setShowSettings(false);
    } catch (cause) { setError(String(cause)); }
  }

  function removeBookmark(url: string) {
    if (savedSettings.current) void saveSettings({ ...savedSettings.current, fixtureApproved: approved, storageApproved, bookmarks: bookmarks.filter(item => item.url !== url) }, false);
  }

  function onDocument(event: DocumentEvent) {
    if (event.state === 'loading') documentStarted.current = Date.now();
    else {
      const end = Date.now();

      nativeTelemetry.record('mobile.webview.load', event.state, documentStarted.current ?? end, end, event.state === 'ready');
      documentStarted.current = undefined;
    }

    const ready = lifecycle.documentChanged(event);

    setBootstrap(''); setDocument(event);

    if (ready) {
      setBootstrap(JSON.stringify({ documentId: event.documentId, script: mobileBootstrap(event.documentId, Platform.OS === 'ios' ? 'ios' : 'android') }));
    }

    if (event.state === 'error') setError(event.message ?? 'WebView load failed.');
  }

  const grant = entry ? grantForEntry(entry) : undefined;

  return <ShellThemeContext.Provider value={theme}><SafeAreaProvider><SafeAreaView style={[styles.screen, { backgroundColor: theme.background }]}>
    <StatusBar barStyle={darkShell(theme) ? 'light-content' : 'dark-content'} backgroundColor={theme.background} />
    <View style={[styles.toolbar, { backgroundColor: theme.surface }]}><Button title={showSettings ? 'Return to workspace' : 'Native settings'} onPress={() => setShowSettings(v => !v)} />
      <Button title="Back" disabled={navigation.key !== viewKey || !navigation.back} onPress={() => webView.current?.goBack()} />
      <Button title="Forward" disabled={navigation.key !== viewKey || !navigation.forward} onPress={() => webView.current?.goForward()} />
      <Button title="Reload" disabled={!entry} onPress={() => { lifecycle.reset(); setBootstrap(''); webView.current?.reload(); }} /></View>
    {showSettings && <ConnectionDiagnosticsDocument.Provider value={document?.documentURL || route}><ScrollView style={styles.settings} contentContainerStyle={styles.settingsContent} keyboardShouldPersistTaps="handled" automaticallyAdjustKeyboardInsets>
      <Text accessibilityRole="header" style={styles.title}>Native settings</Text>
      <Text>Approve only a deployment whose scripts you trust. GitHub credentials stay in native secure storage; page storage and GitHub approvals are independent.</Text>
      <Text>Deployment scope (HTTPS origin or directory subpath)</Text>
      <TextInput accessibilityLabel="HTTPS deployment scope" editable={!settingsBusy} autoCapitalize="none" autoCorrect={false} value={input} onChangeText={setInput} placeholder="https://your-pages-host/ or https://your-pages-host/project/" style={styles.input} />
      <Button title={settingsBusy ? 'Loading or saving deployment…' : 'Set deployment'} disabled={settingsBusy} onPress={configure} />
      {grant && <><Text>Connection grant scope: {grant.origin}{grant.subpath}</Text>
        <Text>Grant each connection below to share it with web apps in this scope. Changing scope does not expand existing connection grants.</Text>
        <DeploymentBookmarks bookmarks={bookmarks.filter(bookmark => matchesMobileGrant(grant, bookmark.url))} busy={settingsBusy} currentURL={document?.state === 'ready' ? document.documentURL : route} add={addBookmark} open={url => void openBookmark(url)} remove={removeBookmark} />
        <View style={styles.toolbar}><Switch accessibilityLabel="Approve fixture bridge" disabled={settingsBusy} value={approved} onValueChange={value => permission(value, storageApproved)} /><Text>Approve fixture bridge</Text></View>
        <Text>Page data namespace: {grant.origin}. All approved paths on this origin share data; no GitHub/S3 credentials belong here.</Text>
        <View style={styles.toolbar}><Switch accessibilityLabel="Approve page storage" disabled={settingsBusy} value={storageApproved} onValueChange={value => permission(approved, value)} /><Text>Approve page storage</Text></View></>}
      <Button title={showDiagnostics ? 'Hide diagnostics' : 'Diagnostics'} onPress={() => setShowDiagnostics(value => !value)} />
      {showDiagnostics && <><Text selectable>Mobile build commit: {String(Constants.expoConfig?.extra?.buildCommit ?? 'unavailable')}</Text><Text>Native document: {document?.state ?? 'not loaded'} {document?.documentURL}</Text></>}
      <GitHubConnections grant={grant} />
      <VdConnections grant={grant} />
      <ChatGPTConnections grant={grant} />
      <PiConnections grant={grant} />
      <CacheSettings />
    </ScrollView></ConnectionDiagnosticsDocument.Provider>}
    {error ? <Text accessibilityRole="alert" style={[styles.error, { color: theme.error }]}>{error}</Text> : null}
    {entry && <View style={[styles.webview, showSettings && styles.retainedWebview]} accessibilityElementsHidden={showSettings} importantForAccessibility={showSettings ? 'no-hide-descendants' : 'auto'}><AlohakWebView ref={webView} key={viewKey} style={[styles.webview, { backgroundColor: theme.background }]} entryURL={route} scopeURL={grant!.origin + grant!.subpath} bootstrap={bootstrap}
      onNavigation={(back, forward) => { if (currentViewKey.current === viewKey) setNavigation({ key: viewKey, back, forward }); }}
      onDocument={({ nativeEvent }) => { if (currentViewKey.current === viewKey) onDocument(nativeEvent); }}
      onMessage={({ nativeEvent }) => {
        if (currentViewKey.current !== viewKey) return;

        const sender = webView.current;

        void broker.handleAsync(nativeEvent, nativeEvent.data).then(result => {
          // Each command resolves its original native message. Never route a
          // response through React state or a replacement view's current ref.
          return sender?.respond(nativeEvent.replyId, JSON.stringify(result));
        }).catch(() => {
          // Disposed native views reject commands; the page client has its own
          // bounded timeout and never retries ambiguous operations implicitly.
        });
      }} /></View>}
  </SafeAreaView></SafeAreaProvider></ShellThemeContext.Provider>;
}

const styles = StyleSheet.create({
  screen: { flex: 1 }, toolbar: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', justifyContent: 'space-between', padding: 8 },
  settings: { flex: 1 }, settingsContent: { padding: 24, gap: 16, width: '100%', maxWidth: 960, alignSelf: 'center', paddingBottom: 64 },
  title: { fontSize: 28, fontWeight: '700' },
  retainedWebview: { display: 'none' },
  input: { borderWidth: 1, padding: 12, fontSize: 16, marginVertical: 12 },
  error: { padding: 12 }, webview: { flex: 1 },
});
