import type { Page } from "@playwright/test";

/**
 * Prompt 24's before/after count, in the chat when a run ends:
 *   replyLines: rendered lines of the agent's own text (status or working line, steps, notes, the reply, "What changed"), not the
 *     person's message, not the cards (angles, formats, choices, questions) and not button labels;
 *   cardLines: the same, inside those cards;
 *   buttons: buttons a person can see without hovering, outside the composer.
 * Written so it runs on the old chat (prompt 22) and the new one alike.
 */
export interface ChatCount { replyLines: number; cardLines: number; buttons: number }

export function countChat(page: Page): Promise<ChatCount> {
  return page.evaluate(() => {
    const root = document.querySelector('[data-testid="agent-panel"]');
    if (!root) return { replyLines: 0, cardLines: 0, buttons: 0 };
    const CARD = '[data-testid="angle-offer"], [data-testid="format-offer"], [data-testid="script-choice"], [data-testid="tiny-question"], [data-testid="answered-block"]';
    const MINE = '.cb-msg-user, [data-testid="user-message"]';
    const COMPOSER = 'form, .cb-composer, [data-testid="agent-panel-input"]';
    const seen = (el: Element) => (el as HTMLElement).checkVisibility?.({ opacityProperty: true, visibilityProperty: true }) ?? true;
    const reply = new Set<string>();
    const cards = new Set<string>();
    const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
    for (let node = walker.nextNode(); node; node = walker.nextNode()) {
      if (!node.textContent?.trim()) continue;
      const el = node.parentElement;
      if (!el || !seen(el) || el.closest(MINE) || (el.closest("button") && !el.closest('[data-testid="agent-work"]')) || el.closest(COMPOSER) || el.closest("textarea")) continue;
      const range = document.createRange();
      range.selectNodeContents(node);
      const into = el.closest(CARD) ? cards : reply;
      for (const rect of Array.from(range.getClientRects())) if (rect.width > 0 && rect.height > 0) into.add(String(Math.round(rect.top / 4)));
    }
    let buttons = 0;
    for (const b of Array.from(root.querySelectorAll("button"))) {
      const rect = b.getBoundingClientRect();
      if (rect.width > 0 && rect.height > 0 && seen(b) && !b.closest(COMPOSER) && !b.parentElement?.closest(COMPOSER)) buttons += 1;
    }
    return { replyLines: reply.size, cardLines: cards.size, buttons };
  });
}
