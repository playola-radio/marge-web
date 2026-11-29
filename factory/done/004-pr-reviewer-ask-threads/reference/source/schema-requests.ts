// What the page sends to /api/threads: the server validates with these schemas, and src/shared/api.ts derives the
// request types from them, so the two can't drift. Browser-safe as types; the UI imports nothing at runtime.
import { z } from "zod";

export const QUESTION_MAX_CHARS = 4000;

const int = () => z.number().int();
const Question = z.string().trim().min(1, "the question is empty").max(QUESTION_MAX_CHARS);
export const PrThreadId = z.string().min(1).max(200);

/** Lines in one step of one chapter. */
export const AnchorSchema = z.object({
  chapter: int().min(1),
  /** 0-based, as in StepPos. */
  step: int().min(0),
  path: z.string().min(1),
  /** "old" counts lines in the base (removed and context lines), "new" in HEAD (added and context lines). */
  side: z.enum(["old", "new"]),
  start: int().min(0),
  end: int().min(0),
});

/** POST /api/threads. No anchor asks a general question. `prThread` must be one of the PR's fetched threads. */
export const AskRequestSchema = z.object({ anchor: AnchorSchema.optional(), question: Question, prThread: PrThreadId.optional() });

/** POST /api/threads/:id/messages. */
export const FollowUpRequestSchema = z.object({ question: Question });
