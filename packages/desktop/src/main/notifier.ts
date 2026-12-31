/**
 * The only module that touches the system's notifications and the number on the
 * Dock icon. It decides nothing.
 *
 * Electron has no way to ask for permission, so macOS asks when the first
 * notification is shown, which is never at launch. When the system refuses, or
 * a build that isn't signed can't show any, nothing is said about it.
 */

import { app, Notification } from "electron";

/** Kept so a press still arrives: a notification the app has let go of answers none. */
const MOST_KEPT = 50;

export class Notifier {
  readonly #shown = new Map<string, Notification>();

  /** `key` names what it is about: a newer one takes its place. */
  show(key: string, { title, body }: { title: string; body: string }, onPress: () => void): void {
    if (!Notification.isSupported()) return;
    const notification = new Notification({ title, body });
    const forget = () => {
      if (this.#shown.get(key) === notification) this.#shown.delete(key);
    };
    notification.on("click", () => {
      forget();
      onPress();
    });
    notification.on("failed", forget);
    this.#shown.get(key)?.close();
    this.#shown.delete(key);
    this.#shown.set(key, notification);
    const [oldest] = this.#shown.keys();
    if (this.#shown.size > MOST_KEPT && oldest !== undefined) this.#shown.delete(oldest);
    notification.show();
  }

  /** The number on the Dock icon; zero takes it away. Windows has none. */
  setCount(count: number): void {
    app.setBadgeCount(count);
  }
}
