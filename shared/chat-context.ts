export type ChatContext = { used: number; limit: number };

// Byte-level tokenizers can fall back to one token per UTF-8 byte; also allow for role framing.
export function estimateChatMessage(text: string): number {
  return new TextEncoder().encode(text).length + 16;
}

export function exceedsChatContext(context: ChatContext, message: string): boolean {
  return context.used + estimateChatMessage(message.trim()) > context.limit;
}
