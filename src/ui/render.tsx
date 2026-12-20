import { Dynamic, render, type JSX } from "@solidjs/web";
import { createSignal, flush } from "solid-js";

type View = () => JSX.Element;
type Slot = { update: (view: View) => void; dispose: () => void };

export function createViewRenderer() {
  const slots = new Map<Element, Slot>();
  const fragments = new Set<{ anchor: Node | null; dispose: () => void }>();
  function prune() {
    for (const fragment of fragments) {
      if (!fragment.anchor?.isConnected) {
        fragment.dispose();
        fragments.delete(fragment);
      }
    }
  }
  function mount(element: Element, view: View): void {
    prune();
    for (const [target, slot] of slots) {
      if (!target.isConnected && target !== element) {
        slot.dispose();
        slots.delete(target);
      }
    }
    const existing = slots.get(element);
    if (existing) {
      existing.update(view);
    } else {
      element.replaceChildren();
      const [content, setContent] = createSignal({ component: view });
      const dispose = render(() => <Dynamic component={content().component} />, element);
      slots.set(element, {
        update: (next) => setContent({ component: next }),
        dispose,
      });
    }
    flush();
    prune();
  }
  return {
    mount,
    append: (element: Element, position: InsertPosition, view: View) => {
      const fragment = document.createDocumentFragment();
      const dispose = render(view, fragment);
      flush();
      const anchor = fragment.firstChild;
      if (position === "beforebegin") element.before(fragment);
      else if (position === "afterend") element.after(fragment);
      else if (position === "afterbegin") element.prepend(fragment);
      else element.append(fragment);
      fragments.add({ anchor, dispose });
    },
    replace: (element: Element, view: View) => {
      const fragment = document.createDocumentFragment();
      const dispose = render(view, fragment);
      flush();
      const anchor = fragment.firstChild;
      element.replaceWith(fragment);
      fragments.add({ anchor, dispose });
    },
    dispose: () => {
      for (const slot of slots.values()) slot.dispose();
      for (const fragment of fragments) fragment.dispose();
      slots.clear();
      fragments.clear();
    },
  };
}
