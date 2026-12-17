import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { expect, onTestFinished, vi } from 'vitest'
import { setStructuredAgentSessionHost } from '../native-chat/agent-session-wire/host/structured-agent-session-registry'
import { eventually } from '../native-chat/agent-session-wire/host/testing/structured-agent-session-queued-message-rig-provider.test-fixture'
import { OrchestrationDb } from '../runtime/orchestration/db/orchestration-db'
import { BotItemWriteRevisions } from './bot-item-write-revisions'
import type { TabPerson } from './team-share/teammate-rules'
import type { Automation } from '../../shared/automations/automation-definition'
import type { Bot } from '../../shared/bot-types'
import type { AgentSessionExecutionLocation } from '../../shared/agent-session/lifecycle/agent-session-record'
import type { OrcaSessionId } from '../../shared/agent-session/identity/orca-session-address'
import { testOrcaSessionId } from '../../shared/agent-session/identity/orca-session-address-test-fixture'
import { LOCAL_EXECUTION_HOST_ID } from '../../shared/execution-host/execution-host'
import { folderWorkspaceKey } from '../../shared/workspace/identity/workspace-scope'
import type { StructuredAgentSessionHost } from '../native-chat/agent-session-wire/host/structured-agent-session-host'
import {
  createQueuedMessageTestRig,
  QUEUED_RIG_CALLER,
  type QueuedMessageTestRig
} from '../native-chat/agent-session-wire/host/testing/structured-agent-session-queued-message-rig.test-fixture'
import {
  HOST_TEST_NOW,
  hostTestAttachParams,
  hostTestOperationId
} from '../native-chat/agent-session-wire/host/testing/structured-agent-session-host-test-data.test-fixture'
import type { OrcaRuntimeService } from '../runtime/orca-runtime'
import type { BotItemsRemote } from './bot-items-ops'
import { BotItemsStore } from './bot-items-store'

export const HOME = testOrcaSessionId('9a1c4c55-1f7e-4c55-9d43-1b1a8c3c2100')
export const TASK_CHAT = testOrcaSessionId('9a1c4c55-1f7e-4c55-9d43-1b1a8c3c2101')
export const BG_TASK_CHAT = testOrcaSessionId('9a1c4c55-1f7e-4c55-9d43-1b1a8c3c2102')
export const NO_TASK_CHAT = testOrcaSessionId('9a1c4c55-1f7e-4c55-9d43-1b1a8c3c2103')
export const testChatId = (n: number) =>
  testOrcaSessionId(`9a1c4c55-1f7e-4c55-9d43-1b1a8c3c21${String(n).padStart(2, '0')}`)
export const newerChats = (count: number) =>
  Array.from({ length: count }, (_, index) =>
    testOrcaSessionId(`9a1c4c55-1f7e-4c55-9d43-${String(index).padStart(12, '0')}`)
  )
export const HOME_FOLDER_ID = 'fw-bot-2100'
export const MAIL = { kind: 'agent' as const, senders: [], orchestration: null }
export const BOT_ACTOR = { kind: 'bot' as const, botId: 'bot-2100', chatId: TASK_CHAT }

export const makeBot = (chatSessionId: string = HOME): Bot => ({
  id: 'bot-2100',
  name: 'Finish Bot',
  hostId: 'local',
  folder: 'finish-bot',
  folderWorkspaceId: HOME_FOLDER_ID,
  agent: 'codex',
  avatar: null,
  paused: false,
  permissionMode: 'ask',
  notifications: { needsPermission: true, taskComplete: true, couldNotFinish: true },
  members: [],
  slack: null,
  chatSessionId,
  linear: null,
  github: null,
  createdAt: 1,
  updatedAt: 1
})

// oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: narrow test stubs for real host/store invariants.
export const asStub = <T>(stub: unknown) => stub as T
export const asRuntime = (stub: unknown) => asStub<OrcaRuntimeService>(stub)

export const botLoc = (
  workspaceId = folderWorkspaceKey(HOME_FOLDER_ID)
): AgentSessionExecutionLocation => ({
  executionHostId: LOCAL_EXECUTION_HOST_ID,
  wslDistro: null,
  workspaceId,
  workspaceKind: 'folder'
})

