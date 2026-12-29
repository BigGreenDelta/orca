import { afterEach, expect, it, onTestFinished } from 'vitest'
import { HOST_TEST_NOW as NOW } from '../native-chat/agent-session-wire/host/testing/structured-agent-session-host-test-data.test-fixture'
import {
  createQueuedMessageTestRig,
  type QueuedMessageTestRig
} from '../native-chat/agent-session-wire/host/testing/structured-agent-session-queued-message-rig.test-fixture'
import { eventually } from '../native-chat/agent-session-wire/host/testing/structured-agent-session-queued-message-rig-provider.test-fixture'
import { appendUsageLimitedTurn } from '../native-chat/agent-session-wire/host/testing/structured-agent-session-usage-limited-turn.test-fixture'
import { setStructuredAgentSessionHost } from '../native-chat/agent-session-wire/host/structured-agent-session-registry'
import { runtimeBotAutomationSessions } from './runs/bot-automation-sessions'
import {
  asRuntime,
  attachChat,
  BG_TASK_CHAT,
  botLoc,
  makeBot,
  NO_TASK_CHAT,
  TASK_CHAT
} from './chats/bot-finished-chat-close.test-fixture'

const RESET = NOW + 24 * 60 * 60_000
let rig: QueuedMessageTestRig | undefined
afterEach(async () => rig?.dispose())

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
  const sessions = runtimeBotAutomationSessions(
    asRuntime({ parts: { bots: { records: { list: () => [bot] } } } })
  )
  const run = { automationId: 'scheduled', bot, rerun: false }
  for (const id of [BG_TASK_CHAT, NO_TASK_CHAT]) {
    expect(await attachChat(host, id, `thread-${id}`)).toMatchObject({ ok: true })
  }
  for (const id of [TASK_CHAT, BG_TASK_CHAT]) {
    await host.tabs.setSessionTabVisibility(id, false, undefined, { background: true })
    const { journal } = await host.conversation(id)
    await appendUsageLimitedTurn(journal, {
      fence: store.getRecord(id)!.lease.runtimeFence,
      resetsAt: RESET
    })
    await sessions.release(id, { ...run, scheduledFor: NOW, succeeded: false })
  }
  await host.tabs.setSessionTabVisibility(TASK_CHAT, true)
  const reply = await rig.workingSend({ fence: store.getRecord(TASK_CHAT)!.lease.runtimeFence })
  await rig.settleAccepted(reply, 'reply')
  await eventually(() => expect(host.readStatusSummary(TASK_CHAT)?.status).toBe('idle'))
  await host.tabs.setSessionTabVisibility(TASK_CHAT, false, undefined, { background: true })
  await sessions.release(NO_TASK_CHAT, { ...run, scheduledFor: RESET + 1, succeeded: true })
  expect(store.isSessionInBackground(BG_TASK_CHAT)).toBe(false)
  expect(store.isSessionInBackground(TASK_CHAT)).toBe(true)
})
