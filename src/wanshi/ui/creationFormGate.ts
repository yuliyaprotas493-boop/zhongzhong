export function creationFormGate(input: {
  phase: string;
  busy: boolean;
  settled: boolean;
  hasModelEnvelope: boolean;
  submitted: boolean;
}) {
  if (input.phase !== 'character' || input.submitted || input.busy || !input.settled) {
    return { showFallback: false, showActions: false };
  }
  return { showFallback: !input.hasModelEnvelope, showActions: true };
}