export const asyncItemsRemote = (store: BotItemsStore, onItemsRead?: () => void): BotItemsRemote =>
  asStub<BotItemsRemote>({
    chatsHoldingItems: async (botId: string, chatIds: readonly string[]) => {
      const result = store.chatsHoldingItems(botId, chatIds)
      onItemsRead?.()
      return result
    },
    openInChats: async (botId: string, chatIds: readonly string[], limit: number) =>
      store.openInChats(botId, chatIds, limit),
    list: async (query: Parameters<BotItemsStore['list']>[0]) => store.list(query)
  })

export const attachChat = (
  host: StructuredAgentSessionHost,
  sessionId: OrcaSessionId,
  threadId: string,
  location = botLoc()
) =>
  host.attach(
    QUEUED_RIG_CALLER,
    hostTestAttachParams(null, {
      envelope: {
        sessionId,
        clientOperationId: hostTestOperationId(),
        expectedRuntimeFence: null,
        payloadFingerprint: ''
      },
      providerHandle: { kind: 'codex', threadId },
      location
    })
  )

export const makeAuto = (
  id: string,
  botId: string,
  sessionId: string,
  enabled: boolean
): Automation =>
  asStub<Automation>({
    id,
    name: id,
    prompt: 'p',
    enabled,
    createdAt: 1,
    updatedAt: 1,
    bot: { botId, runsIn: 'chat', resultsTo: 'chat', chat: { sessionId } }
  })

// Closes on the rig host's default clock, which also stamps tab reopens.
export const addDoneItem = (
  store: BotItemsStore,
  botId: string,
  chatId: string,
  title = 'Ship PR',
  closedAt = HOST_TEST_NOW
) => {
  const actor = { kind: 'bot' as const, botId, chatId }
  const added = store.add(
    {
      ownerBotId: botId,
      chatId,
      status: 'working',
      source: { kind: 'chat', title },
      title,
      links: []
    },
    actor
  )
  store.close(added.uid, 'done', 'Shipped', actor, undefined, closedAt)
  return added.uid
}

export const addOpenItem = (
  store: BotItemsStore,
  botId: string,
  chatId: string,
  title = 'Still open'
) => {
  const actor = { kind: 'bot' as const, botId, chatId }
  return store.add(
    {
      ownerBotId: botId,
      chatId,
      status: 'working',
      source: { kind: 'chat', title },
      title,
      links: []
    },
    actor
  ).uid
}

export const attachFinishedBackgroundChats = async (
  r: QueuedMessageTestRig,
  store: BotItemsStore,
  botId: string,
  chats: readonly OrcaSessionId[],
  closedAt?: number
) => {
  for (const chat of chats) {
    expect(await attachChat(r.host, chat, `thread-${chat}`)).toMatchObject({ ok: true })
    await r.host.setSessionTabVisibility(chat, false, undefined, { background: true })
    addDoneItem(store, botId, chat, 'Ship PR', closedAt)
  }
}

export async function attachPersonalBackgroundChats(
  r: QueuedMessageTestRig,
  chats: readonly OrcaSessionId[]
) {
  for (const sessionId of chats) {
    const threadId = `thread-${sessionId}`
    expect(await attachChat(r.host, sessionId, threadId)).toMatchObject({ ok: true })
    const clientMessageId = await r.workingSend({ sessionId })
    await r.host.settleLateDispatch({
      sessionId,
      clientMessageId,
      providerIdentity: {
        provider: 'codex',
        threadId,
        turnId: `turn-${clientMessageId}`,
        ordinal: 0
      }
    })
    await r.host.setSessionTabVisibility(sessionId, false, undefined, { background: true })
  }
}

