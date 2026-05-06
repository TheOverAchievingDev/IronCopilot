/**
 * Format a date for display (YYYY-MM-DD).
 */
export function formatDate(date: Date | string | null): string {
  if (!date) return 'N/A';
  const d = typeof date === 'string' ? new Date(date) : date;
  return d.toISOString().split('T')[0];
}

/**
 * Format currency for display.
 */
export function formatCurrency(amount: number | null | undefined): string {
  if (amount == null) return 'N/A';
  return `$${amount.toFixed(2)}`;
}

/**
 * Format similarity score as percentage.
 */
export function formatSimilarity(score: number): string {
  return (score * 100).toFixed(1) + '%';
}

/**
 * Build a clean text output for MCP tool responses.
 * Claude reads these results — make them scannable and well-labeled.
 */
export function toolResult(text: string, isError = false) {
  return {
    content: [{ type: 'text' as const, text }],
    ...(isError && { isError: true }),
  };
}

/**
 * Format diagnostic steps into a readable walkthrough.
 */
export function formatDiagnosticSteps(steps: any[]): string {
  return steps.map((step: any) => {
    let out = `Step ${step.stepNumber}: ${step.instruction}`;
    if (step.expectedResult) out += `\n  -> Check: ${step.expectedResult}`;
    if (step.ifPass) out += `\n  -> PASS: ${step.ifPass}`;
    if (step.ifFail) out += `\n  -> FAIL: ${step.ifFail}`;
    if (step.notes) out += `\n  Note: ${step.notes}`;
    if (step.safetyWarning) out += `\n  !! Safety: ${step.safetyWarning}`;
    return out;
  }).join('\n\n');
}
