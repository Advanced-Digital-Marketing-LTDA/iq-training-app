# Vocabulary

`src/lib/server/vocabulary/words.json` holds 316 words in the order they are taught. Each has its part of speech, one meaning, an example when the source has one, and the words that are too close in meaning to be a wrong answer next to it.

## Source and license

- **Source:** Open English WordNet 2026, from `english-wordnet-2026-json.zip` on <https://en-word.net/downloads> (SHA-256 `126d271824ccfb57a991bbdfdf4d73b2662bda54b461a010b1aed83eb2a04597`).
- **License:** [Creative Commons Attribution 4.0](https://creativecommons.org/licenses/by/4.0/), © The Open English WordNet Team. It is derived from Princeton WordNet, © Princeton University, under the [WordNet License](https://wordnet.princeton.edu/license-and-commercial-use). Both allow commercial use when the credit and the notice are kept.
- **Credit:** every word page shows it (`src/lib/vocabulary/WordSource.svelte`). The notice is served from `static/licenses/open-english-wordnet.txt`.
- **What was changed:** the words and the one meaning for each were picked by hand, examples that did not suit were left out, and the order and the lists of close words were added. The wording of the meanings and examples is unchanged.

## Changing the list

New words go at the end, so nobody's order changes. Never remove or rename a word: stored cards name their words, and the app fails loudly on one that is not in the list. When a new word is close in meaning to another, name each in the `near` list of the other.

## Reviews

A word that is due always comes before a new one, and the one that has waited longest comes first. After a miss, a word is due again in 5 minutes, and each right answer from then on moves it to the next gap: 1, 3, 7, 16, 35 and 75 days. Another miss starts it over. A word that is known at first sight begins at 7 days. Every gap in days is 8 hours shorter, so the word is there when the next session starts a little earlier, and the page shows that shorter time. Cards ask in turn for the meaning of the word and for the word with the meaning.
