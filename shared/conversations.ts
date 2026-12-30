import type { ChatContext } from './chat-context.js';

export const chatTopics = ['lists', 'plans', 'recipes', 'ideas'] as const;
export type ChatTopic = (typeof chatTopics)[number];

export type ChatPerson = {
  id: string;
  name: string;
  shortName: string;
};

export type ChatProfile = {
  user: ChatPerson;
  familyMembers: ChatPerson[];
};

export type ChatSummary = {
  id: string;
  title: string;
  topic: ChatTopic;
  owner: ChatPerson;
  isOwned: boolean;
  isShared: boolean;
  sharedWith: ChatPerson[];
  createdAt: string;
  updatedAt: string;
};

export type ChatMessage = {
  id: string;
  author: 'user' | 'assistant';
  authorId: string | null;
  text: string;
  createdAt: string;
};

export type ChatDetail = ChatSummary & { messages: ChatMessage[]; context: ChatContext };
export type SentTurn = { answer: string; messages: ChatMessage[]; context: ChatContext };

export type CreateChat = { title?: string; topic?: ChatTopic; sharedWithIds?: string[] };
export type UpdateChat = CreateChat;
