import { chatEventMediaType, chatEventSchema, type ChatProgress } from "../../shared/chat-events";
import { messages } from "../../shared/i18n";
import { SessionExpired } from "./auth";

export class ChatFailure extends Error {}

function chatError(error: { code?: unknown; message?: unknown } | undefined) {
  if (error?.code === "UNAUTHENTICATED") return new SessionExpired();
  return new ChatFailure(typeof error?.message === "string" ? error.message : messages.clientErrors.request);
}

export async function fetchChat(
  message: string,
  headers: Record<string, string>,
  signal: AbortSignal,
  onProgress: (progress: ChatProgress) => void,
): Promise<string> {
  const response = await fetch("/api/chat", {
    method: "POST",
    headers: { ...headers, "Content-Type": "application/json", Accept: chatEventMediaType },
    body: JSON.stringify({ message }),
    cache: "no-store",
    redirect: "error",
    signal,
  });
  if (response.status === 401) throw new SessionExpired();
  if (!response.ok || response.headers.get("content-type")?.split(";")[0] !== chatEventMediaType) {
    const body = await response.json().catch(() => null);
    if (!response.ok) throw chatError(body?.error);
    if (typeof body?.answer === "string") return body.answer;
    throw new ChatFailure(messages.clientErrors.response);
  }
  if (!response.body) throw new ChatFailure(messages.clientErrors.response);

  const reader = response.body.pipeThrough(new TextDecoderStream()).getReader();
  let buffer = "";
  try {
    for (;;) {
      const { value, done } = await reader.read();
      if (done) throw new ChatFailure(messages.clientErrors.response);
      buffer += value;
      let end = buffer.indexOf("\n\n");
      while (end !== -1) {
        const frame = buffer.slice(0, end);
        buffer = buffer.slice(end + 2);
        if (frame.startsWith("data: ")) {
          let data: unknown;
          try { data = JSON.parse(frame.slice(6)); } catch {
            throw new ChatFailure(messages.clientErrors.response);
          }
          const parsed = chatEventSchema.safeParse(data);
          if (!parsed.success) throw new ChatFailure(messages.clientErrors.response);
          const event = parsed.data;
          if (event.type === "answer") return event.answer;
          if (event.type === "error") throw chatError(event.error);
          onProgress(event.progress);
        }
        end = buffer.indexOf("\n\n");
      }
    }
  } finally {
    await reader.cancel().catch(() => undefined);
  }
}
