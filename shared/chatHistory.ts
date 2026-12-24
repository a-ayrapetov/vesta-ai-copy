/**
 * What the browser sends as `history` with each chat message.
 *
 * It used to send every message as stored, including the base64 photo of every
 * earlier upload. The server only reads role and text, so each new message
 * re-uploaded all earlier photos for nothing, and after two or three photos the
 * request went over the body limit and chat stopped working (413).
 */
export const MAX_HISTORY_SENT = 40;

export interface HistoryMessage {
  id: string;
  content: string;
  role: "user" | "assistant";
  timestamp: string;
}

export function historyForRequest<T extends HistoryMessage>(messages: T[]): HistoryMessage[] {
  return messages.slice(-MAX_HISTORY_SENT).map(({ id, content, role, timestamp }) => ({
    id,
    content,
    role,
    timestamp,
  }));
}
