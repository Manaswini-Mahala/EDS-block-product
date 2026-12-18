# AI Product Recommendation

The existing positional authoring, search/suggestion controls, top-four keyword
ranking and card layout are unchanged. Recommendations are deterministic, not LLM
responses.

Search uses App State's source-selected, normalized catalogue and the document's
shared discovery pricing. Ranking uses canonical product names, categories, brands,
descriptions, ratings and available review comments. Optional tag scoring is retained,
but provider tags are not currently part of the normalized product contract.
The existing `under`, `below` and `less than` numeric budget filter remains canonical
USD; displayed amounts use shared homepage-currency pricing, not a second conversion.

Catalogue updates and pricing updates refresh the current results. Missing optional
images, ratings and categories are omitted. Pricing loading/failure is explicit.
Detached/replaced views release subscriptions and cannot render asynchronous results;
they never cancel shared catalogue or pricing work.

Native coverage: `test/ai-product-recommendation.test.mjs`. The older manual browser
harness still describes a placeholder without search behavior and is not validation
of the current functional block.
