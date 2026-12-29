import {
  INTEGRATION_KIND_NAMES,
  type IntegrationKind,
  integrationIdSchema,
  integrationMcpAddSchema,
} from "@shared/integrations";
import type { KeyPlace, KeyPlaceRefused, KeyPlaceTarget } from "../secrets/keyPlaces";
import type {
  IntegrationBinding,
  IntegrationCaller,
  IntegrationKeyGiven,
  IntegrationKeyPlace,
} from "./binding";
import type { IntegrationConnectionNames, IntegrationRow as Row } from "./connectionNames";
import { commandRevision } from "./connectionRows";
import { assertNameFree } from "./nameRefusals";
import type { IntegrationsServiceOptions } from "./serviceTypes";
import type { ConnectionUseOnGate } from "./useOn";

/** Where a give points: a saved connection by name or reference, or a new one with its line. */
export type KeyPlaceNamed = { connection: string; runs?: string };

/** The one connection a give is bound to, as its card shows it and as each later step finds it again. */
export type KeyTarget = {
  name: string;
  program: string;
  /** The saved connection, its reference and its command as they were read; `runs` instead for one being added. */
  at: { id: string; ref: string; revision: string } | { runs: string };
  /** What the captain allowed for good on it, which the give keeps: action names, and groups by effect. */
  keeps: { actions: string[]; groups: string[] };
  /** The variables that get a kept key now. */
  keyed: string[];
};

export type KeyTargetRefused = {
  refused: "connection" | "not-a-program" | "policy" | "runs" | "name";
};

/**
 * Handing a kept secret to a program connection, on the integrations' side
 * (docs/secrets.md, "Handing a kept secret to a connection"): which
 * connection a give means, whether it still stands as its card showed it, the
 * start-save-swap the binding makes, and which connections hold which copies.
 * Its connection keeps its reference, so Always allow, group rules and event
 * rules stay; a command edited by hand ends them (`replaceCommand`).
 */
export class KeyHandOver {
  constructor(
    private readonly options: Pick<IntegrationsServiceOptions, "bindings" | "store">,
    private readonly names: IntegrationConnectionNames,
    private readonly useOn: ConnectionUseOnGate,
    private readonly host: {
      rows: () => Row[];
      find: (name: string, rows: Row[], caller: IntegrationCaller) => Row | { text: string };
      add: (
        kind: IntegrationKind,
        input: { name: string; runs: string },
        key: IntegrationKeyGiven,
      ) => Promise<unknown>;
      changed: () => void;
    },
  ) {}

  /** The connection a give names, for this caller, or why a secret cannot go there. */
  target(to: KeyPlaceNamed, caller: IntegrationCaller): KeyTarget | KeyTargetRefused {
    if (to.runs !== undefined) return this.adding(to.connection, to.runs);
    const rows = this.host.rows();
    const row = this.host.find(to.connection, rows, caller);
    if (!("binding" in row)) return { refused: "connection" };
    if (this.useOn.refused(caller, row)) return { refused: "connection" };
    const place = this.placeOf(row);
    if ("refused" in place) return place;
    return { ...this.targetOf(row), program: place.program, keyed: Object.keys(place.keys) };
  }

  /**
   * Whether the target still stands as its card showed it: the same
   * connection, name and command, and nothing more allowed for good on it than
   * the card listed. A new one's name must still be free.
   */
  stands(target: KeyTarget): boolean {
    if ("runs" in target.at) return !("refused" in this.adding(target.name, target.at.runs));
    const row = this.rowOf(target);
    if (!row || "refused" in this.placeOf(row)) return false;
    const now = this.keepsOf(row);
    return (
      now.actions.every((name) => target.keeps.actions.includes(name)) &&
      now.groups.every((effect) => target.keeps.groups.includes(effect))
    );
  }

  /**
   * Start the program with the key, then save and swap it, or add the new
   * connection with it; throws with nothing changed when it cannot. The
   * caller judges `stands` last, right before this.
   */
  async give(target: KeyTarget, key: IntegrationKeyGiven): Promise<void> {
    if ("runs" in target.at) {
      const kind = this.programs()?.kind;
      if (!kind) throw new Error("No program connection can be added here.");
      await this.host.add(kind, { name: target.name, runs: target.at.runs }, key);
    } else {
      const row = this.rowOf(target);
      if (!row?.binding.giveKey) throw new Error("The connection changed.");
      await row.binding.giveKey(target.at.id, key, (save) => {
        // Nothing awaited stands between this look and the save.
        if (!this.rowOf(target)) throw new Error("The connection changed.");
        save();
      });
    }
    this.host.changed();
  }

