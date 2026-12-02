import { useState } from 'react';
import { useSettings } from '../chat/Settings.hooks';
import type { Meta, StoryObj } from '@storybook/react-vite';
import { DesktopChat, PhoneChat, TabletChat } from '../chat/Chat.view';
import type { ChatModel } from '../chat/Chat.hooks';
import { useTheme } from '../hooks/useTheme';
import { usePreviewSlots } from '../chat/PreviewSlots.hooks';
import { conversation, tools } from './sdk-messages';
import { useBeads } from '../chat/Beads.hooks';
import { fixtureWorkspace, storyBeadsHost } from './beads-fixture';
import { useRuns } from '../chat/Runs.hooks';

type Mode = 'conversation' | 'draft' | 'tools' | 'interrupted' | 'save-error' | 'beads';
function ChatStory({ mode = 'conversation', device = 'desktop' }: { mode?: Mode; device?: 'phone' | 'tablet' | 'desktop' }) {
  const settings = useSettings(device);
  const beads = useBeads(fixtureWorkspace, storyBeadsHost), [panel, choosePanel] = useState<'chat' | 'beads' | 'runs'>(mode === 'beads' ? 'beads' : 'chat');
  const [section, chooseSection] = useState<'agents' | 'runs'>('agents');
  const runs = useRuns(fixtureWorkspace, [], false, false);
  const theme = useTheme(), [draft, setDraft] = useState(''), [search, setSearch] = useState(''), [showList, setShowList] = useState(device !== 'phone');
  const previews = usePreviewSlots(async () => ({ workspace: 'storybook-workspace', slots: [{ id: 'repo:storybook', title: 'Storybook', service: 'storybook', repository: 'example/repo', url: 'https://preview.example/storybook/' }] }));
  const [draftMode, setDraftMode] = useState(mode === 'draft'), [dirty, setDirty] = useState(mode === 'save-error');
  const [messages, setMessages] = useState(mode === 'draft' ? [] : mode === 'tools' ? tools : conversation);
  const inference = { id: 'model', revision: '1', name: 'Configured inference', model: 'gpt-6.1-sol', hostedGrants: [] };
  const storage = { id: 'storage', revision: '1', name: 'Private conversations', endpoint: 'https://storage.example/', bucket: 'conversations', prefix: 'private/', region: 'us-east-1', addressing: 'path' as const, allowRead: true, allowUpload: true, allowOverwrite: false, hostedGrants: [] };
  const chats = [{ sessionId: 'conversation', reference: 'checkpoint', label: 'Browser conversation architecture', updatedAt: '2026-11-24T10:00:00Z', messageCount: 2 }];
  const model: ChatModel = {
    runs, section, chooseSection, reviewChanges: () => {}, reviewWorkflow: () => {},
    workspaceCi: { enabled: false, value: undefined, error: undefined },
    workflows: { workflows: [], now: Date.parse('2026-11-24T10:00:00Z'), offline: false, error: false },
    beads, panel, choosePanel, attachment: undefined, attach: () => {}, sendAttachment: async () => {}, destinationSearch: '', setDestinationSearch: () => {}, closeAttachment: () => {}, changeAttachment: () => {},
    draftBeads: [], removeDraftBead: () => {}, pickerOpen: false, pickerSearch: '', setPickerSearch: () => {}, openPicker: () => {}, closePicker: () => {}, addPickedBeads: () => {}, workspaceChats: [],
    ...settings, openAlohak: () => {},
    copiedCount: 0, importCopied: async () => {},
    theme, previews, route: { kind: 'workspace', workspace: { repository: 'example/storage', workspace: 'storybook-workspace' } }, movedConversation: undefined, followConversation: async () => {}, workspace: { repository: 'example/storage', workspace: 'storybook-workspace' }, workspaces: [], canCreate: true, chooseWorkspace: () => {}, moveWorkspace: async () => {}, presentation: device, inference: [inference], storage: [storage], inferenceId: inference.id, storageId: storage.id, selectedInference: inference, selectedStorage: storage,
    snapshot: { title: 'Browser conversation architecture', sessionId: draftMode ? undefined : 'conversation', reference: draftMode ? undefined : 'checkpoint', messages, busy: false, dirty, phase: mode === 'interrupted' ? 'interrupted' : 'idle' },
    chats: chats.filter(chat => chat.label.toLowerCase().includes(search.toLowerCase())), search, draftMode, busy: false,
    error: dirty ? 'Storage is unavailable. Your unsaved reply is still in memory.' : '', draft, showList,
    setSearch, setDraft, setShowList, setInferenceId: () => {}, chooseStorage: () => {},
    connect: async () => {}, list: async () => { setShowList(true); },
    open: async () => { setMessages(conversation); setDraftMode(false); setShowList(device !== 'phone'); },
    create: async () => { setDraftMode(true); setMessages([]); setDraft(''); setShowList(device !== 'phone'); },
    send: async () => { if (!draft.trim()) return; setMessages(previous => [...previous, { role: 'user', content: draft, timestamp: Date.now() }]); setDraft(''); setDraftMode(false); },
    close: () => { setDraftMode(true); setMessages([]); }, copyLink: async () => {}, stop: () => {}, retrySave: async () => { setDirty(false); },
  };
  const View = device === 'phone' ? PhoneChat : device === 'tablet' ? TabletChat : DesktopChat;
  return <View model={model} />;
}
const meta = { title: 'Pi Web/Chat', component: ChatStory, args: { mode: 'conversation', device: 'desktop' } } satisfies Meta<typeof ChatStory>;
export default meta;
type Story = StoryObj<typeof meta>;
export const Conversation: Story = {};
export const Draft: Story = { args: { mode: 'draft' } };
export const ToolCalls: Story = { args: { mode: 'tools' } };
export const Interrupted: Story = { args: { mode: 'interrupted' } };
export const SaveError: Story = { args: { mode: 'save-error' } };
export const Phone: Story = { args: { device: 'phone' } };
export const Tablet: Story = { args: { device: 'tablet' } };
export const Beads: Story = { args: { mode: 'beads' } };
export const PhoneBeads: Story = { args: { mode: 'beads', device: 'phone' } };
