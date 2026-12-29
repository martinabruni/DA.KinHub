import { CalendarDays, Lightbulb, ListTodo, Soup } from "lucide-react";

export const people = {
  ada: { name: "Ada Rossi", shortName: "Ada" },
  milo: { name: "Milo Rossi", shortName: "Milo" },
  nora: { name: "Nora Rossi", shortName: "Nora" },
  leo: { name: "Leo Rossi", shortName: "Leo" },
};

export type Person = keyof typeof people;
export type FamilyMember = Exclude<Person, "ada">;
export const familyMembers: FamilyMember[] = ["milo", "nora", "leo"];

export const chatTopics = {
  lists: { Icon: ListTodo, color: "peach" },
  plans: { Icon: CalendarDays, color: "lime" },
  recipes: { Icon: Soup, color: "pink" },
  ideas: { Icon: Lightbulb, color: "lilac" },
} as const;

export type Message = { author: "you" | "assistant" | FamilyMember; text: string };
export type DemoChat = {
  id: string;
  title: string;
  topic: keyof typeof chatTopics;
  owner: Person;
  sharedWith: Person[];
  messages: Message[];
};

export const seedChats: DemoChat[] = [
  {
    id: "liste",
    title: "Progetti di casa",
    topic: "lists",
    owner: "ada",
    sharedWith: ["milo", "nora"],
    messages: [
      { author: "you", text: "Quali attività restano da fare?" },
      { author: "assistant", text: "Nella lista trovi riordinare lo studio e preparare il fine settimana." },
    ],
  },
  {
    id: "idee",
    title: "Idee per il weekend",
    topic: "ideas",
    owner: "ada",
    sharedWith: [],
    messages: [
      { author: "you", text: "Domenica vorrei fare qualcosa all’aperto." },
      { author: "assistant", text: "Che ne dici di un picnic al parco? Porta una coperta e qualcosa da condividere." },
    ],
  },
  {
    id: "ricette",
    title: "Ricette da provare",
    topic: "recipes",
    owner: "ada",
    sharedWith: ["leo"],
    messages: [
      { author: "you", text: "Come possiamo usare i limoni?" },
      { author: "assistant", text: "Una torta al limone è un buon inizio." },
    ],
  },
  {
    id: "domenica",
    title: "Pranzo di domenica",
    topic: "plans",
    owner: "nora",
    sharedWith: ["ada", "milo"],
    messages: [
      { author: "nora", text: "Pranzo a casa mia, domenica alle 13. Io preparo la pasta!" },
      { author: "assistant", text: "Ho raccolto i dettagli: domenica alle 13 a casa di Nora." },
    ],
  },
];

export function recipients(chat: DemoChat) {
  return [chat.owner, ...chat.sharedWith].filter((person) => person !== "ada");
}

export type DemoItem = { text: string; completed: boolean };
export const initialItems: DemoItem[] = [
  { text: "riordinare lo studio", completed: false },
  { text: "preparare il fine settimana", completed: true },
  { text: "annaffiare le piante", completed: false },
];
export const demoPrompts = ["Mostra la lista", "Aggiungi un’attività", "Completa un’attività"];

export function answerDemo(question: string, items: DemoItem[]): { text: string; items: DemoItem[] } {
  const command = question.trim().replace(/[.!?]+$/, "");
  const add = command.match(/^(?:aggiungi|crea)\s+(?:attività\s+)?(.+)$/i);
  const complete = command.match(/^(?:completa|segna)\s+(.+)$/i);
  const remove = command.match(/^(?:togli|rimuovi|elimina)\s+(.+)$/i);
  if (add) {
    const text = add[1].trim().toLocaleLowerCase("it");
    if (items.some((item) => item.text === text)) return { text: `«${text}» è già nella lista.`, items };
    return { text: `Ho aggiunto «${text}» alla lista.`, items: [...items, { text, completed: false }] };
  }
  if (complete) {
    const text = complete[1].trim().toLocaleLowerCase("it");
    if (!items.some((item) => item.text === text)) return { text: `Non trovo «${text}» nella lista.`, items };
    return { text: `Ho completato «${text}».`, items: items.map((item) => item.text === text ? { ...item, completed: true } : item) };
  }
  if (remove) {
    const text = remove[1].trim().toLocaleLowerCase("it");
    if (!items.some((item) => item.text === text)) return { text: `Non trovo «${text}» nella lista.`, items };
    return { text: `Ho rimosso «${text}» dalla lista.`, items: items.filter((item) => item.text !== text) };
  }
  if (/lista|attività|attivita/i.test(command)) {
    return { text: items.length ? `Nella lista trovi: ${items.map(({ text, completed }) => `${completed ? "✓ " : ""}${text}`).join(", ")}.` : "La lista è vuota.", items };
  }
  return { text: "Prova «Mostra la lista», «Aggiungi un’attività» o «Completa un’attività».", items };
}
