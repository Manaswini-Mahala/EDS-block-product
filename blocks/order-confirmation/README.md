# Order Confirmation (Block 14)

Author the existing Hero Banner and Checkout Progress in separate sections, followed
by this one-cell block in its own section:

| Order Confirmation |
| --- |
| |

Use matching `product-source` metadata on `/order-confirmation` or `/local/order-confirmation`.
Navigate from Payment with the generated `?checkoutId=...` reference; this is the only
accepted query parameter. No order data is authored in the block.

The block displays only a backend-confirmed completed snapshot. Refresh reads the same
completed checkout and never consults current catalogue prices. Cart clearing subtracts
only purchased quantities once per browser session, preserves remaining Cart/wishlist,
and retains the existing short-lived Checkout draft. Delivery details appear only while
the draft is unexpired and associated with the same checkout. No DA changes, migration,
backend restart or new dependency is required.
