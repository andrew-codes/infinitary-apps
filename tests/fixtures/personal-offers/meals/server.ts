import type { ServerContext, ServerModule, StoreValue } from "@infinitary/contracts";
import { asWeek } from "./week";

const weekOf = async (context: ServerContext) => asWeek(await context.db.get("week"));

const addMeal = async (input: unknown, context: ServerContext) => {
  const { day, meal } = input as { day: string; meal: string };
  const week: StoreValue = { ...(await weekOf(context)), [day]: meal };
  await context.db.set("week", week);
  return `${day}: ${meal}`;
};

export const actions: NonNullable<ServerModule["actions"]> = {
  add_meal: addMeal,
  list_meals: (_input, context) => weekOf(context),
  // Not offered: only the panel's own page can call it.
  clear_week: (_input, context) => context.db.set("week", {}),
};
