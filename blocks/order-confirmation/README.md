# Order Confirmation (Block 14)

Author the existing Hero Banner and Checkout Progress in separate sections, followed
by this one-cell block in its own section:

| Order Confirmation |
| --- |
| |

Use matching `product-source` metadata on `/order-confirmation` or `/local/order-confirmation`.
Navigate from Payment with the generated `?orderId=...` reference; this is the only
accepted query parameter. No order data is authored in the block.

The block fetches the persisted order snapshot by its unguessable order ID. Refresh
reads the same order and never recalculates its prices. Cart clearing subtracts only
purchased quantities once per browser session, preserves remaining Cart/wishlist,
and retains the existing short-lived Checkout draft for delivery/contact display.
Delivery details appear only while the draft is unexpired and associated with that
order. Card/UPI are labelled simulated; COD is accepted with payment due on delivery.

Continue Shopping returns to `/` for DummyJSON or `/local/` for the Local catalogue.
