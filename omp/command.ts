import { createOmpReview } from "./review.mjs"

// An omp custom command named `annotate` takes the bundled command's place: omp drops a
// bundled command when a user or project command declares the same name.
export default function openAnnotateCommand() {
  const review = createOmpReview()
  return {
    name: "annotate",
    description: "Review the latest reply or a local document in Open Annotate",
    execute: (_args: string[], ctx: unknown, rawArgs: string) => review(rawArgs, ctx),
  }
}
