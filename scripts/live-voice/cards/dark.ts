import type { ReplayCard } from "../calls.ts";

export default {
  title: "Pick a dark mode look for Settings",
  body: "<p>Two looks are ready. Warm dark uses brown-grey panels and amber accents; it reads softer at night. Cool dark uses blue-grey panels and the usual blue accent; it matches the rest of the app.</p>",
  actions: [
    { id: "warm", label: "Warm dark" },
    { id: "cool", label: "Cool dark" },
  ],
} satisfies ReplayCard;
