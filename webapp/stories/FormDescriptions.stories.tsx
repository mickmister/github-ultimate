import { useState } from 'react';
import type { Meta, StoryObj } from '@storybook/react-vite';
import type { ReviewArtifact } from '../../src/review-protocol';
import type { TaskForm } from '../../src/protocol';
import { ReviewForm } from '../src/features/reviews/ReviewForm';
import '../src/features/reviews/reviews.css';

const description = (level: string) => `${level} description with \`inline code\`.\n\n\`\`\`ts\nfunction example() {\n    return "${level}";\n}\n// ${'long-code-'.repeat(16)}\n\`\`\`\n\n[Safe link](https://example.com) <script>window.descriptionInjected = true</script><img src=x onerror="window.descriptionInjected = true">[Unsafe link](javascript:alert(1))`;
const form: TaskForm = {
  format: 'standard', version: 1, id: 'code-descriptions', title: 'Controlled test data', description: description('Form'),
  questions: [{ id: 'decision', type: 'choices', title: 'Choose an option', description: description('Question'), required: true,
    choices: [{ id: 'keep', label: 'Keep existing behavior', description: description('Choice') }] }],
};

function Fixture() {
  const [answer, setAnswer] = useState<ReviewArtifact['forms'][number]>({ member_id: 'test', bead_id: 'test', form_id: form.id,
    dsl: { resource: 'test.json', version_kind: 'git-blob', version: 'a'.repeat(40), snapshot: 'b'.repeat(40) }, answers: {}, intent: 'discussion' });
  const [submission, setSubmission] = useState('');

  return <main><ReviewForm form={form} answer={answer} busy={false} submitted={Boolean(submission)}
    onAnswer={(answers, intent) => setAnswer(previous => ({ ...previous, answers, intent }))}
    onSubmit={() => setSubmission(JSON.stringify({ answers: answer.answers, intent: answer.intent }))} />
    <output aria-label="Submitted payload">{submission}</output></main>;
}

export default { title: 'Web app/Form descriptions', component: ReviewForm, parameters: { layout: 'fullscreen' } } satisfies Meta<typeof ReviewForm>;
export const CodeBlocks: StoryObj = { render: () => <Fixture /> };
