import { z } from "zod/mini";

export const chatEventMediaType = "text/event-stream";
export const chatToolNames = [
  "list_lists", "create_list", "rename_list", "delete_list", "list_items", "create_item",
  "update_item", "delete_item", "list_share_recipients", "share_list", "revoke_list_share",
  "list_family_members",
] as const;

const progressSchema = z.union([
  z.object({ stage: z.enum(["mcp_connect", "model", "composing"]) }),
  z.object({ stage: z.literal("tool"), tool: z.enum(chatToolNames) }),
]);
export const chatEventSchema = z.discriminatedUnion("type", [
  z.object({ type: z.literal("progress"), progress: progressSchema }),
  z.object({ type: z.literal("answer"), answer: z.string() }),
  z.object({ type: z.literal("error"), error: z.object({ code: z.string(), message: z.string() }) }),
]);

export type ChatProgress = z.infer<typeof progressSchema>;
export type ChatEvent = z.infer<typeof chatEventSchema>;
