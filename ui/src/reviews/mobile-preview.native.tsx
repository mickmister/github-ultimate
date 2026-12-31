import { useCallback, useEffect, useRef, useState } from 'react';
import { AppState, BackHandler, Modal, Pressable, Text, View } from 'react-native';
import { WebView } from 'react-native-webview';
import { randomUUID } from 'expo-crypto';
// @ts-ignore Generated automatically by Metro's existing asset preparation.
import editor from '../../.generated/editcopy-source.js';
import { MobilePreviewAuthority } from './mobile-preview-policy';
import { activationPayload, cleanupPayload, documentPayload, probePayload } from './mobile-preview-payload';

const text = { color: '#edf2fc' };
const button = { minHeight: 44, padding: 12, justifyContent: 'center' as const };

export function MobilePreview({ url, onClose }: { id: string; url: string; onClose: () => void }) {
  const [authority] = useState(() => new MobilePreviewAuthority(url, randomUUID()));
  const web = useRef<WebView>(null);
  const [consent, setConsent] = useState(false);
  const [ready, setReady] = useState(false);
  const [blocked, setBlocked] = useState(false);
  const [editing, setEditing] = useState(false);
  const source = useRef({ uri: url }).current;
  const revoke = useCallback(() => {
    authority.revoke(); web.current?.stopLoading(); web.current?.injectJavaScript(cleanupPayload);
    setReady(false); setBlocked(true); setEditing(false);
  }, [authority]);
  const close = useCallback(() => { revoke(); onClose(); }, [revoke, onClose]);

  useEffect(() => {
    const back = BackHandler.addEventListener('hardwareBackPress', () => { close();

 return true; });
    const state = AppState.addEventListener('change', value => { if (value !== 'active') revoke(); });

    return () => {
      back.remove(); state.remove(); authority.revoke();
      web.current?.stopLoading(); web.current?.injectJavaScript(cleanupPayload);
    };
  }, [authority, close, revoke]);

  return <Modal visible animationType="slide" onRequestClose={close} presentationStyle="fullScreen">
    <View style={{ flex: 1, backgroundColor: '#161b26', paddingTop: 44, paddingBottom: 24 }}>
      <Text accessibilityRole="header" style={[text, { paddingHorizontal: 12 }]}>Dedicated review preview · {new URL(url).host}</Text>
      <Text selectable style={[text, { padding: 12 }]}>{url}</Text>
      <Pressable accessibilityRole="button" style={button} onPress={close}><Text style={text}>Back to board / revoke</Text></Pressable>
      {!consent ? <View style={{ padding: 12, gap: 12 }}>
        <Text style={text}>Load this approved site separately? This is not the board iframe: its login, scroll and temporary state do not carry over. No app credentials or actions are shared. Page scripts and network requests still run normally.</Text>
        <Text style={text}>Edits stay temporary in this preview. Copy or select Markdown before leaving. Back, navigation, backgrounding or closing revokes the editor. The board stays open.</Text>
        <Pressable accessibilityRole="button" style={button} onPress={() => setConsent(true)}><Text style={text}>I consent — load this exact preview</Text></Pressable>
      </View> : blocked ? <Text accessibilityRole="alert" style={[text, { padding: 12 }]}>Preview revoked or navigation blocked. Return to the board and reopen to consent again.</Text> : <>
        <Pressable accessibilityRole="button" disabled={!ready} style={button} onPress={() => {
          const document = authority.activation();

          if (!document) return;

          web.current?.injectJavaScript(activationPayload(editor, url, authority.session, document)); setEditing(true);
        }}><Text style={text}>{editing ? 'Editor requested · use pencil for Markdown' : ready ? 'Activate local text editor' : 'Loading exact document…'}</Text></Pressable>
        <WebView ref={web} source={source} style={{ flex: 1 }}
          // '*' prevents RNC's default Linking.openURL fallback. EVERY request
          // is handled by our rejecting callback instead, including app schemes.
          originWhitelist={['*']} onShouldStartLoadWithRequest={request => {
            if (request.isTopFrame === false || !authority.allows(request.url)) { revoke();

 return false; }

            return true;
          }}
          onLoadStart={event => { authority.start(event.nativeEvent.url); setReady(false); setEditing(false);

            if (!authority.allows(event.nativeEvent.url)) revoke(); }}
          onLoad={event => {
            const documentId = randomUUID();

            if (!authority.loaded(event.nativeEvent.url, documentId)) { revoke();

 return; }

            web.current?.injectJavaScript(probePayload(url, authority.session, documentId));
          }}
          onMessage={event => { if (authority.accept(event.nativeEvent.url, event.nativeEvent.data)) setReady(true); }}
          onNavigationStateChange={state => { if (!authority.allows(state.url)) revoke(); }}
          onError={revoke} onHttpError={revoke} onOpenWindow={revoke}
          onContentProcessDidTerminate={revoke} onRenderProcessGone={revoke}
          incognito sharedCookiesEnabled={false} thirdPartyCookiesEnabled={false} cacheEnabled={false}
          allowFileAccess={false} allowFileAccessFromFileURLs={false} allowUniversalAccessFromFileURLs={false}
          mixedContentMode="never" javaScriptCanOpenWindowsAutomatically={false} setSupportMultipleWindows
          allowsBackForwardNavigationGestures={false} webviewDebuggingEnabled={false}
          geolocationEnabled={false} mediaCapturePermissionGrantType="deny" allowsInlineMediaPlayback={false}
          allowsProtectedMedia={false} paymentRequestEnabled={false} allowsLinkPreview={false}
          mediaPlaybackRequiresUserAction onFileDownload={revoke}
          injectedJavaScriptBeforeContentLoaded={documentPayload(url, authority.session)}
          injectedJavaScriptForMainFrameOnly injectedJavaScriptBeforeContentLoadedForMainFrameOnly
        />
      </>}
    </View>
  </Modal>;
}
