import { journalSqlReads } from '../native-chat/agent-session-journal/journal-sql-reads'
import type { StructuredAgentSessionHost } from '../native-chat/agent-session-wire/host/structured-agent-session-host'

/** A person's message keeps the conversation in Chats even after later mail or item completions. */
export async function hasPersonalSend(
  host: StructuredAgentSessionHost,
  sessionId: string
): Promise<boolean> {
  try {
    // A reader-pool read: host.journalReads would open an unloaded conversation.
    const sentAt = await journalSqlReads(
      host.deps.journalDatabase.readers,
      sessionId
    ).latestPersonAcceptedAt()
    return sentAt !== null
  } catch {
    // A legacy or unreadable journal cannot establish that the chat was unattended.
    return true
  }
}
