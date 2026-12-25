import { afterEach, expect, it, onTestFinished } from 'vitest'
import { applyAgentSessionStatusEvent } from '../../shared/agent-session/view/agent-session-status-snapshot-fold'
import type { AgentSessionStatusSummary } from '../../shared/agent-session/agent-session-wire'
import { agentJournalSubmissionKey } from '../../shared/agent-session/journal/agent-session-journal-item-key'
import { AGENT_JOURNAL_THREAD_SCOPE } from '../../shared/agent-session/journal/agent-session-journal-types'
import { usageLimitStops } from '../../shared/bots/bot-usage-limit-stop'
import {
  HOST_TEST_NOW as NOW,
  HOST_TEST_SESSION as LOOK,
  HOST_TEST_THREAD as THREAD
} from '../native-chat/agent-session-wire/host/testing/structured-agent-session-host-test-data.test-fixture'
import {
  createQueuedMessageTestRig,
  type QueuedMessageTestRig
} from '../native-chat/agent-session-wire/host/testing/structured-agent-session-queued-message-rig.test-fixture'
import { eventually } from '../native-chat/agent-session-wire/host/testing/structured-agent-session-queued-message-rig-provider.test-fixture'
import { appendUsageLimitedTurn } from '../native-chat/agent-session-wire/host/testing/structured-agent-session-usage-limited-turn.test-fixture'
import { isUsageLimitChatOpen } from '../native-chat/agent-session-wire/recovery/structured-agent-session-usage-limit-disposition'
import { supersededLimitedLooks } from './bot-look-around-failures'
import { closeSupersededLook } from './bot-superseded-look-close'

import { setStructuredAgentSessionHost } from '../native-chat/agent-session-wire/host/structured-agent-session-registry'
import { runtimeBotAutomationSessions } from './bot-automation-sessions'
import {
  asRuntime,
  attachChat,
  BG_TASK_CHAT,
  botLoc,
  makeBot,
  NO_TASK_CHAT,
  TASK_CHAT
} from './bot-finished-chat-close.test-fixture'

const RESET = NOW + 24 * 60 * 60_000
let rig: QueuedMessageTestRig | undefined
afterEach(async () => rig?.dispose())

it.each([true, false])(
  'a look a later finished look superseded leaves every reader without its stop (loaded: %s)',
  async (loaded) => {
    rig = await createQueuedMessageTestRig({
      usageLimitAutoContinue: {
        isEnabled: () => true,
        isWorkspaceAsleep: () => false,
        subscribe: () => () => {}
      }
    })
    const { host, store } = rig
    await eventually(() =>
      expect(host.collaboratorsForTests().sessions.get(LOOK)?.child?.phase).toBe('ready')
    )
    // A client's feed, folded as the desktop's and the phone's are.
    const feed = new Map<string, AgentSessionStatusSummary>()
    host.subscribeStatus({ id: 'reader', emit: (e) => void applyAgentSessionStatusEvent(feed, e) })
    // A look runs as a background chat, and its account's limit stops it.
    await host.setSessionTabVisibility(LOOK, false, undefined, { background: true })
    const { journal } = await host.conversation(LOOK)
    const fence = store.getRecord(LOOK)!.lease.runtimeFence
    await appendUsageLimitedTurn(journal, { fence, resetsAt: RESET })
    host.collaboratorsForTests().clientDelivery.publishStatus(LOOK)
    await eventually(() => expect(usageLimitStops(feed, NOW)).toHaveLength(1))
    expect((await host.readUsageLimitContinue(LOOK))?.state).toBe('scheduled')
    if (!loaded) {
      await host.close(LOOK, 'evict')
      expect(host.hasSession(LOOK)).toBe(false)
    }

    // The limit lifts early and a later look finishes.
    const runs = [
      {
        sessionId: LOOK,
        startedAt: 1,
        endedAt: 2,
        error: 'limit',
        usageLimited: { resetsAt: RESET }
      },
      { sessionId: 'look-2', startedAt: 3, endedAt: 4 }
    ]
    expect(supersededLimitedLooks(runs)).toEqual([LOOK])
    await closeSupersededLook(host, LOOK)

    await eventually(() => expect(usageLimitStops(feed, NOW)).toEqual([]))
    // Nor does Orca continue it at the reset: only open chats are.
    expect(isUsageLimitChatOpen(store, LOOK)).toBe(false)
  }
)

