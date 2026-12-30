import type { ChatTopic } from "../../../shared/conversations";

// Paths and viewBox coordinates are the icon artwork from the Figcraft component library.
const paths = {
  home: ["M0 7 9 0 18 7v8a1 1 0 0 1-1 1H1a1 1 0 0 1-1-1V7m5.5 3.5c0-2 2.4-2.7 3.5-.8 1.1-1.9 3.5-1.2 3.5.8 0 1.6-2.1 3-3.5 4-1.4-1-3.5-2.4-3.5-4Z", 3, 4],
  microsoft: ["M0 0h8v8H0zM10 0h8v8h-8zM0 10h8v8H0zM10 10h8v8h-8z", 3, 3],
  back: ["m7 0-7 7 7 7", 8, 5],
  next: ["m0 0 7 7-7 7", 9, 5],
  plus: ["M7 0v14M0 7h14", 5, 5],
  close: ["m0 0 12 12M12 0 0 12", 6, 6],
  settings: ["M7.1 0h4l.7 2.5 2 .9 2.4-1.1 2 3.5-1.8 1.7v3l1.8 1.7-2 3.5-2.4-1.1-2 .9-.7 2.5h-4l-.7-2.5-2-.9L2 15.7l-2-3.5 1.8-1.7v-3L0 5.8l2-3.5 2.4 1.1 2-.9Z M12.1 9a3 3 0 1 1-6 0 3 3 0 0 1 6 0Z", 2.9, 3],
  send: ["m20 0-7 20-4.1-8.9L0 7 20 0 8.9 11.1", 2, 2],
  spinner: ["M16 8A8 8 0 1 1 8 0m4 1h.01", 4, 4],
  spark: ["m8 0 1.9 6.1L16 8l-6.1 1.9L8 16 6.1 9.9 0 8l6.1-1.9ZM15 13v6m-3-3h6", 4, 2],
  error: ["M16 8A8 8 0 1 1 0 8a8 8 0 0 1 16 0ZM5 5l6 6m0-6-6 6", 4, 4],
  success: ["M16 8A8 8 0 1 1 0 8a8 8 0 0 1 16 0ZM4.5 8l2.4 2.4L12 5.5", 4, 4],
  warning: ["M8 0 0 15h16L8 0Zm0 5v4m0 3h.01", 4, 4],
  logout: ["M6 0H1a1 1 0 0 0-1 1v14a1 1 0 0 0 1 1h5M5 8h12m-5-5 5 5-5 5", 4, 4],
  moon: ["M16.45 12C13.086 14.989 7.975 14.839 4.793 11.657S1.46 3.364 4.45 0C1.222 1.836-.506 5.5.131 9.159S3.633 15.682 7.291 16.319 14.614 15.228 16.45 12Z", 4, 4],
  sun: ["M8 4a4 4 0 1 1 0 8 4 4 0 0 1 0-8Zm0-4v1m0 14v1M0 8h1m14 0h1M2.35 2.35l.7.7m9.9 9.9.7.7m-11.3 0 .7-.7m9.9-9.9.7-.7", 4, 4],
  share: ["M13 16.5v-2a3 3 0 0 0-3-3H3a3 3 0 0 0-3 3v2M9.5 3.5a3.5 3.5 0 1 1-7 0 3.5 3.5 0 0 1 7 0Zm8.5 13v-2a3 3 0 0 0-2.5-3m-2.5-11.3a3.5 3.5 0 0 1 0 6.6", 3, 4.5],
  trash: ["M0 3h16M5 3V0h6v3M2 3l1 14h10l1-14M6 7v6m4-6v6", 4, 3],
  lock: ["M3 7V5a5 5 0 0 1 10 0v2M1 7h14v11H1zM8 11v3", 4, 3],
  lists: ["M5 0h11M5 6h11M5 12h11M0 0h.01M0 6h.01M0 12h.01", 4, 6],
  plans: ["M0 2h16v15H0zM0 6h16M4 0v4m8-4v4m-8 7 2 2 5-5", 4, 3],
  recipes: ["M0 0v7a4 3 0 0 0 8 0V0M4 0v18M14 0c-3 3-3 7-3 10h4m0-10v18", 4.5, 3],
  ideas: ["M3 15h6m-5 3h4m-5-6c0-2-3-3-3-6a6 6 0 0 1 12 0c0 3-3 4-3 6Z", 6, 3],
} as const;

export type IconName = keyof typeof paths;

export function Icon({ name }: { name: IconName }) {
  const [path, x, y] = paths[name];
  const filled = name === "microsoft";
  return <svg className="icon" viewBox="0 0 24 24" fill={filled ? "currentColor" : "none"}
    stroke={filled ? "none" : "currentColor"} strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
    <path d={path} transform={`translate(${x} ${y})`} />
  </svg>;
}

export function TopicIcon({ topic }: { topic: ChatTopic }) {
  return <span className="topic-icon"><Icon name={topic} /></span>;
}
