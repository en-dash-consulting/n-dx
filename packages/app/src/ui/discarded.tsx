import { useEffect, useRef } from "react";
import { Button } from "./kit.js";
import type { BringBack } from "./unsaved.js";

/**
 * Said where something that was typed was discarded, for as long as the page is open: a slip costs one press.
 * The button that was pressed is gone, so the keyboard goes to the one that takes it back.
 */
export function Discarded({ onBack }: { onBack: BringBack }) {
  const back = useRef<HTMLButtonElement>(null);
  useEffect(() => back.current?.focus(), []);
  return (
    <section className="nx-strip" aria-label="Discarded">
      <p role="status">What you typed was discarded.</p>
      <Button ref={back} small onClick={onBack}>Bring it back</Button>
    </section>
  );
}
