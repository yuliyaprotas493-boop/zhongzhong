/** Read only the aliases the transcript already displays as narrative. */
export function visibleMarkedProse(line: string): string | undefined {
  const head = line.trimStart();
  const marker = /^\[(?:正文|叙事|故事)\]/u.exec(head);
  return marker ? head.slice(marker[0].length).trim() : undefined;
}
