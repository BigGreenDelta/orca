import { expect, it } from 'vitest'
import { makeVisiblePendingWorktreeCreation } from './pending-worktree-creation.test-fixture'
import { projectPendingStructuredWorktreeRequest } from './pending-worktree-structured-request'
import { pendingCreationChatOptions } from './pending-worktree-creation'

it('restores the original copy only on its own agent before chat handoff', () => {
  const pending = makeVisiblePendingWorktreeCreation('pending')
  pending.request.launchInputs = {
    chatSessionOptions: { agentCopy: 'codex.work', model: 'old', permissionMode: 'ask' }
  }
  pending.chatLaunchPick = { agent: 'claude', options: {} }
  expect(
    projectPendingStructuredWorktreeRequest(pending, pending.request).launchInputs
      ?.chatSessionOptions
  ).toEqual({})
  pending.chatLaunchPick = { agent: 'codex', options: { model: 'new' } }
  const launch = projectPendingStructuredWorktreeRequest(pending, pending.request)
  const expected = { agentCopy: 'codex.work', model: 'new', permissionMode: 'ask' }
  expect(launch.launchInputs?.chatSessionOptions).toEqual(expected)
  expect(launch.launchInputs?.sessionOptions).toEqual(expected)
  expect(pendingCreationChatOptions(pending)).toEqual(expected)
})
