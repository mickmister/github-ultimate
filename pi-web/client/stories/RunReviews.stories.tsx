import type { Meta, StoryObj } from '@storybook/react-vite';
import { RunsStory } from './RunsStory';

const meta = { title: 'Pi Web/Runs/Review', component: RunsStory, args: { scenario: 'review' }, parameters: { docs: { description: { component: 'Document-only review feedback and acknowledgement. Form definitions remain readable and explicitly unsupported for response. Submissions only mutate the Storybook fixture, never a remote request.' } } } } satisfies Meta<typeof RunsStory>;
export default meta;
type Story = StoryObj<typeof meta>;
export const DocumentFeedback: Story = {};
export const MultipleDocuments: Story = { args: { scenario: 'review-multiple' } };
export const UnsupportedFormResponse: Story = { args: { scenario: 'review-forms' } };
export const Submitting: Story = { args: { scenario: 'review-saving' } };
export const SavedReceipt: Story = { args: { scenario: 'review-saved' } };
export const SubmissionFailedDraftRetained: Story = { args: { scenario: 'review-failure' } };
export const PhoneReview: Story = { args: { width: 390, height: 844 } };
