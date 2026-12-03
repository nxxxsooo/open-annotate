export type ReviewSubject = { path: string; hash: string } | null;

export function parseFeedback(stdout: string) {
  const markdown = stdout.trim();
  if (markdown === "No annotations.") return null;
  const count = (markdown.match(/^## Annotation /gm) ?? []).length;
  if (!markdown.startsWith("# Annotations on ") || count === 0) {
    throw new Error("Can't recognize the TUI annotation export format.");
  }
  return { markdown, count };
}

export function feedbackMessage(subject: ReviewSubject, markdown: string) {
  const intro = subject
    ? `Here are my annotations on the document ${JSON.stringify(subject.path)}. Please apply the feedback to that file.\nThe annotations are based on a snapshot taken when the document was opened (SHA-256: ${subject.hash}). Re-read the file and check the quoted text before editing.`
    : "Here are my annotations on your latest reply. Please address the feedback.";
  return `${intro}\n\n${markdown}`;
}