it('aborts cleanly if the look tab is concurrently reopened before the queued hide runs', async () => {
  rig = await createQueuedMessageTestRig()
  const { host, store } = rig
  await eventually(() =>
    expect(host.collaboratorsForTests().sessions.get(LOOK)?.child?.phase).toBe('ready')
  )
  await host.setSessionTabVisibility(LOOK, false, undefined, { background: true })
  expect(store.isSessionInBackground(LOOK)).toBe(true)

  // Queue a reopen ahead of closeSupersededLook so the precheck sees the background state
  // while the serialized store check sees the reopened visible tab.
  const reopen = host.setSessionTabVisibility(LOOK, true)
  const close = closeSupersededLook(host, LOOK)
  await Promise.all([reopen, close])

  expect(store.isSessionTabVisible(LOOK)).toBe(true)
  expect(isUsageLimitChatOpen(store, LOOK)).toBe(true)
})

it('a later successful automation retires only unattended usage-limited chats', async () => {
  rig = await createQueuedMessageTestRig({
    sessionId: TASK_CHAT,
    location: botLoc(),
    restartable: true
  })
  const { host, store } = rig
  setStructuredAgentSessionHost(host)
  onTestFinished(() => setStructuredAgentSessionHost(null))
  const bot = makeBot()
  const sessions = runtimeBotAutomationSessions(asRuntime({ bots: { list: () => [bot] } }))
  const run = { automationId: 'scheduled', bot, rerun: false }
  for (const id of [BG_TASK_CHAT, NO_TASK_CHAT]) {
    expect(await attachChat(host, id, `thread-${id}`)).toMatchObject({ ok: true })
  }
  for (const id of [TASK_CHAT, BG_TASK_CHAT]) {
    await host.setSessionTabVisibility(id, false, undefined, { background: true })
    const { journal } = await host.conversation(id)
    await appendUsageLimitedTurn(journal, {
      fence: store.getRecord(id)!.lease.runtimeFence,
      resetsAt: RESET
    })
    await sessions.release(id, { ...run, scheduledFor: NOW, succeeded: false })
  }
  await host.setSessionTabVisibility(TASK_CHAT, true)
  const reply = await rig.workingSend({ fence: store.getRecord(TASK_CHAT)!.lease.runtimeFence })
  await rig.settleAccepted(reply, 'reply')
  await eventually(() => expect(host.readStatusSummary(TASK_CHAT)?.status).toBe('idle'))
  await host.setSessionTabVisibility(TASK_CHAT, false, undefined, { background: true })
  await sessions.release(NO_TASK_CHAT, { ...run, scheduledFor: RESET + 1, succeeded: true })
  expect(store.isSessionInBackground(BG_TASK_CHAT)).toBe(false)
  expect(store.isSessionInBackground(TASK_CHAT)).toBe(true)
})

it.each([true, false])(
  "keeps a limited look that holds its owner's queued message (loaded: %s)",
  async (loaded) => {
    rig = await createQueuedMessageTestRig()
    const { host, store } = rig
    await host.setSessionTabVisibility(LOOK, false, undefined, { background: true })
    const work = await rig.workingSend()
    const queued = await rig.send('also check the release', 'queue-if-active').result
    expect(queued).toMatchObject({ ok: true, value: { queued: { state: 'waiting' } } })
    const { journal } = await host.conversation(LOOK)
    await appendUsageLimitedTurn(journal, {
      fence: store.getRecord(LOOK)!.lease.runtimeFence,
      resetsAt: RESET,
      userItemId: agentJournalSubmissionKey(work)
    })
    await rig.settleAccepted(work, 'limited')
    await eventually(() => expect(host.publishedWork(LOOK)?.working).toBe(false))
    expect(await rig.drafts()).toMatchObject([{ state: 'waiting' }])
    if (!loaded) {
      await host.close(LOOK, 'evict')
    }

    await closeSupersededLook(host, LOOK)

    expect(isUsageLimitChatOpen(store, LOOK)).toBe(true)
    expect(host.hasSession(LOOK)).toBe(loaded)
  }
)

it('keeps a limited look whose question is not published yet', async () => {
  rig = await createQueuedMessageTestRig()
  const { host, store } = rig
  await eventually(() =>
    expect(host.collaboratorsForTests().sessions.get(LOOK)?.child?.phase).toBe('ready')
  )
  await host.setSessionTabVisibility(LOOK, false, undefined, { background: true })
  const { journal } = await host.conversation(LOOK)
  const fence = store.getRecord(LOOK)!.lease.runtimeFence
  await appendUsageLimitedTurn(journal, { fence, resetsAt: RESET })
  await journal.appendItem(
    { provider: 'codex', threadId: THREAD, turnId: 'asking', ordinal: 0 },
    {
      kind: 'question',
      question: 'Which branch?',
      options: [{ id: 'main', label: 'main' }],
      resolution: { state: 'pending', selectedOptionId: null, resolvedBy: null, resolvedAt: null }
    },
    { fence, turnScope: AGENT_JOURNAL_THREAD_SCOPE }
  )

  await closeSupersededLook(host, LOOK)

  expect(isUsageLimitChatOpen(store, LOOK)).toBe(true)
})
