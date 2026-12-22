# Planted bugs in PawMart

For the people running the demo. The crew must never be given this file.

Each one answers 500 and writes an `error` line to the PawMart log.

| # | Function | Trigger | Error | Traffic visit |
| --- | --- | --- | --- | --- |
| 1 | `applyCoupon` (`coupons.ts`) | `POST /carts`, then at once `POST /carts/{id}/coupon` `{"code":"WOOF10"}` | `TypeError`: reduce of empty array | `coupon-first` |
| 2 | `quoteShipping` (`shipping.ts`) | `POST /shipping/quote` `{"cartId":"{id}","region":"islands"}` (also `POST /orders` with that region) | `TypeError`: reading `price` of undefined | `far-away` |
| 3 | `reserveStock` (`orders.ts`) | `PUT /products/dog-lead/stock` `{"stock":1}`, put one in each of two carts, then `POST /orders` for both | `Error`: stock fell to -1 (second order) | `two-shoppers` |
| 4 | `setQuantity` (`cart.ts`) | `PUT /carts/{id}/items/cat-wand` `{"quantity":2}` on a cart that has no `cat-wand` | `TypeError`: setting `quantity` of undefined | `change-of-mind` |
| 5 | `listProducts` (`catalogue.ts`) | `GET /products?page=9` (also an unknown `category`) | `TypeError`: reading `name` of undefined | `deep-browse` |
| 6 | `describeOrder` (`orders.ts`) | `GET /orders/PM-555` (an order that does not exist) | `TypeError`: reading `lines` of undefined | `old-order` |