export async function setupFinishedChat(sessionId: OrcaSessionId = TASK_CHAT, now?: () => number) {
  const tmpDir = mkdtempSync(join(tmpdir(), 'orca-finished-chat-'))
  let d: OrchestrationDb | undefined
  let itemsStore: BotItemsStore | undefined
  let rig: QueuedMessageTestRig | undefined
  onTestFinished(async () => {
    setStructuredAgentSessionHost(null)
    await rig?.dispose()
    d?.close()
    itemsStore?.dispose()
    rmSync(tmpDir, { recursive: true, force: true })
  })
  const db = (d = new OrchestrationDb(join(tmpDir, 'orchestration.db')))
  const store = (itemsStore = BotItemsStore.open(join(tmpDir, 'bot-items.sqlite')))
  const r = (rig = await createQueuedMessageTestRig({
    sessionId,
    location: botLoc(),
    now,
    restartable: true
  }))
  setStructuredAgentSessionHost(r.host)
  await eventually(() =>
    expect(r.host.collaboratorsForTests().sessions.get(sessionId)?.child?.phase).toBe('ready')
  )
  await r.host.setSessionTabVisibility(sessionId, true)
  expect(await attachChat(r.host, HOME, 'thread-home')).toMatchObject({ ok: true })
  await r.host.setSessionTabVisibility(HOME, true)
  const bot = makeBot(HOME)
  const automations: Automation[] = []
  const itemWrites = new BotItemWriteRevisions()
  let onItemsRead: (() => void) | undefined
  let linkedSessions = new Set<string>()
  const tabPeople = new Map<string, TabPerson[]>()
  let lookSessions = new Set<string>()
  const emptyRuns = (): { sessionId: string; startedAt: number; endedAt?: number }[] => []
  const bg = {
    tidy: new Set<string>(),
    lookRuns: emptyRuns(),
    tidyRuns: emptyRuns(),
    bots: [bot],
    folders: [{ id: HOME_FOLDER_ID, folderPath: '/tmp/bots/finish-bot' }]
  }
  const runtime = asRuntime({
    ensureStructuredAgentSessionHost: async () => {},
    bots: { list: () => bg.bots, assertEnabled: () => {} },
    requireStore: () => ({
      getFolderWorkspaces: () => bg.folders,
      getBots: () => bg.bots,
      getBotsIncludingPending: () => bg.bots
    }),
    chatTabPeople: (id: string) => tabPeople.get(id) ?? ['owner'],
    chatTabPersonOf: () => 'owner' as const,
    closeChatTabs: async () => ({ hostList: true }),
    captureStructuredAgentSessionPresentation: () => ({ raw: null, saved: [] }),
    currentLocalStructuredSessionPresentation: () => null,
    retireStructuredAgentSessionTabFromSnapshot: vi.fn(),
    removeCapturedStructuredSessionSavedTabs: vi.fn(),
    publishStructuredAgentSessionTab: async ({ sessionId: sid }: { sessionId: string }) => {
      await r.host.setSessionTabVisibility(sid, true)
    },
    focusLaunchedChatInHostWindow: vi.fn(),
    getExistingOrchestrationDb: () => db,
    getOrchestrationDb: () => db,
    listAutomations: () => automations,
    lookAround: {
      botOfLook: (id: string) => (lookSessions.has(id) ? bot.id : null),
      botOfTidyUp: (id: string) => (bg.tidy.has(id) ? bot.id : null),
      get: () => ({
        runs: bg.lookRuns,
        suggestions: [],
        dismissals: [],
        tidyUp: { runs: bg.tidyRuns }
      })
    },
    getExternalConversationSeam: () => ({
      linkForSession: (id: string) => (linkedSessions.has(id) ? { sessionId: id } : undefined)
    }),
    botItems: {
      itemWrites,
      existingStore: async () => asyncItemsRemote(store, () => onItemsRead?.())
    }
  })
  return {
    tabPeople,
    rig: r,
    db,
    store,
    bot,
    runtime,
    automations,
    itemWrites,
    bg,
    reopenItemsStore: () => {
      itemsStore?.dispose()
      itemsStore = BotItemsStore.open(join(tmpDir, 'bot-items.sqlite'))
      return itemsStore
    },
    setOnItemsRead: (fn: (() => void) | undefined) => {
      onItemsRead = fn
    },
    setLinked: (ids: string[]) => {
      linkedSessions = new Set(ids)
    },
    setLook: (ids: string[]) => {
      lookSessions = new Set(ids)
    }
  }
}
