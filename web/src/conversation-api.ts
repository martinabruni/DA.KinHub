import type { ChatContext } from "../../shared/chat-context";
import type { ChatDetail, ChatProfile, ChatSummary, CreateChat, SentTurn, UpdateChat } from "../../shared/conversations";
import { messages } from "../../shared/i18n";
import { SessionExpired } from "./auth";

export class ConversationFailure extends Error {
  constructor(message: string, readonly code?: keyof typeof messages.apiErrors, readonly context?: ChatContext) {
    super(message);
  }
}

async function request<T>(
  path: string,
  headers: Record<string, string>,
  signal?: AbortSignal,
  init?: RequestInit,
): Promise<T> {
  const response = await fetch(path, {
    ...init,
    headers: { ...headers, ...(init?.body && { "Content-Type": "application/json" }), ...init?.headers },
    cache: "no-store",
    redirect: "error",
    signal,
  });
  if (response.status === 401) throw new SessionExpired();
  if (!response.ok) {
    const body = await response.json().catch(() => null);
    const code = body?.error?.code as keyof typeof messages.apiErrors | undefined;
    throw new ConversationFailure(code && Object.hasOwn(messages.apiErrors, code)
      ? messages.apiErrors[code]
      : messages.clientErrors.request, code, body?.context);
  }
  if (response.status === 204) return undefined as T;
  return response.json() as Promise<T>;
}

export const conversationsApi = {
  profile: (headers: Record<string, string>, signal?: AbortSignal) =>
    request<ChatProfile & { contextLimit: number }>("/api/me", headers, signal),
  list: async (headers: Record<string, string>, signal?: AbortSignal) =>
    (await request<{ chats: ChatSummary[] }>("/api/chats", headers, signal)).chats,
  detail: (id: string, headers: Record<string, string>, signal?: AbortSignal) =>
    request<ChatDetail>(`/api/chats/${encodeURIComponent(id)}`, headers, signal),
  create: (input: CreateChat, headers: Record<string, string>, signal?: AbortSignal) =>
    request<ChatDetail>("/api/chats", headers, signal, { method: "POST", body: JSON.stringify(input) }),
  update: (id: string, input: UpdateChat, headers: Record<string, string>, signal?: AbortSignal) =>
    request<ChatSummary>(`/api/chats/${encodeURIComponent(id)}`, headers, signal, { method: "PATCH", body: JSON.stringify(input) }),
  delete: (id: string, headers: Record<string, string>, signal?: AbortSignal) =>
    request<void>(`/api/chats/${encodeURIComponent(id)}`, headers, signal, { method: "DELETE" }),
  send: (id: string, message: string, requestId: string, headers: Record<string, string>, signal: AbortSignal) =>
    request<SentTurn>(`/api/chats/${encodeURIComponent(id)}/messages`,
      headers, signal, { method: "POST", body: JSON.stringify({ message, requestId }) }),
};
