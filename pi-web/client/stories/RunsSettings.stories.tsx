import type { Meta, StoryObj } from '@storybook/react-vite';
import { RunsStory } from './RunsStory';

const meta = { title: 'Pi Web/Runs/Settings', component: RunsStory, args: { scenario: 'settings', settings: true } } satisfies Meta<typeof RunsStory>;
export default meta;
type Story = StoryObj<typeof meta>;
export const ConfiguredDefaultStore: Story = {};
export const FirstSetup: Story = { args: { scenario: 'settings-unconfigured' } };
export const NoAuthorizedConnections: Story = { args: { scenario: 'settings-no-grants' } };
export const RevokedStoreAndEvidence: Story = { args: { scenario: 'settings-revoked' } };
export const InvalidPrefix: Story = { args: { scenario: 'settings-invalid' } };
export const LoadingConnections: Story = { args: { scenario: 'loading' } };
export const PhoneSettings: Story = { args: { width: 390, height: 844 } };
