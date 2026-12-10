// The whole world in one log and one save: the town and the treasury, each its own model, their
// events told apart by name. A command goes to one part (or to several, all or none); no part
// reaches into another's state.

import { accept, type Decision, type Model, reject } from "./events/store.ts";
import { type TreasuryCommand, type TreasuryEvent, type TreasuryState, treasuryModel } from "./portfolio/model.ts";
import { type TownCommand, type TownEvent, type TownState, townModel } from "./town/town.ts";

export interface WorldState {
  readonly town: TownState;
  readonly treasury: TreasuryState;
}

export type WorldCommand =
  | { readonly to: "town"; readonly command: TownCommand }
  | { readonly to: "treasury"; readonly command: TreasuryCommand }
  /** Several commands as one: each is decided on the state the earlier ones leave; all or none. */
  | { readonly to: "all"; readonly commands: readonly WorldCommand[] };

export type WorldEvent = TownEvent | TreasuryEvent;

function isTownEvent(event: WorldEvent): event is TownEvent {
  return event.type.startsWith("town.");
}

function evolve(state: WorldState, event: WorldEvent): WorldState {
  return isTownEvent(event)
    ? { ...state, town: townModel.evolve(state.town, event) }
    : { ...state, treasury: treasuryModel.evolve(state.treasury, event as TreasuryEvent) };
}

function decide(state: WorldState, command: WorldCommand): Decision<WorldEvent> {
  switch (command.to) {
    case "town":
      return townModel.decide(state.town, command.command);
    case "treasury":
      return treasuryModel.decide(state.treasury, command.command);
    case "all": {
      if (command.commands.length === 0) return reject("nothing to do");
      const events: WorldEvent[] = [];
      let next = state;
      for (const part of command.commands) {
        const decision = decide(next, part);
        if (!decision.ok) return decision;
        for (const event of decision.events) next = evolve(next, event);
        events.push(...decision.events);
      }
      return accept(...events);
    }
  }
}

export const worldModel: Model<WorldState, WorldCommand, WorldEvent> = {
  initial: { town: townModel.initial, treasury: treasuryModel.initial },
  decide,
  evolve,
};
