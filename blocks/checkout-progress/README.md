# Checkout Progress (Block 11)

Author this one-column table with a blank body cell in its own section after the
existing authored Hero Banner:

| Checkout Progress |
| --- |
| |

Use DA's **Section** control before and after the table. Follow it with Shopping
Cart and Order Summary in the same next section. See the
[complete Cart composition](../order-summary/README.md).

The semantic `nav` / ordered list displays Cart, Checkout, Payment and Order
Confirmation. Exact routes use `/cart`, `/checkout`, `/payment`,
`/order-confirmation` for DummyJSON, prefixed with `/local` for Local. Require
matching explicit source metadata and reject query overrides. Only Cart is
implemented. Future steps have no links; the URL identifies the current step,
never completed validation or permission to proceed. Completion must later come
from validated shared workflow state. Repeat decoration does not duplicate DOM.

This block does not fetch products, read/write storage or change Hero content.
It uses existing shared design tokens. From 900px, circles and labels form one
horizontal row, with flexible, vertically centered connectors only between step
groups. Below 900px, steps stack with labels beside their circles and no horizontal
connectors. The correction changes CSS only, not status or navigation logic.