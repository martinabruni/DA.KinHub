import { it } from "./it.js";

type Catalog = typeof it;
const catalogs = { it } satisfies Record<string, Catalog>;

export const defaultLocale: keyof typeof catalogs = "it";
export const messages: Catalog = catalogs[defaultLocale];
