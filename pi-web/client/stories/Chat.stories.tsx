import { useState } from 'react';
import { useCanonicalWorkflow } from '../chat/CanonicalWorkflow.hooks';
import { useSettings } from '../chat/Settings.hooks';
import type { Meta, StoryObj } from '@storybook/react-vite';
import { DesktopChat, PhoneChat, TabletChat } from '../chat/Chat.view';
import type { ChatModel } from '../chat/Chat.hooks';
import { useTheme } from '../hooks/useTheme';
import { usePreviewSlots } from '../chat/PreviewSlots.hooks';
import { conversation, tools } from './sdk-messages';
import { useBeads } from '../chat/Beads.hooks';
import { fixtureWorkspace, storyBeadsHost } from './beads-fixture';
import { runsWorkspace, useStoryRuns, workflow, workflowNotices } from './runs-fixture';
import type { ChatMessage } from '../../../hosted/pi-chat-contract';

type Mode = 'conversation' | 'draft' | 'tools' | 'interrupted' | 'save-error' | 'beads' | 'runs' | 'global-runs' | 'workflow-active' | 'workflow-complete' | 'workflow-failed' | 'workflow-multiple';
function ChatStory({ mode = 'conversation', device = 'desktop' }: { mode?: Mode; device?: 'phone' | 'tablet' | 'desktop' }) {
  const settings = useSettings(device);
  const beads = useBeads(fixtureWorkspace, storyBeadsHost), [panel, choosePanel] = useState<'chat' | 'beads' | 'runs'>(mode === 'beads' ? 'beads' : mode === 'runs' ? 'runs' : 'chat');
  const [section, chooseSection] = useState<'agents' | 'runs'>(mode === 'global-runs' ? 'runs' : 'agents');
  const runs = useStoryRuns('global', section === 'runs');
  const workflows = mode.startsWith('workflow-') ? [workflow(mode === 'workflow-active' ? 'running' : mode === 'workflow-failed' ? 'failed' : 'complete'), ...(mode === 'workflow-multiple' ? [workflow('running', 1, 126)] : [])] : [];
  const notices = mode === 'workflow-complete' || mode === 'workflow-multiple' ? workflowNotices(workflows[0]) : [];
  const selectedWorkspace = workflows.length || mode.includes('runs') ? runsWorkspace : { repository: 'example/storage', workspace: 'storybook-workspace' };
  const launchMessages: ChatMessage[] = workflows.flatMap((item, index) => {
    const assistant = tools[1]; if (assistant.role !== 'assistant') throw Error('Expected the SDK assistant fixture.');
    return [{ role: 'user', content: 'Keep my draft while I review this workflow.', timestamp: 1795485443000 },
      { ...assistant, content: [{ type: 'toolCall', id: `launch-${index}`, name: 'codemode', arguments: { code: 'text(await tools.workflow_start(authorizedWork))' } }] },
      { role: 'toolResult', toolCallId: `launch-${index}`, toolName: 'codemode', content: [{ type: 'text', text: JSON.stringify(item.execution) }], isError: false, timestamp: 1795485445000 }];
  });
  const theme = useTheme(), [draft, setDraft] = useState(''), [search, setSearch] = useState(''), [showList, setShowList] = useState(device !== 'phone');
  const previews = usePreviewSlots(async () => ({ workspace: 'storybook-workspace', slots: [{ id: 'repo:storybook', title: 'Storybook', service: 'storybook', repository: 'example/repo', url: 'https://preview.example/storybook/' }] }));
  const [draftMode, setDraftMode] = useState(mode === 'draft'), [dirty, setDirty] = useState(mode === 'save-error');
  const [messages, setMessages] = useState(mode === 'draft' ? [] : workflows.length ? launchMessages : mode === 'tools' ? tools : conversation);
  const inference = { id: 'model', revision: '1', name: 'Configured inference', model: 'gpt-6.1-sol', hostedGrants: [] };
  const storage = { id: 'storage', revision: '1', name: 'Private conversations', endpoint: 'https://storage.example/', bucket: 'conversations', prefix: 'private/', region: 'us-east-1', addressing: 'path' as const, allowRead: true, allowUpload: true, allowOverwrite: false, hostedGrants: [] };
  const chats = [{ sessionId: 'conversation', reference: 'checkpoint', label: 'Browser conversation architecture', updatedAt: '2026-11-24T10:00:00Z', messageCount: 2 }];
  const canonicalWorkflow = useCanonicalWorkflow();
  const model: ChatModel = { canonicalWorkflow,
    diagnostics: { stats: { buffered: 0, active: 0, dropped: 0 }, uploading: false, url: '', message: '', canUpload: false, upload: async () => {}, copy: async () => {}, clear: () => {} },
    runs, section, chooseSection, reviewChanges: item => { choosePanel('runs'); void runs.openExecution(item); }, reviewWorkflow: url => { choosePanel('runs'); void runs.openReview(url); },
    workspaceCi: { enabled: false, value: undefined, error: undefined },
    workflows: { workflows, now: Date.parse('2026-12-03T12:00:00Z'), offline: false, error: false },
    beads, panel, choosePanel, attachment: undefined, attach: () => {}, sendAttachment: async () => {}, destinationSearch: '', setDestinationSearch: () => {}, closeAttachment: () => {}, changeAttachment: () => {},
    draftBeads: [], removeDraftBead: () => {}, pickerOpen: false, pickerSearch: '', setPickerSearch: () => {}, openPicker: () => {}, closePicker: () => {}, addPickedBeads: () => {}, workspaceChats: [],
    ...settings, openAlohak: () => {},
    copiedCount: 0, importCopied: async () => {},
    theme, previews, route: { kind: 'workspace', workspace: selectedWorkspace }, movedConversation: undefined, followConversation: async () => {}, workspace: selectedWorkspace, workspaces: [], canCreate: true, chooseWorkspace: () => {}, moveWorkspace: async () => {}, presentation: device, inference: [inference], storage: [storage], inferenceId: inference.id, storageId: storage.id, selectedInference: inference, selectedStorage: storage,
    snapshot: { title: 'Browser conversation architecture', sessionId: draftMode ? undefined : 'conversation', reference: draftMode ? undefined : 'checkpoint', messages, workflows, workflowNotices: notices, busy: false, dirty, phase: mode === 'interrupted' ? 'interrupted' : 'idle' },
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
export const LocalRuns: Story = { args: { mode: 'runs' } };
export const GlobalRuns: Story = { args: { mode: 'global-runs' } };
export const PhoneGlobalRuns: Story = { args: { mode: 'global-runs', device: 'phone' } };
export const TabletGlobalRuns: Story = { args: { mode: 'global-runs', device: 'tablet' } };
export const LaunchAnchoredActiveWorkflow: Story = { args: { mode: 'workflow-active' } };
export const LaunchAnchoredCompletionAndReview: Story = { args: { mode: 'workflow-complete' } };
export const LaunchAnchoredFailedWorkflow: Story = { args: { mode: 'workflow-failed' } };
export const MultipleLaunchAnchors: Story = { args: { mode: 'workflow-multiple' } };
export const PhoneLaunchAnchoredReview: Story = { args: { mode: 'workflow-complete', device: 'phone' } };
