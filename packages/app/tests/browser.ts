/*
 * What a browser has and jsdom does not. Imported before the app, because the
 * stage icon reaches for these as it loads. jsdom lays nothing out: there is
 * no width to match, nothing to watch, and no canvas, so the icons are the
 * drawings a computer without WebGL2 gets.
 */
class Watcher {
  observe() {}
  unobserve() {}
  disconnect() {}
}
Object.assign(globalThis, {
  IS_REACT_ACT_ENVIRONMENT: true,
  ResizeObserver: Watcher,
  IntersectionObserver: Watcher,
  matchMedia: (media: string) => ({ media, matches: false, addEventListener: () => undefined, removeEventListener: () => undefined }),
});
HTMLCanvasElement.prototype.getContext = () => null;

export {};
