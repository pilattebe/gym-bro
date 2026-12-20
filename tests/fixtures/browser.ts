import type { Page } from "@playwright/test";

export function evaluateBrowser<T = unknown, Argument = unknown>(
  page: Page,
  source: string,
  argument?: Argument,
): Promise<T> {
  // Migrated browser probes include function expressions, which the JS API does not invoke.
  const functionExpression =
    /^\s*(?:async\s*)?(?:function(?:\s+\w+)?\s*\(|\([^)]*\)\s*=>|[\w$]+\s*=>)/;
  const expression = functionExpression.test(source)
    ? `(${source})(${JSON.stringify(argument) ?? "undefined"})`
    : source;
  return page.evaluate<T>(expression);
}
