# Word groups

`src/lib/server/questions/word-groups.json` holds the words for "Which word does not belong with the others?". It has fields of meaning, such as animals, and in each field groups that share no word, such as birds and reptiles. Every group has four common words and four rare ones.

## Source and license

- **Source:** Open English WordNet 2026, from `english-wordnet-2026-json.zip` on <https://en-word.net/downloads> (SHA-256 `126d271824ccfb57a991bbdfdf4d73b2662bda54b461a010b1aed83eb2a04597`).
- **License:** [Creative Commons Attribution 4.0](https://creativecommons.org/licenses/by/4.0/), © The Open English WordNet Team. It is derived from Princeton WordNet, © Princeton University, under the [WordNet License](https://wordnet.princeton.edu/license-and-commercial-use). Both allow commercial use when the credit and the notice are kept.
- **Credit:** every question of this type shows it (`src/lib/practice/WordGroupSource.svelte`). The notice is served from `static/licenses/open-english-wordnet.txt`.
- **What was changed:** the groups and their words were picked by hand, and the fields and the split into common and rare words were added.

In WordNet, every word is a kind of the meaning that its group stands for, and of no other group in the same field.

## Changing the words

Practice questions are stored by type, level and seed, so any change to this file changes questions that were already answered. The digest for `odd-word-out` in `src/lib/server/questions/index.test.ts` fails when that happens. Words from `src/lib/server/questions/analogy.ts` stay out, because analogies are kept for the checks.

No question may have a second word that could be the odd one. A test goes through every four words that can belong together and fails when three of them share a beginning or an ending, or a trait listed in the test, with a word that can be the odd one. For example, "raincoat", "overcoat" and "greatcoat" rule out "rowboat" in every other group.
