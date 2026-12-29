import type { HostNotifications } from "@core/host";
import { afterEach, describe, expect, it } from "vitest";
import { followWindowHiding, outsideNotifications } from "./outsideWords";

// Intent: INF-16010's plan, part words-outside, with the captain's answer on what counts ("email, ip address, keys
// etc. ... local machine names, user name etc are fine"): while the window hides personal details, every
// notification this computer posts, the asks-to-use-this-computer one included, carries stand-ins for them, and once
// the captain shows details in the open it carries the real words (docs/private-details.md, "Words the system draws").

function posted() {
  const shown: unknown[] = [];
  const asked: unknown[] = [];
  const notifications: HostNotifications = {
    supported: () => true,
    focused: () => false,
    show: (notification) => shown.push(notification),
    ask: ({ title, body, actions }) => {
      asked.push({ title, body, actions });
      return { close: () => {} };
    },
  };
  return { notifications: outsideNotifications(notifications), shown, asked };
}

const CARD = {
  title: "Decision in infinitary",
  subtitle: "Studio Mac",
  body: "Sign in as sam.lee@northwind.example\nThe relay at 203.0.113.7 refused key sk-ant-api03-Qx7mK2vL9tR4wN8bC1zP.",
  cardId: "card-sign-in",
};

afterEach(() => followWindowHiding(() => true));

describe("notifications this computer posts", () => {
  it("carry stand-ins while the window hides details, and keep computer names", () => {
    const { notifications, shown } = posted();
    notifications.show(CARD);
    expect(shown).toEqual([
      {
        title: "Decision in infinitary",
        subtitle: "Studio Mac",
        body: "Sign in as [hidden email address]\nThe relay at [hidden network address] refused key [hidden key].",
        cardId: "card-sign-in",
      },
    ]);
  });

  it("carry the real words once the window shows details in the open", () => {
    followWindowHiding(() => false);
    const { notifications, shown } = posted();
    notifications.show(CARD);
    expect(shown).toEqual([CARD]);
  });

  it("hide in the asks-to-use-this-computer notice, keeping its buttons", () => {
    const { notifications, asked } = posted();
    notifications.ask?.({
      title: "sam@northwind.example’s iPad asks to use this computer",
      body: "It wants to start a session from 10.0.0.12.",
      actions: ["Allow", "Not now"],
      onAction: () => {},
    });
    expect(asked).toEqual([
      {
        title: "[hidden email address]’s iPad asks to use this computer",
        body: "It wants to start a session from [hidden network address].",
        actions: ["Allow", "Not now"],
      },
    ]);
  });
});
