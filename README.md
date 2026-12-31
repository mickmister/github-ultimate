# Alohak

Write type-safe software development workflows with [TanStack Workflow](https://github.com/TanStack/workflow). Run them in GitHub Actions.

Give a coding agent a task. Have a second agent test the exact commits. If a test fails, send the failure back to the original agent. You decide when to step in.

## Put your review process in TypeScript

Suppose your team wants a human to review every database migration before an agent writes code. Here is how that rule looks in a workflow with your own `agents` and `review` helpers:

```ts
import { createWorkflow } from '@tanstack/workflow-core'
import { agents, review } from './team'

export const develop = createWorkflow({ id: 'develop', version: 'v1' })
  .handler(async ctx => {
    const plan = await ctx.step('plan', () => agents.plan(ctx.input))

    if (plan.changesDatabase) {
      const decision = await review(ctx, 'migration', plan)
      if (!decision.approved) return { status: 'needs-revision' }
    }

    let changes = await ctx.step('implement', () => agents.implement(plan))
    let tests = await ctx.step('test', () => agents.test(changes))

    if (!tests.passed) {
      changes = await ctx.step('repair', () => agents.repair(changes, tests))
      tests = await ctx.step('retest', () => agents.test(changes))
    }

    return review(ctx, 'handoff', { changes, tests })
  })
```

Want to review every plan? Remove the `if` around the migration review. Rename `changesDatabase` in the plan type and TypeScript shows you which workflows need an edit.

## Make it yours

Your deployment repository holds your workflows, agent instructions and GitHub Actions entry point. Keep the rules in TypeScript so your team can review a change to the process in a pull request.

Choose the model, tools and skills for each role. Use [typed middleware](https://github.com/TanStack/workflow/blob/main/docs/concepts/middleware.md) to add a service like `ctx.notify`. Send review links to Slack or Discord from one shared helper.

## See a workflow in action

[Watch a local simulation of a repair loop](https://github.com/mickmister/gh-agentic-workflows/blob/HEAD/experiments/remote-composition-protocol/src/local-runner/loop.gif) or [try the local runner](https://github.com/mickmister/gh-agentic-workflows/tree/HEAD/experiments/remote-composition-protocol/src/local-runner). Explore the [development workflow example](https://github.com/mickmister/gh-agentic-workflows/blob/HEAD/experiments/remote-composition-protocol/src/development-pilot/develop.example.ts) to see how each agent reports its results.

[GitHub Ultimate extension and development reference](GITHUB-ULTIMATE.md)
