# Plain writing

How a sentence and a paragraph read. The page types are in `page-anatomy.md`.

## The gates

| Gate | Limit |
|---|---|
| Sentence | 20 words or fewer; split anything over 25; one idea |
| Paragraph | 3-4 sentences at most; a one-sentence paragraph only for a verdict |
| Voice | active, present tense, "you" and the bare imperative: "Configure the pool." |
| First code block or table | within the first screen, about 15 lines |
| Order | the condition before the instruction: "To persist the transaction, call `commit()`." |
| Verbs | no hidden verb: "Validate the input", not "Perform a validation of the input" |
| Words | the short word ("use", not "utilize"); no "simply", "just", "easy", "obviously"; no "This page describes" |
| Pronouns | an ambiguous "it" or "this" becomes the noun |
| Terms | one term per concept, everywhere; spell out an acronym once per page |
| Direction | "earlier" and "the following", never "above" and "below" |
| Must | "must" for a requirement, "can" for an option, never "shall" |

Run `grep -n '[—–]' <changed files>`: no long dashes.

## The voice

- Open with the concept or the problem in the first sentence, then the fix. No preamble.
- Every example is a loop: a sentence sets it up, the code shows it, a sentence points at what to notice.
- Name the reader's likely wrong assumption, then correct it.
- Keep a small caveat inline in parentheses; a tricky one gets its own short section.
- Stop when the reader can act. No recap, no "In conclusion".

## Before and after

A changelog bullet of 96 words, two exceptions buried in it:

> **Never a new error, and never a fabricated result either - with two deliberate exceptions.** A real database error is never retried - it propagates immediately, exactly as before. Retries only happen because a read *succeeded* but the predicate said "not yet." On exhaustion the framework returns the last result as-is ...

The same facts, one idea a line, the exceptions moved to the option table where the reader needs them:

> - Retry happens only when the read succeeded but the result is not what you want yet.
> - A real database error is never retried. It throws immediately, as before.
> - Out of attempts? You get the last result as-is. No new error.

Calibrate to this distance: a rewrite that trims 10% of the words and keeps the paragraph shape has not
applied the method.