  /** The connections whose saved line names one of these copies, by name, with each copy they hold. */
  holding(refs: readonly string[]): { id: string; name: string; refs: string[] }[] {
    if (refs.length === 0) return [];
    return this.host.rows().flatMap((row) => {
      const held = (row.binding.heldKeys?.(row.connection.id) ?? []).filter((ref) =>
        refs.includes(ref),
      );
      return held.length > 0
        ? [{ id: row.connection.id, name: this.names.rowName(row), refs: held }]
        : [];
    });
  }

  /** Start each connection again whose copy was replaced, so its program gets the new value. */
  async restart(refs: readonly string[]): Promise<void> {
    for (const { id } of this.holding(refs)) {
      const row = this.host.rows().find((entry) => entry.connection.id === id);
      await row?.binding.check(id);
    }
    this.host.changed();
  }

  /** Each binding's own key field, as Secrets registers it. */
  places(): KeyPlace[] {
    return this.options.bindings.flatMap((binding): KeyPlace[] => {
      const field = binding.keyField;
      if (!field) return [];
      return [
        {
          ...field,
          reads: ["name"],
          find: (to, caller) => this.fieldOf(binding, to, caller),
          holding: (refs) => {
            const rows = this.host.rows().filter((row) => row.binding === binding);
            return field.holding(refs).map((id) => {
              const row = rows.find((entry) => entry.connection.id === id);
              return row ? this.names.rowName(row) : INTEGRATION_KIND_NAMES[binding.kind];
            });
          },
        },
      ];
    });
  }

  private async fieldOf(
    binding: IntegrationBinding,
    { name, with: settings = {} }: Pick<Parameters<KeyPlace["find"]>[0], "name" | "with">,
    caller: IntegrationCaller,
  ): Promise<KeyPlaceTarget | KeyPlaceRefused> {
    const row = name === undefined ? undefined : this.host.find(name, this.host.rows(), caller);
    if (row && (!("binding" in row) || row.binding !== binding || this.useOn.refused(caller, row)))
      return {
        // i18n-exempt: served to the asking agent, which reads English
        refused: `there is no ${INTEGRATION_KIND_NAMES[binding.kind]} connection of that name for this work`,
      };
    const target = await binding.keyField?.target(row?.connection.id, settings);
    // i18n-exempt: served to the asking agent, which reads English
    if (!target) return { refused: "it takes no key now" };
    if ("refused" in target) return target;
    return {
      ...target,
      ...(row ? { name: this.names.rowName(row) } : {}),
      give: async (key) => {
        // Held from before the service is asked, so an addition that overlaps
        // this one cannot take the id.
        const by = Symbol(binding.kind);
        try {
          await target.give(key, (candidate) => {
            if (this.names.holder(candidate) || !integrationIdSchema.safeParse(candidate).success)
              return false;
            this.names.claim(candidate, binding.kind, by);
            return true;
          });
        } finally {
          this.names.release(by);
        }
        this.host.changed();
      },
    };
  }

  private adding(name: string, runs: string): KeyTarget | KeyTargetRefused {
    const parsed = integrationMcpAddSchema.safeParse({ name, runs });
    if (!parsed.success) return { refused: "runs" };
    const binding = this.programs();
    const place = binding?.keyPlace?.({ runs: parsed.data.runs });
    if (!place) return { refused: "not-a-program" };
    if ("refused" in place) return place;
    if (Object.keys(place.keys).length > 0) return { refused: "runs" };
    try {
      assertNameFree(this.names, parsed.data.name);
    } catch {
      return { refused: "name" };
    }
    return {
      name: parsed.data.name,
      program: place.program,
      at: { runs: parsed.data.runs },
      keeps: { actions: [], groups: [] },
      keyed: [],
    };
  }

  private programs(): IntegrationBinding | undefined {
    return this.options.bindings.find((binding) => binding.giveKey);
  }

  private placeOf(row: Row): IntegrationKeyPlace {
    if (!row.binding.keyPlace || !row.binding.giveKey || !row.connection.canEditRuns)
      return { refused: "not-a-program" };
    return row.binding.keyPlace({ id: row.connection.id });
  }

  private rowOf(target: KeyTarget): Row | undefined {
    const { at } = target;
    if ("runs" in at) return undefined;
    return this.host
      .rows()
      .find(
        (row) =>
          row.connection.id === at.id &&
          row.ref === at.ref &&
          this.names.rowName(row) === target.name &&
          commandRevision(row) === at.revision,
      );
  }

  private targetOf(row: Row): Omit<KeyTarget, "program" | "keyed"> {
    return {
      name: this.names.rowName(row),
      at: { id: row.connection.id, ref: row.ref, revision: commandRevision(row) },
      keeps: this.keepsOf(row),
    };
  }

  private keepsOf(row: Row): KeyTarget["keeps"] {
    const { store } = this.options;
    return {
      actions: Object.keys(store.approvals()[row.ref] ?? {}).sort(),
      groups: [...(store.groupRules()[row.ref]?.allow ?? [])].sort(),
    };
  }
}
