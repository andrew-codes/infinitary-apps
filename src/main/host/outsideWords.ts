import type { HostNotifications } from "@core/host";
import { withoutPrivateDetails } from "@shared/privateOutside";

/**
 * Whether this computer's window hides personal details now (docs/private-details.md, "Words the system draws"). One
 * reader per process, set once the window's look is known (`followWindowHiding`); until then, and in a program with
 * no window, it answers true, so words leaving before the look is read hide too.
 */
let windowHides: () => boolean = () => true;

/** Reads the window's look from now on; `read` answers true while it hides details. */
export function followWindowHiding(read: () => boolean): void {
  windowHides = read;
}

/** `text` as this computer may hand it to the system to draw outside the window. */
export function outsideWords(text: string): string {
  return windowHides() ? withoutPrivateDetails(text) : text;
}

/** The same notifications, their words passed through `outsideWords` as each one posts. */
export function outsideNotifications(notifications: HostNotifications): HostNotifications {
  const { ask } = notifications;
  return {
    ...notifications,
    show: ({ title, subtitle, body, ...rest }) =>
      notifications.show({
        ...rest,
        title: outsideWords(title),
        ...(subtitle === undefined ? {} : { subtitle: outsideWords(subtitle) }),
        body: outsideWords(body),
      }),
    ...(ask
      ? {
          ask: ({ title, body, ...rest }) =>
            ask({ ...rest, title: outsideWords(title), body: outsideWords(body) }),
        }
      : {}),
  };
}
